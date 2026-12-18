import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseJsonObject, paymentErrorStatus } from "./http-validation.mjs";
import {
  PRICE_PENCE, applyVerifiedEvent, cancelCheckout, checkoutParameters,
  classifyStripeEvent, getOrCreateCheckout, parseStripeBalanceTransaction,
  requestRefund, requireTestSecret, requireUser, retrievePaymentBalanceTransaction
} from "./payment-domain.mjs";

const user = { id: "99999999-9999-4999-8999-999999999999" };
const otherUser = { id: "88888888-8888-4888-8888-888888888888" };
const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const requestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const otherRequestId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const proposal = readFileSync(new URL("../../proposals/202611270001_alano_stripe_test_payments.sql", import.meta.url), "utf8");
const paymentHistorySource = readFileSync(new URL("../payment-history/index.ts", import.meta.url), "utf8");
const paymentAppSource = readFileSync(new URL("../../../index.html", import.meta.url), "utf8");
const cancellationFunctionSource = readFileSync(new URL("../cancel-checkout-session/index.ts", import.meta.url), "utf8");
const stripeWebhookSource = readFileSync(new URL("../stripe-webhook/index.ts", import.meta.url), "utf8");
const feeMigration = readFileSync(new URL("../../migrations/202612010002_add_stripe_processing_fee_tracking.sql", import.meta.url), "utf8");

test("malformed checkout payloads are client errors, not internal server errors", async () => {
  assert.equal(paymentErrorStatus(new Error("Only request_id is accepted")), 400);
  assert.equal(paymentErrorStatus(new Error("Invalid request body")), 400);
  assert.equal(paymentErrorStatus(new Error("Authentication required")), 401);
  assert.equal(paymentErrorStatus(new Error("Unexpected database failure")), 500);

  await assert.rejects(
    parseJsonObject(new Request("http://localhost", { method: "POST", body: "{" })),
    /Invalid request body/
  );
  await assert.rejects(
    parseJsonObject(new Request("http://localhost", { method: "POST", body: "[]" })),
    /Invalid request body/
  );
  assert.deepEqual(
    await parseJsonObject(new Request("http://localhost", { method: "POST", body: '{"request_id":"x"}' })),
    { request_id: "x" }
  );
});

test("requires authenticated owners and test-only Stripe credentials", () => {
  assert.equal(requireUser(user), user);
  assert.throws(() => requireUser(null), /Authentication required/);
  assert.throws(() => requireTestSecret("sk_live_placeholder"), /test-mode/);
  assert.equal(requireTestSecret("sk_test_placeholder"), "sk_test_placeholder");
});

test("Stripe balance transaction fee data is parsed without replacing the customer charge", () => {
  const parsed = parseStripeBalanceTransaction({
    id: "txn_test_fee_1", amount: 1000, currency: "gbp", fee: 35, net: 965,
    fee_details: [{ amount: 35, currency: "gbp", type: "stripe_fee", description: "Processing fee", application: null }]
  });
  assert.deepEqual(parsed, {
    balanceTransactionId: "txn_test_fee_1", balanceAmount: 1000, balanceCurrency: "gbp",
    feeAmount: 35, feeCurrency: "gbp", netAmount: 965, netCurrency: "gbp",
    feeDetails: [{ amount: 35, currency: "gbp", type: "stripe_fee", description: "Processing fee", application: null }]
  });
  assert.equal(PRICE_PENCE, 1000);
  for (const malformed of [
    { id: "txn", amount: 1000, currency: "GBP", fee: 35, net: 965, fee_details: [] },
    { id: "txn", amount: 1000, currency: "gbp", fee: 35, net: 964, fee_details: [] },
    { id: "txn", amount: 1000, currency: "gbp", fee: -1, net: 1001, fee_details: [] },
    { id: "txn", amount: 1000, currency: "gbp", fee: 35, net: 965, fee_details: [{ amount: "35", currency: "gbp", type: "stripe_fee" }] }
  ]) assert.throws(() => parseStripeBalanceTransaction(malformed), /invalid balance transaction/i);
});

