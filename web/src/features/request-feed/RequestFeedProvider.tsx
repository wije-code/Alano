import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
  type ReactNode, type RefObject, type TransitionEvent as ReactTransitionEvent
} from "react";
import { supabase } from "../../lib/supabase";
import { HELP_OFFER_WORKFLOW_RELEASED } from "../../lib/flags";
import { errorMessage, useAppEvent } from "../../lib/events";
import { useAuth, useUserId, getAuthUser } from "../../app/AuthProvider";
import { useSafety } from "../../app/SafetyProvider";
import type {
  ActivityEntry, ActivityRequestInfo, CardEntry, CurrentRequestRow, DetailView, FeedRequest, FeedTone,
  HelpRequestActionRow, HelpRequestDetailRow, HelpRequestRow
} from "./types";
import { formatRequestAmount } from "./types";

const swipeThreshold = 92;
const actionColumns = HELP_OFFER_WORKFLOW_RELEASED
  ? "user_id, request_id, action, requester_response, created_at, updated_at"
  : "user_id, request_id, action, created_at, updated_at";

type SwipeDirection = "left" | "right" | null;
type Gesture = {
  key: number;
  element: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  deltaX: number;
  axis: "horizontal" | "vertical" | null;
};

export type RequestFeedState = {
  cards: CardEntry[];
  requestsById: ReadonlyMap<string, FeedRequest>;
  entries: ActivityEntry[];
  activityReady: boolean;
  pendingIds: ReadonlySet<string>;
  feedStatus: { text: string; tone: FeedTone };
  loadingHidden: boolean;
  errorHidden: boolean;
  errorText: string;
  counter: string;
  emptyHidden: boolean;
  emptyMessage: string;
  restoreHidden: boolean;
  manageHidden: boolean;
  drag: Readonly<Record<number, SwipeDirection>>;
  focusRequest: { key: number; n: number } | null;
  detailsButtons: RefObject<Map<number, HTMLButtonElement>>;
  cardElements: RefObject<Map<number, HTMLElement>>;

  detailOpen: boolean;
  detailView: DetailView | null;
  detailStatus: string;
  detailWithdrawHidden: boolean;
  withdrawConfirmHidden: boolean;
  withdrawFocus: { target: "cancel" | "withdraw"; n: number } | null;
  blockDisabled: boolean;

  activityStatus: { message: string; isError: boolean; showRetry: boolean };

  onCardPointerDown: (event: ReactPointerEvent<HTMLElement>, key: number) => void;
  onFeedPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onFeedPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onFeedPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onCardClick: (event: ReactMouseEvent<HTMLElement>, key: number) => void;
  onCardTransitionEnd: (event: ReactTransitionEvent<HTMLElement>, key: number) => void;
  onOffer: (key: number) => void;
  onPass: (key: number) => void;
  onDetails: (key: number, button: HTMLElement) => void;

  onDetailDialogClose: () => void;
  onReturnToFeed: () => void;
  onDetailOffer: () => void;
  onDetailWithdraw: () => void;
  onDetailReport: () => void;
  onDetailBlock: () => void;
  onCancelWithdraw: () => void;
  onConfirmWithdraw: () => void;

  onActivityItemClick: (requestId: string, item: HTMLElement) => void;
  onRestore: () => void;
  onFeedRetry: () => void;
  onActivityRetry: () => void;
};

const RequestFeedContext = createContext<RequestFeedState | null>(null);

export function useRequestFeed(): RequestFeedState {
  const value = useContext(RequestFeedContext);
  if (!value) throw new Error("useRequestFeed must be used inside RequestFeedProvider");
  return value;
}

/** A value the async logic reads through a ref (like the original's module variables) and React renders from state. */
function useMirror<T>(initial: T): [RefObject<T>, T, (next: T) => void] {
  const ref = useRef(initial);
  const [value, setValue] = useState(initial);
  const set = useCallback((next: T) => {
    ref.current = next;
    setValue(next);
  }, []);
  return [ref, value, set];
}

let nextCardKey = 1;
function newCard(request: FeedRequest): CardEntry {
  return { key: nextCardKey++, request, saving: false, removing: false, exit: null };
}

function closestButton(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("button") !== null;
}

/**
 * Shared state for the community swipe feed, its detail dialog and My Activity
 * (ported from index.html ≈4141–4989).
 */
