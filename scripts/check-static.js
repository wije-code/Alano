const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const html = read("index.html");
const supabaseClient = read("supabase.js");
const connectionSql = read("supabase/deployment/202611120002_companionship_connections.sql");
const communitySql = read("supabase/deployment/202611120003_community_posts.sql");
const communityEditProposal = read("supabase/proposals/202611190001_community_posts_owner_edit_proposal.sql");
const messagingSql = read("supabase/proposals/202611160001_companionship_messages_proposal.sql");
const verificationSql = read("supabase/deployment/202611120004_verify_companionship_and_community.sql");
const helpOfferSql = read("supabase/proposals/202611260001_requester_help_offers.sql");
const helpOfferPreflight = read("supabase/proposals/202611260001_requester_help_offers_preflight.sql");
const helpOfferReviewDoc = read("supabase/proposals/202611260001_requester_help_offers_review.md");
const paymentDomain = read("supabase/functions/_shared/payment-domain.mjs");
const paymentDomainTests = read("supabase/functions/_shared/payment-domain.test.mjs");
const paymentHttp = read("supabase/functions/_shared/http.ts");
const checkoutFunction = read("supabase/functions/create-checkout-session/index.ts");
const cancellationFunction = read("supabase/functions/cancel-checkout-session/index.ts");
const refundFunction = read("supabase/functions/request-refund/index.ts");
const historyFunction = read("supabase/functions/payment-history/index.ts");
const webhookFunction = read("supabase/functions/stripe-webhook/index.ts");
const paymentProposal = read("supabase/proposals/202611270001_alano_stripe_test_payments.sql");
const paymentConfig = read("supabase/config.toml");
const safetyDomain = read("safety-domain.mjs");
const uiDomain = read("ui-domain.mjs");
const safetyTests = read("supabase/functions/_shared/safety-domain.test.mjs");
const safetyProposal = read("supabase/proposals/202611260002_user_safety_reports_blocks.sql");
const safetyReportingReleaseDraft = read("supabase/proposals/202612030009_user_safety_reports_blocks.sql");
const assistanceSubmit = html.slice(
  html.indexOf('assistanceForm.addEventListener("submit"'),
  html.indexOf('assistanceForm.addEventListener("reset"')
);
const myHelpRequestManagement = html.slice(
  html.indexOf("async function loadMyHelpRequests()"),
  html.indexOf('assistanceForm.addEventListener("submit"')
);
const renderMyHelpRequests = html.slice(
  html.indexOf("function renderMyHelpRequests()"),
  html.indexOf("async function loadMyHelpRequests()")
);
const helpActionWriteFlow = html.slice(
  html.indexOf("async function updateOwnHelpAction("),
  html.indexOf("async function handleRequestAction(")
);
const communityPostLoadFlow = html.slice(
  html.indexOf("async function loadCommunityPosts("),
  html.indexOf("function cancelCommunityPostEdit()")
);
const communityPostSubmitFlow = html.slice(
  html.indexOf("async function submitCommunityPost(event)"),
  html.indexOf("async function deleteCommunityPost(postId)")
);
const communityPostDeleteFlow = html.slice(
  html.indexOf("async function deleteCommunityPost(postId)"),
  html.indexOf('communityPostForm.addEventListener("submit", submitCommunityPost)')
);
const signupAuthFlow = html.slice(
  html.indexOf('signupForm.addEventListener("submit"'),
  html.indexOf('signinForm.addEventListener("submit"')
);
const signinAuthFlow = html.slice(
  html.indexOf('signinForm.addEventListener("submit"'),
  html.indexOf('signoutButton.addEventListener("click"')
);
const signoutAuthFlow = html.slice(
  html.indexOf('signoutButton.addEventListener("click"'),
  html.indexOf("refreshAuthStatusSafely()\n  .then")
);

const moduleScripts = [...html.matchAll(/<script\s+type="module">([\s\S]*?)<\/script>/g)];
assert.equal(moduleScripts.length, 1, "Expected one inline JavaScript module.");
const syntax = spawnSync(process.execPath, ["--input-type=module", "--check"], {
  input: moduleScripts[0][1],
  encoding: "utf8"
});
assert.equal(syntax.status, 0, `Inline JavaScript syntax check failed: ${syntax.stderr || syntax.stdout}`);

