# ShortMail

A simple web application inspired by Dan Ariely's ShortWhale.
It lets visitors send short messages (max 500 characters) to a page owner.

The live app is Next.js 16 + Convex in `app/`, deployed on Vercel at
`https://shortmail.nonlinearlabs.ai`. Licensed under BUSL-1.1 — see LICENSE.

```bash
cd app
npm install
npx convex dev        # creates/links a deployment, pushes functions
npm run dev           # http://localhost:3000
```

Vercel preview builds deploy a per-branch Convex backend and can copy
production data into it. Setup, the mail block, and the one-time keys are
in `docs/preview-deployments.md`. Convex deploys only via Vercel builds;
see `AGENTS.md`.

The FastAPI app that used to run on Modal is gone from this repository.
The production Modal app still has to be stopped by hand after merge
(see the open PR that retires it).

## Connect ShortMail to your agent

A page owner can change their own page from Cursor, Claude, or another MCP
client. The server is `https://shortmail.nonlinearlabs.ai/mcp`. Sign-in is
the owner's WorkOS account. The server does not read or send letters.
Cursor and Claude setup is on the `/connect` page
(`app/src/app/connect/page.tsx`).

WorkOS still has to allow MCP clients to register and to issue tokens for
that URL. Those dashboard steps are listed on the connect page. They are
not done by deploying this app.

## Features

- Secure user authentication with WorkOS AuthKit
- Send short messages (max 500 characters)
- User dashboard with subject headings and FAQs
- Premium: analytics, theming, and an iframe-free embeddable widget
  (`<shortmail-widget>` web component)
