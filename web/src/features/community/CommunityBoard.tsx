import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase";
import { errorMessage, useAppEvent } from "../../lib/events";
import { COMMUNITY_POST_PAGE_SIZE, communityPostCursorFilter, mergeCommunityPostPages, splitCommunityPostPage, type CommunityPostCursor } from "../../lib/domain";
import { getVerifiedUser, useAuth, useUserId, getAuthUser } from "../../app/AuthProvider";
import { useSafety } from "../../app/SafetyProvider";

type CommunityPost = { id: string; author_id: string; body: string; created_at: string };

const postColumns = "id, author_id, body, created_at";
const LOAD_MORE_LABEL = "Load more posts";

function formatPostDate(createdAtValue: string) {
  const createdAt = Date.parse(createdAtValue || "");
  return Number.isFinite(createdAt) ? new Date(createdAt).toLocaleString() : "Recently";
}

type PostItemProps = {
  post: CommunityPost;
  isOwn: boolean;
  pending: boolean;
  onEdit: (postId: string) => void;
  onDelete: (postId: string) => void;
  onReport: (postId: string) => void;
  onBlock: (authorId: string) => void;
};

function CommunityPostItem({ post, isOwn, pending, onEdit, onDelete, onReport, onBlock }: PostItemProps) {
  return (
    <article className="community-post-item">
      <header>
        <strong>{isOwn ? "You" : "Alano community member"}</strong>
        <time>{formatPostDate(post.created_at)}</time>
      </header>
      <p>{post.body}</p>
      {isOwn ? (
        <>
          <button type="button" data-post-edit-id={post.id} disabled={pending} onClick={() => onEdit(post.id)}>Edit your post</button>
          <button type="button" data-post-id={post.id} disabled={pending} onClick={() => onDelete(post.id)}>Delete your post</button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => onReport(post.id)}>Report post</button>
          <button type="button" onClick={() => onBlock(post.author_id)}>Block member</button>
        </>
      )}
    </article>
  );
}

