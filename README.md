# Med-Verify Pro

Med-Verify Pro is an AI-powered clinical fact-checking and generic medicine discovery platform built to make evidence-backed health answers clear and accessible. It extracts clinical claims from text or screenshots, scrubs Protected Health Information (PHI) before outbound AI dispatch, cross-references authoritative biomedical databases, and generates plain-English verdicts with citations using Google Gemini 4 Hydrogen (with Flash-Lite fallbacks).

---

## Key Features

*   **Conversational Claim Verifier & Image OCR (`/`):**
    *   Unified pill prompt ([`ClaimInput`](client/src/components/ClaimInput.jsx)) supporting typed clinical claims and inline screenshot uploads via **Mistral OCR** (`mistral-ocr-latest` with Pixtral & Gemini Vision fallbacks).
    *   Multi-turn conversation flow ([`ConversationTurn`](client/src/components/ConversationTurn.jsx)) with inline animated thinking states, request cancellation (`Stop` via `AbortController`), and plain-English verdicts structured across `Overview`, `Takeaways`, and `Sources` tabs ([`ResultCard`](client/src/components/ResultCard.jsx)).
*   **TruMeds Generic Finder (`/trumeds`):**
    *   Maps brand-name drugs or prescription photos to active generic formulations with INR price-hallucination guards inside the same pill/thread experience ([`GenericFinder`](client/src/components/GenericFinder.jsx)).
    *   Organized into `Overview`, `Savings & Safety`, and `Pharmacies` tabs, backed by nearby pharmacy search (Ola Maps + OpenStreetMap Overpass fallback) and a CSP-safe server-side reverse-geocoding endpoint (`GET /api/generic/location`) powering the bottom-right location pill.
*   **Parallel Deep-Science Synthesis:** Fact-checks claims concurrently against 5 authoritative databases:
    1.  **WHO Global Health Observatory (GHO):** Global epidemiological indicators.
    2.  **MyHealthfinder (ODPHP/HHS):** Evidence-based clinical guidelines.
    3.  **PubMed (NCBI Entrez):** Peer-reviewed medical literature.
    4.  **ClinicalTrials.gov:** Active and completed clinical trial registries.
    5.  **OpenFDA:** Pharmaceutical recall alerts and enforcement reports.
*   **Atmospheric Frosted UI:**
    *   Expandable left navigation rail ([`Sidebar`](client/src/components/Sidebar.jsx), [`SidebarIcons`](client/src/components/SidebarIcons.jsx)) with abstract geometric SVG glyphs, Dark/Light atmospheric radial surfaces ([`GlassPrimitives`](client/src/components/GlassPrimitives.jsx)), `Plus Jakarta Sans` + `Manrope` + `Anybody` typography, and zero-scroll desktop layouts on [`/about`](client/src/components/About.jsx) and [`/contact`](client/src/components/Contact.jsx).
*   **Resilient Backend Architecture & Privacy:**
    *   **PostgreSQL + Prisma ORM** for users, sessions, verification history, OTPs, and hash-chained audit logs.
    *   **Circuit Breakers** around external API calls (`who`, `healthfinder`, `pubmed`, `clinicaltrials`, `openfda`, `mistral`, `gemini`, `olamaps`, `osm`, `email`).
    *   **ZDR PHI Scrubber** masking the 18 HIPAA Safe Harbor identifiers before external dispatch, plus HL7 FHIR R4 ABDM DocumentBundle formatting.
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
| **Backend** | Node.js 20, Express, Prisma ORM, PostgreSQL 16 |
| **AI / OCR** | Google Gemini 4 Hydrogen (`gemini-4-hydrogen`, fallbacks `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`), Mistral AI (`mistral-ocr-latest`, `pixtral-12b-2409`) |
| **Location & Maps** | Ola Maps (`places/v1/nearbysearch` & `reverse-geocode`) + OpenStreetMap Overpass / Nominatim fallbacks |
| **Infrastructure** | AWS CDK (TypeScript), ECS Fargate (ARM64), RDS PostgreSQL, CloudFront (OAC + `/api/*` proxy), S3, ALB, Secrets Manager |
| **CI/CD** | GitHub Actions (OIDC, Buildx ARM64 builds on `ubuntu-24.04-arm`, ECR, CDK, S3/CloudFront) |
| **Observability** | CloudWatch Logs (ECS + VPC Flow Logs), Circuit Breaker Health, `/health` dependency checks |

---

## AWS Architecture

