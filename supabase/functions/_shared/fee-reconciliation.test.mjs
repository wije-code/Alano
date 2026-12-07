import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FeeReconciliationError, reconcilePaymentFee } from "./fee-reconciliation.mjs";

const user = { id: "99999999-9999-4999-8999-999999999999" };
const otherUser = { id: "88888888-8888-4888-8888-888888888888" };
const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const paymentIntentId = "pi_test_fee";
const baseOrder = {
  id: orderId, user_id: user.id, amount: 1000, currency: "gbp", status: "paid",
  stripe_fee_status: "pending", stripe_payment_intent_id: paymentIntentId
};
const fee = {
  id: "txn_test_fee", amount: 1000, currency: "gbp", fee: 52, net: 948,
  fee_details: [{ amount: 52, currency: "gbp", type: "stripe_fee", description: null, application: null }]
};

function setup({ order = baseOrder, pi = {}, charge = {}, transaction = fee, stripeError = null } = {}) {
  const calls = { getOrder: [], paymentIntent: [], recordFee: [] };
  const stripe = {
    paymentIntents: { async retrieve(id, options) {
      calls.paymentIntent.push({ id, options });
      if (stripeError) throw stripeError;
      return {
        id, status: "succeeded", livemode: false, amount: 1000, amount_received: 1000,
        currency: "gbp", latest_charge: {
          id: "ch_test", payment_intent: id, livemode: false, amount: 1000,
          currency: "gbp", balance_transaction: transaction, ...charge
        }, ...pi
      };
    } },
    charges: { async retrieve() { throw new Error("Unexpected charge lookup"); } },
    balanceTransactions: { async retrieve() { throw new Error("Unexpected Balance Transaction lookup"); } }
  };
  const store = {
    async getOwnedOrder(userId, requestedOrderId) {
      calls.getOrder.push({ userId, orderId: requestedOrderId });
      return order?.user_id === userId && order.id === requestedOrderId ? order : null;
    },
    async recordFee(args) { calls.recordFee.push(args); }
  };
  return { stripe, store, calls };
}

test("fee reconciliation requires an authenticated owner and never queries another user's order", async () => {
  const deps = setup();
  await assert.rejects(reconcilePaymentFee({ user: null, orderId, ...deps }),
    (error) => error instanceof FeeReconciliationError && error.status === 401);
  await assert.rejects(reconcilePaymentFee({ user: otherUser, orderId, ...deps }),
    (error) => error instanceof FeeReconciliationError && error.status === 404);
  assert.equal(deps.calls.paymentIntent.length, 0);
  assert.equal(deps.calls.recordFee.length, 0);
});

test("invalid IDs, unpaid orders, and non-pending fee rows are rejected before Stripe", async () => {
  const deps = setup();
  await assert.rejects(reconcilePaymentFee({ user, orderId: "not-a-uuid", ...deps }), /Invalid order_id/);
  await assert.rejects(reconcilePaymentFee({ user, orderId, ...setup({ order: { ...baseOrder, status: "pending" } }) }),
    (error) => error.status === 409 && /not paid/.test(error.message));
  for (const status of ["available", null, "unknown"]) {
    await assert.rejects(reconcilePaymentFee({ user, orderId,
      ...setup({ order: { ...baseOrder, stripe_fee_status: status } }) }),
    (error) => error.status === 409 && /not pending/.test(error.message));
  }
  assert.equal(deps.calls.paymentIntent.length, 0);
});

test("missing Balance Transaction remains pending and records nothing", async () => {
  const deps = setup({ transaction: null });
  assert.deepEqual(await reconcilePaymentFee({ user, orderId, ...deps }), { status: "pending" });
  assert.equal(deps.calls.recordFee.length, 0);
});

test("test/live mode mismatches and wrong order amount or currency are rejected", async () => {
  for (const pi of [{ livemode: true }, { amount: 999 }, { currency: "usd" }]) {
    const deps = setup({ pi });
    await assert.rejects(reconcilePaymentFee({ user, orderId, ...deps }));
    assert.equal(deps.calls.recordFee.length, 0);
  }
  for (const charge of [{ livemode: true }, { amount: 999 }, { currency: "usd" }]) {
    const deps = setup({ charge });
    await assert.rejects(reconcilePaymentFee({ user, orderId, ...deps }));
    assert.equal(deps.calls.recordFee.length, 0);
  }
  for (const transaction of [{ ...fee, amount: 999 }, { ...fee, currency: "usd" }]) {
    const deps = setup({ transaction });
    await assert.rejects(reconcilePaymentFee({ user, orderId, ...deps }));
    assert.equal(deps.calls.recordFee.length, 0);
  }
  for (const order of [{ ...baseOrder, amount: 999 }, { ...baseOrder, currency: "usd" }]) {
    const deps = setup({ order });
    await assert.rejects(reconcilePaymentFee({ user, orderId, ...deps }));
    assert.equal(deps.calls.paymentIntent.length, 0);
  }
});

test("Stripe API errors propagate to a sanitized endpoint failure without recording fee data", async () => {
  const deps = setup({ stripeError: new Error("provider details must not reach response") });
  await assert.rejects(reconcilePaymentFee({ user, orderId, ...deps }), /provider details/);
  assert.equal(deps.calls.recordFee.length, 0);
});

test("successful reconciliation records only server-retrieved values and returns a minimal summary", async () => {
  const deps = setup();
  const result = await reconcilePaymentFee({ user, orderId, ...deps });
  assert.deepEqual(result, {
    status: "available", processing_fee_amount: 52, processing_fee_currency: "gbp",
    net_amount: 948, net_currency: "gbp"
  });
  assert.equal(deps.calls.paymentIntent.length, 1);
  assert.deepEqual(deps.calls.paymentIntent[0], {
    id: paymentIntentId, options: { expand: ["latest_charge.balance_transaction"] }
  });
  assert.deepEqual(deps.calls.recordFee[0], {
    orderId, paymentIntentId, balanceTransactionId: "txn_test_fee", balanceAmount: 1000,
    balanceCurrency: "gbp", feeAmount: 52, netAmount: 948,
    feeDetails: [{ amount: 52, currency: "gbp", type: "stripe_fee", description: null, application: null }]
  });
  assert.doesNotMatch(JSON.stringify(result), /txn_test_fee/);
});

test("Edge Function requires JWT verification, owner-scopes the lookup, accepts only order_id, and uses the immutable fee RPC", () => {
  const config = readFileSync(new URL("../../config.toml", import.meta.url), "utf8");
  const source = readFileSync(new URL("../reconcile-payment-fee/index.ts", import.meta.url), "utf8");
  assert.match(config, /\[functions\.reconcile-payment-fee\]\s*verify_jwt = true/);
  assert.match(source, /authenticatedUser\(request\)/);
  assert.match(source, /Object\.keys\(body\)\.length !== 1/);
  assert.match(source, /\.eq\("id", orderId\)\.eq\("user_id", userId\)/);
  assert.match(source, /requireTestSecret\(Deno\.env\.get\("STRIPE_SECRET_KEY"\)/);
  assert.match(source, /record_alano_payment_fee/);
  assert.doesNotMatch(source, /console\.(?:log|error|warn)/);
  assert.match(source, /Fee reconciliation could not be completed/);
  assert.doesNotMatch(source, /\.update\(|\.insert\(/);
});
