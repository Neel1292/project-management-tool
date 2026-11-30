import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  configureMailerForEnvironment,
  createResendMailer,
  mailer,
  resetMailer,
  setMailer,
} from "./mailer";

afterEach(() => resetMailer());

describe("production verification mail delivery", () => {
  it("refuses to launch production with no provider", () => {
    assert.throws(
      () => configureMailerForEnvironment("production", { apiKey: "", from: "" }),
      /Production email delivery is not configured/,
    );
    assert.throws(
      () => configureMailerForEnvironment("production", { apiKey: "key", from: "" }),
      /Production email delivery is not configured/,
    );
  });

  it("allows console delivery only in development", () => {
    assert.doesNotThrow(() =>
      configureMailerForEnvironment("development", { apiKey: "", from: "" }),
    );
  });

  it("delivers to the transactional provider without logging the token", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const stub = (async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), init });
      return new Response(JSON.stringify({ id: "email_123" }), { status: 200 });
    }) as typeof fetch;

    setMailer(createResendMailer({
      apiKey: "test-api-key",
      from: "WorkSphere <verify@example.org>",
      fetchImpl: stub,
    }));
    await mailer.sendVerification("person@example.org", "https://app.example.org/verify-email?token=secret&next=1");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "https://api.resend.com/emails");
    assert.equal((requests[0].init?.headers as Record<string, string>).Authorization, "Bearer test-api-key");
    const body = JSON.parse(String(requests[0].init?.body));
    assert.deepEqual(body.to, ["person@example.org"]);
    assert.match(body.html, /token=secret&amp;next=1/);
    assert.doesNotMatch(body.html, /token=secret&next=1/);
  });

  it("returns a generic error when the provider fails", async () => {
    const stub = (async () => new Response("rejected", { status: 429 })) as typeof fetch;
    const sender = createResendMailer({
      apiKey: "test-api-key",
      from: "verify@example.org",
      fetchImpl: stub,
    });
    await assert.rejects(
      () => Promise.resolve(sender.sendVerification("person@example.org", "https://example.org/t?secret")),
      /HTTP 429/,
    );
  });
});
