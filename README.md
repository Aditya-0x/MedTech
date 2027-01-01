# Med-Verify Pro

Med-Verify Pro is an AI-powered clinical fact-checking and generic medicine discovery platform built to make evidence-backed health answers clear and accessible. It extracts clinical claims from text or screenshots (sending uploaded images to OCR/vision APIs only after explicit user consent), applies best-effort text PHI redaction prior to outbound database/AI text synthesis, cross-references authoritative biomedical databases, and generates plain-English verdicts with citations using Google Gemini 4 Hydrogen (with Flash-Lite fallbacks).

---

## Key Features

*   **Conversational Claim Verifier & Image OCR (`/`):**
    *   Gemini-inspired prompt composer ([`ClaimInput`](client/src/components/ClaimInput.jsx)) supporting typed clinical claims and inline screenshot uploads (expanding to a clean borderless `88×88` photo tile with touch-safe remove button and click-to-edit support).
    *   Submitting an image opens the frosted **Review before scanning** sheet ([`ImageRedactorModal`](client/src/components/ImageRedactorModal.jsx)) — a 100% client-side `<canvas>` editor offering **Blackout**, **Pixelate**, and **Crop** (automatically stripping camera EXIF/GPS metadata) with one-click **Allow & Verify / Search**, **Crop & Verify / Search**, or **Redact & Verify / Search** (explicit consent before images reach Mistral OCR `mistral-ocr-latest` / Pixtral / Gemini Vision).
    *   Multi-turn conversation flow ([`ConversationTurn`](client/src/components/ConversationTurn.jsx)) with context-aware inline thinking queues (`claim`, `trumeds`, `trumeds-followup`, `trumeds-pharmacy`), request cancellation (`Stop` via `AbortController`), and plain-English verdicts structured across `Overview`, `Takeaways`, and `Sources` tabs ([`ResultCard`](client/src/components/ResultCard.jsx)).
