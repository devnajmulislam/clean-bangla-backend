# Initial Admin Bootstrap Guide

CleanBangla does **not** allow public `ADMIN` registration and does **not** seed a default Admin during normal server startup.

To create the single initial `ADMIN` account safely:

1. Ensure `DATABASE_URL` is configured in `clean-bangla-backend/.env`.
2. Provide the initial Admin credentials via environment variables for a one-time run (never commit them to `.env` or source control):

```powershell
$env:ADMIN_NAME="System Administrator"
$env:ADMIN_EMAIL="admin@cleanbangla.example"
$env:ADMIN_PASSWORD="StrongUniquePassword123!"
$env:ADMIN_PHONE="+8801700000000"
npm.cmd run seed:admin
Remove-Item Env:ADMIN_NAME, Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD, Env:ADMIN_PHONE
```

## Safety Guarantees

- If any `ADMIN` account already exists in the `users` collection, the script aborts immediately without creating a second Admin.
- Passwords are hashed using Better Auth's `scrypt` format before storage; plaintext passwords are never persisted.
- Credentials are validated via Zod before any database write.
