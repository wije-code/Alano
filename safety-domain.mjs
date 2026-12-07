const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SAFETY_REPORT_REASONS = Object.freeze([
  "harassment",
  "spam",
  "threats",
  "sexual_content",
  "other"
]);

export const SAFETY_REPORT_TARGETS = Object.freeze([
  "user",
  "community_post",
  "companionship_listing",
  "companionship_message",
  "help_request",
  "help_request_message"
]);

export function validateSafetyReport({ targetType, targetId, reason, details = "" }) {
  if (!SAFETY_REPORT_TARGETS.includes(targetType)) throw new Error("Choose a supported report target.");
  if (typeof targetId !== "string" || !UUID.test(targetId)) throw new Error("The report target is invalid.");
  if (!SAFETY_REPORT_REASONS.includes(reason)) throw new Error("Choose a report reason.");
  if (typeof details !== "string") throw new Error("Report details must be text.");
  const normalizedDetails = details.trim();
  if (Array.from(normalizedDetails).length > 1000) throw new Error("Report details must be 1,000 characters or fewer.");
  return { targetType, targetId, reason, details: normalizedDetails || null };
}

async function authenticatedUserId(client) {
  const { data, error } = await client.auth.getUser();
  if (error) throw error;
  if (!data?.user?.id) throw new Error("Sign in to use safety tools.");
  return data.user.id;
}

export async function submitSafetyReport(client, input, { expectedUserId } = {}) {
  const report = validateSafetyReport(input);
  const reporterId = await authenticatedUserId(client);
  if (expectedUserId !== undefined && expectedUserId !== reporterId) {
    throw new Error("Your account changed. Reopen the report and try again.");
  }
  const { data, error } = await client.rpc("submit_alano_safety_report", {
    p_expected_user_id: expectedUserId ?? reporterId,
    p_target_type: report.targetType,
    p_target_id: report.targetId,
    p_reason: report.reason,
    p_details: report.details
  });
  if (error?.code === "23505") throw new Error("You already submitted a report for this item.");
  if (error?.code === "54000") throw new Error("The report limit has been reached. Try again later.");
  if (error) throw error;
  if (typeof data !== "string" || !UUID.test(data)) throw new Error("The report was not acknowledged by the server.");
  return data;
}

export async function blockSafetyUser(client, blockedUserId, { expectedUserId } = {}) {
  if (typeof blockedUserId !== "string" || !UUID.test(blockedUserId)) throw new Error("The account to block is invalid.");
  const actorId = await authenticatedUserId(client);
  if (expectedUserId !== undefined && actorId !== expectedUserId) throw new Error("Your account changed. Try the block again.");
  if (actorId === blockedUserId) throw new Error("You cannot block your own account.");
  const { data, error } = await client.rpc("block_alano_user", { p_expected_user_id: expectedUserId ?? actorId, p_blocked_user_id: blockedUserId });
  if (error) throw error;
  if (data !== true) throw new Error("The block was not confirmed by the server.");
  return true;
}

export async function confirmBlockSafetyUser(client, blockedUserId, { confirmBlock, onBlocked = () => {} } = {}) {
  if (typeof confirmBlock !== "function") throw new Error("A block confirmation handler is required.");
  const expectedUserId = await authenticatedUserId(client);
  if (!await confirmBlock()) return false;
  await blockSafetyUser(client, blockedUserId, { expectedUserId });
  onBlocked(blockedUserId);
  return true;
}

export async function listBlockedSafetyUsers(client, { expectedUserId } = {}) {
  const actorId = await authenticatedUserId(client);
  if (expectedUserId !== undefined && actorId !== expectedUserId) throw new Error("Your account changed. Reopen the blocked-account list.");
  const { data, error } = await client.rpc("list_my_alano_blocked_users", { p_expected_user_id: expectedUserId ?? actorId });
  if (error) throw error;
  if (await authenticatedUserId(client) !== actorId) throw new Error("Your account changed while loading blocked accounts.");
  if (!Array.isArray(data)) throw new Error("Blocked accounts could not be verified.");
  if (data.some((row) => typeof row?.blocked_user_id !== "string" || !UUID.test(row.blocked_user_id))) {
    throw new Error("The blocked-account list contains invalid data.");
  }
  return data;
}

export async function unblockSafetyUser(client, blockedUserId, { expectedUserId } = {}) {
  if (typeof blockedUserId !== "string" || !UUID.test(blockedUserId)) throw new Error("The account to unblock is invalid.");
  const actorId = await authenticatedUserId(client);
  if (expectedUserId !== undefined && actorId !== expectedUserId) throw new Error("Your account changed. Try unblocking again.");
  const { data, error } = await client.rpc("unblock_alano_user", { p_expected_user_id: expectedUserId ?? actorId, p_blocked_user_id: blockedUserId });
  if (error) throw error;
  if (typeof data !== "boolean") throw new Error("The unblock result could not be verified.");
  return data === true;
}
