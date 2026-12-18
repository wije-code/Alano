import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { supabase } from "../../lib/supabase";
import { HELP_OFFER_WORKFLOW_RELEASED } from "../../lib/flags";
import { Dialog } from "../../lib/Dialog";
import { emitAppEvent, errorMessage, useAppEvent } from "../../lib/events";
import { useAuth, useUserId, getAuthUser } from "../../app/AuthProvider";
import { useSafety } from "../../app/SafetyProvider";
import { FeedHeading } from "../static/StaticSections";
import {
  formatSavedRequestAmount,
  type HelpConversationRow,
  type HelpMessageRow,
  type HelpOfferResponse,
  type HelpOfferRow,
  type HelpRequestRow,
  type SavedHelpRequestRow
} from "./types";

type RequestAction = "edit" | "fulfil" | "close" | "delete";

/** Snapshot taken by renderMyHelpRequests(), as the original rebuilt the list from its variables. */
type MyRequestsView = {
  rows: HelpRequestRow[];
  offers: Map<string, HelpOfferRow[]>;
  offerError: string;
  conversations: HelpConversationRow[];
  mutationPending: boolean;
  conversationPending: boolean;
};

type ConversationView = { rows: HelpConversationRow[]; pending: boolean };
type ChatState = { loading: boolean; empty: boolean; error: string; status: string; canSend: boolean; refreshDisabled: boolean };
type ChatMessagesView = { rows: HelpMessageRow[]; selfId: string | null };

const emptyMyView: MyRequestsView = {
  rows: [], offers: new Map(), offerError: "", conversations: [], mutationPending: false, conversationPending: false
};

/**
 * The "Your requests" panel (your requests, incoming offers, help conversations), the saved
 * community requests block, and the help-request edit and chat dialogs.
 */
/** The "Help requests from the community" section. `browse` is the community swipe feed,
 *  shown in the pink card under the saved requests. */
