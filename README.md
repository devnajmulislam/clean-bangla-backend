# CleanBangla — Backend API

RESTful API for the **CleanBangla** Smart Waste Collection & Recycling Platform, built with **Node.js**, **Express 5**, **TypeScript**, **MongoDB**, and **Mongoose**.

## Technology Stack

- **Runtime & Framework:** Node.js, Express 5 (ESM), TypeScript
- **Database:** MongoDB & Mongoose
- **Authentication & Security:** `jose` JWT verification against Better Auth JWKS, strict RBAC (`CUSTOMER`, `OPERATOR`, `ADMIN`) with live MongoDB user/role/active-status checks
- **Validation:** Zod
- **External Services:** Cloudinary (image uploads), SSLCOMMERZ (Sandbox payment gateway + Order Validation API), Google Gemini (AI Waste Assistant)

## Modular Architecture

```text
src/
├── config/          # Environment validation & MongoDB connection
├── errors/          # AppError class
├── middlewares/     # authenticate, authorize, globalErrorHandler, notFound, upload
├── modules/
│   ├── ai/                  # Gemini Waste Assistant + rate limiter
│   ├── collectionRequest/   # Customer, Admin, Operator workflows + analytics aggregations
│   ├── notification/        # In-app notifications
│   ├── operator/            # Admin-managed Operator accounts
│   ├── payment/             # SSLCOMMERZ session, callbacks, IPN & Order Validation
│   ├── requestStatusHistory/# Auditable status timeline
│   ├── serviceArea/         # Service Area CRUD & public listing
│   ├── user/                # Customer profile endpoints
│   └── wasteCategory/       # Waste Category CRUD, public listing & Cloudinary upload
├── routes/          # Versioned /api/v1 router
├── scripts/         # One-time Admin bootstrap script (seedAdmin.ts)
└── utils/           # catchAsync, sendResponse, cloudinary, password helpers
```

## Authentication & Roles

- **Exact Roles:** `CUSTOMER`, `OPERATOR`, `ADMIN`
- **JWT Verification:** Every protected route verifies the `Authorization: Bearer <token>` signature, issuer, audience, and expiration via `jose` and Better Auth's JWKS endpoint, then checks the canonical `users` collection in MongoDB for current `role` and `isActive` status.
- **Public Registration:** Creates `CUSTOMER` accounts only.
- **Operator Accounts:** Created exclusively by `ADMIN` via `POST /api/v1/operators`.

## API Overview (`/api/v1`)

| Module | Endpoints | Access |
| --- | --- | --- |
| Health | `GET /health` | Public |
| Users | `GET /users/me`, `PATCH /users/me`, `PATCH /users/me/avatar` | Authenticated |
| Operators | `POST/GET /operators`, `GET/PATCH/DELETE /operators/:id`, `PATCH /operators/:id/status` | `ADMIN` |
| Waste Categories | `GET /waste-categories/public`, CRUD + `/status` + `/upload-image` | Public read / `ADMIN` write |
| Service Areas | `GET /service-areas/public`, CRUD + `/status` | Public read / `ADMIN` write |
| Collection Requests (Customer) | `POST /collection-requests`, `GET /my-requests`, `GET /my-analytics`, `GET /my-requests/:id`, `PATCH /:id/cancel`, `POST /upload-image` | `CUSTOMER` |
| Collection Requests (Admin) | `GET /admin/collection-requests`, `GET /admin/collection-requests/analytics`, `GET /:id`, `PATCH /:id/approve`, `PATCH /:id/reject`, `PATCH /:id/assign`, `PATCH /:id/reassign` | `ADMIN` |
| Collection Requests (Operator) | `GET /operator/dashboard/stats`, `GET /operator/requests`, `GET /operator/requests/:id`, `PATCH /:id/schedule`, `PATCH /:id/collect`, `PATCH /:id/process`, `POST /operator/requests/upload-proof` | `OPERATOR` |
| Payments | `POST /payments/initiate`, `GET /payments/my-payments`, `GET /payments/my-payments/:transactionId` | `CUSTOMER` |
| SSLCOMMERZ Callbacks | `POST /payments/sslcommerz/success`, `/fail`, `/cancel`, `/ipn` | Gateway Server Verification |
| Notifications | `GET /notifications`, `GET /notifications/unread-count`, `PATCH /:id/read`, `PATCH /notifications/read-all` | Authenticated |
| AI Assistant | `POST /ai/chat` | Public (rate-limited: 20 req/min/IP) |

## Installation & Database Setup

```bash
git clone https://github.com/devnajmulislam/clean-bangla-backend.git
cd clean-bangla-backend
npm install
```

