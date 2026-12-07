import test from "node:test";
import assert from "node:assert/strict";
import {
  blockSafetyUser,
  confirmBlockSafetyUser,
  listBlockedSafetyUsers,
  submitSafetyReport,
  unblockSafetyUser,
  validateSafetyReport
} from "../../../safety-domain.mjs";

const USER = "123e4567-e89b-42d3-a456-426614174000";
const OTHER = "123e4567-e89b-42d3-a456-426614174001";
const TARGET = "123e4567-e89b-42d3-a456-426614174002";

function fakeClient({ user = USER, rpcData = "123e4567-e89b-42d3-a456-426614174003", rpcError = null } = {}) {
  const calls = [];
  return {
    calls,
    auth: { getUser: async () => ({ data: { user: user ? { id: user } : null }, error: null }) },
    rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: rpcData, error: rpcError };
    }
  };
}

test("report validation accepts only supported UUID targets, reasons and bounded details", () => {
  assert.deepEqual(validateSafetyReport({
    targetType: "community_post", targetId: TARGET, reason: "spam", details: "  repetitive  "
  }), { targetType: "community_post", targetId: TARGET, reason: "spam", details: "repetitive" });
  for (const input of [
    { targetType: "unknown", targetId: TARGET, reason: "spam" },
    { targetType: "user", targetId: "not-uuid", reason: "spam" },
    { targetType: "user", targetId: TARGET, reason: "unknown" },
    { targetType: "user", targetId: TARGET, reason: "spam", details: "x".repeat(1001) }
  ]) assert.throws(() => validateSafetyReport(input));
});

test("unauthenticated reports fail before calling the RPC", async () => {
  const client = fakeClient({ user: null });
  await assert.rejects(submitSafetyReport(client, { targetType: "user", targetId: OTHER, reason: "other" }), /Sign in/);
  assert.equal(client.calls.length, 0);
});

test("report submission sends only an identity expectation; the server derives the reporter", async () => {
  const client = fakeClient();
  await submitSafetyReport(client, { targetType: "user", targetId: OTHER, reason: "harassment" });
  assert.deepEqual(client.calls, [{
    name: "submit_alano_safety_report",
    args: { p_expected_user_id: USER, p_target_type: "user", p_target_id: OTHER, p_reason: "harassment", p_details: null }
  }]);
  assert.equal(Object.hasOwn(client.calls[0].args, "reporter_id"), false);
});

test("report identity changes fail before RPC submission", async () => {
  const client = fakeClient({ user: OTHER });
  await assert.rejects(submitSafetyReport(client, { targetType: "user", targetId: TARGET, reason: "other" }, { expectedUserId: USER }), /account changed/);
  assert.equal(client.calls.length, 0);
});

test("report RPC errors are surfaced and malformed acknowledgements rejected", async () => {
  const failed = fakeClient({ rpcError: new Error("duplicate") });
  await assert.rejects(submitSafetyReport(failed, { targetType: "user", targetId: OTHER, reason: "other" }), /duplicate/);
  const duplicate = fakeClient({ rpcError: Object.assign(new Error("internal constraint name"), { code: "23505" }) });
  await assert.rejects(submitSafetyReport(duplicate, { targetType: "user", targetId: OTHER, reason: "other" }), /already submitted/);
  const limited = fakeClient({ rpcError: Object.assign(new Error("internal limit"), { code: "54000" }) });
  await assert.rejects(submitSafetyReport(limited, { targetType: "user", targetId: OTHER, reason: "other" }), /limit has been reached/);
  const malformed = fakeClient({ rpcData: { report_id: TARGET } });
  await assert.rejects(submitSafetyReport(malformed, { targetType: "user", targetId: OTHER, reason: "other" }), /not acknowledged/);
});

test("blocking rejects invalid ids and self-blocks before RPC", async () => {
  const client = fakeClient();
  await assert.rejects(blockSafetyUser(client, "bad"), /invalid/);
  await assert.rejects(blockSafetyUser(client, USER), /own account/);
  assert.equal(client.calls.length, 0);
});

test("blocking invokes only the caller-scoped block RPC", async () => {
  const client = fakeClient({ rpcData: true });
  assert.equal(await blockSafetyUser(client, OTHER), true);
  assert.deepEqual(client.calls, [{ name: "block_alano_user", args: { p_expected_user_id: USER, p_blocked_user_id: OTHER } }]);
  const unconfirmed = fakeClient({ rpcData: false });
  await assert.rejects(blockSafetyUser(unconfirmed, OTHER), /not confirmed/);
  const changed = fakeClient({ user: OTHER });
  await assert.rejects(blockSafetyUser(changed, TARGET, { expectedUserId: USER }), /account changed/);
  assert.equal(changed.calls.length, 0);
});

