import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { validateProductionOrigins } from "./origin-policy";

describe("production origin policy", () => {
  it("rejects development defaults in production", () => {
    assert.throws(
      () => validateProductionOrigins("production", "http://localhost:3000", ["http://localhost:3000"]),
      /APP_URL/,
    );
  });

  it("rejects mixed-scheme, wildcard, or untrusted CORS origins", () => {
    for (const origin of ["http://app.example.com", "*", "https://localhost:3000", "https://app.example.com/path"]) {
      assert.throws(
        () => validateProductionOrigins("production", "https://app.example.com", [origin]),
        /CORS_ORIGINS/,
      );
    }
  });

  it("requires frontend origin in CORS allowlist", () => {
    assert.throws(
      () => validateProductionOrigins("production", "https://app.example.com", ["https://admin.example.com"]),
      /include the APP_URL/,
    );
  });

  it("rejects URLs with credentials, query strings or fragments", () => {
    for (const value of [
      "https://user:pass@app.example.com",
      "https://app.example.com?a=b",
      "https://app.example.com/#frag",
      "https://app.example.com/path",
    ]) {
      assert.throws(
        () => validateProductionOrigins("production", value, ["https://app.example.com"]),
        /APP_URL/,
      );
    }
  });

  it("allows valid multiple production HTTPS origins", () => {
    assert.doesNotThrow(() => validateProductionOrigins(
      "production",
      "https://app.example.com",
      ["https://app.example.com", "https://admin.example.com"],
    ));
  });

  it("does not restrict local development or test", () => {
    for (const environment of ["development", "test"]) {
      assert.doesNotThrow(() => validateProductionOrigins(
        environment,
        "http://localhost:3000",
        ["http://localhost:3000"],
      ));
    }
  });
});
