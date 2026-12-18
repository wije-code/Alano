import Stripe from "npm:stripe@17.7.0";
import { requestRefund as runRefund, requireTestSecret, validateRequestId } from "../_shared/payment-domain.mjs";
import { adminClient, authenticatedUser, corsHeaders, errorResponse, json, parseJson, withCors } from "../_shared/http.ts";

type RefundReservationInput = { userId: string; orderId: string; requestId: string; amount: number };
type RefundReservation = {
  id: string;
  paymentIntentId: string;
  amount: number;
  status: "reserved" | "requires_action" | "pending" | "succeeded" | "failed" | "canceled";
  stripeRefundId: string | null;
  requestId: string | null;
  createdAt: string;
};

Deno.serve(withCors(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const user = await authenticatedUser(request);
    const body = await parseJson(request);
    if (Object.keys(body).some((key) => !["order_id", "request_id", "amount_pence"].includes(key))) throw new Error("Invalid refund request");
    if (typeof body.order_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.order_id)) throw new Error("Invalid order_id");
    const requestId = validateRequestId(body.request_id);
    const amount = body.amount_pence;
    const admin = adminClient();
    const stripe = new Stripe(requireTestSecret(Deno.env.get("STRIPE_SECRET_KEY") ?? ""));
    const result = await runRefund({
      user, orderId: body.order_id, requestId, amount, stripe,
      store: {
        async reserveRefund(args: RefundReservationInput): Promise<RefundReservation> {
          const { data, error } = await admin.rpc("reserve_alano_payment_refund", {
            p_user_id: args.userId, p_order_id: args.orderId,
            p_request_id: args.requestId, p_amount: args.amount
          });
          if (error) throw error;
          const row = Array.isArray(data) ? data[0] : data;
          if (!row) throw new Error("Payment not found or not refundable");
          return { id: row.refund_id, paymentIntentId: row.stripe_payment_intent_id,
            amount: row.reserved_amount, status: row.refund_status,
            stripeRefundId: row.stripe_refund_id, requestId: row.refund_request_id,
            createdAt: row.refund_created_at };
        },
        async attachStripeRefund(id: string, stripeRefundId: string): Promise<void> {
          const { error } = await admin.rpc("attach_alano_stripe_refund", {
            p_refund_id: id, p_stripe_refund_id: stripeRefundId
          });
          if (error) throw error;
        },
        async failRefund(id: string): Promise<void> {
          const { error } = await admin.from("alano_payment_refunds")
            .update({ status: "failed", updated_at: new Date().toISOString() })
            .eq("id", id).eq("status", "reserved");
          if (error) throw error;
        }
      }
    });
    return json({ refund: result });
  } catch (error) {
    return errorResponse(error);
  }
}));
