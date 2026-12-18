import Stripe from "npm:stripe@17.7.0";
import { cancelCheckout as runCancel, requireTestSecret } from "../_shared/payment-domain.mjs";
import { adminClient, authenticatedUser, corsHeaders, errorResponse, json, parseJson, withCors } from "../_shared/http.ts";

Deno.serve(withCors(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const user = await authenticatedUser(request);
    const body = await parseJson(request);
    if (Object.keys(body).some((key) => key !== "order_id")) throw new Error("Invalid cancellation request");
    const admin = adminClient();
    const stripe = new Stripe(requireTestSecret(Deno.env.get("STRIPE_SECRET_KEY") ?? ""));
    const result = await runCancel({ user, orderId: body.order_id, stripe, store: {
      async getOwnedOrder(userId: string, orderId: string): Promise<{ id: string; status: string; sessionId: string | null } | null> {
        const { data, error } = await admin.from("alano_payment_orders").select("id,status,stripe_session_id")
          .eq("id", orderId).eq("user_id", userId).maybeSingle();
        if (error) throw error;
        return data ? { id: data.id, status: data.status, sessionId: data.stripe_session_id } : null;
      },
      async markExpired(orderId: string, sessionId: string): Promise<void> {
        const { error } = await admin.from("alano_payment_orders").update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", orderId).eq("stripe_session_id", sessionId).eq("status", "pending");
        if (error) throw error;
      }
    } });
    return json(result);
  } catch (error) {
    return errorResponse(error);
  }
}));