Copy `.env.example` to `.env` and configure your environment variables (never commit `.env`):

```env
PORT=5000
NODE_ENV=development
DATABASE_URL=mongodb://localhost:27017/clean-bangla
FRONTEND_URL=http://localhost:3000
BACKEND_URL=http://localhost:5000
AUTH_JWKS_URL=http://localhost:3000/api/auth/jwks
AUTH_ISSUER=http://localhost:3000
AUTH_AUDIENCE=http://localhost:3000
CLOUDINARY_CLOUD_NAME=your-cloudinary-cloud-name
CLOUDINARY_API_KEY=your-cloudinary-api-key
CLOUDINARY_API_SECRET=your-cloudinary-api-secret
SSLCOMMERZ_STORE_ID=your-sandbox-store-id
SSLCOMMERZ_STORE_PASSWORD=your-sandbox-store-password
SSLCOMMERZ_IS_LIVE=false
GEMINI_API_KEY=your-gemini-api-key
GEMINI_MODEL=gemini-2.5-flash
```

## Admin & Demo Bootstrap

There is no public Admin registration and no default hardcoded Admin account. Detailed instructions are in [`docs/ADMIN_BOOTSTRAP.md`](./docs/ADMIN_BOOTSTRAP.md).

- Running `npm run seed:admin` defaults to a **read-only dry-run** (zero writes).
- Database creation requires explicit interactive confirmation:

```bash
npm run seed:admin -- --prompt-password --execute --confirm-admin-bootstrap
```

The script refuses to create a second Admin if an `ADMIN` account already exists or promote an existing `CUSTOMER`/`OPERATOR`.

For isolated optional demo evaluator accounts, configure `DEMO_<ROLE>_EMAIL` and `DEMO_<ROLE>_PASSWORD` in `.env` (never using your personal Admin email) and run:

```bash
npm run seed:demo -- --execute --confirm-demo-accounts
```

Demo accounts are marked `isDemo: true`, isolated from real production records in Admin views/analytics, and blocked from Admin catalog/operator mutations.

## External Services & Sandbox Setup

### SSLCOMMERZ (Sandbox)
- Set `SSLCOMMERZ_IS_LIVE=false`, `SSLCOMMERZ_STORE_ID`, and `SSLCOMMERZ_STORE_PASSWORD`. Production environments (`NODE_ENV=production`) always lock payment gateway calls to `https://sandbox.sslcommerz.com`.
- Set `BACKEND_URL` to your publicly reachable backend URL (or `http://localhost:5000` locally) so SSLCOMMERZ posts to:
  - Success: `${BACKEND_URL}/api/v1/payments/sslcommerz/success`
  - Fail: `${BACKEND_URL}/api/v1/payments/sslcommerz/fail`
  - Cancel: `${BACKEND_URL}/api/v1/payments/sslcommerz/cancel`
  - IPN: `${BACKEND_URL}/api/v1/payments/sslcommerz/ipn`
- All callbacks verify the transaction server-to-server via SSLCOMMERZ's Order Validation / Transaction Query API before marking any request `PAID`.

### Cloudinary
- Configure `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.
- Uploads validate MIME type (`JPEG`, `PNG`, `WebP`, `AVIF`) and file size (**max 4 MB** for Vercel Serverless compatibility) on the backend via `multer`.

### Gemini AI
- Configure `GEMINI_API_KEY` (and optional `GEMINI_MODEL`, default `gemini-2.5-flash`) exclusively on the backend.
- Note: `aiRateLimit` (`20 req/min/IP`) uses an in-memory `Map`, which is per-instance in serverless environments like Vercel Functions, and live replies require active Gemini API quota/billing on the configured Google Cloud project.

## Commands

```bash
# Development server
npm run dev

# Type-check & automated tests (after build)
npm run type-check
npm run build
node --test tests/*.test.mjs

# Production start
npm run start
```

## Deployment (Vercel Serverless or Node.js)

1. Provision MongoDB Atlas and configure all production environment variables (`NODE_ENV=production`, `DATABASE_URL`, `FRONTEND_URL`, `BACKEND_URL`, `AUTH_JWKS_URL`, `AUTH_ISSUER`, `AUTH_AUDIENCE`, Cloudinary, SSLCOMMERZ, and Gemini keys).
2. For **Vercel**, `vercel.json` routes all requests to `api/index.ts`, which reuses a cached Mongoose connection (`src/config/db.ts`) and delegates to the Express `app` (`src/app.ts`) without calling `app.listen()`.
3. For standard Node.js hosting, run `npm run build` and start with `npm run start`.
4. Run `npm run seed:admin -- --prompt-password --execute --confirm-admin-bootstrap` once to bootstrap the initial Admin account.