assert.match(supabaseClient, /createClient\s*\(/, "Supabase client initialization is missing.");
assert.match(supabaseClient, /PUBLISHABLE_KEY/, "Expected a publishable key configuration.");
assert.doesNotMatch(supabaseClient, /service[_-]?role|secret[_-]?key/i, "A privileged key reference must not be added to frontend configuration.");
assert.doesNotMatch(html, /from\("help_requests"\)\s*\.select\("\*"\)\s*\.limit\(1\)/, "The startup full-row help-request diagnostic should not return.");
assert.doesNotMatch(html, /localStorage|sessionStorage/, "Feature data should not be persisted in browser storage.");

assert.match(html, /import \{ COMMUNITY_POST_PAGE_SIZE, communityPostCursorFilter, createSingleFlightByKey, mergeCommunityPostPages, splitCommunityPostPage, submitValidatedHelpRequest, validateHelpRequestText \} from "\.\/ui-domain\.mjs"/);
assert.match(uiDomain, /export function createSingleFlightByKey\(run\)/);
assert.match(uiDomain, /promise\.then\(clear, clear\)/, "Settled cancellation promises must be removed to allow retries.");
assert.match(html, /const invokeCheckoutCancellationOnce = createSingleFlightByKey\(\(orderId\) =>\s*supabase\.functions\.invoke\("cancel-checkout-session", \{ body: \{ order_id: orderId \} \}\)\s*\)/);
assert.match(assistanceSubmit, /validateHelpRequestText\(formData\.get\("title"\), formData\.get\("description"\)\)/);
assert.match(assistanceSubmit, /if \(!textValidation\.valid\)[\s\S]*?firstInvalidField\.focus\(\)[\s\S]*?firstInvalidField\.reportValidity\(\)[\s\S]*?return;[\s\S]*?assistanceForm\.reportValidity\(\)/);
assert.match(assistanceSubmit, /submitValidatedHelpRequest\(title, description,[\s\S]*?\.from\("help_requests"\)[\s\S]*?\.insert\(/);

// Financial-help requests and per-user action persistence.
assert.match(html, /\.from\("help_requests"\)\s*\.insert\(\{\s*user_id:\s*user\.id,[\s\S]*?status:\s*"open"/);
assert.match(html, /\.from\("help_requests"\)\s*\.select\("id, user_id, title, description, amount_requested, currency, status, created_at"\)[\s\S]*?\.neq\("user_id", user\.id\)/);
assert.match(html, /\.from\("help_request_actions"\)\s*\.select\(HELP_OFFER_WORKFLOW_RELEASED[\s\S]*?\.eq\("user_id", userId\)/);
assert.match(html, /let withdrawUpdate = supabase[\s\S]*?\.update\(\{ action: "withdrawn" \}\)[\s\S]*?\.eq\("user_id", user\.id\)[\s\S]*?\.eq\("action", "offered"\)/);
assert.match(html, /function clearRequestResultsForAuthUser\(userId(?:, releaseSubmit = true)?\)[\s\S]*?requestSubmissionVersion\s*\+=\s*1[\s\S]*?#request-results[\s\S]*?replaceChildren\(\)/);
assert.match(html, /onAuthStateChange\(\(event, session\) => \{\s*clearAlanoPaymentHistoryForUser\(session\?\.user\?\.id\);\s*clearRequestResultsForAuthUser\(session\?\.user\?\.id\)/);
assert.match(html, /const session = data\.session;\s*clearRequestResultsForAuthUser\(session\?\.user\?\.id\)/);
assert.match(html, /clearRequestResultsForAuthUser\(data\?\.user\?\.id\)/);
assert.match(html, /signoutButton\.addEventListener\("click", async \(\) => \{\s*try \{\s*clearRequestResultsForAuthUser\(null\)/);
assert.match(html, /const signupPasswordInput = signupForm\.querySelector\('\[name="password"\]'\)/);
assert.match(html, /const signinPasswordInput = signinForm\.querySelector\('\[name="password"\]'\)/);
assert.match(signupAuthFlow, /supabase\.auth\.signUp\([\s\S]*?finally\s*\{\s*signupPasswordInput\.value\s*=\s*"";\s*\}/,
  "Signup password must be cleared after both success and failure paths.");
assert.match(signinAuthFlow, /supabase\.auth\.signInWithPassword\([\s\S]*?finally\s*\{\s*signinPasswordInput\.value\s*=\s*"";\s*\}/,
  "Sign-in password must be cleared after both success and failure paths.");
assert.match(signoutAuthFlow, /supabase\.auth\.signOut\([\s\S]*?finally\s*\{\s*signupPasswordInput\.value\s*=\s*"";\s*signinPasswordInput\.value\s*=\s*"";\s*\}/,
  "Both password inputs must be cleared when signing out, including error paths.");
assert.match(html, /id="request-results"[^>]*aria-live="polite"/);
assert.match(assistanceSubmit, /let submissionVersion = \+\+requestSubmissionVersion/);
assert.match(assistanceSubmit, /if \(assistanceSubmissionPending\) return/);
assert.match(assistanceSubmit, /submissionAuthVersion !== requestResultsAuthVersion/);
assert.match(assistanceSubmit, /currentUser\.id !== submissionUserId/);
assert.match(assistanceSubmit, /Promise\.all\(\[loadSavedHelpRequests\(\), loadMyHelpRequests\(\)\]\)/);
assert.match(assistanceSubmit, /card\.className = "result-card"[\s\S]*?label\.textContent = "Request saved"[\s\S]*?requestResults\.replaceChildren\(card\)/);
assert.match(assistanceSubmit, /const \{ data: \{ user: currentUser \}, error: currentAuthError \} = await supabase\.auth\.getUser\(\)/);
assert.doesNotMatch(html, /Just a demo for now|isn.t sent anywhere or saved/i, "The request form must not claim saved requests are ephemeral.");

// Owner-only financial-help request management and open-request discovery.
assert.match(html, /<h3 id="your-requests-title">Your requests<\/h3>/);
assert.match(myHelpRequestManagement, /\.from\("help_requests"\)\s*\.select\("id, user_id, title, description, amount_requested, currency, status, created_at"\)\s*\.eq\("user_id", user\.id\)/);
assert.match(html, /function clearMyHelpRequestsUI\(message\)[\s\S]*?myHelpRequestsLoadVersion\s*\+=\s*1[\s\S]*?myHelpRequestsList\.replaceChildren\(\)/);
assert.match(html, /onAuthStateChange\(\(event, session\) => \{[\s\S]*?clearMyHelpRequestsUI\(/);
assert.match(myHelpRequestManagement, /\.update\(\{\s*title,\s*description,\s*amount_requested: amount\s*\}\)\s*\.eq\("id", requestId\)\s*\.eq\("user_id", user\.id\)\s*\.eq\("status", request\.status\)/);
assert.match(myHelpRequestManagement, /if \(!user \|\| user\.id !== ownerId \|\| myHelpRequestsUserId !== ownerId\)/);
assert.match(myHelpRequestManagement, /if \(myHelpRequestMutationPending \|\| !editingHelpRequestId/);
assert.match(myHelpRequestManagement, /\.update\(\{ status: requestAction === "fulfil" \? "fulfilled" : "closed" \}\)\s*\.eq\("id", request\.id\)\s*\.eq\("user_id", user\.id\)\s*\.eq\("status", "open"\)/);
assert.match(renderMyHelpRequests, /request\.status === "open"[\s\S]*?dataset\.requestAction = "fulfil"[\s\S]*?textContent = "Mark as fulfilled"[\s\S]*?dataset\.requestAction = "close"/);
assert.match(myHelpRequestManagement, /button\.dataset\.requestAction === "fulfil"\) && request\.status !== "open"/);
assert.doesNotMatch(myHelpRequestManagement, /dataset\.requestAction = "reopen"/);
assert.match(myHelpRequestManagement, /associated help_request_actions history will also be permanently deleted/i);
assert.match(myHelpRequestManagement, /\.delete\(\)\s*\.eq\("id", request\.id\)\s*\.eq\("user_id", user\.id\)/);
assert.match(html, /\.neq\("user_id", user\.id\)\s*\.eq\("status", "open"\)\s*\.order\("created_at", \{ ascending: false \}\)/);

// Companionship listings are database-backed and use Migration 001 columns.
assert.match(html, /\.from\("companionship_listings"\)\s*\.select\(companionshipListingColumns\)/);
assert.match(html, /\.from\("companionship_listings"\)\s*\.insert\(\{ \.\.\.listingValues, user_id: user\.id \}\)/);
assert.match(html, /\.from\("companionship_listings"\)\s*\.update\(\{ is_active: false \}\)[\s\S]*?\.eq\("user_id", user\.id\)/);

// Matching is persisted through the reviewed connection table and RPCs.
assert.match(html, /\.from\("companionship_connections"\)\.select\(columns\)\.eq\("requester_id", user\.id\)/);
assert.match(html, /\.from\("companionship_connections"\)\.select\(columns\)\.eq\("recipient_id", user\.id\)/);

assert.match(html, /rpc\("request_companionship_connection",\s*\{\s*p_listing_id:\s*profile\.id\s*\}\)/, "Connection request RPC arguments do not match the SQL signature.");
assert.match(html, /rpc\("transition_companionship_connection",\s*\{\s*p_connection_id:\s*connectionId,\s*p_next_status:\s*nextStatus\s*\}\)/, "Connection transition RPC arguments do not match the SQL signature.");
assert.match(connectionSql, /create function public\.request_companionship_connection\(p_listing_id uuid\)/i);
assert.match(connectionSql, /create function public\.transition_companionship_connection\(\s*p_connection_id uuid,\s*p_next_status text/i);
assert.match(connectionSql, /grant execute on function public\.request_companionship_connection\(uuid\)\s+to authenticated/i);
assert.match(connectionSql, /grant execute on function public\.transition_companionship_connection\(uuid, text\)\s+to authenticated/i);
assert.match(connectionSql, /status in \('pending', 'accepted', 'declined', 'cancelled'\)/i);
assert.match(connectionSql, /security definer\s+set search_path = pg_catalog/i);
assert.match(html, /const HELP_OFFER_WORKFLOW_RELEASED = false/);
assert.match(html, /const SAFETY_REPORTING_RELEASED = false/);
assert.match(helpActionWriteFlow, /\.insert\(\{ user_id: userId, request_id: requestId, action \}\)/);
assert.match(helpActionWriteFlow, /\.update\(\{ action \}\)/);
assert.match(helpActionWriteFlow, /inserted\.error\.code !== "23505"/);
assert.doesNotMatch(html, /\.from\("help_request_actions"\)[\s\S]{0,180}\.upsert\(/);
assert.match(html, /\.rpc\("respond_to_help_offer"/);
assert.match(html, /\.rpc\("close_help_request_conversation"/);
assert.match(html, /async function loadPendingHelpOffers[\s\S]*?\.in\("request_id", openRequestIds\)[\s\S]*?\.eq\("action", "offered"\)[\s\S]*?\.is\("requester_response", null\)/);
assert.match(html, /async function respondToHelpOffer[\s\S]*?user\.id !== ownerId[\s\S]*?p_request_id: requestId[\s\S]*?p_helper_id: helperId/);
assert.match(html, /async function loadHelpRequestConversations[\s\S]*?\.eq\("requester_id", user\.id\)[\s\S]*?\.eq\("helper_id", user\.id\)/);
assert.match(html, /\.rpc\("send_help_request_message",\s*\{\s*p_conversation_id: conversation\.id,\s*p_body: body\s*\}\)/);
assert.doesNotMatch(html, /\.from\("help_request_messages"\)\.insert\(/, "Help-request messages must be sent through the locking RPC.");
assert.match(html, /help-request-chat-title[\s\S]*?unreleased/i);
assert.match(html, /Incoming offers/);
assert.match(html, /requesterResponse === "accepted"[\s\S]*?cannot be withdrawn/i);
assert.match(html, /Offer Help records interest only; it is not a confirmed match and does not contact anyone or transfer money\./);
assert.match(html, /const companionshipListingColumns = "id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at"/);

// Requester help offer SQL: response authorization, one accepted helper,
// separate participant chat, least privilege and owner preflight.
assert.match(helpOfferSql, /add column requester_response text[\s\S]*add column requester_responded_at timestamptz/i);
assert.match(helpOfferSql, /create policy help_request_actions_request_owner_pending_offers[\s\S]*action='offered'[\s\S]*requester_response is null[\s\S]*request\.user_id=\(select auth\.uid\(\)\)[\s\S]*request\.status='open'/i);
assert.match(helpOfferSql, /create unique index help_request_actions_one_accepted_per_request_idx[\s\S]*where requester_response='accepted'/i);
assert.match(helpOfferSql, /for update;[\s\S]*another helper has already been accepted/i);
assert.match(helpOfferSql, /check\s*\(requester_response is distinct from 'accepted' or action='offered'\)/i);
assert.match(helpOfferSql, /revoke all privileges on table public\.help_request_actions from public,anon,authenticated/i);
assert.match(helpOfferSql, /grant insert\(user_id,request_id,action\)[\s\S]*grant update\(action\)/i);
assert.match(helpOfferSql, /requester_response','UPDATE'[\s\S]*An inherited or remaining broad grant defeats/i);
assert.match(helpOfferSql, /security definer set search_path=pg_catalog/i);
assert.match(helpOfferSql, /auth\.uid\(\)[\s\S]*for update/i);
assert.match(helpOfferSql, /alter function public\.respond_to_help_offer\(uuid,uuid,text\) owner to postgres/i);
assert.match(helpOfferSql, /alter function public\.close_help_request_conversation\(uuid\) owner to postgres/i);
assert.match(helpOfferSql, /revoke all privileges on function public\.respond_to_help_offer\(uuid,uuid,text\) from public,anon,authenticated/i);
assert.match(helpOfferSql, /create table public\.help_request_conversations/i);
assert.match(helpOfferSql, /unique\(request_id,helper_id\)/i);
assert.match(helpOfferSql, /create table public\.help_request_messages/i);
assert.match(helpOfferSql, /char_length\(body\) between 1 and 500/i);
assert.match(helpOfferSql, /body ~ '\[\^\[:space:\]\]'/i);
assert.match(helpOfferSql, /help_request_messages_insert_active_participant[\s\S]*sender_id=\(select auth\.uid\(\)\)[\s\S]*conversation\.status='active'/i);
assert.doesNotMatch(helpOfferSql, /public\.companionship_messages|public\.companionship_connections/i);
assert.match(helpOfferSql, /preserve\/export consent and conversation history/i);

const executablePreflight = helpOfferPreflight.replace(/^\s*--.*$/gm, "").trim();
const preflightStatements = executablePreflight.split(";").map((statement) => statement.trim()).filter(Boolean);
assert.ok(preflightStatements.length >= 7);
preflightStatements.forEach((statement) => assert.match(statement, /^(select|with)\b/i, "Preflight must remain read-only."));
assert.match(helpOfferPreflight, /has_table_privilege/);
assert.match(helpOfferPreflight, /has_column_privilege/);
assert.match(helpOfferPreflight, /pg_auth_members/);
assert.match(helpOfferPreflight, /pg_has_role\(current_user,'postgres','MEMBER'\)/);
assert.match(helpOfferPreflight, /has_schema_privilege\(current_user,'public','CREATE'\)/);
assert.match(helpOfferPreflight, /pg_get_functiondef/);
assert.match(helpOfferPreflight, /pg_policies/);
assert.match(helpOfferReviewDoc, /one accepted helper per request/i);
assert.match(helpOfferReviewDoc, /third-account privacy test deferred/i);
assert.match(helpOfferReviewDoc, /close the conversation and verify new messages fail/i);
assert.match(html, /const companionshipListingColumns = "id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at"/);

// Community Board reads and owner-scoped mutations match the deployment SQL.
assert.match(html, /\.from\("community_posts"\)\s*\n\s*\.select\("id, author_id, body, created_at"\)/);
assert.match(html, /\.order\("created_at", \{ ascending: false \}\)\s*\.order\("id", \{ ascending: false \}\)\s*\.limit\(COMMUNITY_POST_PAGE_SIZE \+ 1\)/,
  "Community pages must preserve newest-first ordering with a stable id tie-breaker and lookahead row.");
assert.match(communityPostLoadFlow, /communityPostCursorFilter\(requestedCursor\)/);
assert.match(communityPostLoadFlow, /mergeCommunityPostPages\(communityPostRows, page\.rows\)/,
  "Appended community pages must deduplicate posts by id.");
assert.match(html, /id="community-post-load-more"[^>]*hidden>Load more posts/);
assert.match(html, /\.community-post-load-more\[hidden\]\s*\{\s*display:\s*none;/,
  "The load-more button's hidden state must override the shared .button display rule.");
assert.match(html, /id="community-post-page-error" role="alert" hidden/);
assert.match(html, /communityPostLoadMore\.addEventListener\("click", \(\) => \{ void loadCommunityPosts\(\{ append: true \}\); \}\)/);
assert.match(html, /\.from\("community_posts"\)\s*\.insert\(\{ author_id: user\.id, body \}\)/);
assert.match(html, /\.from\("community_posts"\)\s*\.delete\(\)[\s\S]*?\.eq\("author_id", user\.id\)/);
assert.match(communityPostDeleteFlow, /\.from\("community_posts"\)\s*\.delete\(\)\s*\.eq\("id", postId\)\s*\.eq\("author_id", user\.id\)\s*\.select\("id"\)\s*\.maybeSingle\(\)/);
assert.match(communityPostSubmitFlow, /await loadCommunityPosts\(\)/, "Publishing or editing a post should reload persisted community data.");
assert.match(communityPostDeleteFlow, /await loadCommunityPosts\(\)/, "Deleting a post should reload persisted community data.");
assert.match(html, /editButton\.dataset\.postEditId = post\.id/);
assert.match(html, /async function submitCommunityPost\(event\)[\s\S]*?supabase\.auth\.getUser\(\)[\s\S]*?user\.id !== authorId/);
assert.match(html, /\.from\("community_posts"\)\s*\.update\(\{ body \}\)[\s\S]*?\.eq\("id", postId\)[\s\S]*?\.eq\("author_id", user\.id\)[\s\S]*?\.maybeSingle\(\)/);
assert.match(html, /if \(!data\) throw new Error\("Your post was not found or could not be edited by the current policy\."\)/);
assert.match(communityPostLoadFlow, /communityPostRows = append\s*\? mergeCommunityPostPages\(communityPostRows, page\.rows\)\s*: mergeCommunityPostPages\(\[\], page\.rows\);\s*communityPostCursor = page\.cursor;\s*communityPostHasMore = page\.hasMore/);
assert.match(communityPostLoadFlow, /if \(append\) \{\s*communityPostPageError\.textContent = `Older posts could not be loaded\./);
assert.match(html, /Array\.from\(body\)\.length > 1000/);
assert.match(html, /communityPostCancel\.addEventListener\("click", cancelCommunityPostEdit\)/);
assert.match(html, /editingCommunityPostId = null;[\s\S]*?communityPostSubmit\.textContent = "Publish post"[\s\S]*?communityPostCancel\.hidden = true/);
assert.match(communitySql, /create table public\.community_posts/i);
assert.match(communitySql, /grant insert \(author_id, body\) on table public\.community_posts to authenticated/i);
assert.match(communitySql, /with check \(author_id = \(select auth\.uid\(\)\)\)/i);
assert.match(communityEditProposal, /grant update \(body\) on table public\.community_posts to authenticated/i);
assert.match(communityEditProposal, /create policy community_posts_update_own[\s\S]*?for update[\s\S]*?using \(author_id = \(select auth\.uid\(\)\)\)[\s\S]*?with check \(author_id = \(select auth\.uid\(\)\)\)/i);
assert.doesNotMatch(communityEditProposal, /grant update on table public\.community_posts to authenticated/i);

// Messaging uses connection-scoped Supabase queries and has no sample Map data.
assert.doesNotMatch(html, /companionshipConversations|Fictional demo conversation|demo only/);
assert.doesNotMatch(html, /two-account browser verification is still pending/i);
assert.match(html, /\.from\("companionship_messages"\)\s*\.select\(companionshipMessageColumns\)[\s\S]*?\.eq\("connection_id", connectionId\)[\s\S]*?\.order\("created_at", \{ ascending: true \}\)[\s\S]*?\.order\("id", \{ ascending: true \}\)[\s\S]*?\.range\(start, start \+ pageSize - 1\)/);
assert.match(html, /\.from\("companionship_messages"\)\s*\.insert\(\{ connection_id: connectionId, sender_id: user\.id, body: text \}\)/);
assert.match(html, /connection\.requester_id === user\.id \|\| connection\.recipient_id === user\.id/);
assert.match(html, /currentConnection\?\.status !== "accepted"/);
assert.match(html, /openButton\.dataset\.connectionChatId = row\.id/);
assert.match(html, /companionshipChatSendVersion/);
assert.match(html, /companionshipChatRefresh\.addEventListener/);
assert.match(html, /if \(!\/\\S\/u\.test\(text\)\)/);
assert.match(html, /Array\.from\(text\)\.length > 500/);
assert.match(html, /id="companion-chat-loading"[\s\S]*id="companion-chat-empty"[\s\S]*id="companion-chat-error"/);

// Messaging proposal: bounded content, chronological index, RLS, least privilege.
assert.match(messagingSql, /begin;[\s\S]*create table public\.companionship_messages/i);
assert.match(messagingSql, /connection_id uuid not null[\s\S]*references public\.companionship_connections\(id\)/i);
assert.match(messagingSql, /sender_id uuid not null[\s\S]*references auth\.users\(id\)/i);
assert.match(messagingSql, /char_length\(body\) between 1 and 500[\s\S]*body ~ '\[\^\[:space:\]\]'/i);
assert.match(messagingSql, /create index companionship_messages_connection_created_idx[\s\S]*\(connection_id, created_at, id\)/i);
assert.match(messagingSql, /alter table public\.companionship_messages enable row level security/i);
assert.match(messagingSql, /revoke all on table public\.companionship_messages from public, anon, authenticated/i);
assert.match(messagingSql, /grant select on table public\.companionship_messages to authenticated/i);
assert.match(messagingSql, /grant insert \(connection_id, sender_id, body\)[\s\S]*to authenticated/i);
assert.match(messagingSql, /create policy companionship_messages_select_accepted_participant[\s\S]*status = 'accepted'[\s\S]*requester_id[\s\S]*recipient_id/i);
assert.match(messagingSql, /create policy companionship_messages_insert_accepted_participant[\s\S]*sender_id = \(select auth\.uid\(\)\)[\s\S]*status = 'accepted'[\s\S]*requester_id[\s\S]*recipient_id/i);
assert.doesNotMatch(messagingSql, /grant\s+(?:update|delete)\b/i);
assert.match(messagingSql, /commit;\s*$/i);
assert.match(messagingSql, /DEPLOYMENT STATUS:[\s\S]*reports this SQL was manually executed/i);
assert.match(messagingSql, /not migration history or proof of the current live schema/i);

// The verification file is read-only SQL text; these assertions do not run it
// or establish that any object exists in the live Supabase project.
assert.match(verificationSql, /READ-ONLY POST-DEPLOYMENT VERIFICATION QUERIES/i);
assert.match(verificationSql, /'companionship_messages'[\s\S]*'companionship_messages_connection_created_idx'/i);
assert.match(verificationSql, /table_name in \('companionship_listings', 'companionship_connections', 'companionship_messages', 'community_posts'\)/i);
assert.match(verificationSql, /tablename in \('companionship_listings', 'companionship_connections', 'companionship_messages', 'community_posts'\)/i);
assert.match(verificationSql, /table_name in \('companionship_connections', 'companionship_messages', 'community_posts'\)/i);
assert.doesNotMatch(verificationSql, /^\s*(?:insert|update|delete|create|alter|drop|grant|revoke|truncate)\b/im);

// Stripe Checkout is server-created at a fixed price; webhook verification and
// durable refund reservations are required. These are source checks only.
assert.match(html, /id="alano-payment"[\s\S]*£10\.00[\s\S]*id="alano-payment-history"/);
assert.match(html, /functions\.invoke\("create-checkout-session"[\s\S]*request_id: crypto\.randomUUID\(\)/);
assert.match(html, /checkoutUrl\.hostname !== "checkout\.stripe\.com"/);
assert.match(html, /functions\.invoke\("request-refund"[\s\S]*amount_pence: amountPence/);
assert.match(html, /refundResult\.refund\?\.status === "pending_reconciliation"\s*\?\s*"Refund status is being reconciled\. Refresh shortly before requesting another refund\."/);
assert.doesNotMatch(html, /refundResult\.refund\?\.status === "pending_reconciliation"[\s\S]{0,120}Stripe accepted the refund request/i);
assert.match(html, /functions\.invoke\("cancel-checkout-session"/);
assert.match(html, /clearAlanoPaymentHistoryForUser\(session\?\.user\?\.id\)/);
assert.match(html, /currentUser\?\.id !== paymentUserId/);
assert.match(checkoutFunction, /authenticatedUser\(request\)/);
assert.match(checkoutFunction, /Object\.keys\(body\)[\s\S]*key !== "request_id"/);
assert.match(checkoutFunction, /getOrCreateCheckout\(\{ user, requestId, appBaseUrl, stripe, store:/);
assert.match(checkoutFunction, /get_or_create_alano_payment_order/);
assert.doesNotMatch(checkoutFunction, /body\.(?:amount|currency|price|success_url|cancel_url)/);
assert.match(paymentHttp, /auth\.getUser\(match\[1\]\)/);
assert.match(paymentDomain, /unit_amount: PRICE_PENCE/);
assert.match(paymentDomain, /currency: CURRENCY/);
assert.match(paymentDomain, /startsWith\("sk_test_"\)/);
assert.match(webhookFunction, /request\.text\(\)/);
assert.match(webhookFunction, /constructEventAsync\([\s\S]*signature[\s\S]*signingSecret/);
assert.match(webhookFunction, /event\.livemode !== false/);
assert.match(webhookFunction, /apply_alano_stripe_event/);
assert.match(cancellationFunction, /authenticatedUser\(request\)/);
assert.match(refundFunction, /reserve_alano_payment_refund/);
assert.match(refundFunction, /alano_payment_refunds/);
assert.match(historyFunction, /\.eq\("user_id", user\.id\)/);
assert.match(paymentProposal, /unique \(user_id, request_id\)/i);
assert.match(paymentProposal, /unique \(user_id, order_id, request_id\)/i);
assert.match(paymentProposal, /for update/i);
assert.match(paymentProposal, /returns table\(refund_id uuid, stripe_payment_intent_id text, reserved_amount integer/i);
assert.match(paymentProposal, /sum\(r\.amount\) filter \(where r\.status in/i);
assert.match(paymentProposal, /foreign key \(order_id, user_id\) references public\.alano_payment_orders\(id, user_id\)/i);
assert.match(paymentProposal, /on public\.alano_payment_orders\(user_id\) where status='pending'/i);
assert.match(paymentProposal, /get diagnostics v_count = row_count;\s*if v_count <> 1 then raise exception 'Paid event did not update exactly one order'/i);
assert.match(paymentProposal, /stripe_event_created bigint/i);
assert.match(paymentProposal, /sum\(r\.amount\) filter \(where r\.status='succeeded'\)/i);
assert.match(paymentProposal, /event_id text primary key/i);
assert.match(paymentProposal, /enable row level security/i);
assert.match(paymentProposal, /revoke all on public\.alano_payment_orders[\s\S]*from public, anon, authenticated/i);
assert.match(paymentProposal, /revoke all on table public\.alano_payment_orders, public\.alano_payment_webhook_events, public\.alano_payment_refunds from service_role/i);
assert.match(paymentProposal, /grant select \(id, user_id, amount, currency, status, refunded_amount, created_at, stripe_session_id\)[\s\S]*on table public\.alano_payment_orders to service_role/i);
assert.match(paymentProposal, /grant update \(stripe_session_id, status, updated_at\)[\s\S]*on table public\.alano_payment_orders to service_role/i);
assert.match(paymentProposal, /grant select \(id, user_id, order_id, amount, status\)[\s\S]*on table public\.alano_payment_refunds to service_role/i);
assert.match(paymentProposal, /grant update \(status, updated_at\)[\s\S]*on table public\.alano_payment_refunds to service_role/i);
assert.doesNotMatch(paymentProposal, /grant\s+(?:insert|update|delete)\s+on table public\.alano_payment_webhook_events/i);
assert.match(paymentProposal, /revoke all on function public\.get_or_create_alano_payment_order\(uuid,uuid\) from public, anon, authenticated[\s\S]*grant execute on function public\.get_or_create_alano_payment_order\(uuid,uuid\) to service_role/i);
assert.match(paymentProposal, /revoke all on function public\.reserve_alano_payment_refund\(uuid,uuid,uuid,integer\) from public, anon, authenticated[\s\S]*grant execute on function public\.reserve_alano_payment_refund\(uuid,uuid,uuid,integer\) to service_role/i);
assert.match(paymentProposal, /revoke all on function public\.attach_alano_stripe_refund\(uuid,text\) from public, anon, authenticated[\s\S]*grant execute on function public\.attach_alano_stripe_refund\(uuid,text\) to service_role/i);
assert.match(paymentProposal, /revoke all on function public\.apply_alano_stripe_event\(text,text,jsonb\) from public, anon, authenticated[\s\S]*grant execute on function public\.apply_alano_stripe_event\(text,text,jsonb\) to service_role/i);
assert.match(paymentConfig, /\[functions\.stripe-webhook\][\s\S]*verify_jwt = false/);
assert.match(paymentConfig, /\[functions\.request-refund\][\s\S]*verify_jwt = true/);
assert.match(paymentDomainTests, /refund reservation SQL avoids output-variable collisions/);
assert.match(paymentDomainTests, /missing or mismatched paid-order metadata/);
assert.match(paymentDomainTests, /roll back the event claim/);
assert.match(paymentDomainTests, /duplicate and concurrent webhook deliveries/);
assert.match(paymentDomainTests, /out-of-order refund state/);
assert.match(paymentDomainTests, /database failure returns reconciliation state/);
assert.match(paymentDomainTests, /checkout retries reuse the pending order/);
assert.match(paymentDomainTests, /expired sessions update only pending orders/);

// Local safety UI and client-domain checks. These assertions do not establish
// that the unexecuted proposal is valid on a live database.
assert.match(html, /import \{ confirmBlockSafetyUser, listBlockedSafetyUsers, submitSafetyReport, unblockSafetyUser \} from "\.\/safety-domain\.mjs"/);
assert.match(html, /id="safety-report-form"[\s\S]*maxlength="1000"/);
assert.match(html, /function fetchOwnProfile\(userId\)[\s\S]*?\.from\("profiles"\)[\s\S]*?\.eq\("id", userId\)/);
assert.match(html, /\.from\("profiles"\)\s*\.update\([\s\S]*?\.eq\("id", ownerId\)[\s\S]*?\.maybeSingle\(\)/);
assert.match(html, /openSafetyReport\("community_post", post\.id\)/);
assert.match(html, /openSafetyReport\("companionship_listing", selectedCompanionProfile\.id\)/);
assert.match(html, /openSafetyReport\("help_request", selectedRequestData\.id\)/);
assert.match(html, /openSafetyReport\("companionship_message", message\.id\)/);
assert.match(html, /openSafetyReport\("help_request_message", message\.id\)/);
assert.match(html, /openSafetyReport\("user", otherUserId\)/);
assert.match(html, /openSafetyReport\("user", offer\.user_id\)/);
assert.match(html, /confirmAndBlockSafetyUser\(otherUserId\)/);
assert.match(html, /confirmAndBlockSafetyUser\(offer\.user_id\)/);
assert.match(html, /const otherUserId = row\.requester_id === companionshipConnectionUserId[\s\S]*?Report member[\s\S]*?Block member/);
assert.match(html, /submitSafetyReport\(supabase,[\s\S]*?\{ expectedUserId: reportRequest\.expectedUserId \}\)/);
assert.match(html, /listBlockedSafetyUsers\(supabase, \{ expectedUserId: user\.id \}\)/);
assert.match(safetyDomain, /submit_alano_safety_report/);
assert.match(safetyDomain, /block_alano_user/);
assert.match(safetyDomain, /list_my_alano_blocked_users/);
assert.match(safetyDomain, /unblock_alano_user/);
assert.match(safetyDomain, /p_expected_user_id: expectedUserId \?\? actorId/);
assert.match(safetyDomain, /already submitted a report for this item/);
assert.match(safetyDomain, /report limit has been reached/);
assert.match(safetyDomain, /confirmBlockSafetyUser/);
assert.doesNotMatch(safetyDomain, /from\(["']user_safety_reports["']\)/);
assert.doesNotMatch(html, /\.from\(["'](?:alano_private\.)?(?:user_safety_reports|user_blocks)["']\)/);
assert.doesNotMatch(safetyDomain, /\.from\(["'](?:alano_private\.)?(?:user_safety_reports|user_blocks)["']\)/);
assert.match(safetyProposal, /Safety proposal preflight failed/);
assert.match(safetyProposal, /information_schema\.columns/);
assert.match(safetyProposal, /companionship_connections_response_timestamp/);
assert.match(safetyProposal, /help_request_conversations_status_time/);
assert.match(safetyProposal, /alano_private already exists/);
assert.match(safetyProposal, /alter table alano_private\.user_safety_reports enable row level security/i);
assert.match(safetyProposal, /revoke all on alano_private\.user_safety_reports from public,anon,authenticated,service_role/i);
assert.match(safetyProposal, /revoke all on alano_private\.user_blocks from public,anon,authenticated,service_role/i);
assert.match(safetyProposal, /grant select on alano_private\.user_safety_reports to service_role/i);
assert.match(safetyProposal, /current_user_blocked\(p_other_user_id uuid\)/i);
assert.doesNotMatch(safetyProposal, /grant execute on function alano_private\.users_blocked\(uuid,uuid\) to authenticated/i);
assert.match(safetyProposal, /current_user_blocks_help_request\(p_request_id uuid\)/i);
assert.match(safetyProposal, /submit_alano_safety_report\(p_expected_user_id uuid[\s\S]*?auth\.uid\(\)[\s\S]*?p_expected_user_id is distinct from v_reporter/i);
assert.match(safetyProposal, /block_alano_user\(p_expected_user_id uuid,p_blocked_user_id uuid\)[\s\S]*?p_expected_user_id is distinct from v_actor/i);
assert.match(safetyProposal, /unblock_alano_user\(p_expected_user_id uuid,p_blocked_user_id uuid\)[\s\S]*?p_expected_user_id is distinct from v_actor/i);
assert.match(safetyProposal, /list_my_alano_blocked_users\(p_expected_user_id uuid\)[\s\S]*?p_expected_user_id is distinct from auth\.uid\(\)/i);
assert.match(safetyProposal, /perform alano_private\.lock_user_pair\(v_actor,p_blocked_user_id\);[\s\S]*?delete from alano_private\.user_blocks/i);
assert.doesNotMatch(safetyProposal, /grant\s+(?:select|insert|update|delete|all)[\s\S]{0,100}user_safety_reports[\s\S]{0,100}to\s+(?:anon|authenticated)/i);
assert.match(safetyProposal, /unique\(reporter_id,target_type,target_id\)/i);
assert.match(safetyProposal, /interval '24 hours'/i);
assert.match(safetyProposal, /as restrictive for select/i);
assert.match(safetyProposal, /alano_guard_connection_block/);
assert.match(safetyProposal, /alano_guard_companion_message_block/);
assert.match(safetyProposal, /alano_guard_help_action_block/);
assert.match(safetyProposal, /alano_guard_help_conversation_block/);
assert.match(safetyProposal, /alano_guard_help_message_block/);
const helpMessageGuardStart = safetyProposal.indexOf("create function alano_private.guard_help_message_block()");
const helpMessageGuardEnd = safetyProposal.indexOf("alter function alano_private.guard_help_message_block()", helpMessageGuardStart);
assert.ok(helpMessageGuardStart >= 0 && helpMessageGuardEnd > helpMessageGuardStart);
assert.doesNotMatch(safetyProposal.slice(helpMessageGuardStart, helpMessageGuardEnd).replace(/^\s*--.*$/gm, ""), /lock_user_pair/,
  "Help-message sends hold the conversation row lock; taking the pair advisory lock there can deadlock against block_alano_user.");
assert.match(safetyTests, /unauthenticated reports fail before calling the RPC/);
assert.match(safetyTests, /report submission sends only an identity expectation/);
assert.match(safetyTests, /report identity changes fail before RPC submission/);
assert.match(safetyTests, /block confirmation cancellation has no side effects/);
assert.match(safetyTests, /account switching during the confirmation prompt prevents the block/);
assert.match(safetyTests, /blocked-list response is discarded if the signed-in account changes/);
assert.match(safetyTests, /blocking rejects invalid ids and self-blocks/);
assert.match(safetyTests, /blocked-account listing is authenticated/);
assert.match(html, /async function openSafetyReport\(targetType, targetId\) \{\s*if \(!SAFETY_REPORTING_RELEASED\)/, "Safety report UI must fail closed while reporting is unreleased.");
assert.match(safetyReportingReleaseDraft, /grant execute on function public\.block_alano_user[\s\S]*?public\.list_my_alano_blocked_users\(uuid\) to authenticated;/);
assert.doesNotMatch(safetyReportingReleaseDraft, /grant execute on function[^;]*submit_alano_safety_report/i, "Unaudited report intake must not be executable through authenticated RPC yet.");

console.log("Static source and SQL-text checks passed (no browser test, Supabase connection, live-schema verification, or database write performed).");
