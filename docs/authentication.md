# Authentication in ShortMail

ShortMail uses **WorkOS AuthKit** on the Next.js app in `app/`.

Sign-in, the callback, and the session cookie live in
`app/src/auth/` and AuthKit's Next.js helpers. Convex checks the WorkOS
JWT (`aud` = client ID). Dashboard and MCP tools require that session.

Operator notes for AuthKit, redirect URIs, and SSO are in
`docs/workos/authkit.md` and `docs/workos/sso.md`.
