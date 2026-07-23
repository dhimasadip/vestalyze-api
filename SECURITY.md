# Security — vestalyze-api

Plan §12 deliverable. Captures the security posture, the OWASP Top 10
review, dependency hygiene, secrets handling, and disclosure path.

Read alongside [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) and
[ONCALL.md](ONCALL.md).

## Reporting a Vulnerability

Email **security@vestalyze.id** with a description, reproduction steps, and
any logs. PGP key on https://vestalyze.id/.well-known/security.txt.

We commit to:

- Acknowledge within 48 hours.
- Initial assessment within 5 business days.
- Resolution timeline depends on severity (Sev 1 ≤ 7 days, Sev 2 ≤ 30 days).
- No legal action against good-faith reporters who follow this process.

## OWASP Top 10 (2021) — Current Posture

| Risk | Status | Notes |
|---|---|---|
| A01 — Broken Access Control | ✅ Mitigated | JWT-based auth ([src/plugins/auth.ts](src/plugins/auth.ts)), per-resource ownership check in every service layer, tier-gate plugin ([src/plugins/tier-gate.ts](src/plugins/tier-gate.ts)). Soft-deleted users are rejected by the auth plugin lookup. |
| A02 — Cryptographic Failures | ✅ Mitigated | Argon2id passwords. AES-256-GCM envelope encryption for MFA secrets via `ENCRYPTION_KEY` ([src/services/crypto.ts](src/services/crypto.ts)). TLS 1.3 at the LB. JWTs signed HS256 with 32+ char secret. |
| A03 — Injection | ✅ Mitigated | Drizzle ORM with parameterised queries throughout. TypeBox + Fastify validation on every route body/query/params. No string concatenation in SQL. |
| A04 — Insecure Design | ⚠️ In review | Webhook idempotency anchored on `order_id` (Phase 11). Rate-limit fails open if Redis is down — documented trade-off. Documented under "Non-Obvious Architectural Decisions" in [CLAUDE.md](CLAUDE.md). |
| A05 — Security Misconfiguration | ✅ Mitigated | `@fastify/helmet` for security headers, CORS allowlist via `CORS_ORIGINS`, secure cookies (HttpOnly + Secure in prod). Production deploys must set `COOKIE_SECURE=true`. |
| A06 — Vulnerable Components | ⚠️ Ongoing | Weekly `pnpm audit` run in CI. Dependabot PRs reviewed within 7 days for highs, 30 days for moderates. No direct dependencies on `midtrans-client`, `@sendgrid/mail`, or `firebase-admin` — all three use `fetch` directly (see "Non-Obvious Architectural Decisions"). |
| A07 — ID & Auth Failures | ✅ Mitigated | Refresh token rotation with family-wide reuse-detection (any reuse revokes the family). TOTP MFA via `otplib`. Account lockout deferred (see Known Gaps). |
| A08 — Software & Data Integrity | ✅ Mitigated | Payment webhooks signature-verified (Midtrans `SHA512(order_id+status_code+gross_amount+server_key)`, Xendit `x-callback-token` header). Drizzle migrations checked-in and reviewed. CI gated on `pnpm typecheck && pnpm test && pnpm lint`. |
| A09 — Logging & Monitoring | ✅ Mitigated | Pino structured logs, Sentry for errors, Better Stack for log search + uptime. Audit log records every auth + compliance + payment + admin event. Request IDs propagated via `x-request-id`. |
| A10 — SSRF | ✅ Mitigated | No user-supplied URL fetching. Outbound `fetch` only to fixed provider endpoints (Midtrans, Xendit, SendGrid, FCM, Zenziva, Better Stack). |

## Dependency Audit

```sh
# Run on demand
pnpm audit --audit-level moderate

# CI gate (recommended addition to .github/workflows/ci.yml):
#   - name: Audit dependencies
#     run: pnpm audit --audit-level high
```

Policy:

- **Critical / High**: fix or patch within 7 days, no exceptions.
- **Moderate**: fix within 30 days, or document the suppression in this file with the CVE + reason.
- **Low / Info**: best-effort.

Current suppressions: _none_.

## Secrets Handling