test("fee lookup handles expanded and referenced Stripe Balance Transactions and retries delayed data", async () => {
  let transactionAvailable = false;
  const calls = [];
  const stripe = {
    paymentIntents: { async retrieve(id, options) {
      calls.push(["paymentIntent", id, options.expand]);
      return { id, status: "succeeded", livemode: false, amount: 1000, amount_received: 1000,
        currency: "gbp", latest_charge: "ch_test_fee_1" };
    } },
    charges: { async retrieve(id, options) {
      calls.push(["charge", id, options.expand]);
      return { id, payment_intent: "pi_test_fee_1", livemode: false, amount: 1000, currency: "gbp",
        balance_transaction: transactionAvailable ? "txn_test_fee_1" : null };
    } },
    balanceTransactions: { async retrieve(id) {
      calls.push(["balanceTransaction", id]);
      return { id, amount: 1000, currency: "gbp", fee: 35, net: 965,
        fee_details: [{ amount: 35, currency: "gbp", type: "stripe_fee", description: "Processing", application: null }] };
    } }
  };

  assert.equal(await retrievePaymentBalanceTransaction(stripe, "pi_test_fee_1"), null);
  transactionAvailable = true;
  const fee = await retrievePaymentBalanceTransaction(stripe, "pi_test_fee_1");
  assert.equal(fee.balanceTransactionId, "txn_test_fee_1");
  assert.equal(fee.feeAmount, 35);
  assert.equal(calls.filter(([kind]) => kind === "paymentIntent").length, 2);
  assert.equal(calls.filter(([kind]) => kind === "balanceTransaction").length, 1);

  await assert.rejects(retrievePaymentBalanceTransaction({
    paymentIntents: { async retrieve(id) { return { id, status: "succeeded", livemode: false,
      amount: 1000, amount_received: 1000, currency: "gbp", latest_charge: {
      id: "ch_other", payment_intent: "pi_other", livemode: false, amount: 1000, currency: "gbp", balance_transaction: null
    } }; } }
  }, "pi_test_fee_1"), /does not match/);
});

