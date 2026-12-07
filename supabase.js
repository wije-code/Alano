import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://cxrzfdfaqxpmpvobyvap.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_tnuquW1fWwTm1OIjLcpBzg__Kc8FaUB";

export const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
);
