import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/+esm";

// Production remains unconfigured. Local development may use the hosted
// staging client only from this exact localhost origin.
const approvedProductionOrigin = null;

export function selectSupabaseConfig(location, productionOrigin = null) {
  const approvedLocalStagingOrigin = "http://localhost:50585";
  if (location.protocol === "file:") {
    throw new Error("Serve Alano from a localhost HTTP origin to use the local Supabase stack.");
  }

  const hostname = String(location.hostname || "").toLowerCase();
  if (["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    if (location.protocol !== "http:") {
      throw new Error("HTTPS localhost is not configured for local Supabase; use http://localhost or http://127.0.0.1.");
    }
    if (location.origin === approvedLocalStagingOrigin) return "hosted";
    return "local";
  }

  if (productionOrigin && location.protocol === "https:" && location.origin === productionOrigin) return "hosted";
  throw new Error("No Supabase configuration is approved for this origin.");
}

const supabaseConfigTarget = selectSupabaseConfig(window.location, approvedProductionOrigin);
const clientConfig = supabaseConfigTarget === "local"
  ? await import("./supabase.local.js")
  : {
    SUPABASE_URL: "https://shtqqbeqjbtlavacqbjx.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_HgcgEs6cwbW5cwzDBro0bw_TpiVUjSI"
  };

export const supabase = createClient(
  clientConfig.SUPABASE_URL,
  clientConfig.SUPABASE_PUBLISHABLE_KEY
);
