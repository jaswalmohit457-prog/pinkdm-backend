# PinkDM Backend v1

Small Node.js server (no dependencies, built-in `http` only) that:
- Answers Meta's webhook verification (`GET /webhook`)
- Receives Instagram comment/message events (`POST /webhook`), logs them and stores them in `data/events.json`
- Matches a keyword in comments (default `LINK`) and sends a private-reply DM via the Instagram Graph API
- Serves `GET /health` and a placeholder `GET /auth/callback` page

## Run locally

```bash
node server.js
# PinkDM backend listening on port 3000
```

## Environment variables

| Variable | Required | Default | What it is |
|---|---|---|---|
| `PORT` | no | `3000` | Set automatically by Render/Railway |
| `VERIFY_TOKEN` | yes | `pinkdm_verify_2026` | Must match the Verify token typed in Meta app → Configure webhooks |
| `PAGE_ACCESS_TOKEN` | for sending DMs | — | Instagram/Page access token from the Meta app (never commit it) |
| `APP_SECRET` | recommended | — | Meta app secret; enables `X-Hub-Signature-256` check (skipped with a warning if empty) |
| `KEYWORD` | no | `LINK` | Comment keyword that triggers the DM |
| `DM_MESSAGE` | no | PinkDM link message | Text sent in the DM |

## Deploy free (Render)

1. Push this folder to a GitHub repo.
2. render.com → **New → Web Service** → connect the repo.
3. Settings: Runtime **Node**, Build command *(leave empty)*, Start command `node server.js`, Instance type **Free**.
4. **Environment** tab → add `VERIFY_TOKEN`, `PAGE_ACCESS_TOKEN`, `APP_SECRET` (values from Meta app dashboard).
5. Deploy. Your URL looks like `https://pinkdm-backend.onrender.com`.
   Note: free tier sleeps after inactivity — first webhook after sleep is slow; upgrade or ping `/health` before launch.

## Deploy free (Railway)

1. railway.app → **New Project → Deploy from GitHub repo** → pick the repo.
2. Railway auto-detects Node and runs `npm start`.
3. **Variables** tab → add the same env vars.
4. **Settings → Networking → Generate Domain** to get a public URL.

## Connect in Meta app (Configure webhooks)

- **Callback URL:** `https://YOUR-BACKEND-URL/webhook`
- **Verify token:** same value as `VERIFY_TOKEN` env var (default `pinkdm_verify_2026`)
- Click **Verify and save**, then subscribe to fields: `comments`, `messages`.

## Notes / v1 limits

- Single keyword + single DM message (env-configured). Per-customer automations, plans and payments come in v2.
- Events are stored in a local JSON file — fine for testing; use a real database before customers.
- Without `PAGE_ACCESS_TOKEN`, matching comments are logged but no DM is sent.
- App must pass Meta App Review before DMs work for accounts that don't have a role on the app.
