# Security

## Reporting

If you find a security problem, please don't open a public issue. Contact me through GitHub ([@Aranya2801](https://github.com/Aranya2801)) or the email on my profile, and I'll get back to you as soon as I can.

This is a personal project. Please don't run it with real patient data unless you've reviewed and hardened it yourself.

## What's implemented

- Passwords hashed with bcrypt (cost 12); minimum 10 characters with an uppercase letter and a digit
- Login lockout for 15 min after 5 failed attempts; same error for unknown email and wrong password
- Stricter rate limit on `/auth/login` than on the rest of the API
- JWTs signed with `JWT_SECRET` (the server won't start in production without one). The user is re-loaded on every request, so disabling an account takes effect immediately.
- Role checks on every route (`allow(...)` in `backend/src/middleware/auth.js`)
- Request validation with zod; Sequelize parameterised queries
- `helmet` headers, CORS limited to `FRONTEND_URL`
- Audit log for every create/read/update of patient records, admissions and bills
- Patients are soft-deleted only
- Docker Compose refuses to start without database passwords and a JWT secret

## Not implemented (yet)

- Token revocation / refresh tokens
- Field-level encryption of personal data
- 2FA
- Any formal HIPAA / DPDP Act compliance work
