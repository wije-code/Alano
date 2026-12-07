import { CURRENCY, PRICE_PENCE, requireUser, retrievePaymentBalanceTransaction } from "./payment-domain.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class FeeReconciliationError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "FeeReconciliationError";
    this.status = status;
  }
}

export async function reconcilePaymentFee({ user, orderId, store, stripe }) {
  try {
    requireUser(user);
  } catch {
    throw new FeeReconciliationError("Authentication required", 401);
  }
  if (typeof orderId !== "string" || !UUID_PATTERN.test(orderId)) {
    throw new FeeReconciliationError("Invalid order_id", 400);
  }

  const order = await store.getOwnedOrder(user.id, orderId);
  if (!order || order.user_id !== user.id || order.id !== orderId) {
    throw new FeeReconciliationError("Payment not found", 404);
  }
  if (order.status !== "paid") throw new FeeReconciliationError("Payment is not paid", 409);
  if (order.stripe_fee_status !== "pending") {
    throw new FeeReconciliationError("Processing fee is not pending", 409);
  }
  if (order.amount !== PRICE_PENCE || order.currency !== CURRENCY
      || typeof order.stripe_payment_intent_id !== "string" || !order.stripe_payment_intent_id) {
    throw new FeeReconciliationError("Payment order does not match Alano configuration", 409);
  }

  const fee = await retrievePaymentBalanceTransaction(stripe, order.stripe_payment_intent_id, {
    amount: order.amount, currency: order.currency
  });
  if (!fee) return { status: "pending" };

  await store.recordFee({
    orderId: order.id,
    paymentIntentId: order.stripe_payment_intent_id,
    balanceTransactionId: fee.balanceTransactionId,
    balanceAmount: fee.balanceAmount,
    balanceCurrency: fee.balanceCurrency,
    feeAmount: fee.feeAmount,
    netAmount: fee.netAmount,
    feeDetails: fee.feeDetails
  });

  return {
    status: "available",
    processing_fee_amount: fee.feeAmount,
    processing_fee_currency: fee.feeCurrency,
    net_amount: fee.netAmount,
    net_currency: fee.netCurrency
  };
}