/** The signed-in community board (#community): paginated posts, own-post create/edit/delete, report/block. */
export function CommunityBoard() {
  const { ready } = useAuth();
  const authUserId = useUserId();
  const { openSafetyReport, confirmAndBlockSafetyUser, openBlockedAccounts } = useSafety();

  // Rendered state.
  const [status, setStatus] = useState("Sign in to view community posts.");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formHidden, setFormHidden] = useState(true);
  const [body, setBody] = useState("");
  const [editingId, setEditingIdState] = useState<string | null>(null);
  const [submitDisabled, setSubmitDisabled] = useState(false);
  const [cancelDisabled, setCancelDisabled] = useState(false);
  const [rows, setRowsState] = useState<CommunityPost[]>([]);
  const [ownerId, setOwnerIdState] = useState<string | null>(null);
  const [pending, setPendingState] = useState(false);
  const [emptyHidden, setEmptyHidden] = useState(true);
  const [hasMore, setHasMoreState] = useState(false);
  const [loadMoreDisabled, setLoadMoreDisabled] = useState(false);
  const [loadMoreLabel, setLoadMoreLabel] = useState(LOAD_MORE_LABEL);
  const [pageError, setPageError] = useState<string | null>(null);

  // Synchronous mirrors read across awaits (the original's module-level lets).
  const userIdRef = useRef<string | null>(null);
  const rowsRef = useRef<CommunityPost[]>([]);
  const cursorRef = useRef<CommunityPostCursor | null>(null);
  const hasMoreRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const pendingRef = useRef(false);
  const editingIdRef = useRef<string | null>(null);
  const loadVersion = useRef(0);
  const mutationVersion = useRef(0);

  const formRef = useRef<HTMLFormElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const setUserId = (id: string | null) => { userIdRef.current = id; setOwnerIdState(id); };
  const setRows = (next: CommunityPost[]) => { rowsRef.current = next; setRowsState(next); };
  const setHasMore = (value: boolean) => { hasMoreRef.current = value; setHasMoreState(value); };
  const setPending = (value: boolean) => { pendingRef.current = value; setPendingState(value); };
  const setEditingId = (id: string | null) => { editingIdRef.current = id; setEditingIdState(id); };
  /** renderCommunityPosts(): the list renders from state; this mirrors its empty-state toggle. */
  const renderPosts = () => setEmptyHidden(rowsRef.current.length > 0);
  /** form.reset() + leaving edit mode (label, submit text and cancel visibility derive from editingId). */
  const resetForm = () => { setEditingId(null); setBody(""); };

  const clearCommunityPosts = useCallback((message = "Sign in to view community posts.") => {
    loadVersion.current += 1;
    mutationVersion.current += 1;
    setUserId(null);
    setRows([]);
    cursorRef.current = null;
    setHasMore(false);
    loadingMoreRef.current = false;
    setPending(false);
    resetForm();
    setFormHidden(true);
    setSubmitDisabled(false);
    setCancelDisabled(false);
    setEmptyHidden(true);
    setLoadError(null);
    setPageError(null);
    setLoadMoreDisabled(false);
    setLoadMoreLabel(LOAD_MORE_LABEL);
    setStatus(message);
  }, []);

  const loadCommunityPosts = useCallback(async ({ append = false }: { append?: boolean } = {}) => {
    if (append && (loadingMoreRef.current || !hasMoreRef.current || !userIdRef.current)) return;
    const requestedCursor = append ? cursorRef.current : null;
    const currentLoad = ++loadVersion.current;
    if (append) {
      loadingMoreRef.current = true;
      setLoadMoreDisabled(true);
      setLoadMoreLabel("Loading posts…");
      setPageError(null);
      setStatus("Loading older community posts…");
    } else {
      cursorRef.current = null;
      setHasMore(false);
      loadingMoreRef.current = false;
      setRows([]);
      setLoadMoreDisabled(false);
      setLoadMoreLabel(LOAD_MORE_LABEL);
      setPageError(null);
      renderPosts();
      setLoadError(null);
      setEmptyHidden(true);
      setStatus("Loading community posts…");
      setFormHidden(true);
    }
    try {
      const { data: { user }, error: authError } = await getAuthUser();
      if (currentLoad !== loadVersion.current) return;
      if (authError) throw authError;
      if (!user) {
        clearCommunityPosts("Sign in to view or publish community posts.");
        return;
      }
      if (append && userIdRef.current !== user.id) {
        clearCommunityPosts("Your account changed. Reload the community board.");
        return;
      }
      setUserId(user.id);
      let query = supabase.from("community_posts").select(postColumns);
      const cursorFilter = communityPostCursorFilter(requestedCursor);
      if (cursorFilter) query = query.or(cursorFilter);
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(COMMUNITY_POST_PAGE_SIZE + 1)
        .returns<CommunityPost[]>();
      if (currentLoad !== loadVersion.current || userIdRef.current !== user.id) return;
      if (error) throw error;
      const page = splitCommunityPostPage(data, COMMUNITY_POST_PAGE_SIZE);
      setRows(append
        ? mergeCommunityPostPages(rowsRef.current, page.rows)
        : mergeCommunityPostPages([], page.rows));
      cursorRef.current = page.cursor;
      setHasMore(page.hasMore);
      setLoadMoreDisabled(false);
      setLoadMoreLabel(LOAD_MORE_LABEL);
      const editing = editingIdRef.current;
      if (editing && !rowsRef.current.some((post) => post.id === editing && post.author_id === user.id)) {
        resetForm();
      }
      renderPosts();
      setFormHidden(false);
      setStatus(append
        ? (hasMoreRef.current ? "More community posts loaded." : "All community posts are loaded.")
        : rowsRef.current.length
          ? "Community posts from signed-in Alano members, newest first."
          : "The community board is ready for its first post.");
    } catch (error) {
      if (currentLoad !== loadVersion.current) return;
      if (append) {
        setPageError(`Older posts could not be loaded. ${errorMessage(error, "Try again.")}`);
        setLoadMoreLabel("Retry loading older posts");
        setStatus("Your loaded posts are still available.");
      } else {
        setUserId(null);
        setRows([]);
        cursorRef.current = null;
        setHasMore(false);
        renderPosts();
        setLoadError(`We couldn’t load community posts. The community-posts table may need its reviewed SQL proposal applied in Supabase. ${errorMessage(error, "Please try again.")}`);
        setStatus("Community posts are unavailable.");
      }
    } finally {
      if (append && currentLoad === loadVersion.current) {
        loadingMoreRef.current = false;
        setLoadMoreDisabled(false);
      }
    }
  }, [clearCommunityPosts]);

  // Account changes (original onAuthStateChange + initial load): clear when the account differs, then reload.
  useEffect(() => {
    if (!ready) return;
    if (!authUserId || authUserId !== userIdRef.current) {
      clearCommunityPosts(authUserId ? "Loading community posts…" : "Sign in to view community posts.");
    }
    void loadCommunityPosts();
  }, [ready, authUserId, clearCommunityPosts, loadCommunityPosts]);

  useAppEvent("alano-blocked", () => { void loadCommunityPosts(); });

  const cancelCommunityPostEdit = () => {
    if (pendingRef.current) return;
    resetForm();
    setStatus("Post editing cancelled.");
  };

  const beginCommunityPostEdit = (postId: string) => {
    if (pendingRef.current || !userIdRef.current) return;
    const post = rowsRef.current.find((row) => row.id === postId);
    if (!post || post.author_id !== userIdRef.current) return;
    setEditingId(post.id);
    setBody(post.body);
    setStatus("Edit your post, then save or cancel.");
    bodyRef.current?.focus();
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const submitCommunityPost = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pendingRef.current || !userIdRef.current) return;
    const trimmed = body.trim();
    if (!trimmed || !/\S/.test(trimmed) || Array.from(trimmed).length > 1000) {
      setStatus("Your post must contain non-whitespace text and be no longer than 1,000 characters.");
      return;
    }
    const authorId = userIdRef.current;
    const postId = editingIdRef.current;
    const editingPost = postId ? rowsRef.current.find((row) => row.id === postId) : null;
    if (postId && (!editingPost || editingPost.author_id !== authorId)) {
      cancelCommunityPostEdit();
      setStatus("That post is no longer available to edit. Refresh the board and try again.");
      return;
    }
    const currentMutation = ++mutationVersion.current;
    const isCurrent = () => currentMutation === mutationVersion.current && userIdRef.current === authorId;
    setPending(true);
    setSubmitDisabled(true);
    setCancelDisabled(true);
    renderPosts();
    setStatus(postId ? "Saving your changes…" : "Publishing your post…");
    try {
      const user = await getVerifiedUser();
      if (!user || user.id !== authorId || userIdRef.current !== authorId) throw new Error("Your account changed. Reload the community board and try again.");
      if (postId) {
        if (!editingPost || editingPost.author_id !== user.id) throw new Error("You can only edit your own post.");
        const { data, error } = await supabase
          .from("community_posts")
          .update({ body: trimmed })
          .eq("id", postId)
          .eq("author_id", user.id)
          .select(postColumns)
          .maybeSingle<CommunityPost>();
        if (error) throw error;
        if (!data) throw new Error("Your post was not found or could not be edited by the current policy.");
        if (data.id !== postId || data.author_id !== user.id) throw new Error("Alano could not confirm that your post was updated.");
      } else {
        const { data, error } = await supabase
          .from("community_posts")
          .insert({ author_id: user.id, body: trimmed })
          .select(postColumns)
          .single<CommunityPost>();
        if (error) throw error;
        if (!data || data.author_id !== user.id) throw new Error("Alano could not confirm your post. Reload the board before trying again.");
      }
      if (!isCurrent()) return;
      resetForm();
      setCancelDisabled(false);
      await loadCommunityPosts();
      if (isCurrent()) {
        setStatus(postId ? "Your post was updated." : "Your post was published to the signed-in community.");
      }
    } catch (error) {
      if (isCurrent()) setStatus(`${postId ? "Your post could not be updated." : "Your post could not be published."} ${errorMessage(error, "Please try again.")}`);
    } finally {
      if (isCurrent()) {
        setPending(false);
        setSubmitDisabled(false);
        setCancelDisabled(false);
        renderPosts();
      }
    }
  };

  const deleteCommunityPost = async (postId: string) => {
    if (pendingRef.current || !userIdRef.current) return;
    const authorId = userIdRef.current;
    const currentMutation = ++mutationVersion.current;
    const isCurrent = () => currentMutation === mutationVersion.current && userIdRef.current === authorId;
    setPending(true);
    renderPosts();
    setStatus("Deleting your post…");
    try {
      const user = await getVerifiedUser();
      if (!user || user.id !== authorId || userIdRef.current !== authorId) throw new Error("Your account changed. Reload the community board and try again.");
      const { data, error } = await supabase
        .from("community_posts")
        .delete()
        .eq("id", postId)
        .eq("author_id", user.id)
        .select("id")
        .maybeSingle<{ id: string }>();
      if (error) throw error;
      if (!data) throw new Error("Your post was not found or could not be deleted by the current policy.");
      if (!isCurrent()) return;
      await loadCommunityPosts();
      setStatus("Your post was deleted.");
    } catch (error) {
      if (isCurrent()) setStatus(`Your post could not be deleted. ${errorMessage(error, "Please try again.")}`);
    } finally {
      if (isCurrent()) {
        setPending(false);
        renderPosts();
      }
    }
  };

  const blockMember = async (authorId: string) => {
    try { await confirmAndBlockSafetyUser(authorId); }
    catch (error) { setStatus(errorMessage(error, "This account could not be blocked.")); }
  };

  const isEditing = editingId !== null;

  return (
    <section className="community-posts-section" id="community" aria-labelledby="community-posts-title">
      <div className="community-posts-heading">
        <div>
          <p className="eyebrow">A little space to share</p>
          <h2 id="community-posts-title">Community board</h2>
          <p className="community-post-status" id="community-post-status" role="status" aria-live="polite">{status}</p>
        </div>
        <button className="button button-secondary" id="safety-manage-blocks" type="button" onClick={openBlockedAccounts}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M5.6 5.6l12.8 12.8"></path></svg>
          Manage blocked accounts
        </button>
      </div>
      <div className="companion-listing-error" id="community-post-error" role="alert" hidden={loadError === null}>
        <p id="community-post-error-message">{loadError ?? "Community posts are unavailable."}</p>
        <button className="button button-secondary" id="community-post-retry" type="button" onClick={() => { void loadCommunityPosts(); }}>Try again</button>
      </div>
      <form className="community-post-form" id="community-post-form" hidden={formHidden} ref={formRef} onSubmit={(event) => { void submitCommunityPost(event); }}>
        <label htmlFor="community-post-body">{isEditing ? "Edit your community post" : "Write a post for the community"}</label>
        <textarea id="community-post-body" maxLength={1000} rows={3} placeholder="Share an update or a kind note…" required
          ref={bodyRef} value={body} onChange={(event) => setBody(event.target.value)} />
        <button className="button button-primary" id="community-post-submit" type="submit" disabled={submitDisabled}>{isEditing ? "Save changes" : "Publish post"}</button>
        <button className="button button-secondary" id="community-post-cancel" type="button" hidden={!isEditing} disabled={cancelDisabled} onClick={cancelCommunityPostEdit}>Cancel edit</button>
      </form>
      <p className="community-post-empty" id="community-post-empty" hidden={emptyHidden}>No community posts yet. You can start the conversation.</p>
      <div className="community-post-list" id="community-post-list" aria-live="polite">
        {rows.map((post) => (
          <CommunityPostItem key={post.id} post={post} isOwn={post.author_id === ownerId} pending={pending}
            onEdit={beginCommunityPostEdit}
            onDelete={(postId) => { void deleteCommunityPost(postId); }}
            onReport={(postId) => openSafetyReport("community_post", postId)}
            onBlock={(authorId) => { void blockMember(authorId); }} />
        ))}
      </div>
      <div className="community-post-pagination">
        <p className="community-post-page-error" id="community-post-page-error" role="alert" hidden={pageError === null}>{pageError}</p>
        <button className="button button-secondary community-post-load-more" id="community-post-load-more" type="button"
          hidden={!hasMore} disabled={loadMoreDisabled} onClick={() => { void loadCommunityPosts({ append: true }); }}>{loadMoreLabel}</button>
      </div>
    </section>
  );
}