```text
                    ┌─────────────────────────────────┐
                    │         CloudFront (HTTPS)      │
                    │  /       -> S3 (OAC SPA)        │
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
| `POST /api/generic/analyze` | Brand-to-generic analysis + nearby pharmacy lookup |
| `GET /api/generic/location` | Server-side reverse geocoding (`?lat=&lng=`) returning a compact city/state label |
| `GET /api/generic/health` | TruMeds service & circuit breaker health |
| `POST /api/auth/*` | Registration (uniform `202`), password login, OTP (60s cooldown), Google OAuth, logout, `GET /api/auth/me`, `PATCH /api/auth/profile`, and active-device session endpoints (`/sessions`) |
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

On Windows, you can also run [start.bat](start.bat), which copies missing `.env` files, starts PostgreSQL, builds and starts the backend, pushes/migrates the Prisma schema, and launches the frontend container.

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

*(RDS database credentials in `med-verify/<env>/db-credentials` and `JWT_SECRET` in `med-verify/<env>/app-secrets` are auto-generated by CDK and injected directly into ECS tasks via Secrets Manager.)*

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
npx cdk deploy -c env=staging -c account=<ACCOUNT_ID> -c region=us-east-1
```

---

## Security Highlights

*   **ZDR PHI Scrubber:** Redacts the 18 HIPAA Safe Harbor identifiers before sending text to external APIs.
*   **Network & Secret Isolation:** RDS PostgreSQL sits in private isolated subnets with security-group ingress restricted strictly to the ECS Fargate service; database credentials are injected via ECS Secrets Manager rather than plaintext SSM parameters or task environment variables.
*   **Security Headers & CSP:** Express (`middleware/securityHeaders.js`), Nginx (`client/nginx.conf`, tight `connect-src`), and CloudFront (`SpaSecurityHeadersPolicy`) set `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS, and Content Security Policy.
*   **Rate Limiting & Circuit Breakers:** Express rate limiters (`100 req/15min` API, `10 req/15min` auth, configurable `TRUST_PROXY_HOPS`), per-email 60s OTP cooldown, per-user async job quotas (`10/15min`), and per-service circuit breakers protect against abuse and upstream failures.
*   **Production Error Masking & Database TLS:** ECS tasks run with `NODE_ENV=production`, `TRUST_PROXY_HOPS=2`, and `rds.force_ssl=1` (`sslmode=require`) across both `staging` and `prod`.
*   **Hardened Sessions, Audit Chain & Caching:** Issues `HttpOnly` `SameSite=Lax` cookies backed by server-side `Session` rows (`jti` revocation + active-devices panel), never persists user profiles/JWTs in `localStorage`, writes SHA-256 hash-chained `AuditLog` entries (`prevHash` → `entryHash`), sweeps expired `Otp` rows hourly, uses Argon2id with timing-equalized login errors and uniform `202` registration, propagates `X-Request-Id` / `traceparent` with live `p50`/`p95` latency in `GET /health`, supports `Idempotency-Key` + pagination on `/api/history`, and uses a TTL/LRU cache with singleflight coalescing & jitter (`utils/ttlCache.js`).

---

## Testing

```bash
# Offline deterministic unit + mocked route tests (node:test)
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
│   │   │   ├── ClaimInput.jsx    # Shared pill prompt + attachment input, draft autosave & Stop button
│   │   │   ├── CommandPalette.jsx # Global Ctrl/Cmd+K quick switcher & recent report search
│   │   │   ├── Contact.jsx       # Zero-scroll Contact channels, form & draft autosave
│   │   │   ├── ConversationTurn.jsx # User prompt bubbles, inline thinking wave, docked shell
│   │   │   ├── Dashboard.jsx     # Saved reports archive, filters, bulk export/delete & SessionsPanel
│   │   │   ├── Footer.jsx        # Privacy Policy & Terms links
│   │   │   ├── GenericFinder.jsx # TruMeds tabbed results, ?tab= sync, pharmacy filters & location pill
│   │   │   ├── GlassPrimitives.jsx # Frosted GlassCard, PillActionButton & hairline icons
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
│   ├── prisma/                   # Prisma schema & client singleton
│   ├── routes/                   # auth, verify, history, generic (/analyze & /location)
│   ├── services/                 # Gemini 4 Hydrogen, Mistral OCR, WHO, PubMed, pharmacies
│   ├── tests/                    # Offline unit.test.js + live diagnostic scripts
│   ├── utils/                    # Circuit breaker, ZDR PHI scrubber
│   ├── Dockerfile                # Multi-stage Node 20 production image
│   └── package.json
├── .github/workflows/            # GitHub Actions CI/CD (ci.yml, deploy.yml)
├── DESIGN.md                     # Frosted Atmospheric UI design tokens
├── TODO.md                       # Architecture & UI milestone checklist
├── docker-compose.yml            # Local PostgreSQL + server + client stack
├── hosting_guide.md              # PostgreSQL, Google OAuth & AWS hosting guide
└── start.bat                     # Windows Docker startup script
```

---

## Author

Built by **Aditya Verma** — AI & ML Engineer ([GitHub](https://github.com/Aditya-0x) · [LinkedIn](https://www.linkedin.com/in/adivee)).

## Medical Disclaimer

Med-Verify Pro is designed for educational, experimental fact-checking, and clinical demonstration purposes. It does **not** provide clinical diagnosis, medical guidance, or patient advice. Always consult a licensed healthcare professional for any medical concerns.
