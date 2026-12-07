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

// Financial-help requests and per-user action persistence.
assert.match(html, /\.from\("help_requests"\)\s*\.insert\(\{\s*user_id:\s*user\.id,[\s\S]*?status:\s*"open"/);
assert.match(html, /\.from\("help_requests"\)\s*\.select\("id, user_id, title, description, amount_requested, currency, status, created_at"\)[\s\S]*?\.neq\("user_id", user\.id\)/);
assert.match(html, /\.from\("help_request_actions"\)\s*\.select\("user_id, request_id, action, created_at, updated_at"\)[\s\S]*?\.eq\("user_id", userId\)/);
assert.match(html, /\.from\("help_request_actions"\)\s*\.update\(\{ action: "withdrawn" \}\)[\s\S]*?\.eq\("user_id", user\.id\)[\s\S]*?\.eq\("action", "offered"\)/);
assert.match(html, /function clearRequestResultsForAuthUser\(userId(?:, releaseSubmit = true)?\)[\s\S]*?requestSubmissionVersion\s*\+=\s*1[\s\S]*?#request-results[\s\S]*?replaceChildren\(\)/);
assert.match(html, /onAuthStateChange\(\(event, session\) => \{\s*clearRequestResultsForAuthUser\(session\?\.user\?\.id\)/);
assert.match(html, /const session = data\.session;\s*clearRequestResultsForAuthUser\(session\?\.user\?\.id\)/);
assert.match(html, /clearRequestResultsForAuthUser\(data\?\.user\?\.id\)/);
assert.match(html, /signoutButton\.addEventListener\("click", async \(\) => \{\s*try \{\s*clearRequestResultsForAuthUser\(null\)/);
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
assert.match(myHelpRequestManagement, /\.update\(\{ status: "closed" \}\)\s*\.eq\("id", request\.id\)\s*\.eq\("user_id", user\.id\)\s*\.eq\("status", "open"\)/);
assert.match(renderMyHelpRequests, /request\.status === "open"[\s\S]*?dataset\.requestAction = "close"/);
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

assert.match(html, /\.from\("help_request_actions"\)\s*\n\s*\.upsert\(\{ user_id: user\.id, request_id: request\.id, action \}, \{ onConflict: "user_id,request_id" \}\)/);
assert.match(html, /const companionshipListingColumns = "id, user_id, display_name, role, introduction, interests, virtual_formats, is_active, created_at"/);

// Community Board reads and owner-scoped mutations match the deployment SQL.
assert.match(html, /\.from\("community_posts"\)\s*\n\s*\.select\("id, author_id, body, created_at"\)/);
assert.match(html, /\.from\("community_posts"\)\s*\.insert\(\{ author_id: user\.id, body \}\)/);
assert.match(html, /\.from\("community_posts"\)\s*\.delete\(\)[\s\S]*?\.eq\("author_id", user\.id\)/);
assert.match(html, /editButton\.dataset\.postEditId = post\.id/);
assert.match(html, /async function submitCommunityPost\(event\)[\s\S]*?supabase\.auth\.getUser\(\)[\s\S]*?user\.id !== authorId/);
assert.match(html, /\.from\("community_posts"\)\s*\.update\(\{ body \}\)[\s\S]*?\.eq\("id", postId\)[\s\S]*?\.eq\("author_id", user\.id\)[\s\S]*?\.maybeSingle\(\)/);
assert.match(html, /if \(!data\) throw new Error\("Your post was not found or could not be edited by the current policy\."\)/);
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

console.log("Static source and SQL-text checks passed (no browser test, Supabase connection, live-schema verification, or database write performed).");
