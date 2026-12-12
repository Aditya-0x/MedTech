# Med-Verify Pro: Production & Deployment Guide

You can deploy Med-Verify Pro either to **Vercel** (Serverless Express + Vite SPA) or **AWS** (ECS Fargate + RDS PostgreSQL + S3/CloudFront via AWS CDK in [infrastructure/](infrastructure/)).

This guide walks through configuring a managed PostgreSQL database, Google OAuth, and deploying to Vercel. For full AWS CDK deployment instructions, see [README.md](README.md).

---

## 1. Set Up PostgreSQL (Database)

Med-Verify Pro uses **Prisma ORM** with **PostgreSQL** (`server/prisma/schema.prisma`). Provision a managed PostgreSQL 16+ database (e.g., [Neon](https://neon.tech/), [Supabase](https://supabase.com/), or AWS RDS PostgreSQL):

1. Create a new PostgreSQL database named `medverify`.
2. Copy the PostgreSQL connection string:
   ```text
   postgresql://<username>:<password>@<host>:5432/medverify?schema=public&sslmode=require
   ```
3. Push the Prisma schema (or apply migrations) to your database from `server/`:
   ```bash
   cd server
   npx prisma db push
   ```
   *(If you have created Prisma migration files under `server/prisma/migrations`, run `npx prisma migrate deploy` instead.)*

---

## 2. Prepare Google OAuth

1. Go to the [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a project and navigate to **APIs & Services -> Credentials**.
3. Create an **OAuth Client ID** (Application type: **Web application**).
4. Add `http://localhost:5173` to **Authorized JavaScript origins** for local development.
5. Once deployed, add your production URL (e.g., `https://med-verify-pro.vercel.app` or your CloudFront URL) to **Authorized JavaScript origins**.

---

## 3. Configure Vercel Environment Variables

In your Vercel project settings (**Settings -> Environment Variables**), configure:

### Backend Variables
- `DATABASE_URL`: Your PostgreSQL connection string (`postgresql://...`).
- `JWT_SECRET`: A strong random string (at least 32 characters; e.g., `openssl rand -base64 48`).
- `GOOGLE_API_KEY`: Your Google Gemini API key (used by Gemini 4 Hydrogen and fallback models).
- `MISTRAL_API_KEY`: Your Mistral AI API key (primary OCR + Pixtral fallback).
- `GOOGLE_CLIENT_ID`: Your Google OAuth Web Client ID (for server-side ID token verification).
- `ALLOWED_ORIGINS`: Comma-separated list of allowed frontend origins (e.g., `https://med-verify-pro.vercel.app`).
- `SMTP_USER`: SMTP username (e.g., Gmail address for OTP and welcome emails).
- `SMTP_PASS`: SMTP password or Gmail App Password.
- `OLAMAPS_CLIENT_ID` / `OLAMAPS_CLIENT_SECRET` / `OLAMAPS_API_KEY` *(optional)*: For Ola Maps pharmacy lookup (falls back to OpenStreetMap Overpass API if unset).

### Frontend Variables
- `VITE_GOOGLE_CLIENT_ID`: Your Google OAuth Web Client ID (baked into the Vite bundle at build time).
- `VITE_API_URL` *(optional)*: Leave unset/empty on Vercel or CloudFront so the client uses relative `/api` routes on the same origin.

---

## 4. Deploy to Vercel

### Option A: Deploy via GitHub (Recommended)
1. Go to [Vercel Dashboard](https://vercel.com/) and click **Add New -> Project**.
2. Import your GitHub repository `Aditya-0x/MedTech`.
3. Keep **Root Directory** as the project root `./` (do **not** set it to `./client`, so Vercel picks up `api/index.js` and `vercel.json`).
4. [vercel.json](vercel.json) automatically runs:
   - `npx prisma generate --schema=server/prisma/schema.prisma && cd client && npm install && npm run build`
   - Outputs `client/dist`
   - Rewrites `/api/(.*)` to `/api/index.js` and extensionless SPA routes to `/index.html`
5. Add all environment variables from Step 3 and click **Deploy**.

### Option B: Deploy via Vercel CLI
1. Install the Vercel CLI: `npm install -g vercel`
2. Run `vercel` from the project root `./` and link your project.
3. Configure the environment variables from Step 3 in the Vercel dashboard or via `vercel env add`.
4. Deploy to production:
   ```bash
   vercel --prod
   ```
