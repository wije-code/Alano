import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { createSingleFlightByKey } from "../../lib/domain";
import { errorMessage } from "../../lib/events";
import { getVerifiedUser, useUserId } from "../../app/AuthProvider";

type Order = {
  id: string;
  amount: number;
  status: string;
  refunded_amount: number;
  refundable_amount: number;
  processing_fee_status?: "available" | "pending" | string;
  processing_fee_amount?: number;
  processing_fee_currency?: string;
  net_amount?: number;
  net_currency?: string;
};

type CancellationResult = { status: string };

const invokeCheckoutCancellationOnce = createSingleFlightByKey((orderId: string) =>
  supabase.functions.invoke<CancellationResult>("cancel-checkout-session", { body: { order_id: orderId } })
) as (orderId: string) => Promise<{ data: CancellationResult | null; error: unknown }>;

const stripeZeroDecimalCurrencies = new Set([
  "BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF",
  "UGX", "VND", "VUV", "XAF", "XOF", "XPF"
]);

export function formatStripeBalanceAmount(amount: unknown, currency: unknown) {
  const code = String(currency || "").toUpperCase();
  if (!Number.isSafeInteger(amount) || !/^[A-Z]{3}$/.test(code)) return "unavailable";
  const value = amount as number;
  try {
    // Stripe preserves two-decimal API units for these legacy currencies.
    const digits = new Set(["ISK", "TWD", "UGX"]).has(code) ? 2
      : stripeZeroDecimalCurrencies.has(code) ? 0
        : new Intl.NumberFormat("en-GB", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat("en-GB", {
      style: "currency", currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits
    }).format(value / (10 ** digits));
  } catch {
    return `${value} minor units ${code}`;
  }
}

const pounds = (pence: number) => (pence / 100).toFixed(2);

function cancellationMessage(status: string | undefined) {
  if (status === "pending_verification") return "Checkout completed and is awaiting server-side payment confirmation.";
  if (status === "paid") return "Payment confirmed by Alano’s server.";
  if (status === "expired") return "Checkout cancelled. The order is not marked paid.";
  return "Checkout remains pending. Refresh payment history to check its status.";
}

function clearCheckoutReturnParameters() {
  const url = new URL(window.location.href);
  url.searchParams.delete("payment");
  url.searchParams.delete("order_id");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** The £10 Alano service checkout and the signed-in user's payment history. */
export function PaymentSection() {
  const userId = useUserId();
  const [status, setStatus] = useState("");
  const [orders, setOrders] = useState<Order[]>([]);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const version = useRef(0);
  const historyOwner = useRef<string | null>(null);

  const loadHistory = useCallback(async (expectedUserId: string | null = null) => {
    const returnSearch = window.location.search;
    const user = await getVerifiedUser();
    if (!user) {
      historyOwner.current = null;
      setOrders([]);
      return;
    }
    const paymentUserId = expectedUserId || user.id;
    if (paymentUserId !== user.id) return;
    if (historyOwner.current !== paymentUserId) {
      historyOwner.current = paymentUserId;
      setOrders([]);
      setStatus("");
    }
    const loadVersion = ++version.current;
    const params = new URLSearchParams(returnSearch);
    const sessionId = params.get("session_id");
    const returnOrderId = params.get("order_id");
    if (params.get("payment") === "cancelled" && /^[0-9a-f-]{36}$/i.test(returnOrderId || "")) {
      const { data, error } = await invokeCheckoutCancellationOnce(returnOrderId as string);
      if (error) throw error;
      setStatus(cancellationMessage(data?.status));
      clearCheckoutReturnParameters();
    }
    const { data, error } = await supabase.functions.invoke<{ orders?: Order[]; return_status?: string }>("payment-history", {
      method: "GET",
      headers: sessionId ? { "x-checkout-session-id": sessionId } : {}
    });
    if (error) throw error;
    const currentUser = await getVerifiedUser();
    if (loadVersion !== version.current || currentUser?.id !== paymentUserId) return;
    if (sessionId && data?.return_status === "paid") setStatus("Payment confirmed by Alano’s server.");
    else if (params.get("payment") === "success") {
      setStatus("Checkout returned successfully. Payment is awaiting server-side confirmation; refresh shortly.");
    }
    setOrders(data?.orders ?? []);
  }, []);

  const loadSafely = useCallback((expectedUserId: string | null = null) => {
    loadHistory(expectedUserId).catch((error: unknown) => setStatus(errorMessage(error, "Payment history could not be loaded.")));
  }, [loadHistory]);

  useEffect(() => {
    version.current += 1;
    historyOwner.current = userId;
    setOrders([]);
    setStatus("");
    if (userId) loadSafely(userId);
  }, [userId, loadSafely]);

  const startCheckout = async () => {
    setCheckoutBusy(true);
    setStatus("Opening secure Checkout…");
    try {
      const { data, error } = await supabase.functions.invoke<{ url: string }>("create-checkout-session", {
        body: { request_id: crypto.randomUUID() }
      });
      if (error) throw error;
      const checkoutUrl = new URL(data?.url ?? "");
      if (checkoutUrl.protocol !== "https:" || checkoutUrl.hostname !== "checkout.stripe.com") {
        throw new Error("Checkout returned an unexpected destination.");
      }
      window.location.assign(checkoutUrl.href);
    } catch (error) {
      setStatus(errorMessage(error, "Checkout could not be started. Sign in and try again."));
      setCheckoutBusy(false);
    }
  };

  return (
    <section id="alano-payment" className="request-section payment-section" aria-labelledby="alano-payment-title">
      <div className="request-panel payment-offer">
        <div className="payment-copy">
          <p className="eyebrow">Support Alano</p>
          <h2 id="alano-payment-title">Alano service</h2>
          <p>Purchase the Alano service for £10.00. This payment is for a service provided by Alano and is separate from community help requests.</p>
        </div>
        <div className="payment-price">
          <span className="payment-price-label">Price</span>
          <strong className="payment-price-amount">£10.00</strong>
          <button className="button button-primary" id="alano-checkout-button" type="button" disabled={checkoutBusy} onClick={startCheckout}>
            Continue to secure checkout
          </button>
          <p className="payment-status" id="alano-payment-status" role="status" aria-live="polite">{status}</p>
        </div>
      </div>
      <div className="your-requests-panel payment-history-panel">
        <div className="payment-history-heading">
          <h3>Your Alano payments</h3>
          <button className="button button-secondary" id="alano-payment-refresh" type="button" onClick={() => loadSafely()}>Refresh</button>
        </div>
        <div className="payment-history" id="alano-payment-history" aria-live="polite">
        {orders.map((order) => (
          <OrderCard key={order.id} order={order} onStatus={setStatus}
            onReload={(ownerId) => loadHistory(ownerId)} ownerId={historyOwner.current} />
        ))}
        </div>
      </div>
    </section>
  );
}

function OrderCard({ order, ownerId, onStatus, onReload }: {
  order: Order;
  ownerId: string | null;
  onStatus: (message: string) => void;
  onReload: (ownerId: string | null) => Promise<void>;
}) {
  const [cancelBusy, setCancelBusy] = useState(false);
  const [refundBusy, setRefundBusy] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const refundRequestId = useRef(crypto.randomUUID());
  const pendingRefund = Math.max(0, order.amount - order.refunded_amount - order.refundable_amount);
  const refundLabel = `Refund amount in GBP (up to £${pounds(order.refundable_amount)})`;

  const cancel = async () => {
    if (!window.confirm("Cancel this unpaid Checkout? This Checkout Session will no longer be usable.")) return;
    setCancelBusy(true);
    try {
      const { data, error } = await invokeCheckoutCancellationOnce(order.id);
      if (error) throw error;
      onStatus(cancellationMessage(data?.status));
      await onReload(ownerId);
    } catch (error) {
      onStatus(errorMessage(error, "Checkout could not be cancelled."));
      setCancelBusy(false);
    }
  };

  const requestRefund = async (event: FormEvent) => {
    event.preventDefault();
    setRefundBusy(true);
    try {
      const amountPence = Math.round(Number(refundAmount) * 100);
      const { data, error } = await supabase.functions.invoke<{ refund?: { status?: string } }>("request-refund", {
        body: { order_id: order.id, request_id: refundRequestId.current, amount_pence: amountPence }
      });
      if (error) throw error;
      refundRequestId.current = crypto.randomUUID();
      const refundStatus = data?.refund?.status;
      onStatus(refundStatus === "pending_reconciliation"
        ? "Refund status is being reconciled. Refresh shortly before requesting another refund."
        : refundStatus === "failed" || refundStatus === "canceled"
          ? "The previous refund attempt did not complete. You can submit a new request."
          : "Refund requested. It remains pending until Stripe’s verified webhook confirms its status.");
      await onReload(null);
    } catch (error) {
      onStatus(errorMessage(error, "Refund request failed."));
      setRefundBusy(false);
    }
  };

  return (
    <article className="order-card">
      <p>£{pounds(order.amount)} · {order.status} · refunded £{pounds(order.refunded_amount)} · pending refund £{pounds(pendingRefund)}</p>
      {order.status === "paid" && (
        <p className="payment-fee-status">
          {order.processing_fee_status === "available"
            ? `Stripe processing fee: ${formatStripeBalanceAmount(order.processing_fee_amount, order.processing_fee_currency)} · net to Alano: ${formatStripeBalanceAmount(order.net_amount, order.net_currency)}`
            : order.processing_fee_status === "pending"
              ? "Stripe processing fee: Pending confirmation from Stripe."
              : "Stripe processing fee: Unavailable for this payment."}
        </p>
      )}
      {order.status === "pending" && (
        <button type="button" className="button button-secondary" disabled={cancelBusy} onClick={cancel}>Cancel checkout</button>
      )}
      {order.status === "paid" && order.refundable_amount > 0 && (
        <form onSubmit={requestRefund}>
          <label>{refundLabel}</label>
          <input type="number" min="0.01" max={pounds(order.refundable_amount)} step="0.01" required aria-label={refundLabel}
            value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} />
          <button type="submit" disabled={refundBusy}>Request refund</button>
        </form>
      )}
    </article>
  );
}
