export function validateHelpRequestText(title, description) {
  const normalizedTitle = String(title ?? "").trim();
  const normalizedDescription = String(description ?? "").trim();

  if (!normalizedTitle) return { valid: false, field: "title" };
  if (!normalizedDescription) return { valid: false, field: "description" };

  return {
    valid: true,
    value: { title: normalizedTitle, description: normalizedDescription }
  };
}

export function submitValidatedHelpRequest(title, description, submit) {
  const validation = validateHelpRequestText(title, description);
  if (!validation.valid) return validation;
  return { valid: true, result: submit(validation.value) };
}

export const COMMUNITY_POST_PAGE_SIZE = 50;

export function communityPostCursorFilter(cursor) {
  if (!cursor) return null;
  const timestamp = String(cursor.created_at ?? "");
  const id = String(cursor.id ?? "");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp)
    || !Number.isFinite(Date.parse(timestamp))
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new TypeError("Community post cursor is invalid.");
  }
  return `created_at.lt.${timestamp},and(created_at.eq.${timestamp},id.lt.${id})`;
}

export function splitCommunityPostPage(page, pageSize = COMMUNITY_POST_PAGE_SIZE) {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) {
    throw new TypeError("Community post page size must be a positive integer.");
  }
  const rows = Array.isArray(page) ? page.slice(0, pageSize) : [];
  const last = rows.at(-1);
  return {
    rows,
    hasMore: Array.isArray(page) && page.length > pageSize,
    cursor: last ? { created_at: last.created_at, id: last.id } : null
  };
}

function communityPostTimestampMicros(value) {
  const timestamp = String(value ?? "");
  const match = timestamp.match(/\.(\d+)(?=Z|[+-]\d{2}:\d{2}$)/);
  const millis = Date.parse(timestamp);
  if (!Number.isFinite(millis)) return null;
  const remainingMicros = match ? Number((match[1] + "000000").slice(3, 6)) : 0;
  return BigInt(millis) * 1000n + BigInt(remainingMicros);
}

export function mergeCommunityPostPages(existing, incoming) {
  const unique = new Map();
  for (const post of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    if (post && typeof post.id === "string") unique.set(post.id, post);
  }
  return [...unique.values()].sort((left, right) => {
    const leftTime = communityPostTimestampMicros(left.created_at);
    const rightTime = communityPostTimestampMicros(right.created_at);
    if (leftTime !== null && rightTime !== null && leftTime !== rightTime) {
      return leftTime > rightTime ? -1 : 1;
    }
    if (left.created_at !== right.created_at) return String(left.created_at) > String(right.created_at) ? -1 : 1;
    return left.id === right.id ? 0 : left.id > right.id ? -1 : 1;
  });
}

export function createSingleFlightByKey(run) {
  const inFlight = new Map();

  return (key) => {
    if (inFlight.has(key)) return inFlight.get(key);

    const promise = Promise.resolve().then(() => run(key));
    inFlight.set(key, promise);

    const clear = () => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    };
    promise.then(clear, clear);

    return promise;
  };
}
