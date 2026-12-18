import Stripe from "npm:stripe@17.7.0";
import { FeeReconciliationError, reconcilePaymentFee } from "../_shared/fee-reconciliation.mjs";
import { requireTestSecret } from "../_shared/payment-domain.mjs";
import { adminClient, authenticatedUser, corsHeaders, json, parseJson, withCors } from "../_shared/http.ts";

Deno.serve(withCors(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const user = await authenticatedUser(request);
    const body = await parseJson(request);
    if (Object.keys(body).length !== 1 || typeof body.order_id !== "string") {
      return json({ error: "Only order_id is accepted" }, 400);
    }

    const admin = adminClient();
    const stripe = new Stripe(requireTestSecret(Deno.env.get("STRIPE_SECRET_KEY") ?? ""));
    const result = await reconcilePaymentFee({
      user,
      orderId: body.order_id,
      stripe,
      store: {
        async getOwnedOrder(userId: string, orderId: string) {
          const { data, error } = await admin.from("alano_payment_orders")
            .select("id,user_id,amount,currency,status,stripe_fee_status,stripe_payment_intent_id")
            .eq("id", orderId).eq("user_id", userId).maybeSingle();
          if (error) throw error;
          return data;
        },
        async recordFee(args: {
          orderId: string;
          paymentIntentId: string;
          balanceTransactionId: string;
          balanceAmount: number;
          balanceCurrency: string;
          feeAmount: number;
          netAmount: number;
          feeDetails: unknown[];
        }) {
          const { error } = await admin.rpc("record_alano_payment_fee", {
            p_order_id: args.orderId,
            p_payment_intent_id: args.paymentIntentId,
            p_balance_transaction_id: args.balanceTransactionId,
            p_balance_amount: args.balanceAmount,
            p_balance_currency: args.balanceCurrency,
            p_fee_amount: args.feeAmount,
            p_net_amount: args.netAmount,
            p_fee_details: args.feeDetails
          });
          if (error) throw error;
        }
      }
    });
    return json(result, result.status === "pending" ? 202 : 200);
  } catch (error) {
    if (error instanceof FeeReconciliationError) return json({ error: error.message }, error.status);
    if (error instanceof Error && /authentication required/i.test(error.message)) return json({ error: "Authentication required" }, 401);
    if (error instanceof Error && /invalid request body/i.test(error.message)) return json({ error: "Invalid request body" }, 400);
    // Provider and database errors may contain identifiers or request details; do not return or log them.
    return json({ error: "Fee reconciliation could not be completed" }, 500);
  }
}));
