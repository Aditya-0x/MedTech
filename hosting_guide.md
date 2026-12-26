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
npx cdk deploy -c env=staging -c account=<ACCOUNT_ID> -c region=us-east-1
```

Leave `VITE_API_URL` unset/empty when serving behind CloudFront so the client calls relative `/api/*` routes on the same origin.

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
