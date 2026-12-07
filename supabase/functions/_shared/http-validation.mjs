export async function parseJsonObject(request) {
  let value;
  try {
    value = await request.json();
  } catch {
    throw new Error("Invalid request body");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid request body");
  }
  return value;
}

export function paymentErrorStatus(error) {
  const message = error instanceof Error ? error.message : "Request failed";
  if (/authentication/i.test(message)) return 401;
  if (/only request_id is accepted/i.test(message)) return 400;
  if (/not found|refundable|exceeds|invalid|valid/i.test(message)) return 400;
  return 500;
}
