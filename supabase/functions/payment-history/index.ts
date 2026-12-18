import { adminClient, authenticatedUser, corsHeaders, errorResponse, json, withCors } from "../_shared/http.ts";

Deno.serve(withCors(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  try {
    const user = await authenticatedUser(request);
    const admin = adminClient();
    const { data, error } = await admin.from("alano_payment_orders")
      .select("id,amount,currency,status,refunded_amount,created_at,stripe_session_id,stripe_fee_status,stripe_balance_transaction_id,stripe_balance_amount,stripe_balance_currency,stripe_processing_fee_amount,stripe_net_amount,stripe_fee_details")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(30);
    if (error) throw error;
    const orderIds = (data ?? []).map((order) => order.id);
    const refundsResult = orderIds.length
      ? await admin.from("alano_payment_refunds").select("order_id,amount,status,user_id")
        .in("order_id", orderIds).eq("user_id", user.id)
      : { data: [], error: null };
    if (refundsResult.error) throw refundsResult.error;
    const reservedByOrder = new Map<string, number>();
    for (const refund of refundsResult.data ?? []) {
      if (["reserved", "requires_action", "pending", "succeeded"].includes(refund.status)) {
        reservedByOrder.set(refund.order_id, (reservedByOrder.get(refund.order_id) ?? 0) + refund.amount);
      }
    }
    const returnSession = request.headers.get("x-checkout-session-id");
    const orders = (data ?? []).map(({ stripe_session_id, stripe_fee_status,
      stripe_balance_transaction_id, stripe_balance_amount, stripe_balance_currency,
      stripe_processing_fee_amount, stripe_net_amount, stripe_fee_details, ...order }) => ({
      ...order,
      stripe_balance_transaction_id,
      refundable_amount: Math.max(0, order.amount - (reservedByOrder.get(order.id) ?? 0)),
      processing_fee_status: stripe_fee_status ?? (order.status === "paid" ? "unknown" : "not_applicable"),
      processing_fee_amount: stripe_processing_fee_amount,
      processing_fee_currency: stripe_balance_currency,
      net_amount: stripe_net_amount,
      net_currency: stripe_balance_currency,
      fee_details: stripe_fee_details
    }));
    const returnOrder = returnSession ? (data ?? []).find((row) => row.stripe_session_id === returnSession) : null;
    return json({ orders, return_status: returnOrder?.status ?? null });
  } catch (error) {
    return errorResponse(error);
  }
}));
