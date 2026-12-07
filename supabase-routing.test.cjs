const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const source = readFileSync(path.join(__dirname, "supabase.js"), "utf8");
const packageJson = JSON.parse(readFileSync(path.join(__dirname, "package.json"), "utf8"));
const packageLock = JSON.parse(readFileSync(path.join(__dirname, "package-lock.json"), "utf8"));
const start = source.indexOf("export function selectSupabaseConfig(");
const end = source.indexOf("\n}\n\nconst supabaseConfigTarget", start);
assert.ok(start >= 0 && end > start, "The pure config selector must remain available for local tests.");

const selectorSource = source.slice(start, end + 2).replace("export function", "function");
const sandbox = {};
vm.runInNewContext(`${selectorSource}\nglobalThis.selectSupabaseConfig = selectSupabaseConfig;`, sandbox);
const selectSupabaseConfig = sandbox.selectSupabaseConfig;

const localConfig = { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_PUBLISHABLE_KEY: "local-test-placeholder" };
const hostedConfig = { SUPABASE_URL: "https://hosted.example.invalid", SUPABASE_PUBLISHABLE_KEY: "hosted-test-placeholder" };

function resolveConfiguration(location, productionOrigin = null) {
  const target = selectSupabaseConfig(location, productionOrigin);
  return target === "local" ? localConfig : hostedConfig;
}

test("browser Supabase CDN import matches the exact locked project dependency", () => {
  const lockedVersion = packageLock.packages["node_modules/@supabase/supabase-js"]?.version;
  const declaredVersion = packageJson.dependencies?.["@supabase/supabase-js"];
  const browserImport = source.match(/^import \{ createClient \} from "https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@(\d+\.\d+\.\d+)\/\+esm";$/m);
  assert.equal(declaredVersion, `^${lockedVersion}`, "The package declaration should identify the locked compatible release line.");
  assert.ok(browserImport, "Browser import must use an explicit CDN version.");
  assert.equal(browserImport[1], lockedVersion, "Browser CDN and lockfile versions must stay aligned.");
  assert.equal((source.match(/@supabase\/supabase-js@/g) || []).length, 1, "Use only one Supabase JS browser import path.");
});

test("the exact Alano localhost origin selects hosted staging configuration", () => {
  assert.strictEqual(resolveConfiguration({ protocol: "http:", hostname: "localhost", origin: "http://localhost:50585" }), hostedConfig);
});

test("other HTTP localhost ports retain local configuration", () => {
  assert.strictEqual(resolveConfiguration({ protocol: "http:", hostname: "localhost", origin: "http://localhost:50586" }), localConfig);
  assert.strictEqual(resolveConfiguration({ protocol: "http:", hostname: "localhost", origin: "http://localhost" }), localConfig);
});

test("HTTP IPv4 loopback selects local configuration", () => {
  assert.strictEqual(resolveConfiguration({ protocol: "http:", hostname: "127.0.0.1", origin: "http://127.0.0.1:50585" }), localConfig);
});

test("HTTP IPv6 loopback selects local configuration", () => {
  assert.strictEqual(resolveConfiguration({ protocol: "http:", hostname: "[::1]", origin: "http://[::1]:50585" }), localConfig);
});

test("HTTPS localhost fails closed with an explicit unsupported-origin message", () => {
  assert.throws(
    () => resolveConfiguration({ protocol: "https:", hostname: "localhost", origin: "https://localhost:50585" }),
    /HTTPS localhost is not configured for local Supabase/
  );
});

test("unrecognised preview hosts fail closed instead of selecting hosted configuration", () => {
  assert.throws(
    () => resolveConfiguration({ protocol: "https:", hostname: "alano-preview.example.invalid", origin: "https://alano-preview.example.invalid" }),
    /No Supabase configuration is approved for this origin/
  );
});

test("hosted configuration is selected only for an exact explicitly approved origin", () => {
  const approvedOrigin = "https://alano.example.invalid";
  assert.strictEqual(
    resolveConfiguration({ protocol: "https:", hostname: "alano.example.invalid", origin: approvedOrigin }, approvedOrigin),
    hostedConfig
  );
  assert.throws(
    () => resolveConfiguration({ protocol: "https:", hostname: "preview.example.invalid", origin: "https://preview.example.invalid" }, approvedOrigin),
    /No Supabase configuration is approved for this origin/
  );
});
