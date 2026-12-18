import { createClient } from "@supabase/supabase-js";

// Ported from ../supabase.js. The GitHub Pages site (https://wije-code.github.io/Alano/)
// is approved to use the hosted staging project. Local development may use it
// only from the exact localhost origin below.
const approvedProductionOrigin: string | null = "https://wije-code.github.io";
// The original page (../supabase.js) uses http://localhost:50585; this app runs on 3001.
const approvedLocalStagingOrigin = "http://localhost:3001";

export type SupabaseTarget = "local" | "hosted";

export function selectSupabaseConfig(
  location: Pick<Location, "protocol" | "hostname" | "origin">,
  productionOrigin: string | null = null
): SupabaseTarget {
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

const HOSTED = {
  url: "https://shtqqbeqjbtlavacqbjx.supabase.co",
  key: "sb_publishable_HgcgEs6cwbW5cwzDBro0bw_TpiVUjSI"
};

function resolveConfig() {
  const target = selectSupabaseConfig(window.location, approvedProductionOrigin);
  if (target === "hosted") return HOSTED;
  const url = import.meta.env.VITE_SUPABASE_LOCAL_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_LOCAL_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) {
    throw new Error("Local Supabase is not configured. Copy web/.env.example to web/.env.local and fill it in.");
  }
  return { url, key };
}

const config = resolveConfig();
export const supabase = createClient(config.url, config.key);
