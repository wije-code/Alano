// Allowed Alano app base URLs, from ALANO_APP_ORIGINS (comma-separated) or the
// older single ALANO_APP_ORIGIN. Each entry is a base URL and may include a path,
// e.g. "http://localhost:50585,https://wije-code.github.io/Alano/".

export function parseAppBaseUrls(configured) {
  const entries = String(configured ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  return entries.map((entry) => {
    const url = new URL(entry);
    if (url.protocol !== "https:" && url.hostname !== "localhost") {
      throw new Error("App origins must use HTTPS");
    }
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    url.search = "";
    url.hash = "";
    return url;
  });
}

/** The Access-Control-Allow-Origin value for a request: its Origin if allowed, else the first configured origin. */
export function allowedCorsOrigin(configured, requestOrigin) {
  let urls;
  try {
    urls = parseAppBaseUrls(configured);
  } catch {
    return "null";
  }
  if (!urls.length) return "null";
  const match = urls.find((url) => url.origin === requestOrigin);
  return (match ?? urls[0]).origin;
}

/** The app base URL Stripe should return to: the configured one matching the request's Origin, else the first. */
export function selectAppBaseUrl(configured, requestOrigin) {
  const urls = parseAppBaseUrls(configured);
  if (!urls.length) throw new Error("ALANO_APP_ORIGINS is not configured");
  return (urls.find((url) => url.origin === requestOrigin) ?? urls[0]).href;
}
