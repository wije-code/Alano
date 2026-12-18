import Stripe from "npm:stripe@17.7.0";
import {
  applyVerifiedEvent, classifyStripeEvent, requireTestSecret,
  retrievePaymentBalanceTransaction
} from "../_shared/payment-domain.mjs";
import { adminClient, corsHeaders, json, withCors } from "../_shared/http.ts";

type StripeEventAction =
  | { kind: "paid"; orderId: string; userId: string; sessionId: string; paymentIntentId: string; amount: number; currency: string }
  | { kind: "expired" | "failed"; orderId: string; userId: string; sessionId: string }
  | { kind: "refund"; paymentIntentId: string; refundId: string; reservationId: string | null; amount: number; status: string; eventCreated: number }
  | { kind: "ignored"; reason?: string };

Deno.serve(withCors(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const signature = request.headers.get("Stripe-Signature");
  const signingSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!signature || !signingSecret) return json({ error: "Webhook configuration missing" }, 400);
  const stripe = new Stripe(requireTestSecret(Deno.env.get("STRIPE_SECRET_KEY") ?? ""));
  const rawBody = await request.text();
  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      rawBody, signature, signingSecret, undefined, Stripe.createSubtleCryptoProvider()
    );
  } catch (_error) {
    return json({ error: "Invalid Stripe webhook signature or payload" }, 400);
  }
  if (event.livemode !== false) return json({ error: "Live-mode Stripe events are not accepted" }, 400);
  try {
    if (event.type === "refund.created" || event.type === "refund.updated") {
      let latestRefund = await stripe.refunds.retrieve(event.data.object.id);
      if (!latestRefund.payment_intent && latestRefund.charge) {
        const chargeId = typeof latestRefund.charge === "string" ? latestRefund.charge : latestRefund.charge.id;
        const charge = await stripe.charges.retrieve(chargeId);
        latestRefund = { ...latestRefund, payment_intent: charge.payment_intent };
      }
      event = { ...event, data: { ...event.data, object: latestRefund } };
    }
    const admin = adminClient();
    const action = classifyStripeEvent(event);
    const result = await applyVerifiedEvent(event, {
      async applyEventOnce(eventId: string, eventType: string, action: StripeEventAction): Promise<{ duplicate: boolean }> {
        const { data, error } = await admin.rpc("apply_alano_stripe_event", {
          p_event_id: eventId, p_event_type: eventType, p_action: action
        });
        if (error) throw error;
        return { duplicate: data === false };
      }
    });

    if (action.kind === "paid") {
      const { error: pendingError } = await admin.rpc("mark_alano_payment_fee_pending", {
        p_order_id: action.orderId,
        p_payment_intent_id: action.paymentIntentId
      });
      if (pendingError) throw pendingError;

      const fee = await retrievePaymentBalanceTransaction(stripe, action.paymentIntentId);
      if (!fee) {
        // A non-2xx response asks Stripe to retry. The paid order and pending
        // fee status are already durable; duplicate webhook delivery is safe.
        return json({ error: "Stripe processing fee is not available yet" }, 503);
      }
      const { error: feeError } = await admin.rpc("record_alano_payment_fee", {
        p_order_id: action.orderId,
        p_payment_intent_id: action.paymentIntentId,
        p_balance_transaction_id: fee.balanceTransactionId,
        p_balance_amount: fee.balanceAmount,
        p_balance_currency: fee.balanceCurrency,
        p_fee_amount: fee.feeAmount,
        p_net_amount: fee.netAmount,
        p_fee_details: fee.feeDetails
      });
      if (feeError) throw feeError;
    }
    return json({ received: true, duplicate: Boolean(result?.duplicate) });
  } catch (_error) {
    // A non-2xx response lets Stripe retry transient API/database failures.
    return json({ error: "Webhook event processing failed" }, 500);
  }
}));
