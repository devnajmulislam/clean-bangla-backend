# Initial Admin Bootstrap Guide

CleanBangla does **not** allow public `ADMIN` registration and does **not** seed a default Admin during normal server startup.

> **Production Warning:** `npm run seed:admin` connects to the MongoDB target configured in `DATABASE_URL` inside `clean-bangla-backend/.env` (the shared production `test` database when configured for Production). Always preview with dry-run first and verify the target `Database:` output before confirming writes.

## 1. Dry-Run Preview (Safe Default — Zero Writes)

Running `seed:admin` without confirmation flags performs a **read-only dry-run**: it connects, reports the target database name, current `ADMIN` count, whether `ADMIN_EMAIL` (if set) already exists, and exits without creating or modifying any records.

```powershell
cd c:\customization\AI-Driven-Full-Stack-Web-Engineer\assignments\A10\clean-bangla-backend
$env:ADMIN_NAME="System Administrator"
$env:ADMIN_EMAIL="admin@cleanbangla.example"
npm.cmd run seed:admin
```

## 2. Safe Execution (Masked Password Prompt + Dual Confirmation)

Database writes require **both** `--execute` and `--confirm-admin-bootstrap`. Always pass `--prompt-password` so the password is entered twice in a masked interactive terminal prompt (password characters never appear on screen, never enter `.env`, and are not stored in PowerShell history). Non-interactive shells abort safely when `--prompt-password` is used.

```powershell
cd c:\customization\AI-Driven-Full-Stack-Web-Engineer\assignments\A10\clean-bangla-backend
$env:ADMIN_NAME="System Administrator"
$env:ADMIN_EMAIL="admin@cleanbangla.example"
$env:ADMIN_PHONE="+8801700000000" # optional (6-20 chars)
npm.cmd run seed:admin -- --prompt-password --execute --confirm-admin-bootstrap
Remove-Item Env:ADMIN_NAME, Env:ADMIN_EMAIL, Env:ADMIN_PHONE -ErrorAction SilentlyContinue
```

### Required & Optional Environment Variables

| Variable | Purpose | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Target MongoDB connection string | Configured in `.env` (never commit `.env`) |
| `ADMIN_NAME` | Admin display name (`2+` chars) | Set transiently for the run |
| `ADMIN_EMAIL` | Unique Admin login email | Lowercased; aborts if already registered |
| `ADMIN_PHONE` | Optional phone (`6–20` chars) | Omit if not needed |
| `ADMIN_PASSWORD` | Legacy fallback (`8–128` chars) | Omit when using `--prompt-password` (preferred) |

## Safety Guarantees

- **Dry-run by default:** Without both `--execute` and `--confirm-admin-bootstrap`, no writes occur.
- **No duplicate Admins:** Aborts immediately if any `{ role: 'ADMIN' }` account exists.
- **No silent role escalation:** Aborts with exit code `1` if `ADMIN_EMAIL` already belongs to a `CUSTOMER` or `OPERATOR`.
- **Better Auth compatibility:** Inserts matching `users` (`role: 'ADMIN'`, `image: null`, `emailVerified: true`, `isActive: true`) and `accounts` (`providerId: 'credential'`) records with Better Auth's `scrypt` (`salt:hash`) format, and rolls back the created user if account insertion fails.
