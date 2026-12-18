import Stripe from "npm:stripe@17.7.0";
import { getOrCreateCheckout, requireTestSecret, requireUser, validateRequestId } from "../_shared/payment-domain.mjs";
import { adminClient, authenticatedUser, corsHeaders, errorResponse, json, parseJson, configuredAppOrigins, withCors } from "../_shared/http.ts";
import { selectAppBaseUrl } from "../_shared/app-origins.mjs";

Deno.serve(withCors(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const user = requireUser(await authenticatedUser(request));
    const body = await parseJson(request);
    if (Object.keys(body).some((key) => key !== "request_id")) throw new Error("Only request_id is accepted");
    const requestId = validateRequestId(body.request_id);
    const admin = adminClient();
    const stripe = new Stripe(requireTestSecret(Deno.env.get("STRIPE_SECRET_KEY") ?? ""));
    // Return to whichever allowed app (localhost, GitHub Pages, …) started checkout.
    const appBaseUrl = selectAppBaseUrl(configuredAppOrigins(), request.headers.get("Origin"));
    const checkout = await getOrCreateCheckout({ user, requestId, appBaseUrl, stripe, store: {
      async getOrCreatePendingOrder(userId: string, idempotencyRequestId: string): Promise<{
        id: string; user_id: string; amount: number; currency: string; status: string;
        sessionId: string | null; createdAt: string;
      }> {
        const { data, error } = await admin.rpc("get_or_create_alano_payment_order", {
          p_user_id: userId, p_request_id: idempotencyRequestId
        });
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        if (!row) throw new Error("Could not reserve an Alano order");
        return { id: row.order_id, user_id: row.owner_id, amount: row.price_pence,
          currency: row.payment_currency, status: row.order_status, sessionId: row.checkout_session_id,
          createdAt: row.order_created_at };
      },
      async attachSession(orderId: string, userId: string, sessionId: string): Promise<boolean> {
        const { data, error } = await admin.from("alano_payment_orders")
          .update({ stripe_session_id: sessionId, updated_at: new Date().toISOString() })
          .eq("id", orderId).eq("user_id", userId)
          .or(`stripe_session_id.is.null,stripe_session_id.eq.${sessionId}`).select("id").maybeSingle();
        if (error) throw error;
        return Boolean(data?.id);
      },
      async markExpired(orderId: string, sessionId: string): Promise<void> {
        const { error } = await admin.from("alano_payment_orders")
          .update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", orderId).eq("status", "pending").eq("stripe_session_id", sessionId);
        if (error) throw error;
      }
    } });
    if (checkout.status === "expired") return json({ error: "Checkout expired. Start a new checkout." }, 409);
    if (checkout.status === "pending_verification") return json({ error: "This checkout is awaiting server-side payment confirmation." }, 409);
    if (checkout.status === "pending_reconciliation" && !checkout.url) return json({ error: "Checkout needs reconciliation before it can be retried." }, 409);
    return json({ url: checkout.url, order_id: checkout.orderId, status: checkout.status ?? "ready" });
  } catch (error) {
    return errorResponse(error);
  }
}));
