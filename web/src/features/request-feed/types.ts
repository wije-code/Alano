// Rows fetched by the community request feed and My Activity, and the models built from them.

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

/** A request summary fetched for activity rows whose request is not in the feed. */
export type HelpRequestDetailRow = {
  id: string;
  title: string | null;
  amount_requested: number | string | null;
  currency: string | null;
  status: string | null;
};

export type CurrentRequestRow = { id: string; user_id: string; status: string | null };

export type HelpRequestActionRow = {
  user_id: string;
  request_id: string;
  action: string;
  /** Only selected when HELP_OFFER_WORKFLOW_RELEASED. */
  requester_response?: string | null;
  created_at: string | null;
  updated_at: string | null;
};

/** A feed request, as built by loadSwipeHelpRequests. */
export type FeedRequest = {
  id: string;
  userId: string;
  title: string;
  description: string;
  amount: number | null;
  currency: string;
  status: string;
  createdAt: string;
  isReal: true;
};

/** What an activity item needs to show a request. */
export type ActivityRequestInfo = {
  id: string;
  title: string | null;
  amount: number | null;
  currency: string | null;
};

export type ActivityEntry = {
  id: string;
  action: string;
  requesterResponse: string | null | undefined;
  updatedAt: number;
  request: ActivityRequestInfo;
};

/** One rendered card in the swipe feed. `key` identifies the card element (a withdrawn offer can add a new card). */
export type CardEntry = {
  key: number;
  request: FeedRequest;
  saving: boolean;
  removing: boolean;
  exit: "exit-right" | "exit-left" | null;
};

export type FeedTone = "" | "is-match" | "is-pass" | "is-withdrawn";

export type DetailView = {
  title: string;
  description: string;
  amount: string;
  statusNeutral: boolean;
  offerHidden: boolean;
  offerDisabled: boolean;
  reportHidden: boolean;
  blockHidden: boolean;
};

export function formatRequestAmount(request: { amount: number | null; currency: string | null | undefined }): string {
  if (request.amount == null || !Number.isFinite(request.amount)) return "Amount not specified";
  if (!request.currency) return String(request.amount);
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: request.currency }).format(request.amount);
  } catch {
    return `${request.amount} ${request.currency}`;
  }
}
