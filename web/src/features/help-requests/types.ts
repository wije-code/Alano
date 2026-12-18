// Rows read from Supabase by the help request area.

export type HelpRequestRow = {
  id: string;
  user_id: string;
  title: string | null;
  description: string | null;
  amount_requested: number | string | null;
  currency: string | null;
  status: string | null;
  created_at: string;
};

/** The columns the saved community feed selects. */
export type SavedHelpRequestRow = Pick<HelpRequestRow, "title" | "description" | "amount_requested" | "currency" | "status">;

export type HelpOfferRow = {
  user_id: string;
  request_id: string;
  action: string;
  requester_response: string | null;
  created_at: string;
};

export type HelpConversationRow = {
  id: string;
  request_id: string;
  requester_id: string;
  helper_id: string;
  status: string;
  created_at: string;
};

export type HelpMessageRow = {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  created_at: string;
};

export type HelpOfferResponse = "accepted" | "declined";

export function formatSavedRequestAmount(request: Pick<HelpRequestRow, "amount_requested" | "currency">) {
  const amount = Number(request.amount_requested);
  const currency = String(request.currency || "");
  if (Number.isFinite(amount) && currency) {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
    } catch {
      // Fall back to the raw database values if a currency code is invalid.
    }
  }
  return `${request.amount_requested ?? "Amount unavailable"} ${currency}`.trim();
}