export function RequestFeedProvider({ children }: { children: ReactNode }) {
  const { ready } = useAuth();
  const userId = useUserId();
  const safety = useSafety();

  const [requestsRef, requestsById, setRequests] = useMirror<Map<string, FeedRequest>>(new Map());
  const [cardsRef, cards, setCards] = useMirror<CardEntry[]>([]);
  const [entriesRef, entries, setEntries] = useMirror<ActivityEntry[]>([]);
  const [activityReadyRef, activityReady, setActivityReady] = useMirror(false);
  const [pendingRef, pendingIds, setPendingIds] = useMirror<Set<string>>(new Set());
  const [dragRef, drag, setDrag] = useMirror<Record<number, SwipeDirection>>({});
  const [detailOpenRef, detailOpen, setDetailOpen] = useMirror(false);

  const feedLoadVersion = useRef(0);
  const activityLoadVersion = useRef(0);
  const activityUserId = useRef<string | null>(null);
  const activeGesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(new Set<number>());
  const cardElements = useRef(new Map<number, HTMLElement>());
  const detailsButtons = useRef(new Map<number, HTMLButtonElement>());
  const selectedRequestCard = useRef<number | null>(null);
  const selectedRequestData = useRef<FeedRequest | null>(null);
  const detailTrigger = useRef<HTMLElement | null>(null);
  const restoreDetailFocus = useRef(true);

  const [feedStatus, setFeedStatusState] = useState<{ text: string; tone: FeedTone }>({ text: "", tone: "" });
  const [loadingHidden, setLoadingHidden] = useState(false);
  const [errorHidden, setErrorHidden] = useState(true);
  const [errorText, setErrorText] = useState("We couldn’t load community requests.");
  const [counter, setCounter] = useState("Loading requests…");
  const [emptyHidden, setEmptyHidden] = useState(true);
  const [emptyMessage, setEmptyMessage] = useState("You've seen all the requests for now 💗");
  const [restoreHidden, setRestoreHidden] = useState(false);
  const [manageHidden, setManageHidden] = useState(true);
  const [focusRequest, setFocusRequest] = useState<{ key: number; n: number } | null>(null);

  const [detailView, setDetailView] = useState<DetailView | null>(null);
  const [detailStatus, setDetailStatus] = useState("");
  const [detailWithdrawHidden, setDetailWithdrawHidden] = useState(true);
  const [withdrawConfirmHidden, setWithdrawConfirmHidden] = useState(true);
  const [withdrawFocus, setWithdrawFocus] = useState<{ target: "cancel" | "withdraw"; n: number } | null>(null);
  const [blockDisabled, setBlockDisabled] = useState(false);

  const [activityStatus, setActivityStatusState] = useState({
    message: "Sign in to view your saved activity.", isError: false, showRetry: false
  });

  // ---- small helpers -------------------------------------------------------

  const setFeedStatus = (text: string, tone?: FeedTone) => {
    setFeedStatusState((previous) => ({ text, tone: tone === undefined ? previous.tone : tone }));
  };

  const setPending = (requestId: string, pending: boolean) => {
    const next = new Set(pendingRef.current);
    if (pending) next.add(requestId);
    else next.delete(requestId);
    setPendingIds(next);
  };

  const updateCard = (key: number, change: Partial<CardEntry>) => {
    if (!cardsRef.current.some((card) => card.key === key)) return;
    setCards(cardsRef.current.map((card) => (card.key === key ? { ...card, ...change } : card)));
  };

  const findCard = (key: number | null) =>
    key == null ? undefined : cardsRef.current.find((card) => card.key === key);

  const clearDrag = (key: number) => {
    if (!(key in dragRef.current)) return;
    const next = { ...dragRef.current };
    delete next[key];
    setDrag(next);
  };

  const clearSwipeStyle = (key: number) => {
    const element = cardElements.current.get(key);
    element?.style.removeProperty("--swipe-x");
    element?.style.removeProperty("--swipe-rotate");
    element?.style.removeProperty("--swipe-opacity");
  };

  function requestFromCard(key: number | null): FeedRequest | null {
    const card = findCard(key);
    return card ? requestsRef.current.get(card.request.id) || null : null;
  }

  function getRequestStatus(requestId: string): string {
    return entriesRef.current.find((entry) => entry.id === requestId)?.action || "available";
  }

  function setActivityStatus(message: string, isError = false, showRetry = false) {
    setActivityStatusState({ message, isError, showRetry });
  }

  // ---- feed loading --------------------------------------------------------

  async function loadSwipeHelpRequests() {
    const loadVersion = ++feedLoadVersion.current;
    activityLoadVersion.current += 1;
    activityUserId.current = null;
    setActivityReady(false);
    setEntries([]);
    setActivityStatus("Loading your saved activity…", false, false);
    if (detailOpenRef.current) closeRequestDetails(false);
    selectedRequestCard.current = null;
    selectedRequestData.current = null;
    setCards([]);
    setRequests(new Map());
    setLoadingHidden(false);
    setErrorHidden(true);
    setEmptyHidden(true);
    setCounter("Loading requests…");

    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (loadVersion !== feedLoadVersion.current) return;
      if (authError) throw authError;
      if (!user) {
        setLoadingHidden(true);
        setCounter("0 requests to explore");
        setEmptyMessage("Sign in to browse community requests.");
        setRestoreHidden(true);
        setEmptyHidden(false);
        setActivityStatus("Sign in to view your saved activity.", false, false);
        return;
      }

      const { data, error } = await supabase
        .from("help_requests")
        .select("id, user_id, title, description, amount_requested, currency, status, created_at")
        .neq("user_id", user.id)
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .returns<HelpRequestRow[]>();
      if (loadVersion !== feedLoadVersion.current) return;
      if (error) throw error;

      const otherUsersRequests = (data || []).filter((request) => request.user_id !== user.id);
      const byId = new Map<string, FeedRequest>();
      const nextCards: CardEntry[] = [];
      otherUsersRequests.forEach((row) => {
        const request: FeedRequest = {
          id: row.id,
          userId: row.user_id,
          title: String(row.title || "Untitled request"),
          description: String(row.description || "No description provided."),
          amount: row.amount_requested == null ? null : Number(row.amount_requested),
          currency: String(row.currency || ""),
          status: String(row.status || "Unknown"),
          createdAt: row.created_at,
          isReal: true
        };
        byId.set(request.id, request);
        nextCards.push(newCard(request));
      });
      setRequests(byId);
      setCards(nextCards);

      await loadActivityForUser(user.id);
      if (loadVersion !== feedLoadVersion.current) return;
      setLoadingHidden(true);
      setRestoreHidden(false);
      syncFeedToActivity();
      if (otherUsersRequests.length === 0) {
        setEmptyMessage("There are no community requests from other members to explore yet.");
        setRestoreHidden(true);
        setEmptyHidden(false);
      }
    } catch (error) {
      if (loadVersion !== feedLoadVersion.current) return;
      setLoadingHidden(true);
      setCounter("Requests unavailable");
      setEmptyHidden(true);
      setErrorText("We couldn’t load community requests. " + errorMessage(error, "Please try again."));
      setErrorHidden(false);
      setActivityStatus("Activity depends on the request list, which could not be loaded.", true, true);
    }
  }

  // ---- activity ------------------------------------------------------------

  function clearActivityData(message = "Sign in to view your saved activity.") {
    activityLoadVersion.current += 1;
    activityUserId.current = null;
    setActivityReady(false);
    setEntries([]);
    setActivityStatus(message, false, false);
  }

  async function loadActivityForUser(ownerId: string): Promise<boolean> {
    const loadVersion = ++activityLoadVersion.current;
    activityUserId.current = ownerId;
    setActivityReady(false);
    setEntries([]);
    setActivityStatus("Loading your saved activity…", false, false);

    try {
      const { data, error } = await supabase
        .from("help_request_actions")
        .select(actionColumns)
        .eq("user_id", ownerId)
        .order("updated_at", { ascending: false })
        .returns<HelpRequestActionRow[]>();
      if (loadVersion !== activityLoadVersion.current || activityUserId.current !== ownerId) return false;
      if (error) throw error;

      const validRows = (data || []).filter((row) => row.user_id === ownerId
        && ["offered", "passed", "withdrawn"].includes(row.action));
      const missingRequestIds = [...new Set(validRows
        .filter((row) => !requestsRef.current.has(row.request_id)).map((row) => row.request_id))];
      let requestDetails: HelpRequestDetailRow[] = [];
      if (missingRequestIds.length) {
        const details = await supabase.from("help_requests")
          .select("id, title, amount_requested, currency, status")
          .in("id", missingRequestIds)
          .returns<HelpRequestDetailRow[]>();
        if (!details.error) requestDetails = details.data || [];
        // Not in the original: without this, a slow outdated load could show the
        // previous account's activity after an account switch.
        if (loadVersion !== activityLoadVersion.current || activityUserId.current !== ownerId) return false;
      }
      const detailById = new Map<string, ActivityRequestInfo>(requestDetails.map((request) => [request.id, {
        ...request,
        amount: request.amount_requested == null ? null : Number(request.amount_requested)
      }]));
      setEntries(validRows.map((row) => ({
        id: row.request_id,
        action: row.action,
        requesterResponse: HELP_OFFER_WORKFLOW_RELEASED ? row.requester_response : null,
        updatedAt: Date.parse(row.updated_at || row.created_at || "") || 0,
        request: requestsRef.current.get(row.request_id) || detailById.get(row.request_id)
          || { id: row.request_id, title: "Help request", amount: null, currency: "" }
      })));
      setActivityReady(true);
      setActivityStatus(entriesRef.current.length ? "Your saved activity is up to date." : "No saved activity yet.");
      syncFeedToActivity();
      return true;
    } catch (error) {
      if (loadVersion !== activityLoadVersion.current || activityUserId.current !== ownerId) return false;
      setActivityReady(false);
      setEntries([]);
      setActivityStatus("We couldn’t load your saved activity. " + errorMessage(error, "Please try again."), true, true);
      updateFeedState();
      return false;
    }
  }

  async function refreshActivityForCurrentUser() {
    const requestVersion = activityLoadVersion.current;
    try {
      const { data: { user }, error } = await getAuthUser();
      if (requestVersion !== activityLoadVersion.current) return;
      if (error) throw error;
      if (!user) {
        clearActivityData();
        return;
      }
      if (!requestsRef.current.size) {
        await loadSwipeHelpRequests();
        return;
      }
      await loadActivityForUser(user.id);
    } catch (error) {
      if (requestVersion !== activityLoadVersion.current) return;
      const message = "We couldn’t check your sign-in status. " + errorMessage(error, "Please try again.");
      clearActivityData(message);
      setActivityStatus(message, true, true);
    }
  }

  function recordActivityRow(row: HelpRequestActionRow | null) {
    if (!row || row.user_id !== activityUserId.current || !requestsRef.current.has(row.request_id)) return;
    setEntries([{
      id: row.request_id,
      action: row.action,
      requesterResponse: HELP_OFFER_WORKFLOW_RELEASED ? row.requester_response : null,
      updatedAt: Date.parse(row.updated_at || row.created_at || "") || Date.now(),
      request: requestsRef.current.get(row.request_id) || { id: row.request_id, title: "Help request", amount: null, currency: "" }
    }, ...entriesRef.current.filter((entry) => entry.id !== row.request_id)]);
    setActivityReady(true);
    setActivityStatus("Your saved activity is up to date.");
    updateFeedState();
  }

  // ---- feed state ----------------------------------------------------------

  /** Cards with an offer are removed straight away (no exit animation), as in the original. */
  function syncFeedToActivity() {
    const remaining = cardsRef.current.filter((card) => getRequestStatus(card.request.id) !== "offered");
    if (remaining.length !== cardsRef.current.length) setCards(remaining);
    updateFeedState();
  }

  function updateFeedState() {
    const remaining = cardsRef.current.filter((card) => !card.removing).length;
    const allRequestsHaveOffers = remaining === 0 && requestsRef.current.size > 0
      && entriesRef.current.filter((entry) => entry.action === "offered").length === requestsRef.current.size;
    setCounter(`${remaining} request${remaining === 1 ? "" : "s"} to explore`);
    setEmptyHidden(remaining !== 0);
    setEmptyMessage(allRequestsHaveOffers
      ? "You’ve recorded interest in all available requests 💗"
      : "You've seen all the requests for now 💗");
    setRestoreHidden(allRequestsHaveOffers);
    setManageHidden(!allRequestsHaveOffers);
  }

  const removeCard = (key: number) => {
    if (!cardsRef.current.some((card) => card.key === key)) return;
    setCards(cardsRef.current.filter((card) => card.key !== key));
  };

  function animateRequestCardOut(key: number | null, action: string) {
    if (key == null || !findCard(key)) return;
    clearDrag(key);
    updateCard(key, { exit: action === "offered" ? "exit-right" : "exit-left", removing: true });
    clearSwipeStyle(key);
    updateFeedState();
    // The card's onTransitionEnd (transform) also removes it.
    window.setTimeout(() => removeCard(key), 360);
  }

  // ---- saving actions ------------------------------------------------------

  async function updateOwnHelpAction(ownerId: string, requestId: string, action: string): Promise<HelpRequestActionRow> {
    const readCurrent = async () => {
      const result = await supabase.from("help_request_actions").select(actionColumns)
        .eq("user_id", ownerId).eq("request_id", requestId).maybeSingle<HelpRequestActionRow>();
      if (result.error) throw result.error;
      return result.data;
    };
    const updateCurrent = async (current: HelpRequestActionRow) => {
      if (HELP_OFFER_WORKFLOW_RELEASED && current.requester_response === "accepted") {
        throw new Error("This offer was accepted. Its action can no longer be changed.");
      }
      let update = supabase.from("help_request_actions").update({ action })
        .eq("user_id", ownerId).eq("request_id", requestId).eq("action", current.action);
      if (HELP_OFFER_WORKFLOW_RELEASED) update = update.is("requester_response", null);
      const result = await update.select(actionColumns).maybeSingle<HelpRequestActionRow>();
      if (result.error) throw result.error;
      if (!result.data) throw new Error("The action changed in another session. Refresh and try again.");
      return result.data;
    };

    const current = await readCurrent();
    if (current) return updateCurrent(current);

    const inserted = await supabase.from("help_request_actions")
      .insert({ user_id: ownerId, request_id: requestId, action })
      .select(actionColumns).single<HelpRequestActionRow>();
    if (!inserted.error) return inserted.data;
    if (inserted.error.code !== "23505") throw inserted.error;

    // Another tab inserted the composite-key row after our read. Re-read it
    // through ordinary caller RLS, then update action only. Never use upsert.
    const winner = await readCurrent();
    if (!winner) throw inserted.error;
    return updateCurrent(winner);
  }

  async function handleRequestAction(request: FeedRequest | null, action: "offered" | "passed", card: number | null = null) {
    if (!request || !requestsRef.current.has(request.id)) return;
    if (findCard(card)?.removing) return;
    if (pendingRef.current.has(request.id)) return;

    if (request.status.toLowerCase() !== "open") {
      setFeedStatus(`“${request.title}” is not marked open, so it cannot be acted on.`, "is-pass");
      return;
    }

    if (getRequestStatus(request.id) === "offered") {
      setFeedStatus(action === "offered"
        ? `Your interest in “${request.title}” is already saved.`
        : `Your interest in “${request.title}” is saved. Withdraw it from the request details before passing.`, "is-match");
      return;
    }

    setPending(request.id, true);
    if (card != null) updateCard(card, { saving: true });
    setFeedStatus(action === "offered" ? "Saving your interest…" : "Saving your pass…");

    let actionUserId: string | null = null;
    let actionFeedVersion = feedLoadVersion.current;
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (authError) throw authError;
      if (!user) throw new Error("Sign in to save an action.");
      actionUserId = user.id;
      if (user.id === request.userId) throw new Error("You can’t act on your own request.");
      if (user.id !== activityUserId.current || !activityReadyRef.current) {
        const loaded = await loadActivityForUser(user.id);
        if (!loaded) throw new Error("Your saved activity could not be checked. Please try again.");
        actionFeedVersion = feedLoadVersion.current;
      }

      const { data: currentRequest, error: currentRequestError } = await supabase
        .from("help_requests")
        .select("id, user_id, status")
        .eq("id", request.id)
        .maybeSingle<CurrentRequestRow>();
      if (currentRequestError) {
        throw new Error("The request’s current status could not be verified. Nothing was saved. Please refresh and try again.");
      }
      if (actionUserId !== activityUserId.current || actionFeedVersion !== feedLoadVersion.current) return;
      if (!currentRequest || currentRequest.user_id === user.id || String(currentRequest.status || "").toLowerCase() !== "open") {
        const unavailableMessage = currentRequest
          ? "This request is no longer open. The request feed and your activity have been refreshed."
          : "This request is no longer available. The request feed and your activity have been refreshed.";
        setFeedStatus(unavailableMessage, "is-pass");
        await loadSwipeHelpRequests();
        setFeedStatus(unavailableMessage);
        return;
      }

      const savedAction = await updateOwnHelpAction(user.id, request.id, action);
      if (actionUserId !== activityUserId.current || actionFeedVersion !== feedLoadVersion.current) return;

      recordActivityRow(savedAction);
      if (action === "offered") {
        setFeedStatus(`Your interest in “${request.title}” was saved. This is not a confirmed match; no one is contacted and no money is transferred.`, "is-match");
      } else {
        setFeedStatus(`Your pass on “${request.title}” was saved to your account.`, "is-pass");
      }
      animateRequestCardOut(card, action);
    } catch (error) {
      if (actionUserId && actionUserId !== activityUserId.current) return;
      const message = `Couldn’t confirm that action. ${errorMessage(error, "Check your saved activity before trying again.")}`;
      setFeedStatus(message, "is-pass");
      if (detailOpenRef.current) setDetailStatus(message);
      if (actionUserId && actionUserId === activityUserId.current) await loadActivityForUser(actionUserId);
    } finally {
      setPending(request.id, false);
      if (card != null) updateCard(card, { saving: false });
    }
  }

  async function withdrawPotentialMatch(request: FeedRequest, card: number | null = null) {
    if (getRequestStatus(request.id) !== "offered") return;
    const savedOffer = entriesRef.current.find((entry) => entry.id === request.id);
    if (HELP_OFFER_WORKFLOW_RELEASED && savedOffer?.requesterResponse === "accepted") {
      setFeedStatus("This offer was accepted. Its action cannot be withdrawn.", "is-pass");
      return;
    }
    if (pendingRef.current.has(request.id)) return;
    setPending(request.id, true);
    setFeedStatus("Withdrawing your saved interest…");

    let actionUserId: string | null = null;
    const actionFeedVersion = feedLoadVersion.current;
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (authError) throw authError;
      if (!user) throw new Error("Sign in to withdraw this action.");
      actionUserId = user.id;
      if (user.id !== activityUserId.current) throw new Error("Your account changed. Reload activity and try again.");
      if (user.id === request.userId) throw new Error("You can’t act on your own request.");

      let withdrawUpdate = supabase
        .from("help_request_actions")
        .update({ action: "withdrawn" })
        .eq("user_id", user.id)
        .eq("request_id", request.id)
        .eq("action", "offered");
      if (HELP_OFFER_WORKFLOW_RELEASED) withdrawUpdate = withdrawUpdate.is("requester_response", null);
      const { data: updatedAction, error } = await withdrawUpdate
        .select(actionColumns)
        .maybeSingle<HelpRequestActionRow>();
      if (error) throw error;
      if (!updatedAction) throw new Error("The saved offer was not found or could not be changed by the current policy.");
      if (actionUserId !== activityUserId.current || actionFeedVersion !== feedLoadVersion.current) return;

      recordActivityRow(updatedAction);
      setFeedStatus(`Your interest in “${request.title}” was withdrawn. No one was contacted and no money was transferred.`, "is-withdrawn");

      const given = findCard(card);
      let availableCard: number | null = given && !given.removing ? given.key : null;
      if (availableCard == null) {
        availableCard = cardsRef.current.find((sample) => !sample.removing && sample.request.id === request.id)?.key ?? null;
      }
      if (availableCard == null) {
        const created = newCard(request);
        setCards([...cardsRef.current, created]);
        availableCard = created.key;
      }
      updateFeedState();
      const focusKey = availableCard;
      setFocusRequest((previous) => ({ key: focusKey, n: (previous?.n ?? 0) + 1 }));
    } catch (error) {
      if (actionUserId && actionUserId !== activityUserId.current) return;
      const message = `Couldn’t confirm the withdrawal. ${errorMessage(error, "Check your saved activity before trying again.")}`;
      setFeedStatus(message, "is-withdrawn");
      if (detailOpenRef.current) setDetailStatus(message);
      if (actionUserId && actionUserId === activityUserId.current) await loadActivityForUser(actionUserId);
    } finally {
      setPending(request.id, false);
    }
  }

  // ---- detail dialog -------------------------------------------------------

  function openRequestDetails(request: FeedRequest | null, trigger: HTMLElement | null, card: number | null = null) {
    if (!request) return;
    selectedRequestCard.current = card;
    selectedRequestData.current = request;
    detailTrigger.current = trigger;
    const status = getRequestStatus(request.id);
    const statusText: Record<string, string> = {
      available: "No action has been recorded for this request.",
      offered: "Your interest is saved. This is not a confirmed match; no one is contacted and no money is transferred.",
      passed: "You passed on this request.",
      withdrawn: "Your interest was withdrawn. No one was contacted and no money was transferred."
    };
    setDetailStatus(`${statusText[status]} Request status: ${request.status}.`);
    const ownRequest = request.userId === activityUserId.current;
    setDetailView({
      title: request.title,
      description: request.description,
      amount: formatRequestAmount(request),
      statusNeutral: status !== "offered",
      offerHidden: status === "offered",
      offerDisabled: !activityReadyRef.current || request.status.toLowerCase() !== "open" || pendingRef.current.has(request.id),
      reportHidden: ownRequest,
      blockHidden: ownRequest || !request.userId
    });
    setDetailWithdrawHidden(status !== "offered");
    setWithdrawConfirmHidden(true);
    restoreDetailFocus.current = true;
    setDetailOpen(true);
  }

  function closeRequestDetails(shouldRestoreFocus = true) {
    restoreDetailFocus.current = shouldRestoreFocus;
    if (detailOpenRef.current) setDetailOpen(false);
  }

  function returnToRequestFeed() {
    closeRequestDetails(false);
    window.location.hash = "#request-feed";
  }

  // The original dialog "close" listener. Runs after <Dialog> has closed the native dialog.
  const wasDetailOpen = useRef(false);
  useEffect(() => {
    if (detailOpen) {
      wasDetailOpen.current = true;
      return;
    }
    if (!wasDetailOpen.current) return;
    wasDetailOpen.current = false;
    if (restoreDetailFocus.current && detailTrigger.current?.isConnected) detailTrigger.current.focus();
    selectedRequestCard.current = null;
    selectedRequestData.current = null;
    detailTrigger.current = null;
    restoreDetailFocus.current = true;
  }, [detailOpen]);

  // ---- gestures ------------------------------------------------------------

  function resetGesture(key: number) {
    clearDrag(key);
    clearSwipeStyle(key);
    activeGesture.current = null;
  }

  function finishGesture(event: ReactPointerEvent<HTMLElement>, wasCancelled = false) {
    const gesture = activeGesture.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    activeGesture.current = null;
    if (!wasCancelled && gesture.axis === "horizontal" && Math.abs(gesture.deltaX) >= swipeThreshold) {
      // As in the original, the card keeps its dragged position until the exit animation starts.
      void handleRequestAction(requestFromCard(gesture.key), gesture.deltaX > 0 ? "offered" : "passed", gesture.key);
    } else {
      if (!wasCancelled && gesture.axis === "horizontal" && Math.abs(gesture.deltaX) > 8) {
        suppressClick.current.add(gesture.key);
        window.setTimeout(() => suppressClick.current.delete(gesture.key), 0);
      }
      resetGesture(gesture.key);
    }
  }

  // ---- account changes, cross-feature events, hashchange -------------------

  const latest = useRef({ loadSwipeHelpRequests, clearActivityData, closeRequestDetails, refreshActivityForCurrentUser });
  latest.current = { loadSwipeHelpRequests, clearActivityData, closeRequestDetails, refreshActivityForCurrentUser };

  // Replaces the original onAuthStateChange handling for this area and the initial load.
  useEffect(() => {
    if (!ready) return;
    feedLoadVersion.current += 1;
    latest.current.clearActivityData(userId ? "Loading your saved activity…" : "Sign in to view your saved activity.");
    void latest.current.loadSwipeHelpRequests();
  }, [ready, userId]);

  useAppEvent("help-requests-changed", () => {
    void latest.current.loadSwipeHelpRequests();
  });

  useAppEvent("alano-blocked", ({ blockedUserId }) => {
    if (selectedRequestData.current?.userId === blockedUserId) latest.current.closeRequestDetails(false);
    void latest.current.loadSwipeHelpRequests();
  });

  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash === "#my-activity") void latest.current.refreshActivityForCurrentUser();
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // ---- context value -------------------------------------------------------

  const value: RequestFeedState = {
    cards, requestsById, entries, activityReady, pendingIds, feedStatus,
    loadingHidden, errorHidden, errorText, counter, emptyHidden, emptyMessage, restoreHidden, manageHidden,
    drag, focusRequest, detailsButtons, cardElements,
    detailOpen, detailView, detailStatus, detailWithdrawHidden, withdrawConfirmHidden, withdrawFocus, blockDisabled,
    activityStatus,

    onCardPointerDown(event, key) {
      if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
      if (closestButton(event.target)) return;
      const card = findCard(key);
      const request = requestFromCard(key);
      if (!card || !request || !activityReadyRef.current || request.status.toLowerCase() !== "open" || card.removing
        || pendingRef.current.has(request.id) || getRequestStatus(card.request.id) === "offered") return;

      const element = event.currentTarget;
      activeGesture.current = {
        key, element, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, deltaX: 0, axis: null
      };
      setDrag({ ...dragRef.current, [key]: null });
      try { element.setPointerCapture(event.pointerId); } catch { /* The pointer may already be released. */ }
    },
    onFeedPointerMove(event) {
      const gesture = activeGesture.current;
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const deltaX = event.clientX - gesture.startX;
      const deltaY = event.clientY - gesture.startY;
      if (!gesture.axis && Math.max(Math.abs(deltaX), Math.abs(deltaY)) > 8) {
        gesture.axis = Math.abs(deltaX) > Math.abs(deltaY) ? "horizontal" : "vertical";
        if (gesture.axis === "vertical") {
          resetGesture(gesture.key);
          return;
        }
      }
      if (gesture.axis !== "horizontal") return;

      gesture.deltaX = deltaX;
      const strength = Math.min(1, Math.abs(deltaX) / swipeThreshold);
      gesture.element.style.setProperty("--swipe-x", `${deltaX}px`);
      gesture.element.style.setProperty("--swipe-rotate", `${deltaX * 0.035}deg`);
      gesture.element.style.setProperty("--swipe-opacity", strength.toFixed(2));
      const direction: SwipeDirection = deltaX > 0 ? "right" : deltaX < 0 ? "left" : null;
      if (dragRef.current[gesture.key] !== direction) setDrag({ ...dragRef.current, [gesture.key]: direction });
    },
    onFeedPointerUp(event) { finishGesture(event); },
    onFeedPointerCancel(event) { finishGesture(event, true); },
    onCardClick(event, key) {
      if (closestButton(event.target)) return;
      const card = findCard(key);
      if (card && !card.removing && !suppressClick.current.has(key)) {
        openRequestDetails(requestFromCard(key), detailsButtons.current.get(key) ?? null, key);
      }
    },
    onCardTransitionEnd(event, key) {
      if (event.target === event.currentTarget && event.propertyName === "transform" && findCard(key)?.removing) removeCard(key);
    },
    onOffer(key) { void handleRequestAction(requestFromCard(key), "offered", key); },
    onPass(key) { void handleRequestAction(requestFromCard(key), "passed", key); },
    onDetails(key, button) { openRequestDetails(requestFromCard(key), button, key); },

    onDetailDialogClose() {
      // Escape or a backdrop click: the original closeRequestDetails() with focus restore.
      if (detailOpenRef.current) closeRequestDetails();
    },
    onReturnToFeed: returnToRequestFeed,
    onDetailOffer() {
      const request = selectedRequestData.current;
      const card = selectedRequestCard.current;
      closeRequestDetails(false);
      if (request) void handleRequestAction(request, "offered", card);
    },
    onDetailWithdraw() {
      setWithdrawConfirmHidden(false);
      setDetailWithdrawHidden(true);
      setWithdrawFocus((previous) => ({ target: "cancel", n: (previous?.n ?? 0) + 1 }));
    },
    onDetailReport() {
      if (selectedRequestData.current) safety.openSafetyReport("help_request", selectedRequestData.current.id);
    },
    onDetailBlock() {
      const request = selectedRequestData.current;
      if (!request?.userId) return;
      setBlockDisabled(true);
      void (async () => {
        try {
          const didBlock = await safety.confirmAndBlockSafetyUser(request.userId, "this requester");
          if (didBlock) latest.current.closeRequestDetails(false);
        } catch (error) {
          setDetailStatus(errorMessage(error, "This account could not be blocked."));
        } finally {
          setBlockDisabled(false);
        }
      })();
    },
    onCancelWithdraw() {
      setWithdrawConfirmHidden(true);
      setDetailWithdrawHidden(false);
      setWithdrawFocus((previous) => ({ target: "withdraw", n: (previous?.n ?? 0) + 1 }));
    },
    onConfirmWithdraw() {
      const request = selectedRequestData.current;
      const card = selectedRequestCard.current;
      closeRequestDetails(false);
      if (request) void withdrawPotentialMatch(request, card);
    },

    onActivityItemClick(requestId, item) {
      const request = requestsRef.current.get(requestId);
      if (!request) return;
      const matchingCard = cardsRef.current.find((card) => !card.removing && card.request.id === request.id)?.key ?? null;
      openRequestDetails(request, item, matchingCard);
    },
    onRestore() {
      setFeedStatus("Community requests and your saved activity are reloading.", "");
      void loadSwipeHelpRequests();
    },
    onFeedRetry() { void loadSwipeHelpRequests(); },
    onActivityRetry() { void refreshActivityForCurrentUser(); }
  };

  return <RequestFeedContext.Provider value={value}>{children}</RequestFeedContext.Provider>;
}