test("unauthenticated block and unblock attempts fail before calling an RPC", async () => {
  const client = fakeClient({ user: null });
  await assert.rejects(blockSafetyUser(client, OTHER), /Sign in/);
  await assert.rejects(unblockSafetyUser(client, OTHER), /Sign in/);
  assert.equal(client.calls.length, 0);
});

test("block confirmation cancellation has no side effects", async () => {
  const client = fakeClient();
  let confirmed = 0;
  let blocked = 0;
  assert.equal(await confirmBlockSafetyUser(client, OTHER, {
    confirmBlock: async () => { confirmed += 1; return false; },
    onBlocked: () => { blocked += 1; }
  }), false);
  assert.equal(confirmed, 1);
  assert.equal(blocked, 0);
  assert.equal(client.calls.length, 0);
});

test("confirmed block notifies the UI only after server confirmation", async () => {
  const client = fakeClient({ rpcData: true });
  const notifications = [];
  assert.equal(await confirmBlockSafetyUser(client, OTHER, {
    confirmBlock: () => true,
    onBlocked: (id) => notifications.push(id)
  }), true);
  assert.deepEqual(notifications, [OTHER]);
  const failed = fakeClient({ rpcError: new Error("blocked by policy") });
  await assert.rejects(confirmBlockSafetyUser(failed, OTHER, {
    confirmBlock: () => true,
    onBlocked: (id) => notifications.push(id)
  }), /blocked by policy/);
  assert.deepEqual(notifications, [OTHER]);
});

test("account switching during the confirmation prompt prevents the block", async () => {
  let authCalls = 0;
  const client = {
    calls: [],
    auth: { getUser: async () => ({ data: { user: { id: ++authCalls === 1 ? USER : OTHER } }, error: null }) },
    rpc: async (...args) => { client.calls.push(args); return { data: true, error: null }; }
  };
  await assert.rejects(confirmBlockSafetyUser(client, TARGET, { confirmBlock: () => true }), /account changed/);
  assert.equal(client.calls.length, 0);
});

test("blocked-account listing is authenticated and malformed results are not trusted", async () => {
  const unauthenticated = fakeClient({ user: null });
  await assert.rejects(listBlockedSafetyUsers(unauthenticated), /Sign in/);
  assert.equal(unauthenticated.calls.length, 0);
  const client = fakeClient({ rpcData: [{ blocked_user_id: OTHER }, { blocked_user_id: "bad" }, {}] });
  await assert.rejects(listBlockedSafetyUsers(client), /invalid data/);
  assert.deepEqual(client.calls[0], { name: "list_my_alano_blocked_users", args: { p_expected_user_id: USER } });
  const valid = fakeClient({ rpcData: [{ blocked_user_id: OTHER }] });
  assert.deepEqual(await listBlockedSafetyUsers(valid), [{ blocked_user_id: OTHER }]);
});

test("blocked-list response is discarded if the signed-in account changes", async () => {
  let authCalls = 0;
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: ++authCalls === 1 ? USER : OTHER } }, error: null }) },
    rpc: async () => ({ data: [{ blocked_user_id: TARGET }], error: null })
  };
  await assert.rejects(listBlockedSafetyUsers(client), /account changed while loading/);
});

test("unblock invokes caller-scoped RPC after authentication", async () => {
  const client = fakeClient({ rpcData: true });
  assert.equal(await unblockSafetyUser(client, OTHER), true);
  assert.deepEqual(client.calls[0], { name: "unblock_alano_user", args: { p_expected_user_id: USER, p_blocked_user_id: OTHER } });
  const malformed = fakeClient({ rpcData: "true" });
  await assert.rejects(unblockSafetyUser(malformed, OTHER), /could not be verified/);
});

test("unblock identity changes fail before RPC submission", async () => {
  const client = fakeClient({ user: OTHER });
  await assert.rejects(unblockSafetyUser(client, TARGET, { expectedUserId: USER }), /account changed/);
  assert.equal(client.calls.length, 0);
});

test("block-list and unblock RPC errors are surfaced", async () => {
  const client = fakeClient({ rpcError: new Error("not authorized") });
  await assert.rejects(listBlockedSafetyUsers(client), /not authorized/);
  await assert.rejects(unblockSafetyUser(client, OTHER), /not authorized/);
  assert.equal(client.calls.length, 2);
});