*   **TruMeds Generic Finder (`/trumeds`):**
    *   Maps brand-name drugs or prescription photos (after review/consent) to active generic formulations with AI-estimated indicative INR price benchmarks and price-hallucination guards (not official NPPA or Jan Aushadhi MRPs) inside the same pill/thread experience ([`GenericFinder`](client/src/components/GenericFinder.jsx)).
    *   **Smart Follow-Up & Intent Routing (`POST /api/generic/chat`):** After identifying a medicine, type naturally into the same bar to ask follow-up questions (e.g., food/side-effect guidance grounded in the active medicine + last 4 turns), search for nearby pharmacies (*"pharmacy near me"* with inline **Share location & search** button if GPS isn't granted yet), or switch to another medicine (*"Dolo 650"*).
    *   Organized into `Overview`, `Savings & Safety`, and `Pharmacies` tabs (with an inline **Set location** CTA inside the empty state when GPS is unset), backed by consent-gated nearby pharmacy search (Ola Maps + OpenStreetMap Overpass fallback) and a CSP-safe server-side reverse-geocoding endpoint (`GET /api/generic/location`) powering the bottom-right location pill.
*   **Parallel Deep-Science Synthesis:** Fact-checks claims concurrently against 5 authoritative databases:
    1.  **WHO Global Health Observatory (GHO):** Global epidemiological indicators (including `covid` indicator mapping).
    2.  **MyHealthfinder (ODPHP/HHS):** Evidence-based clinical guidelines.
    3.  **PubMed (NCBI Entrez):** Peer-reviewed medical literature.
    4.  **ClinicalTrials.gov:** Active and completed clinical trial registries.
    5.  **OpenFDA:** Pharmaceutical recall alerts and enforcement reports.
*   **Atmospheric Frosted UI:**
    *   Expandable left navigation rail ([`Sidebar`](client/src/components/Sidebar.jsx), [`SidebarIcons`](client/src/components/SidebarIcons.jsx)) with abstract geometric SVG glyphs, Dark/Light atmospheric radial surfaces ([`GlassPrimitives`](client/src/components/GlassPrimitives.jsx)), `Plus Jakarta Sans` + `Manrope` + `Anybody` typography, and zero-scroll desktop layouts on [`/about`](client/src/components/About.jsx) and [`/contact`](client/src/components/Contact.jsx).
*   **Resilient Backend Architecture & Privacy:**
    *   **PostgreSQL + Prisma ORM** for users, sessions, verification history, OTPs, and hash-chained audit logs.
    *   **Circuit Breakers** around external API calls (`who`, `healthfinder`, `pubmed`, `clinicaltrials`, `openfda`, `mistral`, `gemini`, `olamaps`, `osm`, `email`).
    *   **Best-Effort Text PHI Redaction (Not HIPAA-Certified):** Applies Safe Harbor-inspired regex redaction patterns to extracted text before outbound clinical/AI text calls (uploaded images are sent to Mistral OCR / Gemini Vision *before* scrubbing, only after explicit user consent). This is not HIPAA-certified and does not guarantee zero data retention — user accounts, saved history, sessions, and audit logs are stored in PostgreSQL.
    *   **DPDP Act, 2023 / DPDP Rules, 2025 Readiness:** Explicit review/consent gates before image OCR and GPS lookups, client-side **Redact / Crop** modal (EXIF/GPS stripping), optional app-level **AES-256-GCM** encryption at rest for saved reports (`DATA_ENCRYPTION_KEY` + `DATA_ENCRYPTION_KEY_PREVIOUS` rotation), self-service JSON data export (`GET /api/auth/export`, decrypted), permanent account deletion (`DELETE /api/auth/account`), documented retention schedule (60s OTPs, 24h post-revoke sessions, anonymized audit logs), grievance contact via `/contact` or `VITE_GRIEVANCE_EMAIL`, `contactLimiter` (`5/hr` in production), and no third-party ads.
    *   **Experimental FHIR Helper:** `server/services/fhirFormatter.js` is an unwired experimental HL7 FHIR R4 helper (not ABDM/NHA-certified).
*   **Authentication, Sessions & Gamification:**
    *   Passwordless OTP and Google OAuth sign-in with `HttpOnly` JWT + server-side `Session` tracking (active device list & instant revocation via `/api/auth/sessions`), zero-enumeration `register` / `send-otp` flows, and per-email OTP cooldown.
    *   Earn **+15 Points** when saving verified reports to your archive ([`Dashboard`](client/src/components/Dashboard.jsx)), with verdict/sort filters, bulk JSON/CSV export & delete, and `/history/:id` permalinks.
*   **Command Palette & Accessibility:**
    *   Global `Ctrl/Cmd+K` [`CommandPalette`](client/src/components/CommandPalette.jsx), dismissible 3-step [`OnboardingTour`](client/src/components/OnboardingTour.jsx), text-only `sessionStorage` draft autosave/restore, keyboard-accessible [`Tooltip`](client/src/components/Tooltip.jsx), and `Intl`-based locale-aware date/currency formatting.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | React 18, Vite, Tailwind CSS v4, React Router v7 (`Anybody`, `Manrope`, `Plus Jakarta Sans`) |
| **Backend** | Node.js 20, Express, Prisma ORM, PostgreSQL 16, `nodemailer` (`^8.0.7`), `ioredis` (optional `REDIS_URL`) |
| **AI / OCR** | Google Gemini 4 Hydrogen (`gemini-4-hydrogen`, fallbacks `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`), Mistral AI (`mistral-ocr-latest`, `pixtral-12b-2409`) |
| **Location & Maps** | Ola Maps (`places/v1/nearbysearch` & `reverse-geocode`) + OpenStreetMap Overpass / Nominatim fallbacks |
| **Infrastructure** | AWS CDK (TypeScript), ECS Fargate (ARM64), RDS PostgreSQL, CloudFront (OAC + `/api` & `/api/*` proxy), S3, ALB, Secrets Manager; optional `vercel.json` edge proxy (adds a 3rd proxy hop) |
| **CI/CD** | GitHub Actions (OIDC, Buildx ARM64 builds on `ubuntu-24.04-arm`, ECR, CDK, S3/CloudFront) |
| **Observability** | CloudWatch Logs (ECS + VPC Flow Logs), Circuit Breaker Health, `/health` dependency checks |

---

## AWS Architecture

```text
                    ┌─────────────────────────────────┐
                    │         CloudFront (HTTPS)      │
                    │  /       -> S3 (OAC SPA)        │
                    │  /api    -> ALB                 │
                    │  /api/*  -> ALB                 │
                    │  /health -> ALB                 │
                    └───────────┬──────────────┬──────┘
                                │              │
                                ▼              ▼
                    ┌──────────────────┐  ┌─────────────────────────┐
                    │   S3 Bucket      │  │   ALB (HTTP default,    │
                    │  (Static SPA)    │  │   or HTTPS w/ ACM cert) │
                    └──────────────────┘  └────────────┬────────────┘
                                                       │
                                                       ▼
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────────────┐
│ Secrets Manager │◀────│   ECS Fargate    │────▶│    RDS PostgreSQL 16    │
│ (DB + API Keys) │     │ (ARM64, Private) │     │   (Isolated Subnets)    │
└─────────────────┘     └────────┬─────────┘     └─────────────────────────┘
                                 │
                                 ▼
                    ┌──────────────────────────┐
                    │ External Clinical & AI   │
                    │ APIs (Gemini, Mistral,   │
                    │ WHO, PubMed, FDA, etc.)  │
                    └──────────────────────────┘
```

---

## API Endpoints

| Endpoint | Purpose |
|----------|---------|
| `GET /health` | Server health, PostgreSQL connectivity, and circuit breaker status |
| `GET /api` | API metadata and available endpoint map |
| `POST /api/verify` | Clinical claim / screenshot verification against 5 biomedical sources |
| `GET /api/verify/health` | Verifier service & circuit breaker health |
| `POST /api/generic/analyze` | Brand-to-generic analysis + nearby pharmacy lookup (requires `imageConsent=true` on uploads) |
| `POST /api/generic/chat` | Smart TruMeds intent routing: follow-up Q&A on active medicine, pharmacy lookup, or new medicine search (protected by `aiLimiter`, `500`-char cap) |
| `GET /api/generic/location` | Server-side reverse geocoding (`?lat=&lng=`) returning a compact city/state label |
| `GET /api/generic/health` | TruMeds service & circuit breaker health |
| `POST /api/auth/*`, `GET /api/auth/export`, `DELETE /api/auth/account` | Registration (uniform `202`), password login, OTP (60s cooldown), Google OAuth, logout, `GET /api/auth/me`, `PATCH /api/auth/profile`, active-device sessions (`/sessions`), JSON data export (`/export`), and permanent account deletion (`/account`) |
| `POST /api/verify/async`, `GET /api/jobs/:jobId` | Authenticated, owner-scoped async verification queue (`10 req/15min` per user) |
| `GET/POST/DELETE /api/history`, `GET /api/history/:id` | Authenticated user report archive, `/history/:id` permalink fetch, and `+15` point attribution |

---

## Local Development

### Prerequisites

*   Node.js 20+
*   Docker & Docker Compose
*   API keys: Google Gemini (`GOOGLE_API_KEY`), Mistral AI (`MISTRAL_API_KEY`), Google OAuth (`GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`)

### Quick Start with Docker

```bash
# Clone repository
git clone https://github.com/Aditya-0x/MedTech.git
cd MedTech

# Copy environment templates
cp server/.env.example server/.env
cp client/.env.example client/.env

# Fill in your API keys inside server/.env and client/.env

# Build and start PostgreSQL, Express API, and Nginx SPA
docker compose up -d --build
```

On Windows, you can also run [start.bat](start.bat), which verifies the Docker Desktop engine is running, creates missing `.env` files (pausing so you can populate `server/.env`), starts PostgreSQL, rebuilds the backend with `--renew-anon-volumes` so dependency updates apply cleanly (without touching `postgres_data`), runs `prisma migrate deploy` (3 migrations including `20270101000000_audit_chain_index`), and launches the frontend container with health checks.

*   **Frontend (Nginx on container port 8080):** `http://localhost:5173`
*   **Backend API:** `http://localhost:5000`
*   **Health Check:** `http://localhost:5000/health`
*   **API Info:** `http://localhost:5000/api`

### Manual Development (without Docker)

```bash
# 1. Start a local PostgreSQL 16 instance and set DATABASE_URL in server/.env

# 2. Backend
cd server
npm install
npx prisma generate
npx prisma db push
npm run dev

# 3. Frontend (in another terminal)
cd client
npm install
npm run dev
```

---

## AWS Deployment

### Prerequisites

1.  **AWS Account** bootstrapped for CDK (`cdk bootstrap aws://ACCOUNT_ID/REGION`)
2.  **IAM OIDC Identity Provider** for `token.actions.githubusercontent.com` configured in AWS IAM
3.  *(Optional)* **ACM Certificate** & custom domain passed via CDK context (`-c certificateArn=... -c domainName=...`)

### Configure GitHub Secrets

In **Settings -> Secrets and variables -> Actions**, add:

| Secret | Description |
|--------|-------------|
| `AWS_DEPLOY_ROLE_ARN` | IAM Role ARN for GitHub Actions OIDC (`MedVerify-<env>-GitHubActionsRoleArn` output) |
| `AWS_ACCOUNT_ID` | Your AWS Account ID |
| `GOOGLE_API_KEY` | Google Gemini API key (used in CI tests if needed) |
| `MISTRAL_API_KEY` | Mistral AI API key |
| `GOOGLE_CLIENT_ID` | Google OAuth Client ID (passed as `VITE_GOOGLE_CLIENT_ID` at client build time) |

### Frontend Environment Variables (`client/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_URL` | Local only | Backend API base URL (e.g., `http://localhost:5000`); leave unset/empty behind CloudFront for same-origin `/api/*` calls |
| `VITE_GOOGLE_CLIENT_ID` | Yes | Google OAuth Client ID for Google Sign-In |
| `VITE_SUPPORT_EMAIL` | Optional | Public support contact email displayed in legal/contact UI |
| `VITE_GRIEVANCE_EMAIL` | Optional | Grievance Officer contact email displayed for DPDP Act, 2023 / DPDP Rules, 2025 requests |
| `VITE_TURNSTILE_SITE_KEY` | Optional | Cloudflare Turnstile site key for bot protection (pair with `TURNSTILE_SECRET` & optional `TURNSTILE_HOSTNAMES` on server; GitHub Actions reads repository variable `VITE_TURNSTILE_SITE_KEY`) |

### Populate Runtime Secrets in AWS Secrets Manager

After deploying the CDK stack (`MedVerify-staging` or `MedVerify-prod`), set plain-text string values for the created Secrets Manager secrets:

*   `med-verify/<env>/google_api_key`
*   `med-verify/<env>/mistral_api_key`
*   `med-verify/<env>/smtp_user`
*   `med-verify/<env>/smtp_pass`
*   `med-verify/<env>/google_client_id`
*   `med-verify/<env>/olamaps_client_id` *(optional)*
*   `med-verify/<env>/olamaps_client_secret` *(optional)*
*   `med-verify/<env>/olamaps_api_key` *(optional)*
*   `med-verify/<env>/allowed_origins` (set to your CloudFront URL, e.g., `https://<distribution>.cloudfront.net`)

*(Optional key rotation: set `DATA_ENCRYPTION_KEY_PREVIOUS` temporarily alongside the new `DATA_ENCRYPTION_KEY`, run `node server/scripts/rotate-encryption-key.js`, and remove the previous key once re-encryption completes.)*

*(Optional origin-header defense in depth: pass `-c enableOriginVerify=true` only after adding `ORIGIN_VERIFY_SECRET` to `med-verify/<env>/app-secrets`. Without it, the CloudFront origin-facing prefix list rule on the ALB SG still blocks direct internet access to the ALB.)*

*(RDS database credentials in `med-verify/<env>/db-credentials` and `JWT_SECRET` in `med-verify/<env>/app-secrets` are auto-generated by CDK and injected directly into ECS tasks via Secrets Manager. `DATA_ENCRYPTION_KEY` is also injected from `med-verify/<env>/app-secrets` — already added in `staging`; for a fresh `prod` env, add a 32-byte hex `DATA_ENCRYPTION_KEY` field generated via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` into `med-verify/prod/app-secrets` before starting tasks.)*

### Deploy

**Automatic (on push to `main`):**
```bash
git push origin main
```

**Manual (GitHub Actions):**
Run **Actions -> Deploy to AWS -> Run workflow** and choose `staging` or `prod`.

**Direct CDK Deploy:**
```bash
cd infrastructure
npm ci
npm run build
# India data residency (Mumbai):
npx cdk deploy -c env=prod -c account=<ACCOUNT_ID> -c region=ap-south-1
# Default fallback region (existing staging stack):
npx cdk deploy -c env=staging -c account=<ACCOUNT_ID> -c region=us-east-1
```

For India data residency, deploy to Mumbai (`ap-south-1`) with `npx cdk deploy -c region=ap-south-1` (the CDK entry point keeps `us-east-1` as the default fallback so the existing staging stack is not accidentally broken).

---

## Security Highlights

*   **Best-Effort Text PHI Redaction (Not HIPAA-Certified):** Applies Safe Harbor-inspired regex patterns to extracted text before outbound clinical/AI text calls. It is not HIPAA-certified and does not provide zero-data-retention guarantees (accounts, history, sessions, and audit logs persist in PostgreSQL). Uploaded images are sent to Mistral OCR / Gemini Vision *before* text scrubbing, only after explicit user consent.
*   **DPDP Act, 2023 / DPDP Rules, 2025 Readiness:** Review/consent sheet before image OCR (`400 IMAGE_CONSENT_REQUIRED` server-side), client-side Redact/Crop modal stripping EXIF/GPS metadata, opt-in GPS lookups, `GET /api/auth/export` JSON data export (decrypted), `DELETE /api/auth/account` permanent account deletion, retention schedule (60s OTPs, 24h post-revoke sessions, anonymized audit logs), grievance contact via `/contact` or optional `VITE_GRIEVANCE_EMAIL`, `contactLimiter` (`5/hr` prod), and no third-party ads.
*   **Optional App-Level Field Encryption (`server/utils/fieldCrypto.js`):** Set a 32-byte `DATA_ENCRYPTION_KEY` (hex or base64) in `server/.env` / Secrets Manager to encrypt saved `History` fields (`claim`, `synthesis`, `verdict`, `sources`) with AES-256-GCM (`enc:v1:...` / `{ _enc: 'v1', data }`). Supports key rotation via `DATA_ENCRYPTION_KEY_PREVIOUS`, stays compatible with legacy plaintext rows, decrypts on reads & DPDP exports, and performs decrypted duplicate-claim checks. Logs a startup warning while unset.
*   **Experimental Helpers & Pricing Disclaimer:** `server/services/fhirFormatter.js` is an unwired experimental FHIR R4 helper (not ABDM/NHA-certified). TruMeds INR prices are AI-estimated indicative benchmarks, not official NPPA or Jan Aushadhi MRPs.
*   **Network & Secret Isolation:** RDS PostgreSQL sits in private isolated subnets with security-group ingress restricted strictly to the ECS Fargate service; database credentials are injected via ECS Secrets Manager rather than plaintext SSM parameters or task environment variables. For India data residency, deploy to Mumbai (`ap-south-1`) using `npx cdk deploy -c region=ap-south-1`.
*   **Security Hardening (Items #1–#9):** Completed Node 20-compatible major dependency upgrades, optional Cloudflare Turnstile bot protection (`TURNSTILE_SECRET`, `TURNSTILE_HOSTNAMES`, `VITE_TURNSTILE_SITE_KEY`), CSP updates allowing `https://challenges.cloudflare.com` across Express/Nginx/CloudFront/Vercel, ALB Security Group lock to AWS-managed CloudFront origin-facing prefix lists (`pl-3b927c52` `us-east-1`, `pl-9aa247f3` `ap-south-1`, override via `-c cloudFrontPrefixListId=...`) with optional opt-in `X-Origin-Verify` header (`-c enableOriginVerify=true`, `ORIGIN_VERIFY_SECRET`), Redis-backed rate-limit store + async job mirror readiness (`REDIS_URL`), `TRUST_PROXY_HOPS` validation (`1–5`; `2` for CloudFront→ALB, `3` for Vercel→CloudFront→ALB), `server/scripts/rotate-encryption-key.js` for field encryption key rotation, and Mistral OCR retry cleanup.
*   **Remaining Operator / Paid-Tier Items:** Configure Cloudflare Turnstile keys/hostnames (if enabling bot gating), attach a custom domain + ACM cert for HTTPS CloudFront→ALB, provision managed Redis (`REDIS_URL`) for multi-task ECS deployments, store an offline backup of `DATA_ENCRYPTION_KEY`, and set `DATA_ENCRYPTION_KEY` in `med-verify/prod/app-secrets` before launching `prod`.
*   **Security Headers & CSP:** Express (`middleware/securityHeaders.js`), Nginx (`client/nginx.conf`, tight `connect-src`), CloudFront (`SpaSecurityHeadersPolicy` with HSTS `preload`), and optional `vercel.json` edge proxy set `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS, and a strict Content Security Policy (allowing Google Sign-In and optional Cloudflare Turnstile; no third-party ads).
*   **Rate Limiting & Circuit Breakers:** Express rate limiters (`100 req/15min` API, `10 req/15min` auth, `contactLimiter` `5/hr` prod, `aiLimiter` protecting guest AI endpoints, validated `TRUST_PROXY_HOPS` `1–5`), per-email 60s OTP cooldown, per-user async job quotas (`10/15min`), and per-service circuit breakers protect against abuse and upstream failures.
*   **Production Error Masking & Database TLS:** ECS tasks run with `NODE_ENV=production`, `TRUST_PROXY_HOPS=2` behind CloudFront + ALB (set `TRUST_PROXY_HOPS=3` if fronting with the optional `vercel.json` edge proxy), and `rds.force_ssl=1` (`sslmode=require`) across both `staging` and `prod`.
*   **Hardened Sessions, Audit Chain & Caching:** Issues `HttpOnly` `SameSite=Lax` cookies backed by server-side `Session` rows (`jti` revocation + active-devices panel, swept 24h post-revoke), never persists user profiles/JWTs in `localStorage`, writes SHA-256 hash-chained `AuditLog` entries (`prevHash` → `entryHash`, anonymized per retention policy / account deletion), sweeps expired `Otp` rows (60s TTL), uses Argon2id with timing-equalized login errors and uniform `202` registration, propagates `X-Request-Id` / `traceparent` with live `p50`/`p95` latency in `GET /health`, supports `Idempotency-Key` + pagination on `/api/history`, and uses a TTL/LRU cache with singleflight coalescing & jitter (`utils/ttlCache.js`, optional `REDIS_URL` via `ioredis`).
*   **Lean Footprint:** Unused legacy artifacts and dependencies (`ClientRepo` ECR repository, `gsap`, `@google/genai`, `autoprefixer`, and AdSense origins) have been removed.

---

## Testing

```bash
# Offline deterministic unit + mocked route tests (node:test — 34 tests passing)
node --test server/tests/unit.test.js

# Check TypeScript infrastructure compilation & CDK synth
cd infrastructure
npx tsc --noEmit
npm run build

# Frontend production build check
cd client
npm run build
```

Optional live integration scripts (requiring real API keys or a running local server) live in `server/tests/` (e.g., `server/tests/test-live-verify.js`, `server/tests/test-generic-service.js`).

---

## Project Structure

```text
MedTech/
├── client/                       # React + Vite Frontend
│   ├── public/                   # aditya.jpg, avatars/, favicon.svg & service-worker purge script
│   ├── src/
│   │   ├── components/
│   │   │   ├── About.jsx         # Zero-scroll About page & creator profile
│   │   │   ├── ClaimInput.jsx    # Single-row pill / Gemini-style photo composer & draft autosave
│   │   │   ├── CommandPalette.jsx # Global Ctrl/Cmd+K quick switcher & recent report search
│   │   │   ├── Contact.jsx       # Zero-scroll Contact channels, form & draft autosave
│   │   │   ├── ConversationTurn.jsx # User prompt bubbles, context-aware thinking queues, docked shell
│   │   │   ├── Dashboard.jsx     # Saved reports archive, filters, bulk export/delete & SessionsPanel
│   │   │   ├── Footer.jsx        # Privacy Policy & Terms links
│   │   │   ├── GenericFinder.jsx # TruMeds tabbed results, smart follow-up chat, ?tab= sync & location pill
│   │   │   ├── GlassPrimitives.jsx # Frosted GlassCard, PillActionButton & hairline icons
│   │   │   ├── ImageRedactorModal.jsx # Client-side Blackout/Pixelate/Crop, EXIF strip & Review-before-scan sheet
│   │   │   ├── LegalModal.jsx    # Privacy Policy & Terms modal
│   │   │   ├── LoginModal.jsx    # Zero-enumeration OTP/Google auth modal
│   │   │   ├── OnboardingTour.jsx # Dismissible 3-step first-visit onboarding card
│   │   │   ├── ProfileModal.jsx  # Display name & avatar/photo editor modal
│   │   │   ├── ResultCard.jsx    # Claims Overview / Takeaways / Sources tabbed card
│   │   │   ├── SessionsPanel.jsx # Active logged-in devices list & revocation panel
│   │   │   ├── Sidebar.jsx       # Collapsible left navigation rail
│   │   │   ├── SidebarIcons.jsx  # Abstract geometric SVG navigation icons
│   │   │   ├── SourceBadge.jsx   # Clean dot-indicator database links
│   │   │   └── Tooltip.jsx       # Accessible hover + keyboard-focus frosted tooltip
│   │   ├── utils/
│   │   │   ├── api.js            # Base URL & safe JSON fetch parsing
│   │   │   └── formatters.js     # Intl locale-aware date & currency formatters
│   │   ├── App.jsx               # Multi-turn routing & atmospheric canvas
│   │   ├── index.css             # Light/Dark @theme tokens & keyframes
│   │   └── main.jsx
│   ├── Dockerfile                # Multi-stage non-root Nginx (port 8080)
│   ├── nginx.conf                # SPA routing, /api/ proxy, CSP & cache headers
│   └── package.json
├── infrastructure/               # AWS CDK (TypeScript)
│   ├── bin/app.ts                # CDK app entry
│   ├── lib/med-verify-stack.ts
│   ├── cdk.json
│   ├── tsconfig.json
│   └── package.json
├── server/                       # Express Backend
│   ├── config/                   # PostgreSQL health & connection helpers
│   ├── middleware/               # Image upload & security headers
│   ├── prisma/                   # Prisma schema (3 migrations) & client singleton
│   ├── routes/                   # auth, verify, history, generic (/analyze, /chat & /location)
│   ├── services/                 # Biomedical APIs, OCR, Gemini, pharmacy locator, unwired fhirFormatter.js
│   ├── tests/                    # Offline unit.test.js (34 tests) + live diagnostic scripts
│   ├── utils/                    # Circuit breaker, fieldCrypto (AES-256-GCM), cache, telemetry, audit log, PHI redactor
│   ├── Dockerfile                # Multi-stage Node 20 production image
│   └── package.json
├── .github/workflows/            # GitHub Actions CI/CD (ci.yml, deploy.yml)
├── DESIGN.md                     # Frosted Atmospheric UI design tokens
├── TODO.md                       # Architecture & UI milestone checklist
├── docker-compose.yml            # Local PostgreSQL + server + client stack
├── hosting_guide.md              # PostgreSQL, Google OAuth & AWS hosting guide
├── start.bat                     # Windows Docker startup script
└── vercel.json                   # Optional edge proxy forwarding /api, /api/* & /health to CloudFront (3rd hop)
```

---

## Author

Built by **Aditya Verma** — AI & ML Engineer ([GitHub](https://github.com/Aditya-0x) · [LinkedIn](https://www.linkedin.com/in/adivee)).

## Medical Disclaimer

Med-Verify Pro is designed for educational, experimental fact-checking, and clinical demonstration purposes. It does **not** provide clinical diagnosis, medical guidance, or patient advice. TruMeds INR pricing figures are AI-estimated indicative benchmarks, not official NPPA or Jan Aushadhi MRPs, and `server/services/fhirFormatter.js` is an unwired experimental helper (not ABDM/NHA-certified). Always consult a licensed healthcare professional for any medical concerns.