| Secret | Source | Rotation |
|---|---|---|
| `DATABASE_URL` | Railway / Fly secret | On password change |
| `REDIS_URL` | Railway / Fly secret | On password change |
| `JWT_SECRET` | Vault | Quarterly. Rotation invalidates all access tokens (15-min TTL) but not refresh tokens. |
| `ENCRYPTION_KEY` | Vault | **Do not rotate without re-encrypting MFA secrets** — see runbook in vault. |
| `MIDTRANS_SERVER_KEY` | Midtrans dashboard | On Midtrans rotation |
| `XENDIT_SECRET_KEY`, `XENDIT_CALLBACK_TOKEN` | Xendit dashboard | On Xendit rotation |
| `SENDGRID_API_KEY` | SendGrid dashboard | Quarterly |
| `FCM_SERVICE_ACCOUNT_JSON` | Google Cloud IAM | Yearly |
| `ZENZIVA_USERKEY` / `_PASSKEY` | Zenziva dashboard | Yearly |
| `INTERNAL_ADMIN_TOKEN` | Generated | **Weekly** by outgoing on-call (see ONCALL.md handoff) |
| `BETTERSTACK_SOURCE_TOKEN` | Better Stack project | On account rotation |

`.env*` files are gitignored. Pre-commit hook (TBD) runs `gitleaks` to catch
accidental commits. CI runs `gitleaks` on every PR.

## UU PDP (UU No. 27/2022) Compliance

- **Data residency**: Postgres + Redis in Asia (`ap-southeast-3` / Jakarta). No replicas outside Indonesia.
- **Right to erasure**: `DELETE /api/v1/me` soft-deletes the user (sets `deletedAt`, revokes refresh tokens, writes audit). The `user.hard-delete` cron purges past `ERASURE_HARD_DELETE_AFTER_DAYS` (default 30).
- **Data export**: `POST /api/v1/me/exports` enqueues a bundle assembly job; the user polls `GET /api/v1/me/exports/:id` and downloads via `GET /api/v1/me/exports/:id/download`. Default expiry: 7 days.
- **Breach notification**: Notify Kominfo within 3 × 24 hours (UU PDP Art. 46). Legal owns the comms; backend provides the audit log timeline.
- **PII inventory**: see `docs/pii-inventory.md` (TBD — pending Legal sign-off on the column list).
- **Audit retention**: 7 years for auth + payment events. `audit_log` is never auto-pruned.

## Threat Model — Top Concerns

1. **Payment webhook replay** — Mitigated by `order_id` UNIQUE + same-status idempotency. Late `pending` after `settlement` is suppressed.
2. **Refresh token theft** — Mitigated by family-wide reuse detection. A stolen + used refresh token, when the legit user later refreshes, revokes the entire family and forces re-login.
3. **Cross-tenant data leak** — Every service-layer query filters on `userId`. Code review checklist requires this assertion on every new route.
4. **Mass enumeration via rate-limit bypass** — IP rate limit + per-user daily quotas. `RATE_LIMIT_TRUST_PROXY=false` by default; flip on only behind a trusted LB.
5. **Vendor API key leak** — Provider credentials are never logged. Payment payloads have `signature_key` / `card` / `card_token` redacted before being written to `payment_transactions.raw_payload`.

## Known Security Gaps (Deliberate)

- **No account lockout / IP block after N failed logins.** Argon2id + per-IP rate limit make brute-force impractical, but a determined attacker can probe 60 passwords/min/IP. Add a `failed_login_attempts` counter + temporary lock if abuse is observed.
- **JWT secret rotation is disruptive.** All access tokens become invalid; the FE handles this transparently via refresh. No support for dual-secret graceful rotation today.
- **No HSTS preload submission.** `helmet` sets `Strict-Transport-Security`; preload list submission is a Phase 13 task.
- **Webhook IP allowlist not enforced at the app layer.** Xendit publishes IP ranges; deployment should restrict ingress at the LB. The `x-callback-token` check is the only app-layer auth.
- **No CSRF token on the JSON API.** Same-origin + `SameSite=Lax` cookies + Bearer-token path are the mitigation. If we ever accept `application/x-www-form-urlencoded` from a browser, add CSRF.
- **`SECURITY.md` does not yet enumerate every endpoint's auth requirements.** A route-level inventory is a Phase 13 task; for now, the source of truth is the `app.authenticate` hook in each route file.

## Security Review Cadence

- **Per PR**: code reviewer checks the [PR security checklist](.github/PULL_REQUEST_TEMPLATE.md) — TBD.
- **Per phase**: backend lead runs a manual OWASP pass against new code paths and updates this file.
- **Per quarter**: external penetration test (deferred until post-launch). Findings tracked in a dedicated Linear project.
- **Per year**: full architectural threat-model refresh.
