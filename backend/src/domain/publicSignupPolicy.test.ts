import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assertPublicSignupAllowed } from "./publicSignupPolicy";

describe("public signup isolation boundary", () => {
  it("rejects all self-service signup in production, regardless of intended role", () => {
    assert.throws(
      () => assertPublicSignupAllowed("production"),
      (error: unknown) => {
        assert.equal((error as { status?: number }).status, 403);
        assert.match((error as Error).message, /registration is temporarily unavailable/i);
        return true;
      },
    );
  });

  it("preserves existing development and test signup flows", () => {
    assert.doesNotThrow(() => assertPublicSignupAllowed("development"));
    assert.doesNotThrow(() => assertPublicSignupAllowed("test"));
  });
});
