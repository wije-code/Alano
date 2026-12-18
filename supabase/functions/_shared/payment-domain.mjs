export const PRICE_PENCE = 1000;
export const CURRENCY = "gbp";

export function requireUser(user) {
  if (!user?.id) throw new Error("Authentication required");
  return user;
}

export function requireTestSecret(secret) {
  if (!secret || !secret.startsWith("sk_test_")) {
    throw new Error("A Stripe test-mode secret is required");
  }
  return secret;
}

const STRIPE_CURRENCY_PATTERN = /^[a-z]{3}$/;

export function parseStripeBalanceTransaction(transaction) {
  if (!transaction || typeof transaction !== "object" || Array.isArray(transaction)
      || typeof transaction.id !== "string" || !transaction.id
      || !Number.isSafeInteger(transaction.amount) || transaction.amount <= 0
      || !Number.isSafeInteger(transaction.fee) || transaction.fee < 0
      || !Number.isSafeInteger(transaction.net) || transaction.net < 0
      || transaction.net !== transaction.amount - transaction.fee
      || typeof transaction.currency !== "string" || !STRIPE_CURRENCY_PATTERN.test(transaction.currency)
      || !Array.isArray(transaction.fee_details)) {
    throw new Error("Stripe returned an invalid balance transaction");
  }

  const feeDetails = transaction.fee_details.map((detail) => {
    if (!detail || typeof detail !== "object"
        || !Number.isSafeInteger(detail.amount)
        || typeof detail.currency !== "string" || !STRIPE_CURRENCY_PATTERN.test(detail.currency)
        || typeof detail.type !== "string" || !detail.type
        || (detail.description != null && typeof detail.description !== "string")
        || (detail.application != null && typeof detail.application !== "string")) {
      throw new Error("Stripe returned invalid balance transaction fee details");
    }
    return {
      amount: detail.amount,
      currency: detail.currency,
      type: detail.type,
      description: detail.description ?? null,
      application: detail.application ?? null
    };
  });

  return {
    balanceTransactionId: transaction.id,
    balanceAmount: transaction.amount,
    balanceCurrency: transaction.currency,
    feeAmount: transaction.fee,
    feeCurrency: transaction.currency,
    netAmount: transaction.net,
    netCurrency: transaction.currency,
    feeDetails
  };
}

export async function retrievePaymentBalanceTransaction(stripe, paymentIntentId, expected = { amount: PRICE_PENCE, currency: CURRENCY }) {
  if (typeof paymentIntentId !== "string" || !paymentIntentId) {
    throw new Error("A Stripe PaymentIntent ID is required");
  }
  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ["latest_charge.balance_transaction"]
  });
  if (paymentIntent?.id !== paymentIntentId || paymentIntent.status !== "succeeded"
      || paymentIntent.livemode !== false || paymentIntent.amount !== expected.amount
      || paymentIntent.currency !== expected.currency
      || paymentIntent.amount_received !== expected.amount) {
    throw new Error("Stripe returned an unexpected PaymentIntent");
  }

  let charge = paymentIntent.latest_charge;
  if (typeof charge === "string") {
    charge = await stripe.charges.retrieve(charge, { expand: ["balance_transaction"] });
  }
  if (!charge) return null;
  const chargePaymentIntent = typeof charge.payment_intent === "string"
    ? charge.payment_intent : charge.payment_intent?.id;
  if (chargePaymentIntent !== paymentIntentId || charge.livemode !== false
      || charge.amount !== expected.amount || charge.currency !== expected.currency) {
    throw new Error("Stripe charge does not match the PaymentIntent");
  }

  let balanceTransaction = charge.balance_transaction;
  if (typeof balanceTransaction === "string") {
    balanceTransaction = await stripe.balanceTransactions.retrieve(balanceTransaction);
  }
  if (!balanceTransaction) return null;
  const parsed = parseStripeBalanceTransaction(balanceTransaction);
  if (parsed.balanceAmount !== expected.amount || parsed.balanceCurrency !== expected.currency) {
    throw new Error("Stripe Balance Transaction does not match the Alano order");
  }
  return parsed;
}

export function validateRequestId(requestId) {
  if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new Error("A valid request_id is required");
  }
  return requestId;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Stop retrying unknown Stripe outcomes before the provider may prune an idempotency key.
const IDEMPOTENCY_RETRY_WINDOW_MS = 20 * 60 * 60 * 1000;

