# Med-Verify Pro: Production & Deployment Guide

Med-Verify Pro deploys to **AWS** (ECS Fargate + RDS PostgreSQL + S3/CloudFront via AWS CDK in [infrastructure/](infrastructure/) and GitHub Actions in [.github/workflows/](.github/workflows/)).

For full AWS CDK architecture, Secrets Manager keys, and GitHub Actions OIDC setup, see [README.md](README.md).

---

## 1. Set Up PostgreSQL (Database)

Med-Verify Pro uses **Prisma ORM** with **PostgreSQL 16** (`server/prisma/schema.prisma`). In AWS, CDK provisions a private RDS PostgreSQL 16 instance automatically; for local or standalone environments, use Docker Compose or a managed PostgreSQL instance:

```bash
cd server
npx prisma migrate deploy
```

*(For local development without committed migrations for new schema changes, use `npx prisma db push`.)*

---

## 2. Prepare Google OAuth

1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a project and navigate to **APIs & Services -> Credentials**.
3. Create an **OAuth Client ID** (Application type: **Web application**).
4. Add `http://localhost:5173` to **Authorized JavaScript origins** for local development.
5. Add your CloudFront production URL (or custom domain) to **Authorized JavaScript origins**.

---

## 3. Deploy to AWS

### Automatic (GitHub Actions)
Pushing to `main` runs [.github/workflows/ci.yml](.github/workflows/ci.yml) (`server` tests + Prisma validate/generate, `client` build, CDK `tsc`, and Docker image build checks). When `CI` passes, [.github/workflows/deploy.yml](.github/workflows/deploy.yml) deploys to AWS staging via OIDC.

### Manual (GitHub Actions)
Open **Actions -> Deploy to AWS -> Run workflow** and select `staging` or `prod`.

### Direct CDK Deploy
```bash
cd infrastructure
npm ci
npm run build
# India data residency (Mumbai):
npx cdk deploy -c env=prod -c account=<ACCOUNT_ID> -c region=ap-south-1
# Default fallback region (existing staging stack):
npx cdk deploy -c env=staging -c account=<ACCOUNT_ID> -c region=us-east-1
```

Leave `VITE_API_URL` unset/empty when serving behind CloudFront so the client calls relative `/api/*` routes on the same origin. Optional frontend env vars (`VITE_SUPPORT_EMAIL`, `VITE_GRIEVANCE_EMAIL`, `VITE_TURNSTILE_SITE_KEY`) can be set at client build time for support, DPDP grievance contact, and optional Cloudflare Turnstile bot gating. On the server, optionally set `TURNSTILE_SECRET` / `TURNSTILE_HOSTNAMES`, `REDIS_URL` (shared cache, rate-limit store, and async job mirror across ECS tasks), `ORIGIN_VERIFY_SECRET` (with CDK `-c enableOriginVerify=true` once present in `med-verify/<env>/app-secrets`), and a 32-byte `DATA_ENCRYPTION_KEY` (rotated via `node server/scripts/rotate-encryption-key.js` with `DATA_ENCRYPTION_KEY_PREVIOUS`). When CloudFront is enabled in `us-east-1` (`pl-3b927c52`) or `ap-south-1` (`pl-9aa247f3`), CDK locks ALB ingress strictly to the AWS-managed CloudFront origin-facing prefix list (override via `-c cloudFrontPrefixListId=...`), so smoke tests check `$FRONTEND_URL/health` on CloudFront deployments.

> **India Public Launch / Operator Checklist:** Before opening to full public traffic, complete the remaining operator and legal items in [TODO.md](TODO.md): Cloudflare Turnstile keys/hostnames (if enabled), custom domain + ACM cert for HTTPS CloudFront→ALB, managed Redis (`REDIS_URL`) for multi-task ECS, offline backup of `DATA_ENCRYPTION_KEY`, setting `DATA_ENCRYPTION_KEY` in `med-verify/prod/app-secrets` before launching `prod`, privacy counsel review, vendor DPAs, moving AWS region to `ap-south-1` with RDS Multi-AZ/WAF, official NPPA/Jan Aushadhi price dataset, monitoring/alarms, and appointed Grievance Officer email.

---

## 4. Local Docker Compose Stack

```bash
cp server/.env.example server/.env
cp client/.env.example client/.env
docker compose up -d --build
```

- **Frontend:** `http://localhost:5173`
- **Backend API:** `http://localhost:5000`
- **Health Check:** `http://localhost:5000/health`
