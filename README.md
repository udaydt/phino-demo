# ☕ CallBean

Trigger **AI demo calls** from a simple web app, and watch the results in a live call-log view. Theme matched to [gap2growth.ai](https://gap2growth.ai/) with dark & light modes.

CallBean fronts two call providers behind one CallBean-branded UI. Bots carry a small internal reference tag — **V** (Vapi) or **S** (Sarvam) — but no vendor branding is ever shown.

## Features

- **Language → Bot → Number** flow: bots come live from your accounts, grouped into languages via `bots.config.json`.
- **Auto-detected variables** (V bots): each bot's `{{name}}`, `{{firm_name}}`, `{{patient_name}}` (or any other `{{variable}}`) are scanned from its prompts and rendered as input fields automatically. S bots declare their variables in the config.
- **Call Logs tab**: recent calls from both providers merged, with status, duration, recording playback and ended reason; auto-refreshes every 15 seconds. S recordings are proxied through the backend so the browser never needs a key.
- **Dark / light theme** toggle (preference remembered).
- **Demo mode**: runs with sample data if no API key is configured — calls are simulated, nothing is dialed.

## Run locally

```
npm install
npm start
```

Open http://localhost:3210. Keys are read from `.env` (see `.env.example`).

## Bot mapping (`bots.config.json`)

**Only bots listed here appear in the app.**

```json
{
  "vapi": {
    "Hindi": ["<assistant-id>", "..."]
  },
  "sarvam": {
    "Hindi": [
      { "id": "<app-id>", "name": "Display Name", "variables": ["name", "firm_name"], "appVersion": 2 }
    ]
  }
}
```

- **V bots**: copy the assistant ID from the Vapi dashboard and add it under the right language. Name, voice and variables are fetched live. If the `vapi` section is emptied, all account assistants are shown with auto-detected languages.
- **S bots**: Sarvam has no agent-introspection API, so each bot declares its `id` (agent/app ID), CallBean display `name`, `variables` and `appVersion` in the config. Calls go out via the Instant Outbound API using the connection configured in `.env`.

Restart (or redeploy) after editing.

## Environment variables

| Variable | Purpose |
|---|---|
| `VAPI_API_KEY` | Private key — enables V bots |
| `SARVAM_API_KEY` | API key — enables S bots (with the four below) |
| `SARVAM_ORG_ID` / `SARVAM_WORKSPACE_ID` | From the dashboard URL |
| `SARVAM_CONNECTION_ID` | Telephony connection ID |
| `SARVAM_AGENT_PHONE_NUMBER` | Caller ID for S outbound calls |

Either provider can be configured alone; demo mode kicks in only when **no** provider is configured.

## Deploy to Netlify

The repo is Netlify-ready: the frontend deploys as a static site from `public/`, and the API runs as a serverless function (`netlify/functions/api.js`) — `netlify.toml` wires `/api/*` to it.

**Option A — Netlify CLI (no GitHub needed):**
```
npm install -g netlify-cli
netlify login
netlify init            # create a new site when prompted
netlify env:set VAPI_API_KEY your-private-key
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
> Note: S recordings are proxied through the serverless function, which caps responses at ~6 MB — very long call recordings may not play on Netlify (they always work locally).

## API routes (server-side proxy — your keys never reach the browser)

| Route | Purpose |
|---|---|
| `GET /api/assistants` | Bots from both providers with language, variables and `provider` tag (`V`/`S`) |
| `GET /api/phone-numbers` | Caller IDs, each tagged with its `source` (`V`/`S`) |
| `POST /api/call` | Triggers the outbound call via the bot's provider |
| `GET /api/calls` | Merged recent call logs (S window: last 7 days) |
| `GET /api/recording` | Streams an S call recording (auth added server-side) |