export function checkoutParameters(order, appBaseUrl) {
  const base = new URL(appBaseUrl);
  if (base.protocol !== "https:" && base.hostname !== "localhost") {
    throw new Error("APP_BASE_URL must use HTTPS");
  }
  const appRoot = `${base.origin}${base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`}`;
  return {
    mode: "payment",
    line_items: [{ price_data: {
      currency: CURRENCY,
      unit_amount: PRICE_PENCE,
      product_data: { name: "Alano service" }
    }, quantity: 1 }],
    client_reference_id: order.user_id,
    metadata: { order_id: order.id, user_id: order.user_id },
    payment_intent_data: { metadata: { order_id: order.id, user_id: order.user_id } },
    // Keep the base URL's path so an app served from a subpath (e.g. GitHub Pages
    // at /Alano/) gets its own page back.
    success_url: `${appRoot}?payment=success&session_id={CHECKOUT_SESSION_ID}#alano-payment`,
    cancel_url: `${appRoot}?payment=cancelled&order_id=${encodeURIComponent(order.id)}#alano-payment`
  };
}

export function classifyStripeEvent(event) {
  const object = event?.data?.object;
  if (!event?.id || !object) throw new Error("Malformed Stripe event");
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    if (object.mode !== "payment" || object.payment_status !== "paid"
      || object.amount_total !== PRICE_PENCE || object.currency !== CURRENCY
      || typeof object.id !== "string" || typeof object.payment_intent !== "string"
      || object.client_reference_id !== object.metadata?.user_id
      || !UUID_PATTERN.test(object.metadata?.order_id ?? "") || !UUID_PATTERN.test(object.metadata?.user_id ?? "")) {
      return { kind: "ignored", reason: "Checkout payment does not match the fixed Alano order" };
    }
    return { kind: "paid", orderId: object.metadata.order_id, userId: object.metadata.user_id,
      sessionId: object.id, paymentIntentId: object.payment_intent,
      amount: object.amount_total, currency: object.currency };
  }
  if (event.type === "checkout.session.expired") {
    return UUID_PATTERN.test(object.metadata?.order_id ?? "") && UUID_PATTERN.test(object.metadata?.user_id ?? "") && typeof object.id === "string"
      ? { kind: "expired", orderId: object.metadata.order_id, userId: object.metadata.user_id, sessionId: object.id } : { kind: "ignored" };
  }
  if (event.type === "checkout.session.async_payment_failed") {
    return UUID_PATTERN.test(object.metadata?.order_id ?? "") && UUID_PATTERN.test(object.metadata?.user_id ?? "") && typeof object.id === "string"
      ? { kind: "failed", orderId: object.metadata.order_id, userId: object.metadata.user_id, sessionId: object.id } : { kind: "ignored" };
  }
  if (event.type === "refund.updated" || event.type === "refund.created") {
    const validStatuses = new Set(["pending", "requires_action", "succeeded", "failed", "canceled"]);
    const reservationId = object.metadata?.alano_refund_id;
    if (typeof object.payment_intent !== "string" || typeof object.id !== "string"
      || !Number.isSafeInteger(object.amount) || object.amount < 1 || object.amount > PRICE_PENCE
      || !validStatuses.has(object.status)
      || (reservationId != null && !UUID_PATTERN.test(reservationId))
      || !Number.isSafeInteger(event.created)) return { kind: "ignored" };
    return { kind: "refund", paymentIntentId: object.payment_intent,
      refundId: object.id, reservationId: reservationId ?? null,
      amount: object.amount, status: object.status, eventCreated: event.created };
  }
  return { kind: "ignored" };
}

export async function applyVerifiedEvent(event, store) {
  const action = classifyStripeEvent(event);
  // The DB adapter implements this as one transaction: claim event ID and apply action.
  // Duplicate IDs are successful no-ops; transient failures roll back the event claim.
  return store.applyEventOnce(event.id, event.type, action);
}

export async function cancelCheckout({ user, orderId, store, stripe }) {
  requireUser(user);
  if (typeof orderId !== "string" || !UUID_PATTERN.test(orderId)) throw new Error("Invalid order_id");
  const order = await store.getOwnedOrder(user.id, orderId);
  if (!order) throw new Error("Payment not found");
  if (order.status !== "pending") return { status: order.status };
  if (!order.sessionId) return { status: "pending" };
  const session = await stripe.checkout.sessions.retrieve(order.sessionId);
  if (session.status === "open") {
    await stripe.checkout.sessions.expire(order.sessionId);
    await store.markExpired(order.id, order.sessionId);
    return { status: "expired" };
  }
  if (session.status === "expired") {
    await store.markExpired(order.id, order.sessionId);
    return { status: "expired" };
  }
  return { status: session.status === "complete" ? "pending_verification" : order.status };
}

