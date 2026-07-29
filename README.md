# Phino.AI — Demo Call Studio

Trigger **AI demo calls** from a simple web app, and watch the results in a live call-log view. Themed to the Phino.AI brand — indigo → violet → teal — with dark & light modes.

Phino fronts the call provider behind a Phino-branded UI. Bots carry a small internal reference tag — **S** (Sarvam) — but no vendor branding is ever shown.

## Features

- **Bot → Number** flow: pick a bot, set the numbers, trigger the call. Bots are declared in `bots.config.json`.
- **Variable fields**: each bot's declared variables (`user_name`, …) are rendered as input fields automatically.
- **Call Logs tab**: recent calls with status, duration, recording playback and ended reason; auto-refreshes every 15 seconds. Recordings are proxied through the backend so the browser never needs a key.
- **Dark / light theme** toggle (preference remembered).
- **Demo mode**: runs with sample data if no API key is configured — calls are simulated, nothing is dialed.

## Run locally

```
npm install
npm start
```

Open http://localhost:3210. Keys are read from `.env` (see `.env.example`).

## Bot mapping (`bots.config.json`)

**Only bots listed here appear in the app.** The app currently ships the two Sakshi agents:

```json
{
  "sarvam": [
    { "id": "Sakshi-Eich-3cf82926-ad9b", "name": "Sakshi", "variables": ["user_name"], "appVersion": 2 },
    { "id": "Sakshi-Eich-913eb9ba-0b34", "name": "Sakshi Inbound", "variables": ["user_name"], "appVersion": 2 }
  ]
}
```

The provider has no agent-introspection API, so each bot declares its `id` (agent/app ID), Phino display `name`, `variables` and `appVersion` in the config. Calls go out via the Instant Outbound API using the connection configured in `.env`.

Restart (or redeploy) after editing.

## Brand

| Token | Dark | Light |
|---|---|---|
| Background | `#070A20` | `#F5F4FB` |
| Surface | `#101636` | `#FFFFFF` |
| Text | `#EEF0FA` | `#0B1437` |
| Accent (violet) | `#7C5CFF` | `#6236E0` |
| Support (teal) | `#2DD4BF` | `#0FB5AC` |

Brand gradient: `linear-gradient(125deg, #4A25C4, #7C5CFF, #14C8C0)` — used on the logo mark, the wordmark's `.AI`, active tabs, the primary button and gradient headline text. The logo mark lives at `public/logo.svg` and is also inlined in `public/index.html` (header) and as the favicon.

## Environment variables

| Variable | Purpose |
|---|---|
| `SARVAM_API_KEY` | API key — required for live calls |
| `SARVAM_ORG_ID` / `SARVAM_WORKSPACE_ID` | From the dashboard URL |
| `SARVAM_CONNECTION_ID` | Telephony connection ID |
| `SARVAM_AGENT_PHONE_NUMBER` | Caller ID for outbound calls |

All five are required; demo mode kicks in when they are not set.

## Deploy to Netlify

The repo is Netlify-ready: the frontend deploys as a static site from `public/`, and the API runs as a serverless function (`netlify/functions/api.js`) — `netlify.toml` wires `/api/*` to it.

**Option A — Netlify CLI (no GitHub needed):**
```
npm install -g netlify-cli
netlify login
netlify init            # create a new site when prompted
netlify env:set SARVAM_API_KEY your-key
netlify env:set SARVAM_ORG_ID your-org-id
netlify env:set SARVAM_WORKSPACE_ID your-workspace-id
netlify env:set SARVAM_CONNECTION_ID your-connection-id
netlify env:set SARVAM_AGENT_PHONE_NUMBER +91xxxxxxxxxx
netlify deploy --prod
```

**Option B — via GitHub:** push this folder to a GitHub repo, then in Netlify: *Add new site → Import from Git*. Build settings are picked up from `netlify.toml` automatically. Then add the environment variables above under *Site configuration → Environment variables* and redeploy.

> ⚠️ `.env` is gitignored and never deployed — keys **must** be set as Netlify environment variables. `bots.config.json` contains only bot IDs (not secrets), so it is safe to commit.
>
> Note: recordings are proxied through the serverless function, which caps responses at ~6 MB — very long call recordings may not play on Netlify (they always work locally).

## API routes (server-side proxy — your keys never reach the browser)

| Route | Purpose |
|---|---|
| `GET /api/assistants` | Bots from `bots.config.json` with their variables |
| `GET /api/phone-numbers` | Caller ID configured in `.env` |
| `POST /api/call` | Triggers the outbound call |
| `GET /api/calls` | Recent call logs (window: last 7 days) |
| `GET /api/recording` | Streams a call recording (auth added server-side) |
