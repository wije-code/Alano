import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { Dialog } from "../../lib/Dialog";
import { errorMessage, useAppEvent } from "../../lib/events";
import { getVerifiedUser, useAuth, useUserId } from "../../app/AuthProvider";
import { useSafety } from "../../app/SafetyProvider";
import { ChatMessage, CompanionCard, ConnectionItem } from "./parts";
import {
  EMPTY_LISTING_FORM, VIRTUAL_FORMAT_OPTIONS, companionshipConnectionColumns, companionshipListingColumns,
  companionshipMessageColumns, firstRow, profileFromCompanionshipRow, useRefState,
  type CompanionProfile, type ConnectionDirection, type ConnectionRow, type ListingFormValues, type ListingRow, type MessageRow
} from "./types";

const ACCEPTED_DETAIL_MESSAGE = "This connection is accepted. Two-account browser testing confirmed messaging and persistence; direct third-account access still needs verification.";

type ListState = { loading?: boolean; empty?: boolean; error?: boolean };
type ChatState = { loading?: boolean; empty?: boolean; error?: string; status?: string };

/**
 * #companionship (own listing form, member listings, connection requests), the
 * companion detail dialog and the private companionship chat dialog.
 */
export function CompanionshipSection() {
  const { ready } = useAuth();
  const authUserId = useUserId();
  const { openSafetyReport, confirmAndBlockSafetyUser } = useSafety();

  // ---- Listings and the owner's listing form ----
  const [listingStatus, setListingStatusValue] = useState({ message: "Checking your sign-in…", isError: false });
  const [listState, setListStateValue] = useState({ loading: false, empty: false, error: false });
  const [emptyText, setEmptyText] = useState("No active companionship listings are available yet.");
  const [errorText, setErrorText] = useState("We couldn’t load companionship listings.");
  const [gridProfiles, setGridProfiles] = useState<CompanionProfile[]>([]);
  const [profileById, setProfileById, profileByIdRef] = useRefState<ReadonlyMap<string, CompanionProfile>>(new Map());
  const [form, setForm, formRef] = useRefState<ListingFormValues>(EMPTY_LISTING_FORM);
  const [formHidden, setFormHidden] = useState(true);
  const [saveLabel, setSaveLabel] = useState("Publish listing");
  const [saveDisabled, setSaveDisabled] = useState(false);
  const [deactivateHidden, setDeactivateHidden] = useState(true);
  const [deactivateDisabled, setDeactivateDisabled] = useState(false);
  const loadVersion = useRef(0);
  const mutationVersion = useRef(0);
  const mutationPending = useRef(false);
  const companionshipUserId = useRef<string | null>(null);
  const ownListing = useRef<ListingRow | null>(null);

  // ---- Connection requests ----
  const [connectionsStatus, setConnectionsStatus] = useState("Sign in to view connection requests.");
  const [connectionUserId, setConnectionUserId, connectionUserIdRef] = useRefState<string | null>(null);
  const [connectionRows, setConnectionRows, connectionRowsRef] = useRefState<ConnectionRow[]>([]);
  const [connectionsReady, setConnectionsReady, connectionsReadyRef] = useRefState(false);
  const [busyIds, setBusyIds, busyIdsRef] = useRefState<ReadonlySet<string>>(new Set());
  const pendingListings = useRef(new Set<string>());
  const connectionLoadVersion = useRef(0);

  // ---- Detail dialog ----
  const [detailOpen, setDetailOpen] = useState(false);
  const [selectedProfile, setSelectedProfile, selectedProfileRef] = useRefState<CompanionProfile | null>(null);
  const [connectHidden, setConnectHidden] = useState(false);
  const [connectDisabled, setConnectDisabled] = useState(false);
  const [openChatHidden, setOpenChatHidden] = useState(true);
  const [ownListingSelected, setOwnListingSelected] = useState(false);
  const [blockDisabled, setBlockDisabled] = useState(false);
  const [connectStatus, setConnectStatus] = useState("");

  // ---- Chat dialog ----
  const [chatOpen, setChatOpen] = useState(false);
  const chatOpenRef = useRef(false);
  const [chatTitle, setChatTitle] = useState("");
  const activeChat = useRef<ConnectionRow | null>(null);
  const [chatUserId, setChatUserId, chatUserIdRef] = useRefState<string | null>(null);
  const [chatRows, setChatRows] = useState<MessageRow[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatEmpty, setChatEmpty] = useState(false);
  const [chatError, setChatError] = useState("");
  const [chatStatus, setChatStatus] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [chatInputsDisabled, setChatInputsDisabled] = useState(false);
  const chatLoadVersion = useRef(0);
  const chatSendVersion = useRef(0);
  const chatMutationPending = useRef(false);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const chatMessagesRef = useRef<HTMLDivElement>(null);

  const setListingStatus = (message: string, isError = false) => setListingStatusValue({ message, isError });
  const setListState = ({ loading = false, empty = false, error = false }: ListState = {}) =>
    setListStateValue({ loading, empty, error });
  const setChatState = ({ loading = false, empty = false, error = "", status = "" }: ChatState = {}) => {
    setChatLoading(loading);
    setChatEmpty(empty);
    setChatError(error);
    setChatStatus(status);
  };
  const renderConversation = (rows: MessageRow[]) => {
    setChatRows(rows);
    setChatEmpty(rows.length === 0);
  };
  const resetListingForm = () => setForm(EMPTY_LISTING_FORM);
  const closeChat = () => {
    chatOpenRef.current = false;
    setChatOpen(false);
  };

  // companionshipChatMessages.scrollTop = scrollHeight after every render of the log.
  useLayoutEffect(() => {
    const log = chatMessagesRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [chatRows]);

  function clearCompanionshipListingUI(message: string) {
    loadVersion.current += 1;
    connectionLoadVersion.current += 1;
    mutationVersion.current += 1;
    mutationPending.current = false;
    companionshipUserId.current = null;
    setConnectionUserId(null);
    setConnectionRows([]);
    setConnectionsReady(false);
    chatLoadVersion.current += 1;
    chatSendVersion.current += 1;
    setChatUserId(null);
    setChatRows([]);
    chatMutationPending.current = false;
    setBusyIds(new Set());
    pendingListings.current.clear();
    ownListing.current = null;
    setProfileById(new Map());
    setSelectedProfile(null);
    activeChat.current = null;
    setChatLoading(false);
    setChatEmpty(false);
    setChatError("");
    setChatStatus(message);
    setChatInput("");
    setChatInputsDisabled(false);
    setGridProfiles([]);
    resetListingForm();
    setFormHidden(true);
    setSaveDisabled(false);
    setDeactivateDisabled(false);
    setDeactivateHidden(true);
    setListState();
    setListingStatus(message);
    setConnectionsStatus(message);
    setDetailOpen(false);
    closeChat();
  }

  function renderCompanionshipProfiles(profiles: CompanionProfile[]) {
    setProfileById(new Map(profiles.map((profile) => [profile.id, profile])));
    setGridProfiles(profiles);
  }

  function populateOwnCompanionshipListing(listing: ListingRow | null) {
    if (listing) {
      const formats = new Set(listing.virtual_formats || []);
      setForm({
        ...EMPTY_LISTING_FORM,
        name: listing.display_name || "",
        role: listing.role || "seeking",
        introduction: listing.introduction || "",
        interests: (listing.interests || []).join(", "),
        formats: VIRTUAL_FORMAT_OPTIONS.map(([value]) => value).filter((value) => formats.has(value))
      });
      setSaveLabel(listing.is_active ? "Update listing" : "Update and publish listing");
      setDeactivateHidden(!listing.is_active);
      setListingStatus(listing.is_active
        ? "Your listing is active and visible to signed-in members."
        : "Your listing is inactive. Update and publish it when you’re ready.");
    } else {
      resetListingForm();
      setSaveLabel("Publish listing");
      setDeactivateHidden(true);
      setListingStatus("Create an optional listing only if you want other signed-in members to see these details.");
    }
    setFormHidden(false);
  }

  function getCompanionshipConnectionForListing(listingId: string) {
    const ownerId = connectionUserIdRef.current;
    return connectionRowsRef.current.find((row) => row.listing_id === listingId
      && (row.requester_id === ownerId || row.recipient_id === ownerId)) || null;
  }

  async function loadCompanionshipConnections(statusMessage = "") {
    const version = ++connectionLoadVersion.current;
    setConnectionsReady(false);
    setConnectionRows([]);
    setConnectionsStatus("Loading your connection requests…");
    try {
      const user = await getVerifiedUser();
      if (version !== connectionLoadVersion.current) return;
      if (!user) {
        setConnectionUserId(null);
        setConnectionsStatus("Sign in to view or request companionship connections.");
        return;
      }

      setConnectionUserId(user.id);
      const [sentResult, receivedResult] = await Promise.all([
        supabase.from("companionship_connections").select(companionshipConnectionColumns).eq("requester_id", user.id).order("created_at", { ascending: false }),
        supabase.from("companionship_connections").select(companionshipConnectionColumns).eq("recipient_id", user.id).order("created_at", { ascending: false })
      ]);
      if (version !== connectionLoadVersion.current || connectionUserIdRef.current !== user.id) return;
      if (sentResult.error) throw sentResult.error;
      if (receivedResult.error) throw receivedResult.error;
      const sent = (sentResult.data || []) as ConnectionRow[];
      const received = (receivedResult.data || []) as ConnectionRow[];
      const rowsById = new Map([...sent, ...received].map((row) => [row.id, row]));
      const rows = Array.from(rowsById.values());
      setConnectionRows(rows);
      setConnectionsReady(true);
      const pendingCount = rows.filter((row) => row.status === "pending").length;
      setConnectionsStatus(statusMessage || (pendingCount
        ? `${pendingCount} pending connection request${pendingCount === 1 ? "" : "s"}.`
        : "Your connection requests are up to date."));
    } catch (error) {
      if (version !== connectionLoadVersion.current) return;
      setConnectionUserId(null);
      setConnectionsReady(false);
      setConnectionRows([]);
      setConnectionsStatus(`Connection requests are unavailable. The reviewed connections migration may need to be applied in Supabase. ${errorMessage(error, "Please try again.")}`);
    }
  }

  async function requestCompanionshipConnection(profile: CompanionProfile) {
    if (!profile || !connectionsReadyRef.current || pendingListings.current.has(profile.id)) return;
    if (profile.userId === connectionUserIdRef.current) {
      setConnectStatus("You can’t request a connection to your own listing.");
      return;
    }
    const existing = getCompanionshipConnectionForListing(profile.id);
    if (existing) {
      const existingMessages: Record<string, string> = {
        pending: "Your connection request is already pending.",
        accepted: "This connection has already been accepted.",
        declined: "This request was declined and cannot be reopened.",
        cancelled: "This request was cancelled and cannot be reopened."
      };
      setConnectStatus(existingMessages[existing.status] || "A request already exists for this listing.");
      return;
    }

    const requesterId = connectionUserIdRef.current;
    pendingListings.current.add(profile.id);
    setConnectDisabled(true);
    setConnectStatus("Sending connection request…");
    try {
      const user = await getVerifiedUser();
      if (!user || user.id !== connectionUserIdRef.current) throw new Error("Sign in again before requesting a connection.");
      if (user.id === profile.userId) throw new Error("You can’t request a connection to your own listing.");
      const { data, error } = await supabase.rpc("request_companionship_connection", { p_listing_id: profile.id });
      if (error) throw error;
      const connection = firstRow<ConnectionRow>(data);
      if (!connection?.id || connection.requester_id !== user.id || connection.recipient_id !== profile.userId || connection.listing_id !== profile.id) {
        throw new Error("Alano could not confirm the saved connection request. Refresh and check its status.");
      }
      if (user.id !== connectionUserIdRef.current) return;
      setConnectStatus(connection.status === "accepted"
        ? ACCEPTED_DETAIL_MESSAGE
        : "Connection request sent. The listing owner can accept or decline it. No conversation has been started.");
      await loadCompanionshipConnections("Your connection request was saved.");
      const refreshed = getCompanionshipConnectionForListing(profile.id);
      if (refreshed) {
        setConnectHidden(true);
        setOpenChatHidden(refreshed.status !== "accepted");
      }
      if (refreshed?.status === "accepted") setConnectStatus(ACCEPTED_DETAIL_MESSAGE);
    } catch (error) {
      if (requesterId !== connectionUserIdRef.current) return;
      setConnectStatus(`Couldn’t send the connection request. ${errorMessage(error, "Please try again.")}`);
    } finally {
      pendingListings.current.delete(profile.id);
      if (selectedProfileRef.current?.id === profile.id) setConnectDisabled(!connectionsReadyRef.current);
    }
  }

  async function transitionCompanionshipConnection(connectionId: string, nextStatus: string) {
    if (!connectionUserIdRef.current || busyIdsRef.current.has(connectionId)) return;
    const current = connectionRowsRef.current.find((row) => row.id === connectionId);
    if (!current || current.status !== "pending") return;
    const actorId = connectionUserIdRef.current;
    setBusyIds(new Set([...busyIdsRef.current, connectionId]));
    setConnectionsStatus(nextStatus === "cancelled" ? "Cancelling the request…" : "Updating the request…");
    try {
      const user = await getVerifiedUser();
      if (!user || user.id !== actorId || actorId !== connectionUserIdRef.current) throw new Error("Your account changed. Reload connection requests and try again.");
      const { data, error } = await supabase.rpc("transition_companionship_connection", {
        p_connection_id: connectionId,
        p_next_status: nextStatus
      });
      if (error) throw error;
      const updated = firstRow<ConnectionRow>(data);
      if (!updated?.id || updated.id !== connectionId || updated.status !== nextStatus) {
        throw new Error("Alano could not confirm the updated connection status. Refresh and check it again.");
      }
      if (actorId !== connectionUserIdRef.current) return;
      await loadCompanionshipConnections(`Connection request ${nextStatus}.`);
    } catch (error) {
      if (actorId === connectionUserIdRef.current) {
        setConnectionsStatus(`Couldn’t update the connection request. ${errorMessage(error, "Please try again.")}`);
      }
    } finally {
      const remaining = new Set(busyIdsRef.current);
      remaining.delete(connectionId);
      setBusyIds(remaining);
    }
  }

  async function loadCompanionshipListings(successMessage = "") {
    const version = ++loadVersion.current;
    setListState({ loading: true });
    setGridProfiles([]);
    setListingStatus("Checking your sign-in and loading listings…");

    try {
      const user = await getVerifiedUser();
      if (version !== loadVersion.current) return;
      if (!user) {
        companionshipUserId.current = null;
        ownListing.current = null;
        resetListingForm();
        setFormHidden(true);
        setDeactivateHidden(true);
        setListState({ empty: true });
        setEmptyText("Sign in to browse member listings or create your own optional listing.");
        setListingStatus("Sign in to manage a companionship listing.");
        return;
      }

      if (companionshipUserId.current && companionshipUserId.current !== user.id) {
        setProfileById(new Map());
        chatLoadVersion.current += 1;
        chatSendVersion.current += 1;
        setChatUserId(null);
        setChatRows([]);
        activeChat.current = null;
        closeChat();
        resetListingForm();
        ownListing.current = null;
      }
      companionshipUserId.current = user.id;

      const { data, error } = await supabase
        .from("companionship_listings")
        .select(companionshipListingColumns)
        .order("created_at", { ascending: false });
      if (version !== loadVersion.current || companionshipUserId.current !== user.id) return;
      if (error) throw error;

      const rows = (Array.isArray(data) ? data : []) as ListingRow[];
      ownListing.current = rows.find((row) => row.user_id === user.id) || null;
      const discoverableProfiles = rows
        .filter((row) => row.user_id !== user.id && row.is_active === true)
        .map(profileFromCompanionshipRow);
      renderCompanionshipProfiles(discoverableProfiles);
      populateOwnCompanionshipListing(ownListing.current);
      setListState({ empty: discoverableProfiles.length === 0 });
      setEmptyText("No active companionship listings from other members are available yet.");
      if (successMessage) setListingStatus(successMessage);
    } catch (error) {
      if (version !== loadVersion.current) return;
      companionshipUserId.current = null;
      ownListing.current = null;
      setProfileById(new Map());
      setGridProfiles([]);
      setFormHidden(true);
      setListState({ error: true });
      setErrorText(`We couldn’t load companionship listings. ${errorMessage(error, "Please try again.")} If this is the first setup, review and apply the companionship listings migration in Supabase.`);
      setListingStatus("Listing data is unavailable until the database setup is ready.", true);
    }
  }

  const submitListing = async (event: FormEvent) => {
    event.preventDefault();
    if (mutationPending.current) return;
    if (!companionshipUserId.current) {
      setListingStatus("Sign in again before saving your listing.", true);
      return;
    }

    const values = formRef.current;
    const selectedFormats = VIRTUAL_FORMAT_OPTIONS.map(([value]) => value).filter((value) => values.formats.includes(value));
    const interests = values.interests.split(",")
      .map((interest) => interest.trim())
      .filter(Boolean);
    if (!selectedFormats.length || !interests.length) {
      setListingStatus("Choose at least one virtual format and enter at least one interest.", true);
      return;
    }
    if (interests.length > 8) {
      setListingStatus("Please list no more than 8 interests.", true);
      return;
    }

    const listingOwnerId = companionshipUserId.current;
    const version = ++mutationVersion.current;
    mutationPending.current = true;
    setSaveDisabled(true);
    setDeactivateDisabled(true);
    setListingStatus("Saving your opted-in listing…");
    try {
      const user = await getVerifiedUser();
      if (!user || user.id !== companionshipUserId.current) throw new Error("Your account changed. Reload the listings and try again.");

      const latest = formRef.current;
      const listingValues = {
        display_name: latest.name.trim(),
        role: latest.role,
        introduction: latest.introduction.trim(),
        interests,
        virtual_formats: selectedFormats,
        is_active: true
      };
      const existing = ownListing.current;
      const result = existing
        ? await supabase
          .from("companionship_listings")
          .update(listingValues)
          .eq("id", existing.id)
          .eq("user_id", user.id)
          .select(companionshipListingColumns)
          .maybeSingle<ListingRow>()
        : await supabase
          .from("companionship_listings")
          .insert({ ...listingValues, user_id: user.id })
          .select(companionshipListingColumns)
          .single<ListingRow>();
      if (result.error) throw result.error;
      if (!result.data) throw new Error("No listing was returned after saving. Reload and check your listing before trying again.");
      if (user.id !== companionshipUserId.current) return;
      ownListing.current = result.data;
      await loadCompanionshipListings("Your listing was saved and is active for signed-in members.");
    } catch (error) {
      if (listingOwnerId !== companionshipUserId.current) return;
      setListingStatus(`Your listing could not be saved. ${errorMessage(error, "Please try again.")}`, true);
    } finally {
      if (version === mutationVersion.current && listingOwnerId === companionshipUserId.current) {
        mutationPending.current = false;
        setSaveDisabled(false);
        setDeactivateDisabled(!ownListing.current?.is_active);
      }
    }
  };

  const deactivateListing = async () => {
    const existing = ownListing.current;
    if (mutationPending.current || !existing?.is_active || !companionshipUserId.current) return;
    if (!window.confirm("Deactivate your companionship listing? It will no longer appear in discovery.")) return;
    const listingOwnerId = companionshipUserId.current;
    const version = ++mutationVersion.current;
    mutationPending.current = true;
    setDeactivateDisabled(true);
    setSaveDisabled(true);
    setListingStatus("Deactivating your listing…");
    try {
      const user = await getVerifiedUser();
      if (!user || user.id !== companionshipUserId.current) throw new Error("Your account changed. Reload the listings and try again.");
      const { data, error } = await supabase
        .from("companionship_listings")
        .update({ is_active: false })
        .eq("id", existing.id)
        .eq("user_id", user.id)
        .select(companionshipListingColumns)
        .maybeSingle<ListingRow>();
      if (error) throw error;
      if (!data) throw new Error("Your listing was not updated. Check the database policy and try again.");
      if (user.id !== companionshipUserId.current) return;
      ownListing.current = data;
      await loadCompanionshipListings("Your listing is deactivated and no longer appears in discovery.");
    } catch (error) {
      if (listingOwnerId !== companionshipUserId.current) return;
      setListingStatus(`Your listing could not be deactivated. ${errorMessage(error, "Please try again.")}`, true);
    } finally {
      if (version === mutationVersion.current && listingOwnerId === companionshipUserId.current) {
        mutationPending.current = false;
        setSaveDisabled(false);
        setDeactivateDisabled(!ownListing.current?.is_active);
      }
    }
  };

  async function loadCompanionshipMessages() {
    const connection = activeChat.current;
    if (!connection || !chatOpenRef.current || connection.status !== "accepted") return;
    const version = ++chatLoadVersion.current;
    const connectionId = connection.id;
    setChatRows([]);
    setChatState({ loading: true, status: "Checking your access and loading messages…" });

    try {
      const user = await getVerifiedUser();
      if (!user) throw new Error("Sign in to open this conversation.");
      const isParticipant = connection.requester_id === user.id || connection.recipient_id === user.id;
      const currentConnection = connectionRowsRef.current.find((row) => row.id === connectionId);
      if (!isParticipant || currentConnection?.status !== "accepted" || connectionUserIdRef.current !== user.id) {
        throw new Error("This conversation is unavailable for the current account.");
      }
      setChatUserId(user.id);

      const query = supabase
        .from("companionship_messages")
        .select(companionshipMessageColumns)
        .eq("connection_id", connectionId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
      const pageSize = 100;
      const messages: MessageRow[] = [];
      for (let start = 0; ; start += pageSize) {
        const { data, error } = await query.range(start, start + pageSize - 1);
        if (error) throw error;
        if (version !== chatLoadVersion.current
          || activeChat.current?.id !== connectionId
          || chatUserIdRef.current !== user.id
          || connectionUserIdRef.current !== user.id) return;
        const page = (data || []) as MessageRow[];
        messages.push(...page);
        if (page.length < pageSize) break;
      }
      const rows = messages.filter((row) => row.connection_id === connectionId
        && (row.sender_id === connection.requester_id || row.sender_id === connection.recipient_id));
      renderConversation(rows);
      setChatState({ empty: rows.length === 0, status: "Messages loaded in chronological order. Refresh to check for new replies." });
    } catch (error) {
      if (version !== chatLoadVersion.current || activeChat.current?.id !== connectionId) return;
      renderConversation([]);
      setChatState({
        error: `Messages could not be loaded. Check your network connection and access to this accepted connection. ${errorMessage(error, "Please try again.")}`
      });
    }
  }

  function openCompanionshipConversation(connection: ConnectionRow, listingName = "Alano member") {
    if (!connection || connection.status !== "accepted" || !connectionsReadyRef.current) return;
    const currentConnection = connectionRowsRef.current.find((row) => row.id === connection.id);
    if (!currentConnection || currentConnection.status !== "accepted"
      || (currentConnection.requester_id !== connectionUserIdRef.current
        && currentConnection.recipient_id !== connectionUserIdRef.current)) return;
    chatLoadVersion.current += 1;
    activeChat.current = currentConnection;
    setChatUserId(connectionUserIdRef.current);
    setChatRows([]);
    setChatTitle(listingName);
    setChatState({ loading: true, status: "Opening the accepted connection…" });
    setDetailOpen(false);
    chatOpenRef.current = true;
    setChatOpen(true);
    void loadCompanionshipMessages();
  }

  const openListingDetail = (profileId: string) => {
    const profile = profileByIdRef.current.get(profileId);
    if (!profile) return;

    setSelectedProfile(profile);
    const connection = getCompanionshipConnectionForListing(profile.id);
    const alreadyAccepted = connection?.status === "accepted";
    setConnectHidden(Boolean(connection));
    setConnectDisabled(!connectionsReadyRef.current || pendingListings.current.has(profile.id));
    setOwnListingSelected(profile.userId === connectionUserIdRef.current);
    setOpenChatHidden(!alreadyAccepted);
    const statusByConnection: Record<string, string> = {
      pending: "Connection request is pending. No conversation has been started.",
      accepted: "Connection accepted. Two-account browser testing confirmed messaging and persistence; direct third-account access still needs verification.",
      declined: "This connection request was declined.",
      cancelled: "This connection request was cancelled."
    };
    setConnectStatus(connection
      ? (statusByConnection[connection.status] || "A connection request already exists.")
      : connectionsReadyRef.current ? "" : "Connection requests are loading or unavailable.");
    setDetailOpen(true);
  };

  const blockSelectedMember = async () => {
    const profile = selectedProfileRef.current;
    if (!profile) return;
    setBlockDisabled(true);
    try {
      const didBlock = await confirmAndBlockSafetyUser(profile.userId, profile.name);
      if (didBlock) setDetailOpen(false);
    } catch (error) {
      setConnectStatus(errorMessage(error, "This account could not be blocked."));
    } finally {
      setBlockDisabled(false);
    }
  };

  const openSelectedConversation = () => {
    const profile = selectedProfileRef.current;
    if (!profile) return;
    const connection = getCompanionshipConnectionForListing(profile.id);
    if (connection?.status === "accepted") openCompanionshipConversation(connection, profile.name);
  };

  const sendChatMessage = async (event: FormEvent) => {
    event.preventDefault();
    const text = chatInput.trim();
    const connection = activeChat.current;
    if (!connection || connection.status !== "accepted" || chatMutationPending.current) return;
    if (!/\S/u.test(text)) {
      setChatState({ error: "Write a message before sending." });
      chatInputRef.current?.focus();
      return;
    }
    if (Array.from(text).length > 500) {
      setChatState({ error: "Messages must be 500 characters or fewer." });
      chatInputRef.current?.focus();
      return;
    }
    const connectionId = connection.id;
    const authorId = chatUserIdRef.current;
    const loadVersionAtSend = chatLoadVersion.current;
    const sendVersion = ++chatSendVersion.current;
    chatMutationPending.current = true;
    setChatInputsDisabled(true);
    setChatState({ status: "Sending message…" });
    try {
      const user = await getVerifiedUser();
      if (!user || user.id !== authorId || user.id !== connectionUserIdRef.current) {
        throw new Error("Your account changed. Reopen the conversation and try again.");
      }
      const currentConnection = connectionRowsRef.current.find((row) => row.id === connectionId);
      if (!currentConnection || currentConnection.status !== "accepted"
        || (currentConnection.requester_id !== user.id && currentConnection.recipient_id !== user.id)) {
        throw new Error("Only participants in an accepted connection can send messages.");
      }
      const { data, error } = await supabase
        .from("companionship_messages")
        .insert({ connection_id: connectionId, sender_id: user.id, body: text })
        .select(companionshipMessageColumns)
        .single<MessageRow>();
      if (error) throw error;
      if (loadVersionAtSend !== chatLoadVersion.current
        || activeChat.current?.id !== connectionId
        || chatUserIdRef.current !== user.id
        || connectionUserIdRef.current !== user.id) return;
      if (!data || data.connection_id !== connectionId || data.sender_id !== user.id) {
        throw new Error("Alano could not confirm the saved message. Refresh the conversation before retrying.");
      }
      setChatInput("");
      await loadCompanionshipMessages();
      chatInputRef.current?.focus();
    } catch (error) {
      if (loadVersionAtSend !== chatLoadVersion.current
        || activeChat.current?.id !== connectionId
        || chatUserIdRef.current !== authorId) return;
      setChatState({ error: `Message could not be sent. ${errorMessage(error, "Please try again.")}` });
    } finally {
      if (sendVersion === chatSendVersion.current) chatMutationPending.current = false;
      if (sendVersion === chatSendVersion.current
        && activeChat.current?.id === connectionId && chatUserIdRef.current === authorId) {
        setChatInputsDisabled(false);
      }
    }
  };

  // The chat dialog's native "close" event, however it was closed.
  const handleChatClosed = () => {
    chatOpenRef.current = false;
    setChatOpen(false);
    chatLoadVersion.current += 1;
    chatSendVersion.current += 1;
    activeChat.current = null;
    setChatUserId(null);
    setChatRows([]);
    chatMutationPending.current = false;
    setChatInputsDisabled(false);
    setChatState();
  };

  // Initial load once the session is known; on every later account change, clear
  // (if the account differs from the one the listings belong to) and reload.
  const handledAuthUser = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!ready || handledAuthUser.current === authUserId) return;
    const isInitialLoad = handledAuthUser.current === undefined;
    handledAuthUser.current = authUserId;
    if (!isInitialLoad && (!authUserId || authUserId !== companionshipUserId.current)) {
      clearCompanionshipListingUI(authUserId ? "Loading your listing and community listings…" : "Sign in to manage a companionship listing.");
    }
    void loadCompanionshipListings();
    void loadCompanionshipConnections();
    // The loaders only read refs and stable setters.
  }, [ready, authUserId]);

  useAppEvent("alano-blocked", ({ blockedUserId }) => {
    const chat = activeChat.current;
    if (chat && [chat.requester_id, chat.recipient_id].includes(blockedUserId)) closeChat();
    void Promise.all([loadCompanionshipListings(), loadCompanionshipConnections()]);
  });

  const connectionGroups: Record<ConnectionDirection, ConnectionRow[]> = { incoming: [], outgoing: [], accepted: [], closed: [] };
  const showConnections = connectionsReady && Boolean(connectionUserId);
  if (showConnections) {
    connectionRows.forEach((row) => {
      if (row.status === "accepted") connectionGroups.accepted.push(row);
      else if (row.status === "pending" && row.recipient_id === connectionUserId) connectionGroups.incoming.push(row);
      else if (row.status === "pending" && row.requester_id === connectionUserId) connectionGroups.outgoing.push(row);
      else connectionGroups.closed.push(row);
    });
  }
  const connectionList = (direction: ConnectionDirection, id: string, emptyMessage: string) => (
    <div id={id} className="community-post-list">
      {connectionGroups[direction].map((row) => (
        <ConnectionItem key={row.id} row={row} direction={direction}
          profileName={profileById.get(row.listing_id)?.name}
          connectionUserId={connectionUserId}
          busy={busyIds.has(row.id)}
          onReportUser={(userId) => openSafetyReport("user", userId)}
          onBlockUser={(userId) => confirmAndBlockSafetyUser(userId)}
          onBlockError={setConnectionsStatus}
          onTransition={(connectionId, nextStatus) => void transitionCompanionshipConnection(connectionId, nextStatus)}
          onOpenChat={(connection) => openCompanionshipConversation(connection)} />
      ))}
      {showConnections && connectionGroups[direction].length === 0 && <p className="community-post-empty">{emptyMessage}</p>}
    </div>
  );

  const toggleFormat = (value: string, checked: boolean) => {
    const formats = new Set(form.formats);
    if (checked) formats.add(value); else formats.delete(value);
    setForm({ ...form, formats: VIRTUAL_FORMAT_OPTIONS.map(([option]) => option).filter((option) => formats.has(option)) });
  };

  return (
    <>
      <section className="companionship-section" id="companionship" aria-labelledby="companionship-title">
        <div className="section-row-heading">
          <div>
            <p className="eyebrow">A friendly hello, at your pace</p>
            <h2 id="companionship-title">Online companionship</h2>
          </div>
          <p>Browse community members who chose to publish a companionship listing. Accepted connections can exchange messages; two-account browser testing confirmed sending, replies, and persistence after refresh.</p>
        </div>
        <div className="companion-layout">
        <section className="companion-owner-panel" aria-labelledby="companion-listing-form-title">
          <span className="panel-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>
          </span>
          <h3 id="companion-listing-form-title">Your companionship listing</h3>
          <p className="companion-form-note">Publishing is optional. Only the details you enter here appear in companionship discovery; your private profile fields are not copied.</p>
          <p className={`companion-listing-status${listingStatus.isError ? " is-error" : ""}`} id="companion-listing-status" role="status" aria-live="polite">{listingStatus.message}</p>
          <form className="companion-listing-form" id="companion-listing-form" hidden={formHidden} onSubmit={submitListing}>
            <label htmlFor="companion-listing-name">Display name</label>
            <input id="companion-listing-name" name="display_name" type="text" minLength={2} maxLength={60} autoComplete="nickname" required
              value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />

            <label htmlFor="companion-listing-role">I am</label>
            <select id="companion-listing-role" name="role" required value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="seeking">Seeking companionship</option>
              <option value="offering">Offering companionship</option>
            </select>

            <label htmlFor="companion-listing-introduction">Short introduction</label>
            <textarea id="companion-listing-introduction" name="introduction" minLength={10} maxLength={500} rows={3} required
              value={form.introduction} onChange={(e) => setForm({ ...form, introduction: e.target.value })} />

            <label htmlFor="companion-listing-interests">Interests (comma-separated, up to 8)</label>
            <input id="companion-listing-interests" name="interests" type="text" maxLength={240} placeholder="Books, gardening, music" required
              value={form.interests} onChange={(e) => setForm({ ...form, interests: e.target.value })} />

            <fieldset className="companion-format-options">
              <legend>Virtual formats</legend>
              {VIRTUAL_FORMAT_OPTIONS.map(([value, label]) => (
                <label key={value}><input type="checkbox" name="virtual_formats" value={value}
                  checked={form.formats.includes(value)} onChange={(e) => toggleFormat(value, e.target.checked)} /> {label}</label>
              ))}
            </fieldset>

            <label className="companion-consent"><input id="companion-listing-consent" type="checkbox" required
              checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} /> I choose to publish these details for signed-in Alano members to view.</label>
            <div className="companion-listing-actions">
              <button className="button button-primary" id="companion-listing-save" type="submit" disabled={saveDisabled}>{saveLabel}</button>
              <button className="button button-secondary" id="companion-listing-deactivate" type="button" hidden={deactivateHidden}
                disabled={deactivateDisabled} onClick={() => void deactivateListing()}>Deactivate listing</button>
            </div>
          </form>
        </section>
        <section className="companion-connections-panel" aria-labelledby="companion-connections-title">
          <div className="panel-heading">
            <h3 id="companion-connections-title">Connection requests</h3>
            <button className="button button-secondary" id="companion-connections-reload" type="button" onClick={() => void loadCompanionshipConnections()}>Refresh</button>
          </div>
          <p className="companion-listing-status" id="companion-connections-status" role="status" aria-live="polite">{connectionsStatus}</p>
          <div className="companion-connection-groups">
            <section><h4>Received</h4>{connectionList("incoming", "companion-connections-incoming", "No connection requests received.")}</section>
            <section><h4>Sent</h4>{connectionList("outgoing", "companion-connections-outgoing", "No connection requests sent.")}</section>
            <section><h4>Accepted</h4>{connectionList("accepted", "companion-connections-accepted", "No accepted connections yet.")}</section>
            <section><h4>Closed</h4>{connectionList("closed", "companion-connections-closed", "No closed connection requests.")}</section>
          </div>
        </section>
        </div>
        <h3 className="companion-browse-heading">Member listings</h3>
        <p className="companion-listing-state" id="companion-listing-loading" role="status" aria-live="polite" hidden={!listState.loading}>Loading companionship listings…</p>
        <p className="companion-listing-state" id="companion-listing-empty" hidden={!listState.empty}>{emptyText}</p>
        <div className="companion-listing-error" id="companion-listing-error" role="alert" hidden={!listState.error}>
          <p id="companion-listing-error-message">{errorText}</p>
          <button className="button button-secondary" id="companion-listing-retry" type="button" onClick={() => void loadCompanionshipListings()}>Try again</button>
        </div>
        <div className="companion-grid" id="companion-grid" aria-live="polite">
          {gridProfiles.map((profile) => <CompanionCard key={profile.id} profile={profile} onView={openListingDetail} />)}
        </div>
      </section>

      <Dialog open={detailOpen} onClose={() => setDetailOpen(false)} id="companion-detail" className="detail-dialog companion-detail-dialog" labelledBy="companion-detail-name">
        <div className="detail-panel">
          <button className="detail-back" id="companion-detail-back" type="button"
            onClick={() => { setDetailOpen(false); window.location.hash = "#companionship"; }}>
            <span aria-hidden="true">←</span> Back to companionship
          </button>
          <p className="detail-label" id="companion-detail-label">Member companionship listing</p>
          <h2 id="companion-detail-name">{selectedProfile?.name}</h2>
          <span className="companion-detail-role" id="companion-detail-role">{selectedProfile?.role}</span>
          <div className="companion-detail-block">
            <h3>Introduction</h3>
            <p id="companion-detail-intro">{selectedProfile?.introduction}</p>
          </div>
          <div className="companion-detail-block">
            <h3>Interests</h3>
            <p id="companion-detail-interests">{selectedProfile?.interests.join(" · ")}</p>
          </div>
          <div className="companion-detail-block">
            <h3>Available virtual formats</h3>
            <p id="companion-detail-formats">{selectedProfile?.formats.join(" · ")}</p>
          </div>
          <p className="companion-disclaimer">This member chose to publish this listing. A connection request is not a conversation. Messages are available only after a connection is accepted.</p>
          <div className="companion-detail-actions">
            <button className="button button-primary" id="companion-connect" type="button" hidden={connectHidden} disabled={connectDisabled}
              onClick={() => { const profile = selectedProfileRef.current; if (profile) void requestCompanionshipConnection(profile); }}>Request Connection</button>
            <button className="button button-secondary" id="companion-open-chat" type="button" hidden={openChatHidden} onClick={openSelectedConversation}>Open Conversation</button>
            <button className="button button-secondary" id="companion-report-listing" type="button" hidden={ownListingSelected}
              onClick={() => { const profile = selectedProfileRef.current; if (profile) openSafetyReport("companionship_listing", profile.id); }}>Report listing</button>
            <button className="button button-secondary" id="companion-report-user" type="button" hidden={ownListingSelected}
              onClick={() => { const profile = selectedProfileRef.current; if (profile) openSafetyReport("user", profile.userId); }}>Report member</button>
            <button className="button button-secondary" id="companion-block-user" type="button" hidden={ownListingSelected} disabled={blockDisabled}
              onClick={() => void blockSelectedMember()}>Block member</button>
          </div>
          <p className="companion-connect-status" id="companion-connect-status" role="status" aria-live="polite">{connectStatus}</p>
        </div>
      </Dialog>

      <Dialog open={chatOpen} onClose={handleChatClosed} id="companion-chat" className="detail-dialog companion-chat-dialog" labelledBy="companion-chat-title">
        <div className="detail-panel">
          <button className="detail-back" id="companion-chat-back" type="button"
            onClick={() => { closeChat(); activeChat.current = null; window.location.hash = "#companionship"; }}>
            <span aria-hidden="true">←</span> Back to companionship
          </button>
          <p className="detail-label">Private conversation</p>
          <h2 id="companion-chat-title">{chatTitle}</h2>
          <p className="companion-chat-note">This chat is available to participants in accepted connections. Two-account browser testing confirmed sending, replies, and persistence after refresh; direct third-account access has not been tested.</p>
          <p id="companion-chat-status" role="status" aria-live="polite">{chatStatus}</p>
          <p id="companion-chat-loading" hidden={!chatLoading}>Loading messages…</p>
          <p id="companion-chat-empty" hidden={!chatEmpty}>No messages yet. You can start the conversation.</p>
          <div className="companion-listing-error" id="companion-chat-error" role="alert" hidden={!chatError}>
            <p id="companion-chat-error-message">{chatError || "Messages are unavailable."}</p>
          </div>
          <div className="companion-chat-messages" id="companion-chat-messages" role="log" aria-live="polite" aria-relevant="additions" ref={chatMessagesRef}>
            {chatRows.map((message) => (
              <ChatMessage key={message.id} message={message} isYou={message.sender_id === chatUserId}
                onReport={(messageId) => openSafetyReport("companionship_message", messageId)}
                onBlock={(userId) => confirmAndBlockSafetyUser(userId)}
                onBlockError={setChatStatus} />
            ))}
          </div>
          <button className="button button-secondary" id="companion-chat-refresh" type="button" onClick={() => void loadCompanionshipMessages()}>Refresh messages</button>
          <form className="companion-chat-form" id="companion-chat-form" onSubmit={sendChatMessage}>
            <label htmlFor="companion-chat-input">Your message</label>
            <textarea id="companion-chat-input" maxLength={500} placeholder="Write a message…" required ref={chatInputRef}
              disabled={chatInputsDisabled} value={chatInput} onChange={(e) => setChatInput(e.target.value)} />
            <button className="button button-primary" id="companion-chat-send" type="submit" disabled={chatInputsDisabled}>Send</button>
          </form>
        </div>
      </Dialog>
    </>
  );
}
