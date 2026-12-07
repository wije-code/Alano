import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { parseJsonObject, paymentErrorStatus } from "./http-validation.mjs";

export const corsHeaders = {
  "Access-Control-Allow-Origin": Deno.env.get("ALANO_APP_ORIGIN") ?? "null",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-checkout-session-id",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Vary": "Origin"
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

export function adminClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Supabase function secrets are not configured");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function authenticatedUser(request: Request) {
  const authorization = request.headers.get("Authorization") ?? "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new Error("Authentication required");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anon) throw new Error("Supabase function secrets are not configured");
  const authClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await authClient.auth.getUser(match[1]);
  if (error || !data.user?.id) throw new Error("Authentication required");
  return data.user;
}

export async function parseJson(request: Request) {
  return await parseJsonObject(request) as Record<string, unknown>;
}

export function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "Request failed";
  const status = paymentErrorStatus(error);
  return json({ error: status === 500 ? "Payment request could not be completed" : message }, status);
}
