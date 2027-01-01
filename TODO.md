# Med-Verify AWS Migration & Fixes - Master Plan

## Phase 1: Critical Code Fixes (Security & Bugs) ✅ COMPLETE
- [x] Fix hardcoded JWT secret fallback
- [x] Restrict CORS to specific origins
- [x] Add rate limiting to all API routes
- [x] Update text PHI redaction with best-effort text PHI redaction patterns (not HIPAA-certified; uploaded images sent to OCR/vision before redaction after explicit consent)
- [x] Configure Gemini 4 Hydrogen model with active fallback chain (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`)
- [x] Fix race condition in OTP flow (atomic upsert)
- [x] Add coordinate validation
- [x] Fix PubMed keyword extraction (medical phrases)
- [x] Expand WHO indicator map (`covid`, respiratory, etc.)
- [x] Fix generic drug pricing hallucination guard
- [x] Remove Pinecone from CSP
- [x] Add circuit breakers for external APIs
- [x] Standardize error handling format
- [x] Fix IntersectionObserver memory leak
- [x] Move session to HttpOnly cookies (`mv_token` cookie + `POST /api/auth/logout`, client uses `credentials: 'include'`)

## Phase 2: Database Migration (MongoDB → PostgreSQL) ✅ COMPLETE
- [x] Design PostgreSQL schema (users, history, otps, audit_logs)
- [x] Create Prisma schema
- [x] Migrate all queries from Mongoose to Prisma
- [x] Update auth routes (register, login, OTP, Google OAuth)
- [x] Update history routes
- [x] Remove Mongoose models
- [x] Remove mongoose dependency

## Phase 3: AWS CDK Infrastructure & Hardening ✅ COMPLETE
- [x] VPC (public/private/isolated subnets, NAT Gateway, VPC Flow Logs)
- [x] RDS PostgreSQL 16 (private isolated subnet, GP3 storage, encryption, SG ingress restricted to ECS service)
- [x] ECS Cluster + Fargate Service (ARM64, auto-scaling, `NODE_ENV=production`)
- [x] ECR Repository (`server` only with lifecycle rules and `emptyOnDelete` for non-prod; unused `ClientRepo` removed)
- [x] Application Load Balancer (HTTP default / optional ACM HTTPS via context, access logs)
- [x] S3 Bucket + CloudFront (OAC SPA hosting, `/api`, `/api/*`, and `/health` ALB origins, SPA CloudFront rewrite function, HSTS `preload`)
- [x] Secrets Manager (RDS credentials with `$` excluded, JWT secret, plain-string API secrets + `ALLOWED_ORIGINS`, URI-safe password chars)
- [x] CloudWatch Log Groups (ECS + VPC Flow Logs)
- [x] IAM Roles (GitHub Actions OIDC trust restricted to `main`, `staging`, and `prod`, scoped ECR/ECS/S3/CloudFront/SSM/PassRole permissions)
- [x] SSM Parameters (non-secret references including `/med-verify/<env>/frontend-bucket-name`, no plaintext DB URL)
- [x] Clean TypeScript `tsc --noEmit` and `cdk synth`

## Phase 4: Containerization, CI/CD & Test Suite ✅ COMPLETE
- [x] Server Dockerfile (multi-stage, non-root, `npm ci --omit=dev`, Prisma client generated, health checks)
- [x] Client Dockerfile (multi-stage non-root Nginx on port 8080, build args for `VITE_API_URL` & `VITE_GOOGLE_CLIENT_ID`)
- [x] Nginx configuration (SPA fallback, `/api/` proxy to `server:5000`, CSP for Google Sign-In/avatars with AdSense removed, preserved security headers across locations, no-cache `service-worker.js`)
- [x] Docker Compose & `start.bat` (Docker Desktop engine check, `.env` pause, `--renew-anon-volumes` for server deps, `prisma migrate deploy` with 3 migrations incl. `20270101000000_audit_chain_index`)
- [x] GitHub Actions CI/CD (OIDC, Buildx ARM64 builds, single-line image tag output, CDK deploy passing `ADMIN_EMAILS`, S3/CloudFront deploy, failing `/api/verify` smoke test)
- [x] Offline deterministic `node:test` unit suite (`server/tests/unit.test.js` — 34/34 passing) and cleaned up `server/tests/*.js` scripts
- [x] Removed Vercel serverless API (`api/index.js`, root `package.json`); AWS CDK + GitHub Actions is the primary deployment target, with `vercel.json` retained as an optional edge proxy (adds a 3rd proxy hop — use `TRUST_PROXY_HOPS=3` if enabled)

## Phase 5: 2026 Atmospheric UI Overhaul & Conversational UX ✅ COMPLETE
- [x] Abstract geometric SVG collapsible navigation rail (`Sidebar.jsx`, `SidebarIcons.jsx`) & borderless layout
- [x] Unified pill composer (`ClaimInput.jsx`) with inline `+` image attachment, autofocus/autofill fixes, and `Stop` abort support
- [x] Multi-turn Claims & TruMeds conversation thread (`ConversationTurn.jsx`) with inline 4-dot pulsing loader
- [x] Plain-English AI synthesis & tabbed result cards (`ResultCard.jsx`, `GenericFinder.jsx`, `GlassPrimitives.jsx`, `SourceBadge.jsx`)
- [x] Server-side reverse-geocoding endpoint (`GET /api/generic/location`) for CSP-safe bottom-right location pill
- [x] Zero-scroll `About` and `Contact` pages (`About.jsx`, `Contact.jsx`) with creator bio (`Aditya Verma — AI & ML Engineer`)
- [x] Gemini-inspired `ClaimInput.jsx` photo composer (`88×88` borderless tile, hover-only `×` on fine pointers / always visible `28×28` on touch phones & iPads via `.photo-remove-btn`) + frosted `ImageRedactorModal.jsx` **Review before scanning** sheet
- [x] Smart TruMeds follow-up & intent routing (`POST /api/generic/chat`: follow-up Q&A, pharmacy lookup w/ inline **Share location & search**, medicine switching, `Set location` empty state, context-aware loading queues)
- [x] Responsive QA verified across 8 viewports (`360×740`, iPhone SE `375×667`, iPhone 14/15 `390×844`, iPhone Pro Max `430×932`, iPad `768×1024`, `1024×768`, `1280×720`, `1440×900`) — `0px` horizontal overflow everywhere
- [x] Removed unused legacy frontend components (`Header.jsx`, `ImageUpload.jsx`, `LoadingSpinner.jsx`, `client/public/showcase/`)

## Phase 6: Production Hardening 🔄 IN PROGRESS
- [x] Health check endpoints with dependency checks
- [x] Request correlation IDs (`X-Request-Id` + W3C `traceparent` propagation & structured JSON request logs)
- [x] Argon2id password hashing (`@node-rs/argon2`) with legacy bcrypt verification & rehash-on-login
- [x] RBAC allowlist guard (`ADMIN_EMAILS` wired via CDK context & `deploy.yml` / `GET /api/admin/metrics`), `ioredis`-backed optional `REDIS_URL` TTL cache with singleflight coalescing & jitter, pagination & `Idempotency-Key`
- [x] Dedicated `aiLimiter` protecting guest AI endpoints
- [x] Removed AdSense CSP origins across Express, Nginx, CloudFront & Vercel, and removed unused `ClientRepo`, `gsap`, `@google/genai`, and `autoprefixer`
- [x] Bounded async job queue (`POST /api/verify/async`, `GET /api/jobs/:jobId`) with `authenticateToken`, owner scoping, per-user quota (`10/15m`), 5,000-char cap, active-job pruning guard & `p50`/`p95` latency metrics in `/health`
- [x] CloudFront `ResponseHeadersPolicy` (CSP, HSTS `preload`, `DENY`, `nosniff`, `no-referrer`, `Permissions-Policy`), tighter `nginx.conf` `connect-src`, RDS `rds.force_ssl=1` + `sslmode=require`, and configurable `TRUST_PROXY_HOPS` (`2` on CloudFront + ALB, `3` behind optional `vercel.json` proxy)
- [x] Zero-enumeration auth hardening (uniform `202` `/register`, dummy Argon2id timing guard on `/login`, no `isNewUser` leak in `/send-otp`, 60s per-email OTP cooldown, expired `Otp` sweep, OTP digits removed from email subject)
- [x] Server-side `Session` tracking & active-device revocation (`GET /api/auth/sessions`, `DELETE /api/auth/sessions/:sessionId`, `POST /api/auth/sessions/revoke-others`, `SessionsPanel.jsx`) + removed `medverify_user` from `localStorage`
- [x] Hash-chained `AuditLog` (`prevHash` → `entryHash` SHA-256 chain via `server/utils/auditLog.js`) wired across auth, history, async verify, and admin metrics
- [x] Premium UI polish: `Ctrl/Cmd+K` `CommandPalette`, dismissible 3-step `OnboardingTour`, text-only `sessionStorage` draft autosave/restore, accessible `<Tooltip>`, `Intl` locale-aware dates/currency, `/history` verdict/sort/pagination/URL-sync/bulk export & delete, `/history/:id` report permalinks, and TruMeds `?tab=` + pharmacy filters
- [x] WebP avatar, lazy-loaded images, skeleton loaders, debounced history filter & smooth route transitions
- [x] Security hardening items #1–#9: Node 20-compatible major upgrades, optional Cloudflare Turnstile bot gate (`TURNSTILE_SECRET` / `TURNSTILE_HOSTNAMES` / `VITE_TURNSTILE_SITE_KEY`), CSP updates for `https://challenges.cloudflare.com`, ALB SG locked to CloudFront origin-facing prefix lists (`pl-3b927c52` `us-east-1`, `pl-9aa247f3` `ap-south-1`) + optional opt-in `X-Origin-Verify` (`-c enableOriginVerify=true`), Redis rate-limit store + job mirror readiness (`REDIS_URL`), `TRUST_PROXY_HOPS` validation (`1–5`), `server/scripts/rotate-encryption-key.js`, and Mistral OCR retry cleanup
- [ ] Configure Cloudflare Turnstile site/secret keys & allowed hostnames (if enabling bot gating)
- [ ] Provision managed Redis (`REDIS_URL`) for multi-task ECS rate limiting, caching, and async job mirroring
- [ ] Store an offline backup of `DATA_ENCRYPTION_KEY`
- [ ] Add `DATA_ENCRYPTION_KEY` to `med-verify/prod/app-secrets` before launching `prod`
- [ ] WAF rules (create separate stack / attach WebACL to CloudFront & ALB)
- [ ] Multi-AZ RDS & automated disaster recovery drill
- [ ] Load testing
- [ ] Custom domain + ACM certificate setup (`-c certificateArn=... -c domainName=...`)
- [ ] External OTLP collector / X-Ray exporter integration
- [ ] CloudWatch Alarms + SNS alerting

## India Public Launch / DPDP Readiness (DPDP Act, 2023 / DPDP Rules, 2025)
Implemented in code:
- [x] Explicit consent gates before image uploads (via `ImageRedactorModal` **Review before scanning** sheet + `400 IMAGE_CONSENT_REQUIRED`) and GPS/location lookups
- [x] In-browser client-side image redaction (`Blackout`, `Pixelate`, `Crop`) with automatic EXIF/GPS camera metadata stripping
- [x] Optional app-level AES-256-GCM encryption at rest for saved `History` reports (`server/utils/fieldCrypto.js`, `DATA_ENCRYPTION_KEY` + `DATA_ENCRYPTION_KEY_PREVIOUS` rotation)
- [x] Self-service JSON data export (`GET /api/auth/export`, decrypted) and permanent account deletion (`DELETE /api/auth/account`)
- [x] `contactLimiter` (`5/hr` prod) protecting contact/grievance submissions
- [x] Retention schedule (60s OTPs, 24h post-revoke sessions, anonymized audit logs) and no third-party ads
- [x] Honest legal/product copy (best-effort text PHI redaction, not HIPAA/ABDM-certified; indicative AI-estimated INR prices, not official NPPA/Jan Aushadhi MRPs)

Required legal / ops actions before full public traffic:
- [ ] Formal privacy counsel review (DPDP Act, 2023 / DPDP Rules, 2025)
- [ ] Execute vendor DPAs (Google Gemini, Mistral AI, AWS, maps/email providers)
- [ ] Move AWS region to Mumbai (`ap-south-1`), attach ACM HTTPS certificate + custom domain, and enable RDS Multi-AZ + WAF
- [ ] Replace AI-estimated indicative INR benchmarks with an official NPPA / Jan Aushadhi price dataset
- [ ] Configure production monitoring, CloudWatch Alarms, and SNS alerting
- [x] Generate and store `DATA_ENCRYPTION_KEY` in local `server/.env` and AWS Secrets Manager (`med-verify/staging/app-secrets`; add the same key field to `med-verify/prod/app-secrets` when creating `prod`)
- [ ] Appoint a Grievance Officer and configure `VITE_GRIEVANCE_EMAIL` (and optional `VITE_SUPPORT_EMAIL`)

## Remaining Tasks
1. **Configure custom domain + ACM cert** in Route53/ACM for HTTPS CloudFront→ALB (`-c certificateArn=... -c domainName=...`)
2. **Configure Cloudflare Turnstile keys/hostnames** (`TURNSTILE_SECRET`, `TURNSTILE_HOSTNAMES`, `VITE_TURNSTILE_SITE_KEY`) if enabling bot gating
3. **Provision managed Redis (`REDIS_URL`)** — **staging live** via free Upstash Redis (`med-verify/staging/redis_url`, `ENABLE_REDIS=true` default on staging); still create `med-verify/prod/redis_url` before scaling `prod` beyond 1 task
4. **Back up `DATA_ENCRYPTION_KEY` offline** and run `node server/scripts/init-app-secrets.js --env=prod --region=ap-south-1` right after initial `prod` bootstrap (also keep `enableOriginVerify`/`enableRedis` `false` on `prod` until `med-verify/prod/app-secrets` & `redis_url` exist)
5. **Add WAF rules** for additional protection (or Cloudflare free tier once DNS is connected)
6. **Configure monitoring alerts** (CloudWatch Alarms + SNS)
7. **Monitor `nodemailer` (`^11.4.1`)** and other major dependencies for future advisories
