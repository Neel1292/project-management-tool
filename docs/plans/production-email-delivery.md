# Production email delivery — implementation and rollout

## Why this exists
The signup and resend endpoints already create single-use verification tokens, but the original mailer only printed activation links to the API console. That made account activation unusable for real users and could expose raw tokens in deployment logs.

## New behavior
- Production startup requires both `RESEND_API_KEY` and `RESEND_FROM_EMAIL`; missing values fail before MongoDB connection or HTTP listen.
- The Resend HTTP API is used to deliver activation emails. No new runtime dependency is required; the native Node.js fetch API is used.
- Local development without provider credentials continues to use the explicitly development-only console adapter.
- Signup and resend await the mailer. On delivery failure, tokens/accounts remain pending and a generic server-side error is logged without the activation URL.
- The resend endpoint remains an account-existence-neutral `{status:"accepted"}`; failed deliveries do not reveal account status to the client.
- Sender domain verification and a provider-approved sender are operational prerequisites.

## Environment
Provide via secure deployment secrets, **not Git**:
```sh
NODE_ENV=production
RESEND_API_KEY=<set privately>
RESEND_FROM_EMAIL=WorkSphere <verify@your-verified-domain.example>
APP_URL=https://your-real-workspace-domain.example
```

## Release verification
1. Configure a verified sending domain and provider API key with least privilege.
2. Set real front-end origin in `APP_URL` and validate CORS separately.
3. Use a disposable staging MongoDB replica set and isolated vault key.
4. Sign up with an inbox you control; verify email arrival, expiry and single-use semantics.
5. Test resend with nonexistent, pending and verified email addresses; preserve indistinguishable API responses.
6. Verify no activation tokens or provider keys appear in production logs.
7. Test provider outage: no bypass of verification, and resend works after recovery.
8. Run backend tests and security smoke tests against isolated fixtures before promotion.

## Production bootstrap
A fresh production database intentionally refuses demo fixture seeding. Sign up using the existing public individual/organization signup API once the email provider is active. Before launch, confirm the organization-owner roles and workspace scoping enforce your intended first-admin policy. Public signup is **not** equivalent to a privileged global admin bootstrap.

## Not included
- Git history cleanup or vault key rotation.
- Password reset emails.
- A durable email outbox or retry worker.
- Frontend deployment or DNS/domain setup.