export function HelpRequestsPanel({ browse }: { browse: ReactNode }) {
  const { ready } = useAuth();
  const userId = useUserId();
  const { openSafetyReport, confirmAndBlockSafetyUser } = useSafety();

  // Saved community requests.
  const savedLoadVersion = useRef(0);
  const savedFeedUserId = useRef<string | null>(null);
  const [savedLoading, setSavedLoading] = useState(true);
  const [savedLoadingText, setSavedLoadingText] = useState("Loading saved requests…");
  const [savedRows, setSavedRows] = useState<SavedHelpRequestRow[]>([]);
  const [savedEmptyHidden, setSavedEmptyHidden] = useState(true);
  const [savedEmptyMessage, setSavedEmptyMessage] = useState("No saved help requests yet. You can be the first to submit one.");
  const [savedErrorHidden, setSavedErrorHidden] = useState(true);
  const [savedErrorMessage, setSavedErrorMessage] = useState("We couldn’t load help requests right now.");

  // Your requests.
  const myLoadVersion = useRef(0);
  const myMutationVersion = useRef(0);
  const myUserId = useRef<string | null>(null);
  const myRows = useRef<HelpRequestRow[]>([]);
  const myMutationPending = useRef(false);
  const editingHelpRequestId = useRef<string | null>(null);
  const pendingOffersByRequest = useRef(new Map<string, HelpOfferRow[]>());
  const helpOfferLoadError = useRef("");
  const [myStatus, setMyStatus] = useState("Sign in to manage your help requests.");
  const [myLoading, setMyLoading] = useState(false);
  const [myErrorHidden, setMyErrorHidden] = useState(true);
  const [myErrorMessage, setMyErrorMessage] = useState("Your requests are unavailable.");
  const [myEmptyHidden, setMyEmptyHidden] = useState(true);
  const [myView, setMyView] = useState<MyRequestsView>(emptyMyView);

  // Help conversations and the chat dialog.
  const conversationRows = useRef<HelpConversationRow[]>([]);
  const conversationUserId = useRef<string | null>(null);
  const conversationLoadVersion = useRef(0);
  const conversationMutationPending = useRef(false);
  const activeConversation = useRef<HelpConversationRow | null>(null);
  const chatRows = useRef<HelpMessageRow[]>([]);
  const chatLoadVersion = useRef(0);
  const chatMutationPending = useRef(false);
  const chatOpenRef = useRef(false);
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const [conversationStatus, setConversationStatus] = useState("Private conversations are not connected yet.");
  const [conversationView, setConversationView] = useState<ConversationView>({ rows: [], pending: false });
  const [chatOpen, setChatOpen] = useState(false);
  const [chat, setChat] = useState<ChatState>({
    loading: false, empty: false, error: "", status: "", canSend: false, refreshDisabled: true
  });
  const [chatMessages, setChatMessages] = useState<ChatMessagesView>({ rows: [], selfId: null });
  const [chatInput, setChatInput] = useState("");

  // Edit dialog.
  const editFormRef = useRef<HTMLFormElement>(null);
  const editNameRef = useRef<HTMLInputElement>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editStatus, setEditStatus] = useState("");
  const [editSaveDisabled, setEditSaveDisabled] = useState(false);
  const [focusEditName, setFocusEditName] = useState(0);

  useEffect(() => {
    if (focusEditName) editNameRef.current?.focus();
  }, [focusEditName]);

  useEffect(() => {
    const messages = chatMessagesRef.current;
    if (messages) messages.scrollTop = messages.scrollHeight;
  }, [chatMessages]);

  const resetEditForm = () => {
    setEditName("");
    setEditDescription("");
    setEditAmount("");
  };

  // ---- Saved community requests ----

  const clearSavedRequestsUI = (message: string, isLoading = false) => {
    savedLoadVersion.current += 1;
    savedFeedUserId.current = null;
    setSavedRows([]);
    setSavedErrorHidden(true);
    setSavedLoading(isLoading);
    setSavedLoadingText(message);
    setSavedEmptyMessage(message);
    setSavedEmptyHidden(isLoading);
  };

  const loadSavedHelpRequests = async () => {
    const loadVersion = ++savedLoadVersion.current;
    setSavedLoading(true);
    setSavedLoadingText("Loading saved requests…");
    setSavedEmptyHidden(true);
    setSavedErrorHidden(true);
    setSavedRows([]);

    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (loadVersion !== savedLoadVersion.current) return;
      if (authError) throw authError;
      if (!user) {
        savedFeedUserId.current = null;
        setSavedLoading(false);
        setSavedEmptyMessage("Sign in to view community requests.");
        setSavedEmptyHidden(false);
        return;
      }
      savedFeedUserId.current = user.id;

      const { data, error } = await supabase
        .from("help_requests")
        .select("title, description, amount_requested, currency, status");

      if (loadVersion !== savedLoadVersion.current || savedFeedUserId.current !== user.id) return;
      if (error) throw error;

      setSavedLoading(false);
      if (!data || data.length === 0) {
        setSavedEmptyMessage("No saved help requests yet. You can be the first to submit one.");
        setSavedEmptyHidden(false);
        return;
      }

      setSavedRows(data as SavedHelpRequestRow[]);
    } catch (error) {
      if (loadVersion !== savedLoadVersion.current) return;
      setSavedLoading(false);
      setSavedErrorMessage("We couldn’t load saved help requests. " + errorMessage(error, "Please try again."));
      setSavedErrorHidden(false);
    }
  };

  // ---- Your requests ----

  const renderMyHelpRequests = () => {
    setMyView({
      rows: myRows.current,
      offers: pendingOffersByRequest.current,
      offerError: helpOfferLoadError.current,
      conversations: conversationRows.current,
      mutationPending: myMutationPending.current,
      conversationPending: conversationMutationPending.current
    });
    setMyEmptyHidden(myRows.current.length > 0 || !myUserId.current);
  };

  const computeCanSend = () => HELP_OFFER_WORKFLOW_RELEASED
    && activeConversation.current?.status === "active"
    && !chatMutationPending.current;

  const setHelpRequestChatState = ({ loading = false, empty = false, error = "", status = "" }: Partial<Omit<ChatState, "canSend" | "refreshDisabled">> = {}) => {
    setChat({ loading, empty, error, status, canSend: computeCanSend(), refreshDisabled: !HELP_OFFER_WORKFLOW_RELEASED });
  };

  const closeChatDialog = () => {
    chatOpenRef.current = false;
    setChatOpen(false);
  };

  const clearHelpConversationData = (message = "Private conversations are not connected yet.") => {
    conversationLoadVersion.current += 1;
    chatLoadVersion.current += 1;
    conversationUserId.current = null;
    conversationRows.current = [];
    pendingOffersByRequest.current = new Map();
    activeConversation.current = null;
    chatRows.current = [];
    setConversationView({ rows: [], pending: conversationMutationPending.current });
    setConversationStatus(message);
    setChatMessages({ rows: [], selfId: conversationUserId.current });
    setHelpRequestChatState({ status: message });
    if (chatOpenRef.current) closeChatDialog();
  };

  const clearMyHelpRequestsUI = (message: string) => {
    myLoadVersion.current += 1;
    myMutationVersion.current += 1;
    myUserId.current = null;
    myRows.current = [];
    pendingOffersByRequest.current = new Map();
    myMutationPending.current = false;
    editingHelpRequestId.current = null;
    clearHelpConversationData(message);
    setMyView(emptyMyView);
    setMyLoading(false);
    setMyErrorHidden(true);
    setMyEmptyHidden(true);
    setMyStatus(message);
    resetEditForm();
    setEditStatus("");
    setEditOpen(false);
  };

  const loadPendingHelpOffers = async (ownerId: string, loadVersion = myLoadVersion.current) => {
    pendingOffersByRequest.current = new Map();
    helpOfferLoadError.current = "";
    if (!HELP_OFFER_WORKFLOW_RELEASED) {
      renderMyHelpRequests();
      return;
    }
    const openRequestIds = myRows.current
      .filter((request) => request.user_id === ownerId && request.status === "open")
      .map((request) => request.id);
    if (!openRequestIds.length) return;
    try {
      const { data, error } = await supabase
        .from("help_request_actions")
        .select("user_id, request_id, action, requester_response, created_at")
        .in("request_id", openRequestIds)
        .eq("action", "offered")
        .is("requester_response", null);
      if (error) throw error;
      if (loadVersion !== myLoadVersion.current || myUserId.current !== ownerId) return;
      ((data || []) as HelpOfferRow[]).forEach((offer) => {
        if (!openRequestIds.includes(offer.request_id) || offer.action !== "offered" || offer.requester_response) return;
        const current = pendingOffersByRequest.current.get(offer.request_id) || [];
        current.push(offer);
        pendingOffersByRequest.current.set(offer.request_id, current);
      });
    } catch (error) {
      if (loadVersion !== myLoadVersion.current || myUserId.current !== ownerId) return;
      helpOfferLoadError.current = errorMessage(error, "Offer access is unavailable.");
    }
  };

  const loadMyHelpRequests = async () => {
    const loadVersion = ++myLoadVersion.current;
    setMyLoading(true);
    setMyErrorHidden(true);
    setMyEmptyHidden(true);
    setMyStatus("Loading your requests…");
    setMyView((view) => ({ ...view, rows: [] }));
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (loadVersion !== myLoadVersion.current) return;
      if (authError) throw authError;
      if (!user) {
        myUserId.current = null;
        setMyLoading(false);
        setMyStatus("Sign in to manage your help requests.");
        return;
      }
      myUserId.current = user.id;
      const { data, error } = await supabase
        .from("help_requests")
        .select("id, user_id, title, description, amount_requested, currency, status, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });
      if (loadVersion !== myLoadVersion.current || myUserId.current !== user.id) return;
      if (error) throw error;
      myRows.current = ((data || []) as HelpRequestRow[]).filter((row) => row.user_id === user.id);
      await loadPendingHelpOffers(user.id, loadVersion);
      setMyLoading(false);
      setMyStatus("Your requests are up to date.");
      renderMyHelpRequests();
    } catch (error) {
      if (loadVersion !== myLoadVersion.current) return;
      myUserId.current = null;
      myRows.current = [];
      renderMyHelpRequests();
      setMyLoading(false);
      setMyStatus("Your requests could not be loaded.");
      setMyErrorMessage(`We couldn’t load your requests. ${errorMessage(error, "Please try again.")}`);
      setMyErrorHidden(false);
    }
  };

  // ---- Help conversations ----

  const renderHelpRequestConversations = () => {
    if (!HELP_OFFER_WORKFLOW_RELEASED) {
      setConversationView({ rows: [], pending: conversationMutationPending.current });
      setConversationStatus("Unreleased: private help conversations are not connected.");
      return;
    }
    setConversationView({ rows: [...conversationRows.current], pending: conversationMutationPending.current });
    setConversationStatus(conversationRows.current.length
      ? "Your private help conversations are listed here."
      : "No private help conversations yet.");
  };

  const loadHelpRequestConversations = async () => {
    const loadVersion = ++conversationLoadVersion.current;
    if (!HELP_OFFER_WORKFLOW_RELEASED) {
      conversationRows.current = [];
      renderHelpRequestConversations();
      return false;
    }
    setConversationStatus("Loading private help conversations…");
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (authError) throw authError;
      if (!user) throw new Error("Sign in to view help conversations.");
      conversationUserId.current = user.id;
      const [asRequester, asHelper] = await Promise.all([
        supabase.from("help_request_conversations")
          .select("id, request_id, requester_id, helper_id, status, created_at")
          .eq("requester_id", user.id).order("created_at", { ascending: false }),
        supabase.from("help_request_conversations")
          .select("id, request_id, requester_id, helper_id, status, created_at")
          .eq("helper_id", user.id).order("created_at", { ascending: false })
      ]);
      if (loadVersion !== conversationLoadVersion.current || conversationUserId.current !== user.id) return false;
      if (asRequester.error) throw asRequester.error;
      if (asHelper.error) throw asHelper.error;
      const byId = new Map(([...(asRequester.data || []), ...(asHelper.data || [])] as HelpConversationRow[])
        .filter((row) => row.requester_id === user.id || row.helper_id === user.id)
        .map((row) => [row.id, row] as const));
      conversationRows.current = Array.from(byId.values());
      renderHelpRequestConversations();
      return true;
    } catch (error) {
      if (loadVersion !== conversationLoadVersion.current) return false;
      conversationRows.current = [];
      renderHelpRequestConversations();
      setConversationStatus(`Help conversations could not be loaded. ${errorMessage(error, "Please try again.")}`);
      return false;
    }
  };

  const renderHelpRequestMessages = () => {
    setChatMessages({ rows: chatRows.current, selfId: conversationUserId.current });
  };

  const loadHelpRequestMessages = async () => {
    const conversation = activeConversation.current;
    if (!HELP_OFFER_WORKFLOW_RELEASED || !conversation || !chatOpenRef.current) return;
    const loadVersion = ++chatLoadVersion.current;
    chatRows.current = [];
    setChatMessages({ rows: [], selfId: conversationUserId.current });
    setHelpRequestChatState({ loading: true, status: "Checking participant access and loading messages…" });
    try {
      const { data, error } = await supabase.from("help_request_messages")
        .select("id, conversation_id, sender_id, body, created_at")
        .eq("conversation_id", conversation.id)
        .order("created_at", { ascending: true }).order("id", { ascending: true });
      if (error) throw error;
      if (loadVersion !== chatLoadVersion.current || activeConversation.current?.id !== conversation.id) return;
      chatRows.current = ((data || []) as HelpMessageRow[]).filter((message) => message.conversation_id === conversation.id
        && (message.sender_id === conversation.requester_id || message.sender_id === conversation.helper_id));
      renderHelpRequestMessages();
      setHelpRequestChatState({
        empty: chatRows.current.length === 0,
        status: conversation.status === "active"
          ? "Messages loaded. Refresh to check for replies."
          : "This conversation is closed. Its message history remains available."
      });
    } catch (error) {
      if (loadVersion !== chatLoadVersion.current || activeConversation.current?.id !== conversation.id) return;
      setHelpRequestChatState({ error: `Messages could not be loaded. ${errorMessage(error, "Please try again.")}` });
    }
  };

  const openHelpRequestConversation = (conversationId: string) => {
    if (!HELP_OFFER_WORKFLOW_RELEASED) return;
    const conversation = conversationRows.current.find((row) => row.id === conversationId);
    if (!conversation || (conversation.requester_id !== conversationUserId.current
      && conversation.helper_id !== conversationUserId.current)) return;
    activeConversation.current = conversation;
    chatRows.current = [];
    setChatMessages({ rows: [], selfId: conversationUserId.current });
    setHelpRequestChatState({ loading: true, status: "Opening private help conversation…" });
    chatOpenRef.current = true;
    setChatOpen(true);
    void loadHelpRequestMessages();
  };

  const onChatDialogClose = () => {
    chatOpenRef.current = false;
    setChatOpen(false);
    chatLoadVersion.current += 1;
    activeConversation.current = null;
    chatRows.current = [];
    setChatMessages({ rows: [], selfId: conversationUserId.current });
  };

  const respondToHelpOffer = async (requestId: string, helperId: string, response: HelpOfferResponse) => {
    if (!HELP_OFFER_WORKFLOW_RELEASED || conversationMutationPending.current) return;
    const ownerId = myUserId.current;
    const request = myRows.current.find((row) => row.id === requestId && row.user_id === ownerId);
    const pending = (pendingOffersByRequest.current.get(requestId) || []).some((row) => row.user_id === helperId);
    if (!ownerId || !request || request.status !== "open" || !pending) return;
    conversationMutationPending.current = true;
    renderMyHelpRequests();
    setConversationStatus(response === "accepted" ? "Accepting offer…" : "Declining offer…");
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (authError) throw authError;
      if (!user || user.id !== ownerId || myUserId.current !== ownerId) throw new Error("Your account changed. Refresh and try again.");
      const { data, error } = await supabase.rpc("respond_to_help_offer", {
        p_request_id: requestId,
        p_helper_id: helperId,
        p_response: response
      });
      if (error) throw error;
      const result = (Array.isArray(data) ? data[0] : data) as { conversation_id?: string } | null | undefined;
      pendingOffersByRequest.current.set(requestId,
        (pendingOffersByRequest.current.get(requestId) || []).filter((row) => row.user_id !== helperId));
      await Promise.all([loadPendingHelpOffers(ownerId), loadHelpRequestConversations()]);
      renderMyHelpRequests();
      if (response === "accepted" && result?.conversation_id) {
        openHelpRequestConversation(result.conversation_id);
        if (!activeConversation.current) {
          const accepted = conversationRows.current.find((row) => row.id === result.conversation_id);
          if (accepted) openHelpRequestConversation(accepted.id);
        }
      }
      setConversationStatus(response === "accepted"
        ? "Offer accepted. The private conversation is available below."
        : "Offer declined.");
    } catch (error) {
      setConversationStatus(`The offer could not be ${response === "accepted" ? "accepted" : "declined"}. ${errorMessage(error, "Refresh and try again.")}`);
      await Promise.all([loadPendingHelpOffers(ownerId), loadHelpRequestConversations()]);
      renderMyHelpRequests();
    } finally {
      conversationMutationPending.current = false;
      renderHelpRequestConversations();
      renderMyHelpRequests();
    }
  };

  const closeHelpConversation = async (conversationId: string) => {
    if (!HELP_OFFER_WORKFLOW_RELEASED || conversationMutationPending.current) return;
    conversationMutationPending.current = true;
    setConversationView((view) => ({ ...view, pending: true }));
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (authError) throw authError;
      if (!user || user.id !== conversationUserId.current) throw new Error("Your account changed. Refresh and try again.");
      const { error } = await supabase.rpc("close_help_request_conversation", {
        p_conversation_id: conversationId
      });
      if (error) throw error;
      await loadHelpRequestConversations();
      if (activeConversation.current?.id === conversationId) {
        const active = conversationRows.current.find((row) => row.id === conversationId) || activeConversation.current;
        activeConversation.current = active;
        // The original mutated the row object in place, so the list shows it closed too.
        active.status = "closed";
        setHelpRequestChatState({ status: "Conversation closed. Message history is still available." });
      }
    } catch (error) {
      setConversationStatus(`Conversation could not be closed. ${errorMessage(error, "Please try again.")}`);
    } finally {
      conversationMutationPending.current = false;
      renderHelpRequestConversations();
    }
  };

  const sendChatMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!HELP_OFFER_WORKFLOW_RELEASED || chatMutationPending.current) return;
    const conversation = activeConversation.current;
    const body = chatInput.trim();
    if (!conversation || conversation.status !== "active") return;
    if (!/\S/u.test(body) || Array.from(body).length > 500) {
      setHelpRequestChatState({ error: "Enter a message of 1 to 500 non-space characters." });
      return;
    }
    chatMutationPending.current = true;
    setHelpRequestChatState({ status: "Sending message…" });
    let sendError = "";
    let sendStatus = "";
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (authError) throw authError;
      if (!user || user.id !== conversationUserId.current
        || (user.id !== conversation.requester_id && user.id !== conversation.helper_id)) {
        throw new Error("This account is not a participant in the conversation.");
      }
      const { error } = await supabase.rpc("send_help_request_message", {
        p_conversation_id: conversation.id,
        p_body: body
      });
      if (error) throw error;
      setChatInput("");
      await loadHelpRequestMessages();
      sendStatus = "Message sent.";
    } catch (error) {
      sendError = `Message could not be sent. ${errorMessage(error, "Please try again.")}`;
    } finally {
      chatMutationPending.current = false;
      setHelpRequestChatState(sendError ? { error: sendError } : { status: sendStatus });
    }
  };

  // ---- Editing and request actions ----

  const beginHelpRequestEdit = (requestId: string) => {
    if (!myUserId.current || myMutationPending.current) return;
    const request = myRows.current.find((row) => row.id === requestId && row.user_id === myUserId.current);
    if (!request) return;
    editingHelpRequestId.current = request.id;
    setEditName(request.title || "");
    setEditDescription(request.description || "");
    setEditAmount(request.amount_requested == null ? "" : String(request.amount_requested));
    setEditStatus(`This request will remain ${request.status}.`);
    setEditSaveDisabled(false);
    setEditOpen(true);
    setFocusEditName((count) => count + 1);
  };

  // Set while this panel emits "help-requests-changed", so its own listener does not load twice.
  const emittingChange = useRef(false);

  const refreshHelpRequestSections = async () => {
    emittingChange.current = true;
    try {
      // Replaces the original's loadSwipeHelpRequests() call.
      emitAppEvent("help-requests-changed", {});
    } finally {
      emittingChange.current = false;
    }
    await Promise.all([loadMyHelpRequests(), loadSavedHelpRequests()]);
  };

  const saveHelpRequestEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (myMutationPending.current || !editingHelpRequestId.current || !editFormRef.current?.reportValidity()) return;
    const request = myRows.current.find((row) => row.id === editingHelpRequestId.current);
    const ownerId = myUserId.current;
    if (!request || !ownerId || request.user_id !== ownerId) return;
    const requestId = request.id;
    const mutationVersion = ++myMutationVersion.current;
    myMutationPending.current = true;
    setEditSaveDisabled(true);
    renderMyHelpRequests();
    setEditStatus("Saving your changes…");
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (authError) throw authError;
      if (!user || user.id !== ownerId || myUserId.current !== ownerId) throw new Error("Your account changed. Reload your requests and try again.");
      const amount = Number(editAmount);
      const title = editName.trim();
      const description = editDescription.trim();
      if (!title || !description || !Number.isFinite(amount) || amount <= 0) {
        throw new Error("Enter a title, description and positive amount before saving.");
      }
      const { data, error } = await supabase
        .from("help_requests")
        .update({
          title,
          description,
          amount_requested: amount
        })
        .eq("id", requestId)
        .eq("user_id", user.id)
        .eq("status", request.status)
        .select("id, user_id, title, description, amount_requested, currency, status, created_at")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("The request was not found or could not be updated under the current policy.");
      const updated = data as HelpRequestRow;
      const { data: { user: currentUser }, error: currentAuthError } = await getAuthUser();
      if (currentAuthError) throw currentAuthError;
      if (mutationVersion !== myMutationVersion.current || !currentUser || currentUser.id !== ownerId || myUserId.current !== ownerId) return;
      if (updated.status !== request.status) throw new Error("The request status changed while you were editing. Reload and review it before saving again.");
      editingHelpRequestId.current = null;
      setEditOpen(false);
      resetEditForm();
      setEditStatus("");
      setMyStatus("Your request was updated.");
      await refreshHelpRequestSections();
    } catch (error) {
      if (mutationVersion === myMutationVersion.current && myUserId.current === ownerId) {
        setEditStatus(`Your request could not be updated. ${errorMessage(error, "Please try again.")}`);
      }
    } finally {
      if (mutationVersion === myMutationVersion.current && myUserId.current === ownerId) {
        myMutationPending.current = false;
        setEditSaveDisabled(false);
        renderMyHelpRequests();
      }
    }
  };

  const cancelHelpRequestEdit = () => {
    editingHelpRequestId.current = null;
    resetEditForm();
    setEditStatus("");
    setEditOpen(false);
  };

  const runRequestAction = async (requestId: string, requestAction: RequestAction) => {
    if (myMutationPending.current) return;
    const request = myRows.current.find((row) => row.id === requestId && row.user_id === myUserId.current);
    if (!request) return;
    if (requestAction === "edit") {
      beginHelpRequestEdit(request.id);
      return;
    }
    if (requestAction === "delete") {
      const confirmed = window.confirm(`Delete “${request.title}” permanently? The request and its associated help_request_actions history will also be permanently deleted. This cannot be undone.`);
      if (!confirmed) return;
    } else if ((requestAction === "close" || requestAction === "fulfil") && request.status !== "open") {
      return;
    }

    const ownerId = myUserId.current;
    const mutationVersion = ++myMutationVersion.current;
    myMutationPending.current = true;
    renderMyHelpRequests();
    const statusVerb = requestAction === "close" ? "closed" : requestAction === "fulfil" ? "marked as fulfilled" : "deleted";
    setMyStatus(requestAction === "close" ? "Closing your request…" : requestAction === "fulfil" ? "Marking your request as fulfilled…" : "Deleting your request…");
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (authError) throw authError;
      if (!user || user.id !== ownerId || myUserId.current !== ownerId) throw new Error("Your account changed. Reload your requests and try again.");
      let result: { data: { id: string } | null; error: unknown };
      if (requestAction === "close" || requestAction === "fulfil") {
        result = await supabase
          .from("help_requests")
          .update({ status: requestAction === "fulfil" ? "fulfilled" : "closed" })
          .eq("id", request.id)
          .eq("user_id", user.id)
          .eq("status", "open")
          .select("id")
          .maybeSingle();
      } else {
        result = await supabase
          .from("help_requests")
          .delete()
          .eq("id", request.id)
          .eq("user_id", user.id)
          .select("id")
          .maybeSingle();
      }
      if (result.error) throw result.error;
      if (!result.data) throw new Error(requestAction === "close" || requestAction === "fulfil"
        ? "The request was not open or could not be updated under the current policy."
        : "The request was not found or could not be deleted under the current policy.");
      const { data: { user: currentUser }, error: currentAuthError } = await getAuthUser();
      if (currentAuthError) throw currentAuthError;
      if (mutationVersion !== myMutationVersion.current || !currentUser || currentUser.id !== ownerId || myUserId.current !== ownerId) return;
      setMyStatus(requestAction === "close" ? "Your request was closed." : requestAction === "fulfil" ? "Your request was marked as fulfilled." : "Your request and its action history were deleted.");
      await refreshHelpRequestSections();
    } catch (error) {
      if (mutationVersion === myMutationVersion.current && myUserId.current === ownerId) {
        setMyStatus(`Your request could not be ${statusVerb}. ${errorMessage(error, "Please try again.")}`);
      }
    } finally {
      if (mutationVersion === myMutationVersion.current && myUserId.current === ownerId) {
        myMutationPending.current = false;
        renderMyHelpRequests();
      }
    }
  };

  // ---- Loading per account, and cross-feature signals ----

  const accountLoaded = useRef(false);
  useEffect(() => {
    if (!ready) return;
    if (accountLoaded.current) {
      // The account changed: clear what belonged to the previous one, as the original's
      // onAuthStateChange handler did, before reloading.
      clearSavedRequestsUI(userId ? "Loading saved requests for your account…" : "Sign in to view community requests.", Boolean(userId));
      clearMyHelpRequestsUI(userId ? "Loading your requests for your account…" : "Sign in to manage your help requests.");
    }
    accountLoaded.current = true;
    void Promise.all([loadSavedHelpRequests(), loadMyHelpRequests(), loadHelpRequestConversations()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the loaders read only refs and setters.
  }, [ready, userId]);

  useAppEvent("help-requests-changed", () => {
    if (emittingChange.current) return;
    void Promise.all([loadSavedHelpRequests(), loadMyHelpRequests(), loadHelpRequestConversations()]);
  });

  useAppEvent("alano-blocked", async ({ blockedUserId }) => {
    const active = activeConversation.current;
    if (active && [active.requester_id, active.helper_id].includes(blockedUserId)) {
      closeChatDialog();
    }
    await loadHelpRequestConversations();
    await Promise.all([loadSavedHelpRequests(), loadMyHelpRequests()]);
  });

  return (
    <section className="feed-section" id="help-requests" aria-labelledby="feed-title">
      <FeedHeading />
      <div className="feed-layout">
      <div className="your-requests-panel" aria-labelledby="your-requests-title">
        <h3 id="your-requests-title">Your requests</h3>
        <p className="help-unreleased" id="help-workflow-release-note">Requester offers and private help conversations are unreleased and not connected. Keep using the current interest-only flow.</p>
        <p id="your-requests-status" className="your-request-status" role="status" aria-live="polite">{myStatus}</p>
        <p id="your-requests-loading" className="saved-feed-loading" role="status" aria-live="polite" hidden={!myLoading}>Loading your requests…</p>
        <div id="your-requests-error" className="feed-empty saved-feed-error" role="alert" hidden={myErrorHidden}>
          <p id="your-requests-error-message">{myErrorMessage}</p>
          <button className="button button-secondary" id="your-requests-retry" type="button" onClick={() => { void loadMyHelpRequests(); }}>Try again</button>
        </div>
        <p id="your-requests-empty" className="feed-empty saved-feed-empty" hidden={myEmptyHidden}>You haven’t submitted any help requests yet.</p>
        <div id="your-requests-list" className="request-grid" aria-live="polite">
          {myView.rows.map((request) => (
            <YourRequestCard key={request.id} request={request} view={myView}
              onAction={(action) => { void runRequestAction(request.id, action); }}
              onRespond={(helperId, response) => { void respondToHelpOffer(request.id, helperId, response); }}
              onReport={(helperId) => openSafetyReport("user", helperId)}
              onBlock={(helperId) => confirmAndBlockSafetyUser(helperId)}
              onBlockError={(message) => setConversationStatus(message)} />
          ))}
        </div>
        <section className="help-conversations" aria-labelledby="help-conversations-title">
          <h3 id="help-conversations-title">Help conversations <span>(unreleased)</span></h3>
          <p id="help-conversations-status" className="your-request-status" role="status" aria-live="polite">{conversationStatus}</p>
          <div id="help-conversation-list" className="help-conversation-list" aria-live="polite">
            {conversationView.rows.map((conversation) => (
              <div className="help-conversation-row" key={conversation.id}>
                <p>{`Private help conversation · ${conversation.status}`}</p>
                <button className="button button-secondary" type="button" data-help-conversation-open={conversation.id}
                  onClick={() => openHelpRequestConversation(conversation.id)}>
                  {conversation.status === "active" ? "Open conversation" : "Read history"}
                </button>
                <button className="button button-secondary" type="button" data-help-conversation-close={conversation.id}
                  hidden={conversation.status !== "active"} disabled={conversationView.pending}
                  onClick={() => { void closeHelpConversation(conversation.id); }}>
                  Close conversation
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="feed-main">
        <section className="saved-requests-card" aria-labelledby="saved-requests-title">
          <h3 className="card-eyebrow" id="saved-requests-title">Saved community requests</h3>
          <p className="saved-feed-loading" id="saved-feed-loading" role="status" aria-live="polite" hidden={!savedLoading}>{savedLoadingText}</p>
          <div className="request-grid" id="saved-request-feed" aria-live="polite">
            {savedRows.map((request, index) => <SavedRequestCard key={index} request={request} />)}
          </div>
          <div className="feed-empty saved-feed-empty" id="saved-feed-empty" hidden={savedEmptyHidden}>
            <p>{savedEmptyMessage}</p>
          </div>
          <div className="feed-empty saved-feed-error" id="saved-feed-error" role="alert" hidden={savedErrorHidden}>
            <p id="saved-feed-error-message">{savedErrorMessage}</p>
            <button className="button button-secondary" id="saved-feed-retry" type="button" onClick={() => { void loadSavedHelpRequests(); }}>Try again</button>
          </div>
        </section>
        <section className="browse-card" aria-labelledby="browse-title">
          {browse}
        </section>
      </div>
      </div>

      <Dialog open={editOpen} onClose={() => setEditOpen(false)} id="help-request-edit-dialog" labelledBy="help-request-edit-title">
        <div className="detail-panel">
          <button className="detail-back" id="help-request-edit-cancel" type="button" onClick={cancelHelpRequestEdit}>Cancel editing</button>
          <p className="detail-label">Your request</p>
          <h2 id="help-request-edit-title">Edit help request</h2>
          <form id="help-request-edit-form" ref={editFormRef} onSubmit={saveHelpRequestEdit}>
            <div className="field">
              <label htmlFor="help-request-edit-name">Request title</label>
              <input id="help-request-edit-name" type="text" maxLength={80} required ref={editNameRef}
                value={editName} onChange={(event) => setEditName(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="help-request-edit-description">What do you need help with?</label>
              <textarea id="help-request-edit-description" maxLength={600} required
                value={editDescription} onChange={(event) => setEditDescription(event.target.value)}></textarea>
            </div>
            <div className="field">
              <label htmlFor="help-request-edit-amount">Amount needed</label>
              <input id="help-request-edit-amount" type="number" min="0.01" max="1000000" step="0.01" required
                value={editAmount} onChange={(event) => setEditAmount(event.target.value)} />
            </div>
            <p id="help-request-edit-status" className="your-request-status" role="status" aria-live="polite">{editStatus}</p>
            <div className="form-actions">
              <button className="button button-primary" id="help-request-edit-save" type="submit" disabled={editSaveDisabled}>Save changes</button>
            </div>
          </form>
        </div>
      </Dialog>

      <Dialog open={chatOpen} onClose={onChatDialogClose} id="help-request-chat" className="detail-dialog companion-chat-dialog" labelledBy="help-request-chat-title">
        <div className="detail-panel">
          <button className="detail-back" id="help-request-chat-back" type="button" onClick={closeChatDialog}><span aria-hidden="true">←</span> Back to help requests</button>
          <p className="detail-label">Unreleased private help conversation</p>
          <h2 id="help-request-chat-title">Help request conversation</h2>
          <p className="help-unreleased">This conversation UI is not released or connected until its database migration has been reviewed, deployed, and verified.</p>
          <p id="help-request-chat-status" role="status" aria-live="polite">{chat.status}</p>
          <p id="help-request-chat-loading" hidden={!chat.loading}>Loading messages…</p>
          <p id="help-request-chat-empty" hidden={!chat.empty}>No messages yet.</p>
          <div className="companion-listing-error" id="help-request-chat-error" role="alert" hidden={!chat.error}><p id="help-request-chat-error-message">{chat.error || "Messages are unavailable."}</p></div>
          <div className="companion-chat-messages" id="help-request-chat-messages" role="log" aria-live="polite" aria-relevant="additions" ref={chatMessagesRef}>
            {chatMessages.rows.map((message) => {
              const isYou = message.sender_id === chatMessages.selfId;
              return (
                <div key={message.id} className={`companion-chat-message${isYou ? " is-you" : ""}`}>
                  <span className="companion-chat-sender">{isYou ? "You" : "Other participant"}</span>
                  <p>{message.body}</p>
                  {!isYou && (
                    <>
                      <button type="button" onClick={() => openSafetyReport("help_request_message", message.id)}>Report message</button>
                      <button type="button" onClick={() => {
                        confirmAndBlockSafetyUser(message.sender_id).catch((error: unknown) => {
                          setChat((state) => ({ ...state, status: errorMessage(error, "This account could not be blocked.") }));
                        });
                      }}>Block member</button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <button className="button button-secondary" id="help-request-chat-refresh" type="button" disabled={chat.refreshDisabled}
            onClick={() => { void loadHelpRequestMessages(); }}>Refresh messages</button>
          <form className="companion-chat-form" id="help-request-chat-form" onSubmit={sendChatMessage}>
            <label htmlFor="help-request-chat-input">Your message</label>
            <textarea id="help-request-chat-input" maxLength={500} placeholder="Write a message…" required disabled={!chat.canSend}
              value={chatInput} onChange={(event) => setChatInput(event.target.value)}></textarea>
            <button className="button button-primary" id="help-request-chat-send" type="submit" disabled={!chat.canSend}>Send</button>
          </form>
        </div>
      </Dialog>
    </section>
  );
}

function SavedRequestCard({ request }: { request: SavedHelpRequestRow }) {
  return (
    <article className="saved-request-card">
      <span className="saved-request-label">Community request</span>
      <h3>{String(request.title || "Untitled request")}</h3>
      <p className="saved-request-description">{String(request.description || "No description provided.")}</p>
      <span className="saved-request-status">{`Status: ${String(request.status || "Unknown")}`}</span>
      <p className="saved-request-amount">{`Amount requested · ${formatSavedRequestAmount(request)}`}</p>
    </article>
  );
}

function YourRequestCard({ request, view, onAction, onRespond, onReport, onBlock, onBlockError }: {
  request: HelpRequestRow;
  view: MyRequestsView;
  onAction: (action: RequestAction) => void;
  onRespond: (helperId: string, response: HelpOfferResponse) => void;
  onReport: (helperId: string) => void;
  onBlock: (helperId: string) => Promise<boolean>;
  onBlockError: (message: string) => void;
}) {
  const pending = view.mutationPending;
  return (
    <article className="saved-request-card">
      <span className="saved-request-label">Your request</span>
      <h3>{String(request.title || "Untitled request")}</h3>
      <p className="saved-request-description">{String(request.description || "No description provided.")}</p>
      <span className="saved-request-status">{`Status: ${String(request.status || "Unknown")}`}</span>
      <p className="saved-request-amount">{`Amount requested · ${formatSavedRequestAmount(request)}`}</p>
      <div className="your-request-actions">
        <button className="button button-secondary" type="button" data-request-id={request.id} data-request-action="edit"
          disabled={pending} onClick={() => onAction("edit")}>Edit</button>
        {request.status === "open" && (
          <>
            <button className="button button-secondary" type="button" data-request-id={request.id} data-request-action="fulfil"
              disabled={pending} onClick={() => onAction("fulfil")}>Mark as fulfilled</button>
            <button className="button button-secondary" type="button" data-request-id={request.id} data-request-action="close"
              disabled={pending} onClick={() => onAction("close")}>Close request</button>
          </>
        )}
        <button className="button button-secondary" type="button" data-request-id={request.id} data-request-action="delete"
          disabled={pending} onClick={() => onAction("delete")}>Delete</button>
      </div>
      <PendingHelpOffers request={request} view={view} onRespond={onRespond} onReport={onReport} onBlock={onBlock} onBlockError={onBlockError} />
    </article>
  );
}

/** renderPendingHelpOffers: the "Incoming offers" panel on one of your requests, or nothing. */
function PendingHelpOffers({ request, view, onRespond, onReport, onBlock, onBlockError }: {
  request: HelpRequestRow;
  view: MyRequestsView;
  onRespond: (helperId: string, response: HelpOfferResponse) => void;
  onReport: (helperId: string) => void;
  onBlock: (helperId: string) => Promise<boolean>;
  onBlockError: (message: string) => void;
}) {
  if (!HELP_OFFER_WORKFLOW_RELEASED) {
    return (
      <section className="help-offer-preview">
        <h4>Incoming offers</h4>
        <p className="help-unreleased">Unreleased: incoming offers and responses are not connected.</p>
      </section>
    );
  }
  if (request.status !== "open") return null;
  if (view.offerError) {
    return (
      <section className="help-offer-preview">
        <h4>Incoming offers</h4>
        <p>Offers could not be loaded. Refresh your requests to try again.</p>
      </section>
    );
  }
  const offers = view.offers.get(request.id) || [];
  const accepted = view.conversations.some((row) => row.request_id === request.id);
  if (!offers.length) return null;
  return (
    <section className="help-offer-preview">
      <h4>Incoming offers</h4>
      {offers.map((offer, index) => (
        <HelpOfferRowView key={`${offer.user_id}-${index}`} offer={offer} request={request} accepted={accepted}
          pending={view.conversationPending} onRespond={onRespond} onReport={onReport} onBlock={onBlock} onBlockError={onBlockError} />
      ))}
    </section>
  );
}

function HelpOfferRowView({ offer, request, accepted, pending, onRespond, onReport, onBlock, onBlockError }: {
  offer: HelpOfferRow;
  request: HelpRequestRow;
  accepted: boolean;
  pending: boolean;
  onRespond: (helperId: string, response: HelpOfferResponse) => void;
  onReport: (helperId: string) => void;
  onBlock: (helperId: string) => Promise<boolean>;
  onBlockError: (message: string) => void;
}) {
  const [blockBusy, setBlockBusy] = useState(false);
  const block = async () => {
    setBlockBusy(true);
    try { await onBlock(offer.user_id); }
    catch (error) { onBlockError(errorMessage(error, "This account could not be blocked.")); }
    finally { setBlockBusy(false); }
  };
  return (
    <div className="help-offer-row">
      <p>A community member offered help.</p>
      <button className="button button-primary" type="button" data-help-offer-response="accepted"
        data-request-id={request.id} data-helper-id={offer.user_id} disabled={accepted || pending}
        onClick={() => onRespond(offer.user_id, "accepted")}>
        {accepted ? "A helper is already accepted" : "Accept"}
      </button>
      <button className="button button-secondary" type="button" data-help-offer-response="declined"
        data-request-id={request.id} data-helper-id={offer.user_id} disabled={pending}
        onClick={() => onRespond(offer.user_id, "declined")}>
        Decline
      </button>
      <button type="button" onClick={() => onReport(offer.user_id)}>Report member</button>
      <button type="button" disabled={blockBusy} onClick={() => { void block(); }}>Block member</button>
    </div>
  );
}
