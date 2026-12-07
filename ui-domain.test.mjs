import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMUNITY_POST_PAGE_SIZE,
  communityPostCursorFilter,
  createSingleFlightByKey,
  mergeCommunityPostPages,
  splitCommunityPostPage,
  submitValidatedHelpRequest,
  validateHelpRequestText
} from "./ui-domain.mjs";

test("community post cursor uses a stable timestamp and id tie-breaker", () => {
  assert.equal(
    communityPostCursorFilter({ created_at: "2026-12-03T12:30:00.123456+00:00", id: "00000000-0000-4000-8000-000000000050" }),
    "created_at.lt.2026-12-03T12:30:00.123456+00:00,and(created_at.eq.2026-12-03T12:30:00.123456+00:00,id.lt.00000000-0000-4000-8000-000000000050)"
  );
  assert.equal(communityPostCursorFilter(null), null);
});

test("community post cursor rejects malformed timestamps and ids", () => {
  assert.throws(() => communityPostCursorFilter({ created_at: "2026-12-03T00:00:00Z),id.gt.anything", id: "bad" }), /cursor is invalid/);
  assert.throws(() => communityPostCursorFilter({ created_at: "not-a-date", id: "00000000-0000-4000-8000-000000000001" }), /cursor is invalid/);
});

test("community post page splits the lookahead row and advances from the last displayed post", () => {
  const rows = Array.from({ length: COMMUNITY_POST_PAGE_SIZE + 1 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    created_at: `2026-12-03T12:${String(59 - index).padStart(2, "0")}:00.000000+00:00`
  }));
  const page = splitCommunityPostPage(rows);
  assert.equal(page.rows.length, COMMUNITY_POST_PAGE_SIZE);
  assert.equal(page.hasMore, true);
  assert.equal(page.cursor.id, rows[COMMUNITY_POST_PAGE_SIZE - 1].id);
  assert.notEqual(page.cursor.id, rows[COMMUNITY_POST_PAGE_SIZE].id);
  assert.equal(splitCommunityPostPage(rows.slice(0, 2), 50).hasMore, false);
});

test("community post pages deduplicate by id and preserve newest-first microsecond order", () => {
  const oldPost = { id: "00000000-0000-4000-8000-000000000001", created_at: "2026-12-03T12:00:00.123455Z", body: "old" };
  const duplicate = { ...oldPost, body: "latest row" };
  const newerMicros = { id: "00000000-0000-4000-8000-000000000002", created_at: "2026-12-03T12:00:00.123456Z", body: "newer" };
  const tiedId = { id: "00000000-0000-4000-8000-000000000003", created_at: newerMicros.created_at, body: "tie" };
  const merged = mergeCommunityPostPages([oldPost, newerMicros], [duplicate, tiedId]);
  assert.deepEqual(merged.map((post) => post.id), [tiedId.id, newerMicros.id, oldPost.id]);
  assert.equal(merged.filter((post) => post.id === oldPost.id).length, 1);
  assert.equal(merged[2].body, "latest row");
});

test("help-request text validation trims both fields", () => {
  assert.deepEqual(validateHelpRequestText("  Groceries  ", "  A little help, please.  "), {
    valid: true,
    value: { title: "Groceries", description: "A little help, please." }
  });
});

test("whitespace-only help-request title fails on the title field first", () => {
  assert.deepEqual(validateHelpRequestText(" \t\n ", "A description"), {
    valid: false,
    field: "title"
  });
});

test("whitespace-only help-request description fails on the description field", () => {
  assert.deepEqual(validateHelpRequestText("A title", " \t\n "), {
    valid: false,
    field: "description"
  });
});

test("invalid help-request text prevents the database submission callback", () => {
  let databaseCalls = 0;
  const result = submitValidatedHelpRequest("A title", " \t ", () => {
    databaseCalls += 1;
  });

  assert.deepEqual(result, { valid: false, field: "description" });
  assert.equal(databaseCalls, 0);
});

test("valid help-request text submits trimmed fields", async () => {
  let submitted;
  const result = submitValidatedHelpRequest(" Title ", " Description ", (value) => {
    submitted = value;
    return Promise.resolve("saved");
  });

  assert.equal(result.valid, true);
  assert.deepEqual(submitted, { title: "Title", description: "Description" });
  assert.equal(await result.result, "saved");
});

test("simultaneous cancellation requests for one order share an in-flight request", async () => {
  let resolveRequest;
  let calls = 0;
  const cancelOnce = createSingleFlightByKey(() => {
    calls += 1;
    return new Promise((resolve) => { resolveRequest = resolve; });
  });

  const first = cancelOnce("order-a");
  const second = cancelOnce("order-a");
  await Promise.resolve();

  assert.equal(calls, 1);
  assert.strictEqual(first, second);
  resolveRequest({ data: { status: "pending" } });
  await Promise.all([first, second]);
});

test("a settled nonterminal cancellation result does not block a user retry", async () => {
  let calls = 0;
  const cancelOnce = createSingleFlightByKey(async () => {
    calls += 1;
    return { data: { status: calls === 1 ? "pending_verification" : "expired" } };
  });

  assert.equal((await cancelOnce("order-a")).data.status, "pending_verification");
  assert.equal((await cancelOnce("order-a")).data.status, "expired");
  assert.equal(calls, 2);
});

test("a rejected cancellation request is removed so it can be retried", async () => {
  let calls = 0;
  const cancelOnce = createSingleFlightByKey(async () => {
    calls += 1;
    if (calls === 1) throw new Error("temporary failure");
    return { data: { status: "expired" } };
  });

  await assert.rejects(cancelOnce("order-a"), /temporary failure/);
  assert.equal((await cancelOnce("order-a")).data.status, "expired");
  assert.equal(calls, 2);
});

test("cancellation requests for different orders are independent", async () => {
  const calls = [];
  const cancelOnce = createSingleFlightByKey(async (orderId) => {
    calls.push(orderId);
    return orderId;
  });

  assert.deepEqual(await Promise.all([cancelOnce("order-a"), cancelOnce("order-b")]), ["order-a", "order-b"]);
  assert.deepEqual(calls.sort(), ["order-a", "order-b"]);
});
