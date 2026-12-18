import test from "node:test";
import assert from "node:assert/strict";
import { allowedCorsOrigin, parseAppBaseUrls, selectAppBaseUrl } from "./app-origins.mjs";

const configured = "http://localhost:50585, https://wije-code.github.io/Alano/";

test("App origins accept HTTPS or localhost and normalise paths", () => {
  assert.deepEqual(parseAppBaseUrls(configured).map((url) => url.href), [
    "http://localhost:50585/", "https://wije-code.github.io/Alano/"
  ]);
  assert.equal(parseAppBaseUrls("https://alano.example/app").at(0).href, "https://alano.example/app/");
  assert.throws(() => parseAppBaseUrls("http://attacker.example"), /HTTPS/);
  assert.deepEqual(parseAppBaseUrls(""), []);
});

test("CORS echoes only allowed origins", () => {
  assert.equal(allowedCorsOrigin(configured, "https://wije-code.github.io"), "https://wije-code.github.io");
  assert.equal(allowedCorsOrigin(configured, "http://localhost:50585"), "http://localhost:50585");
  assert.equal(allowedCorsOrigin(configured, "https://attacker.example"), "http://localhost:50585");
  assert.equal(allowedCorsOrigin(configured, null), "http://localhost:50585");
  assert.equal(allowedCorsOrigin(undefined, "https://wije-code.github.io"), "null");
  assert.equal(allowedCorsOrigin("http://attacker.example", "http://attacker.example"), "null");
});

test("Checkout returns to the requesting app's base URL, never an unlisted one", () => {
  assert.equal(selectAppBaseUrl(configured, "https://wije-code.github.io"), "https://wije-code.github.io/Alano/");
  assert.equal(selectAppBaseUrl(configured, "https://attacker.example"), "http://localhost:50585/");
  assert.throws(() => selectAppBaseUrl("", "https://wije-code.github.io"), /not configured/);
});
