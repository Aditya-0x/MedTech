# Med-Verify AWS Migration & Fixes - Master Plan

## Phase 1: Critical Code Fixes (Security & Bugs) ✅ COMPLETE
- [x] Fix hardcoded JWT secret fallback
- [x] Restrict CORS to specific origins
- [x] Add rate limiting to all API routes
- [x] Fix ZDR scrubber completeness (18 HIPAA identifiers)
- [x] Configure Gemini 4 Hydrogen model with active fallback chain (`gemini-4-hydrogen`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`)
- [x] Fix race condition in OTP flow (atomic upsert)
- [x] Add coordinate validation
- [x] Fix PubMed keyword extraction (medical phrases)
- [x] Expand WHO indicator map (COVID, respiratory, etc.)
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
- [x] ECR Repositories (client + server with lifecycle rules and `emptyOnDelete` for non-prod)
- [x] Application Load Balancer (HTTP default / optional ACM HTTPS via context, access logs)
- [x] S3 Bucket + CloudFront (OAC SPA hosting, `/api/*` and `/health` ALB origins, SPA CloudFront rewrite function)
- [x] Secrets Manager (RDS credentials, JWT secret, plain-string API secrets + `ALLOWED_ORIGINS`, URI-safe password chars)
- [x] CloudWatch Log Groups (ECS + VPC Flow Logs)
- [x] IAM Roles (GitHub Actions OIDC trust policy and scoped ECR/ECS/S3/CloudFront/SSM/PassRole permissions)
- [x] SSM Parameters (non-secret references including `/med-verify/<env>/frontend-bucket-name`, no plaintext DB URL)
- [x] Clean TypeScript `tsc --noEmit` and `cdk synth`

## Phase 4: Containerization, CI/CD & Test Suite ✅ COMPLETE
- [x] Server Dockerfile (multi-stage, non-root, `npm ci --omit=dev`, Prisma client generated, health checks)
- [x] Client Dockerfile (multi-stage non-root Nginx on port 8080, build args for `VITE_API_URL` & `VITE_GOOGLE_CLIENT_ID`)
- [x] Nginx configuration (SPA fallback, `/api/` proxy to `server:5000`, CSP for Google Sign-In/AdSense/avatars, preserved security headers across locations, no-cache `service-worker.js`)
- [x] Docker Compose & `start.bat` (healthy DB dependency, `env_file` preservation, Prisma schema sync)
- [x] GitHub Actions CI/CD (OIDC, Buildx ARM64 builds, single-line image tag output, CDK deploy, S3/CloudFront deploy, smoke tests)
- [x] Offline deterministic `node:test` unit suite (`server/tests/unit.test.js`) and cleaned up `server/tests/*.js` scripts
- [x] Removed Vercel serverless deployment config (`vercel.json`, `api/index.js`, root `package.json`); AWS CDK + GitHub Actions is the sole deployment target

## Phase 5: 2026 Atmospheric UI Overhaul & Conversational UX ✅ COMPLETE
- [x] Abstract geometric SVG collapsible navigation rail (`Sidebar.jsx`, `SidebarIcons.jsx`) & borderless layout
- [x] Unified pill composer (`ClaimInput.jsx`) with inline `+` image attachment, autofocus/autofill fixes, and `Stop` abort support
- [x] Multi-turn Claims & TruMeds conversation thread (`ConversationTurn.jsx`) with inline 4-dot pulsing loader
- [x] Plain-English AI synthesis & tabbed result cards (`ResultCard.jsx`, `GenericFinder.jsx`, `GlassPrimitives.jsx`, `SourceBadge.jsx`)
- [x] Server-side reverse-geocoding endpoint (`GET /api/generic/location`) for CSP-safe bottom-right location pill
- [x] Zero-scroll `About` and `Contact` pages (`About.jsx`, `Contact.jsx`) with creator bio (`Aditya Verma — AI & ML Engineer`)
- [x] Removed unused legacy frontend components (`Header.jsx`, `ImageUpload.jsx`, `LoadingSpinner.jsx`, `client/public/showcase/`)

## Phase 6: Production Hardening 🔄 IN PROGRESS
- [x] Health check endpoints with dependency checks
- [x] Request correlation IDs (`X-Request-Id` + W3C `traceparent` propagation & structured JSON request logs)
- [x] Argon2id password hashing (`@node-rs/argon2`) with legacy bcrypt verification & rehash-on-login
- [x] RBAC allowlist guard (`ADMIN_EMAILS` wired via optional CDK context / `GET /api/admin/metrics`), Redis-ready TTL cache with singleflight coalescing & jitter, pagination & `Idempotency-Key`
- [x] Bounded async job queue (`POST /api/verify/async`, `GET /api/jobs/:jobId`) with `authenticateToken`, owner scoping, per-user quota (`10/15m`), 5,000-char cap, active-job pruning guard & `p50`/`p95` latency metrics in `/health`
- [x] CloudFront `ResponseHeadersPolicy` (CSP, HSTS, `DENY`, `nosniff`, `no-referrer`, `Permissions-Policy`), tighter `nginx.conf` `connect-src`, RDS `rds.force_ssl=1` + `sslmode=require`, and configurable `TRUST_PROXY_HOPS` (`2` on ECS)
- [x] Zero-enumeration auth hardening (uniform `202` `/register`, dummy Argon2id timing guard on `/login`, no `isNewUser` leak in `/send-otp`, 60s per-email OTP cooldown, expired `Otp` sweep, OTP digits removed from email subject)
- [x] Server-side `Session` tracking & active-device revocation (`GET /api/auth/sessions`, `DELETE /api/auth/sessions/:sessionId`, `POST /api/auth/sessions/revoke-others`, `SessionsPanel.jsx`) + removed `medverify_user` from `localStorage`
- [x] Hash-chained `AuditLog` (`prevHash` → `entryHash` SHA-256 chain via `server/utils/auditLog.js`) wired across auth, history, async verify, and admin metrics
- [x] Premium UI polish: `Ctrl/Cmd+K` `CommandPalette`, dismissible 3-step `OnboardingTour`, text-only `sessionStorage` draft autosave/restore, accessible `<Tooltip>`, `Intl` locale-aware dates/currency, `/history` verdict/sort/pagination/URL-sync/bulk export & delete, `/history/:id` report permalinks, and TruMeds `?tab=` + pharmacy filters
- [x] WebP avatar, lazy-loaded images, skeleton loaders, debounced history filter & smooth route transitions
- [ ] WAF rules (create separate stack / attach WebACL to CloudFront & ALB)
- [ ] Multi-AZ RDS & automated disaster recovery drill
- [ ] Load testing
- [ ] Custom domain + ACM certificate setup (`-c certificateArn=... -c domainName=...`)
- [ ] External OTLP collector / X-Ray exporter integration
- [ ] CloudWatch Alarms + SNS alerting

## Remaining Tasks
1. **Configure custom domain** in Route53 + ACM (`-c certificateArn=...`)
2. **Add WAF rules** for additional protection (or Cloudflare free tier once DNS is connected)
3. **Configure monitoring alerts** (CloudWatch Alarms + SNS)
4. **Review remaining `nodemailer` major-version advisory** (`11.x` breaking change) when upgrading email transport