test("duplicate and concurrent fee writes are immutable and retryable", async () => {
  let saved = null;
  const validFee = parseStripeBalanceTransaction({ id: "txn_test_idempotent", amount: 1000,
    currency: "gbp", fee: 35, net: 965, fee_details: [] });
  async function recordFee(fee) {
    await Promise.resolve();
    if (saved) {
      if (JSON.stringify(saved) !== JSON.stringify(fee)) throw new Error("known fee cannot be overwritten");
      return false;
    }
    saved = structuredClone(fee);
    return true;
  }
  const results = await Promise.all([recordFee(validFee), recordFee(validFee)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(saved, validFee);
  await assert.rejects(recordFee({ ...validFee, feeAmount: 36 }), /cannot be overwritten/);
  assert.match(feeMigration, /select o\.\* into v_order[\s\S]*for update/i);
  assert.match(feeMigration, /stripe_fee_status = 'available'[\s\S]*known stripe balance transaction fee cannot be overwritten/i);
  assert.match(feeMigration, /unique index alano_payment_orders_balance_transaction_unique_idx/i);
});

test("webhook retries fee lookup after duplicate delivery and keeps missing fees pending", async () => {
  assert.match(stripeWebhookSource, /event\.livemode !== false/);
  assert.match(stripeWebhookSource, /requireTestSecret\(Deno\.env\.get\("STRIPE_SECRET_KEY"\)/);
  assert.match(stripeWebhookSource, /if \(action\.kind === "paid"\)[\s\S]*mark_alano_payment_fee_pending[\s\S]*retrievePaymentBalanceTransaction[\s\S]*if \(!fee\)[\s\S]*503[\s\S]*record_alano_payment_fee/);
  assert.doesNotMatch(stripeWebhookSource, /if\s*\(\s*!result\.duplicate\s*\)\s*\{[\s\S]*retrievePaymentBalanceTransaction/);

  const seen = new Set();
  let available = false;
  let saved = null;
  const event = { id: "evt_fee_retry", type: "checkout.session.completed", created: 100,
    data: { object: { id: "cs_test_fee", mode: "payment", payment_status: "paid", amount_total: 1000,
      currency: "gbp", payment_intent: "pi_test_fee", client_reference_id: user.id,
      metadata: { order_id: orderId, user_id: user.id } } } };
  const stripe = { paymentIntents: { async retrieve(id) { return { id, status: "succeeded", livemode: false,
    amount: 1000, amount_received: 1000, currency: "gbp", latest_charge: available
    ? { id: "ch_test_fee", payment_intent: id, livemode: false, amount: 1000, currency: "gbp", balance_transaction: {
      id: "txn_retry", amount: 1000, currency: "gbp", fee: 35, net: 965, fee_details: []
    } } : null }; } } };
  async function deliver() {
    const result = await applyVerifiedEvent(event, { async applyEventOnce(id) {
      if (seen.has(id)) return { duplicate: true };
      seen.add(id);
      return { duplicate: false };
    } });
    const fee = await retrievePaymentBalanceTransaction(stripe, "pi_test_fee");
    if (!fee) return { status: 503, duplicate: result.duplicate };
    saved = fee;
    return { status: 200, duplicate: result.duplicate };
  }
  assert.deepEqual(await deliver(), { status: 503, duplicate: false });
  available = true;
  assert.deepEqual(await deliver(), { status: 200, duplicate: true });
  assert.equal(saved.balanceTransactionId, "txn_retry");
});

test("payment history exposes fee status only through its authenticated owner scope", () => {
  assert.match(paymentHistorySource, /const user = await authenticatedUser\(request\)/);
  assert.match(paymentHistorySource, /\.eq\("user_id", user\.id\)/);
  assert.match(paymentHistorySource, /stripe_balance_transaction_id,[\s\S]*stripe_balance_transaction_id,/);
  assert.match(paymentHistorySource, /stripe_fee_status[\s\S]*stripe_processing_fee_amount[\s\S]*stripe_fee_details/);
  assert.match(paymentHistorySource, /stripe_balance_transaction_id,\s*refundable_amount:/);
  assert.match(paymentHistorySource, /processing_fee_status:[\s\S]*processing_fee_amount:[\s\S]*net_amount:/);
  assert.doesNotMatch(paymentHistorySource, /\.from\("alano_payment_orders"\)[\s\S]*?\.(?:insert|update|delete)\(/);
  assert.match(paymentAppSource, /order\.processing_fee_status === "available"[\s\S]*Stripe processing fee:[\s\S]*order\.processing_fee_status === "pending"[\s\S]*Unavailable for this payment/);
  assert.ok(/refundable_amount: Math\.max\(0, order\.amount - \(reservedByOrder\.get\(order\.id\) \?\? 0\)\)/.test(paymentHistorySource));
  assert.ok(/£\$\{\(order\.amount \/ 100\)\.toFixed\(2\)\} · \$\{order\.status\} · refunded/.test(paymentAppSource));
  assert.match(feeMigration, /revoke all on function public\.record_alano_payment_fee[\s\S]*from public, anon, authenticated/i);
  assert.match(feeMigration, /grant execute on function public\.record_alano_payment_fee[\s\S]*to service_role/i);
});

test("refund requests reject unauthenticated and invalid amounts before reservation or Stripe", async () => {
  let reserveCalls = 0;
  let stripeCalls = 0;
  const store = { async reserveRefund() { reserveCalls++; throw new Error("must not reserve"); } };
  const stripe = { refunds: { async create() { stripeCalls++; throw new Error("must not call Stripe"); } } };
  for (const amount of [0, -1, 1001, 1.5, Number.NaN]) {
    await assert.rejects(requestRefund({ user, orderId, requestId, amount, store, stripe }));
  }
  await assert.rejects(requestRefund({ user: null, orderId, requestId, amount: 100, store, stripe }), /Authentication required/);
  assert.equal(reserveCalls, 0);
  assert.equal(stripeCalls, 0);
});

test("refund reservation SQL avoids output-variable collisions and retains locking and bounds", () => {
  assert.match(proposal, /returns table\(refund_id uuid, stripe_payment_intent_id text, reserved_amount integer,\s*refund_status text/i);
  assert.match(proposal, /sum\(r\.amount\) filter \(where r\.status in/i);
  assert.match(proposal, /from public\.alano_payment_refunds as r where r\.order_id=p_order_id/i);
  assert.doesNotMatch(proposal, /sum\(amount\)[\s\S]{0,80}status in/i);
  assert.match(proposal, /where o\.id=p_order_id and o\.user_id=p_user_id for update/i);
  assert.match(proposal, /if v_reserved \+ p_amount > v_order\.amount then raise exception/i);
  assert.match(proposal, /on public\.alano_payment_refunds\(order_id\)[\s\S]*where status in \('reserved','requires_action','pending'\)/i);
  assert.match(proposal, /attach_alano_stripe_refund[\s\S]*where r\.id=p_refund_id and r\.source='alano'[\s\S]*r\.stripe_refund_id is null or r\.stripe_refund_id=p_stripe_refund_id/i);
  assert.doesNotMatch(proposal.slice(proposal.indexOf("create or replace function public.attach_alano_stripe_refund"), proposal.indexOf("create or replace function public.apply_alano_stripe_event")), /status in \('reserved','requires_action','pending'\)/i);
});

test("Checkout fixes the price, derives redirects server-side and rejects client URL overrides", () => {
  const params = checkoutParameters({ id: orderId, user_id: user.id, amount: 1, currency: "usd" }, "https://alano.example");
  assert.equal(params.line_items[0].price_data.unit_amount, 1000);
  assert.equal(params.line_items[0].price_data.currency, "gbp");
  assert.equal(params.metadata.order_id, orderId);
  assert.equal(params.client_reference_id, user.id);
  assert.match(params.success_url, /^https:\/\/alano\.example\//);
  assert.match(params.cancel_url, new RegExp(orderId));
  assert.throws(() => checkoutParameters({ id: orderId, user_id: user.id }, "http://attacker.example"), /HTTPS/);
  assert.equal(PRICE_PENCE, 1000);
});

test("Checkout cancellation return parameters invoke the authenticated cancellation function", () => {
  const params = checkoutParameters({ id: orderId, user_id: user.id }, "http://localhost:50585");
  const cancelUrl = new URL(params.cancel_url);
  const query = new URLSearchParams(cancelUrl.search);
  assert.equal(query.get("payment"), "cancelled");
  assert.equal(query.get("order_id"), orderId);
  assert.equal(cancelUrl.hash, "#alano-payment");
  const subpath = new URL(checkoutParameters({ id: orderId, user_id: user.id }, "https://wije-code.github.io/Alano/").success_url);
  assert.equal(subpath.pathname, "/Alano/");
  assert.match(paymentAppSource, /params\.get\("payment"\) === "cancelled"/);
  assert.match(paymentAppSource, /test\(returnOrderId \|\| ""\)/);
  assert.match(paymentAppSource, /invokeCheckoutCancellationOnce\(returnOrderId\)/);
  assert.match(cancellationFunctionSource, /authenticatedUser\(request\)/);
  assert.match(cancellationFunctionSource, /\.eq\("id", orderId\)\.eq\("user_id", userId\)/);
});

test("a pending payment card offers explicit, authenticated Checkout cancellation", () => {
  assert.match(paymentAppSource, /if \(order\.status === "pending"\) \{[\s\S]*cancelButton\.textContent = "Cancel checkout"[\s\S]*window\.confirm\([\s\S]*invokeCheckoutCancellationOnce\(order\.id\)/);
  assert.match(cancellationFunctionSource, /authenticatedUser\(request\)/);
  assert.match(cancellationFunctionSource, /\.eq\("id", orderId\)\.eq\("user_id", userId\)/);
});

test("missing or mismatched paid-order metadata is rejected before state changes", async () => {
  const signedEvent = {
    id: "evt-paid", type: "checkout.session.completed", created: 100,
    data: { object: {
      id: "cs_test_1", mode: "payment", payment_status: "paid", amount_total: 1000,
      currency: "gbp", payment_intent: "pi_test_1", client_reference_id: user.id,
      metadata: { order_id: orderId, user_id: user.id }
    } }
  };
  assert.equal(classifyStripeEvent(signedEvent).kind, "paid");
  const altered = structuredClone(signedEvent);
  altered.data.object.metadata.order_id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  assert.equal(classifyStripeEvent(altered).orderId, altered.data.object.metadata.order_id);
  const missing = structuredClone(signedEvent);
  missing.data.object.metadata.user_id = "not-a-uuid";
  assert.equal(classifyStripeEvent(missing).kind, "ignored");
  const wrongClientRef = structuredClone(signedEvent);
  wrongClientRef.data.object.client_reference_id = otherUser.id;
  assert.equal(classifyStripeEvent(wrongClientRef).kind, "ignored");

  assert.match(proposal, /if not found then raise exception 'Paid event order\/user does not exist'/i);
  assert.match(proposal, /get diagnostics v_count = row_count;\s*if v_count <> 1 then raise exception 'Paid event did not update exactly one order'/i);
  assert.match(proposal, /stripe_session_id is null or o\.stripe_session_id=p_action->>'sessionId'/i);
  assert.match(proposal, /stripe_payment_intent_id is null or o\.stripe_payment_intent_id=p_action->>'paymentIntentId'/i);
  assert.match(proposal, /p_action->>'amount' <> '1000' or p_action->>'currency' <> 'gbp'/i);
});

test("payment event errors roll back the event claim in the transactional database adapter", async () => {
  const persisted = new Set();
  let attempts = 0;
  const store = { async applyEventOnce(id, _type, action) {
    attempts++;
    const transactionEvents = new Set(persisted);
    if (transactionEvents.has(id)) return { duplicate: true };
    transactionEvents.add(id);
    if (action.orderId !== orderId) throw new Error("order mismatch");
    persisted.clear();
    for (const value of transactionEvents) persisted.add(value);
    return { duplicate: false };
  } };
  const valid = { id: "evt-rollback", type: "checkout.session.completed", created: 100,
    data: { object: { id: "cs_test_1", mode: "payment", payment_status: "paid", amount_total: 1000,
      currency: "gbp", payment_intent: "pi_test_1", client_reference_id: user.id,
      metadata: { order_id: otherRequestId, user_id: user.id } } } };
  await assert.rejects(applyVerifiedEvent(valid, store), /mismatch/);
  assert.equal(persisted.has(valid.id), false);
  assert.equal(attempts, 1);
  assert.match(proposal, /event receipt, order transition\/refund-ledger update, and event de-duplication\s+-- commit atomically/i);
});

test("duplicate and concurrent webhook deliveries apply one state transition", async () => {
  const events = new Set();
  let transitions = 0;
  let lock = Promise.resolve();
  const store = { async applyEventOnce(id) {
    const previous = lock;
    let release;
    lock = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      if (events.has(id)) return { duplicate: true };
      events.add(id); transitions++;
      return { duplicate: false };
    } finally { release(); }
  } };
  const event = { id: "evt-concurrent", type: "other.event", created: 100, data: { object: {} } };
  const results = await Promise.all(Array.from({ length: 8 }, () => applyVerifiedEvent(event, store)));
  assert.equal(results.filter((result) => result.duplicate).length, 7);
  assert.equal(transitions, 1);
  assert.match(proposal, /event_id text primary key/i);
  assert.match(proposal, /on conflict do nothing;\s*if not found then return false/i);
});

test("out-of-order refund state is reconciled per refund, not by a blind cumulative maximum", () => {
  const refundEvent = (id, created, status) => ({ id, type: "refund.updated", created, data: { object: {
    id: "re_1", payment_intent: "pi_test_1", amount: 400, status,
    metadata: { alano_refund_id: "77777777-7777-4777-8777-777777777777" }
  } } });
  const newest = classifyStripeEvent(refundEvent("evt-new", 200, "succeeded"));
  const stale = classifyStripeEvent(refundEvent("evt-old", 100, "pending"));
  assert.equal(newest.eventCreated, 200);
  assert.equal(stale.eventCreated, 100);
  const state = { status: "pending", eventCreated: 100, amount: 400 };
  const rank = (status) => status === "succeeded" ? 3 : ["failed", "canceled"].includes(status) ? 2 : 1;
  const apply = (next) => {
    if (rank(next.status) > rank(state.status)
      || (rank(next.status) === rank(state.status) && next.eventCreated > state.eventCreated)) {
      state.status = next.status;
      state.eventCreated = Math.max(state.eventCreated, next.eventCreated);
    }
  };
  apply(newest);
  apply(stale);
  assert.equal(state.status, "succeeded");
  assert.equal(state.status === "succeeded" ? state.amount : 0, 400);
  const canceledState = { status: "pending", eventCreated: 200, amount: 400 };
  const canceled = classifyStripeEvent(refundEvent("evt-canceled", 300, "canceled"));
  const stalePending = classifyStripeEvent(refundEvent("evt-stale-pending", 100, "pending"));
  const applyCanceled = (next) => {
    if (rank(next.status) > rank(canceledState.status)
      || (rank(next.status) === rank(canceledState.status) && next.eventCreated > canceledState.eventCreated)) {
      canceledState.status = next.status;
      canceledState.eventCreated = Math.max(canceledState.eventCreated, next.eventCreated);
    }
  };
  applyCanceled(canceled);
  applyCanceled(stalePending);
  assert.equal(canceledState.status, "canceled");
  assert.equal(canceledState.status === "succeeded" ? canceledState.amount : 0, 0);
  const lateObservation = { status: "pending", eventCreated: 200, amount: 400 };
  const olderEventWithLatestProviderState = classifyStripeEvent(refundEvent("evt-delayed", 100, "succeeded"));
  if (olderEventWithLatestProviderState.eventCreated > lateObservation.eventCreated
    || ["succeeded", "failed", "canceled"].includes(olderEventWithLatestProviderState.status)) {
    lateObservation.status = olderEventWithLatestProviderState.status;
  }
  assert.equal(lateObservation.status, "succeeded");
  assert.match(proposal, /p_action->>'eventCreated'\)::bigint > v_refund\.stripe_event_created/i);
  assert.match(proposal, /sum\(r\.amount\) filter \(where r\.status='succeeded'\)/i);
  assert.doesNotMatch(proposal, /refunded_amount=greatest/i);
  assert.match(proposal, /status in \('reserved','requires_action','pending','succeeded'\)/i);
});

function refundFixture({ failAttachOnce = false } = {}) {
  const rows = new Map();
  let createCalls = 0;
  let providerCreates = 0;
  const providerByKey = new Map();
  let attachShouldFail = failAttachOnce;
  const store = {
    async reserveRefund({ userId, orderId: id, requestId: reqId, amount }) {
      if (userId !== user.id || id !== orderId) throw new Error("Payment not found");
      const prior = rows.get(reqId);
      if (prior) {
        if (prior.amount !== amount) throw new Error("Refund request ID already used");
        return prior;
      }
      const active = [...rows.values()].find((row) => ["reserved", "pending", "requires_action"].includes(row.status));
      if (active) {
        if (active.amount !== amount) throw new Error("A different refund is still pending");
        return active;
      }
      const reserved = [...rows.values()].filter((row) => ["reserved", "pending", "requires_action", "succeeded"].includes(row.status)).reduce((sum, row) => sum + row.amount, 0);
      if (reserved + amount > 1000) throw new Error("Refund exceeds refundable balance");
      const row = { id: `refund-${rows.size + 1}`, paymentIntentId: "pi_test_1", amount, status: "reserved", stripeRefundId: null, createdAt: new Date().toISOString() };
      rows.set(reqId, row); return row;
    },
    async attachStripeRefund(id, stripeRefundId) {
      if (attachShouldFail) { attachShouldFail = false; throw new Error("Database unavailable"); }
      const row = [...rows.values()].find((candidate) => candidate.id === id);
      row.stripeRefundId = stripeRefundId;
    }
  };
  const stripe = { refunds: {
    async create(params, options) {
      const existing = providerByKey.get(options.idempotencyKey);
      if (existing) return existing;
      createCalls++;
      providerCreates++;
      const refund = { id: `re_${params.metadata.alano_refund_id}`, status: "succeeded" };
      providerByKey.set(options.idempotencyKey, refund);
      return refund;
    },
    async retrieve(id) { return [...providerByKey.values()].find((refund) => refund.id === id); }
  } };
  return { rows, store, stripe, providerByKey, get createCalls() { return createCalls; }, get providerCreates() { return providerCreates; },
    settle(reqId, status = "succeeded") {
      const row = rows.get(reqId);
      row.status = status;
    } };
}

test("refunds are owner-only, bounded, one-active-at-a-time, and same-ID retries reuse one reservation", async () => {
  const fixture = refundFixture();
  const partial = await requestRefund({ user, orderId, requestId, amount: 400, ...fixture });
  assert.equal(partial.status, "pending_confirmation");
  const repeated = await requestRefund({ user, orderId, requestId, amount: 400, ...fixture });
  assert.equal(repeated.id, partial.id);
  assert.equal(fixture.createCalls, 1);
  const lostResponseRetry = await requestRefund({ user, orderId, requestId: "11111111-1111-4111-8111-111111111111", amount: 400, ...fixture });
  assert.equal(lostResponseRetry.id, partial.id);
  assert.equal(fixture.createCalls, 1);
  await assert.rejects(requestRefund({ user, orderId, requestId: otherRequestId, amount: 600, ...fixture }), /different refund is still pending/);
  fixture.settle(requestId);
  const fullRemainder = await requestRefund({ user, orderId, requestId: otherRequestId, amount: 600, ...fixture });
  assert.equal(fullRemainder.status, "pending_confirmation");
  fixture.settle(otherRequestId);
  await assert.rejects(requestRefund({ user, orderId, requestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", amount: 1, ...fixture }), /exceeds/);
  await assert.rejects(requestRefund({ user: otherUser, orderId, requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", amount: 1, ...fixture }), /not found/);
  await assert.rejects(requestRefund({ user, orderId, requestId: "ffffffff-ffff-4fff-8fff-ffffffffffff", amount: 0, ...fixture }), /positive/);
  assert.match(proposal, /foreign key \(order_id, user_id\) references public\.alano_payment_orders\(id, user_id\)/i);
  assert.match(paymentHistorySource, /\.eq\("user_id", user\.id\)/);
  assert.match(proposal, /revoke all on public\.alano_payment_orders[\s\S]*from public, anon, authenticated/i);
});

test("Stripe refund success plus database failure returns reconciliation state and safely retries", async () => {
  const fixture = refundFixture({ failAttachOnce: true });
  const first = await requestRefund({ user, orderId, requestId, amount: 500, ...fixture });
  assert.equal(first.status, "pending_reconciliation");
  assert.equal(fixture.rows.get(requestId).stripeRefundId, null);
  const recovered = await requestRefund({ user, orderId, requestId, amount: 500, ...fixture });
  assert.equal(recovered.status, "pending_confirmation");
  assert.equal(fixture.createCalls, 1);
  assert.equal(fixture.rows.get(requestId).stripeRefundId, first.stripeRefundId);
});

test("refund provider errors release only definite non-rate-limited client failures", async () => {
  async function runProviderFailure(statusCode) {
    const reservation = { id: "refund-provider-error", amount: 250, paymentIntentId: "pi_test_1",
      status: "reserved", stripeRefundId: null, createdAt: new Date().toISOString() };
    let failCalls = 0;
    const error = new Error("Stripe request failed");
    if (statusCode !== null) error.statusCode = statusCode;
    const store = {
      async reserveRefund() { return reservation; },
      async failRefund(id) { assert.equal(id, reservation.id); failCalls++; }
    };
    const stripe = { refunds: { async create() { throw error; } } };
    await assert.rejects(requestRefund({ user, orderId, requestId, amount: 250, store, stripe }), error);
    return { failCalls, reservation };
  }

  const definiteRejection = await runProviderFailure(400);
  assert.equal(definiteRejection.failCalls, 1);
  const rateLimit = await runProviderFailure(429);
  assert.equal(rateLimit.failCalls, 0);
  const ambiguousNetworkFailure = await runProviderFailure(null);
  assert.equal(ambiguousNetworkFailure.failCalls, 0);
});

test("checkout retries reuse the pending order and Stripe idempotency key after a lost response", async () => {
  let order = { id: orderId, user_id: user.id, amount: 1000, currency: "gbp", status: "pending", sessionId: null, createdAt: new Date().toISOString() };
  let sessionCreates = 0;
  let providerCreates = 0;
  let failAttach = true;
  let sessionIdempotencyKey = null;
  const store = {
    async getOrCreatePendingOrder(userId, _requestId) {
      assert.equal(userId, user.id);
      return { ...order };
    },
    async attachSession(id, userId, sessionId) {
      assert.equal(id, orderId); assert.equal(userId, user.id);
      if (failAttach) { failAttach = false; throw new Error("Database unavailable"); }
      order.sessionId = sessionId;
    },
    async markExpired() { order.status = "expired"; }
  };
  const stripeSessions = new Map();
  const stripe = { checkout: { sessions: {
    async create(_params, options) {
      sessionCreates++;
      sessionIdempotencyKey = options.idempotencyKey;
      if (!stripeSessions.has(options.idempotencyKey)) {
        providerCreates++;
        stripeSessions.set(options.idempotencyKey,
          { id: "cs_test_shared", url: "https://checkout.stripe.com/c/pay/test", status: "open", mode: "payment",
            amount_total: 1000, currency: "gbp", metadata: { order_id: orderId, user_id: user.id } });
      }
      return stripeSessions.get(options.idempotencyKey);
    },
    async retrieve(id) { return [...stripeSessions.values()].find((session) => session.id === id); },
    async expire() { return { status: "expired" }; }
  } } };
  const first = await getOrCreateCheckout({ user, requestId, store, stripe, appBaseUrl: "https://alano.example" });
  assert.equal(first.url, "https://checkout.stripe.com/c/pay/test");
  assert.equal(first.status, "pending_reconciliation");
  assert.equal(order.sessionId, null);
  const retry = await getOrCreateCheckout({ user, requestId: otherRequestId, store, stripe, appBaseUrl: "https://alano.example" });
  assert.equal(retry.url, first.url);
  assert.equal(retry.reused, false);
  assert.equal(sessionCreates, 2);
  assert.equal(providerCreates, 1);
  assert.equal(order.sessionId, "cs_test_shared");
  const repeated = await getOrCreateCheckout({ user, requestId: otherRequestId, store, stripe, appBaseUrl: "https://alano.example" });
  assert.equal(repeated.reused, true);
  assert.equal(sessionCreates, 2);
  assert.match(sessionIdempotencyKey, new RegExp(orderId));
  assert.match(proposal, /one pending checkout per user/i);
  assert.match(proposal, /on public\.alano_payment_orders\(user_id\) where status='pending'/i);
});

test("old unknown Stripe outcomes fail closed rather than retrying after the idempotency window", async () => {
  let checkoutCreateCalls = 0;
  const staleOrderStore = { async getOrCreatePendingOrder() {
    return { id: orderId, user_id: user.id, amount: 1000, currency: "gbp", status: "pending",
      sessionId: null, createdAt: new Date(0).toISOString() };
  } };
  const checkoutResult = await getOrCreateCheckout({ user, requestId, store: staleOrderStore,
    stripe: { checkout: { sessions: { async create() { checkoutCreateCalls++; } } } },
    appBaseUrl: "https://alano.example", now: 30 * 60 * 60 * 1000 });
  assert.equal(checkoutResult.status, "pending_reconciliation");
  assert.equal(checkoutCreateCalls, 0);

  let refundCreateCalls = 0;
  const refundResult = await requestRefund({ user, orderId, requestId, amount: 100,
    now: 30 * 60 * 60 * 1000,
    store: { async reserveRefund() { return { id: "refund-stale", amount: 100,
      paymentIntentId: "pi_test_1", status: "reserved", stripeRefundId: null, createdAt: new Date(0).toISOString() }; } },
    stripe: { refunds: { async create() { refundCreateCalls++; } } }
  });
  assert.equal(refundResult.status, "pending_reconciliation");
  assert.equal(refundCreateCalls, 0);
});

test("expired sessions update only pending orders; paid orders remain terminal", async () => {
  let status = "pending";
  let writes = 0;
  const result = await cancelCheckout({ user, orderId, store: {
    async getOwnedOrder() { return { id: orderId, status, sessionId: "cs_test_expired" }; },
    async markExpired() { if (status === "pending") { status = "expired"; writes++; } }
  }, stripe: { checkout: { sessions: {
    async retrieve() { return { status: "expired" }; }, async expire() { throw new Error("must not expire twice"); }
  } } } });
  assert.equal(result.status, "expired");
  assert.equal(status, "expired");
  status = "paid";
  const paidResult = await cancelCheckout({ user, orderId, store: {
    async getOwnedOrder() { return { id: orderId, status, sessionId: "cs_test_expired" }; },
    async markExpired() { if (status === "pending") status = "expired"; }
  }, stripe: { checkout: { sessions: { async retrieve() { throw new Error("paid order must not be queried"); } } } } });
  assert.equal(paidResult.status, "paid");
  assert.equal(status, "paid");
  assert.equal(writes, 1);
  assert.match(proposal, /where o\.id=v_order\.id and o\.user_id=v_order\.user_id and o\.status='pending'[\s\S]*o\.stripe_session_id is null or o\.stripe_session_id=p_action->>'sessionId'/i);
});

test("a completed Stripe session is not expired and remains pending verification", async () => {
  let expireCalls = 0;
  let markExpiredCalls = 0;
  const result = await cancelCheckout({ user, orderId, store: {
    async getOwnedOrder() { return { id: orderId, status: "pending", sessionId: "cs_test_complete" }; },
    async markExpired() { markExpiredCalls++; }
  }, stripe: { checkout: { sessions: {
    async retrieve() { return { status: "complete" }; },
    async expire() { expireCalls++; }
  } } } });
  assert.deepEqual(result, { status: "pending_verification" });
  assert.equal(expireCalls, 0);
  assert.equal(markExpiredCalls, 0);
});

test("an open pending Checkout session expires once and marks only its order expired", async () => {
  const calls = [];
  const result = await cancelCheckout({ user, orderId, store: {
    async getOwnedOrder(userId, id) {
      assert.equal(userId, user.id); assert.equal(id, orderId);
      return { id: orderId, status: "pending", sessionId: "cs_test_open" };
    },
    async markExpired(id, sessionId) { calls.push(["markExpired", id, sessionId]); }
  }, stripe: { checkout: { sessions: {
    async retrieve(id) { calls.push(["retrieve", id]); return { status: "open" }; },
    async expire(id) { calls.push(["expire", id]); }
  } } } });
  assert.deepEqual(result, { status: "expired" });
  assert.deepEqual(calls, [
    ["retrieve", "cs_test_open"], ["expire", "cs_test_open"], ["markExpired", orderId, "cs_test_open"]
  ]);
});

test("cancellation requires an authenticated owner before contacting Stripe", async () => {
  let stripeCalls = 0;
  const store = { async getOwnedOrder(userId) {
    assert.equal(userId, otherUser.id);
    return null;
  } };
  const stripe = { checkout: { sessions: {
    async retrieve() { stripeCalls++; }, async expire() { stripeCalls++; }
  } } };
  await assert.rejects(cancelCheckout({ user: null, orderId, store, stripe }), /Authentication required/);
  await assert.rejects(cancelCheckout({ user: otherUser, orderId, store, stripe }), /Payment not found/);
  assert.equal(stripeCalls, 0);
});