export async function getOrCreateCheckout({ user, requestId, store, stripe, appBaseUrl, now = Date.now() }) {
  requireUser(user);
  validateRequestId(requestId);
  const order = await store.getOrCreatePendingOrder(user.id, requestId);
  if (order.status !== "pending") throw new Error("This checkout order is already terminal");
  if (order.sessionId) {
    const existing = await stripe.checkout.sessions.retrieve(order.sessionId);
    if (existing.status === "open" && existing.url && existing.mode === "payment"
      && existing.amount_total === PRICE_PENCE && existing.currency === CURRENCY
      && existing.metadata?.order_id === order.id && existing.metadata?.user_id === user.id) {
      return { url: existing.url, orderId: order.id, reused: true };
    }
    if (existing.status === "open") throw new Error("Stored Checkout Session does not match the pending Alano order");
    if (existing.status === "expired") {
      await store.markExpired(order.id, order.sessionId);
      return { status: "expired", orderId: order.id };
    }
    return { status: "pending_verification", orderId: order.id };
  }
  const orderCreatedAt = Date.parse(order.createdAt ?? "");
  if (!Number.isFinite(orderCreatedAt) || now - orderCreatedAt >= IDEMPOTENCY_RETRY_WINDOW_MS) {
    return { status: "pending_reconciliation", orderId: order.id };
  }
  const session = await stripe.checkout.sessions.create(checkoutParameters(order, appBaseUrl), {
    idempotencyKey: `alano-checkout-${order.id}`
  });
  if (!session.url || session.mode !== "payment" || session.amount_total !== PRICE_PENCE
      || session.currency !== CURRENCY || session.metadata?.order_id !== order.id
      || session.metadata?.user_id !== user.id) {
    throw new Error("Stripe returned an unexpected Checkout Session");
  }
  let attached;
  try {
    attached = await store.attachSession(order.id, user.id, session.id);
  } catch (_error) {
    // The same order ID produces the same Stripe idempotency key on retry.
    // The webhook can also attach this session from its signed metadata.
    return { url: session.url, orderId: order.id, reused: false, status: "pending_reconciliation" };
  }
  if (attached === false) throw new Error("Checkout Session no longer matches its pending order");
  return { url: session.url, orderId: order.id, reused: false };
}

export async function requestRefund({ user, orderId, requestId, amount, store, stripe, now = Date.now() }) {
  requireUser(user);
  if (typeof orderId !== "string" || !UUID_PATTERN.test(orderId)) throw new Error("Invalid order_id");
  validateRequestId(requestId);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > PRICE_PENCE) {
    throw new Error("Refund amount must be a positive amount in pence");
  }
  // reserveRefund must lock the order, authorize its owner and atomically check
  // successful plus pending refunds against the paid amount.
  const reservation = await store.reserveRefund({ userId: user.id, orderId, requestId, amount });
  if (reservation.status === "succeeded") return reservation;
  if (reservation.status === "failed" || reservation.status === "canceled") return reservation;
  const refundCreatedAt = Date.parse(reservation.createdAt ?? "");
  if (!reservation.stripeRefundId && (!Number.isFinite(refundCreatedAt)
      || now - refundCreatedAt >= IDEMPOTENCY_RETRY_WINDOW_MS)) {
    return { id: reservation.id, status: "pending_reconciliation" };
  }
  let refund;
  try {
    refund = reservation.stripeRefundId
      ? await stripe.refunds.retrieve(reservation.stripeRefundId)
      : await stripe.refunds.create({
        payment_intent: reservation.paymentIntentId,
        amount: reservation.amount,
        metadata: { alano_refund_id: reservation.id }
      }, { idempotencyKey: `alano-refund-${reservation.id}` });
  } catch (error) {
    // Explicit Stripe 4xx responses (except rate limiting) reject the operation.
    // Keep reservations for network/5xx ambiguity so funds cannot be over-refunded.
    if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 429) {
      await store.failRefund(reservation.id);
    }
    throw error;
  }
  try {
    await store.attachStripeRefund(reservation.id, refund.id);
  } catch (_error) {
    return { id: reservation.id, stripeRefundId: refund.id, status: "pending_reconciliation" };
  }
  return { id: reservation.id, stripeRefundId: refund.id, status: "pending_confirmation" };
}
