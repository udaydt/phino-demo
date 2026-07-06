# ☕ CallBean

Trigger **Vapi AI demo calls** from a simple web app, and watch the results in a live call-log view. Theme matched to [gap2growth.ai](https://gap2growth.ai/) with dark & light modes.

## Features

- **Language → Bot → Number** flow: bots come live from your Vapi account, grouped into Hindi / Gujarati / Marathi via `bots.config.json`.
- **Auto-detected variables**: each bot's `{{name}}`, `{{firm_name}}`, `{{patient_name}}` (or any other `{{variable}}`) are scanned from its prompts and rendered as input fields automatically.
- **Call Logs tab**: recent calls with status, duration and ended reason; auto-refreshes every 15 seconds.
- **Dark / light theme** toggle (preference remembered).
- **Demo mode**: runs with sample data if no API key is configured — calls are simulated, nothing is dialed.

## Run locally

```
npm install
npm start
```

Open http://localhost:3210. The Vapi key is read from `.env` (`VAPI_API_KEY=...`).

## Bot → language mapping (`bots.config.json`)

The file maps each language to a list of Vapi assistant IDs. **Only assistants listed here appear in the app.** To add a new bot: copy its assistant ID from the Vapi dashboard, add it under the right language, and restart (or redeploy). If the file is emptied (`{}`), the app falls back to auto-detecting the language from the bot's name / transcriber settings and shows all assistants.

## Deploy to Netlify

The repo is Netlify-ready: the frontend deploys as a static site from `public/`, and the API runs as a serverless function (`netlify/functions/api.js`) — `netlify.toml` wires `/api/*` to it.

**Option A — Netlify CLI (no GitHub needed):**
```
npm install -g netlify-cli
netlify login
netlify init            # create a new site when prompted
netlify env:set VAPI_API_KEY your-private-key
netlify deploy --prod
```

**Option B — via GitHub:** push this folder to a GitHub repo, then in Netlify: *Add new site → Import from Git*. Build settings are picked up from `netlify.toml` automatically. Then add `VAPI_API_KEY` under *Site configuration → Environment variables* and redeploy.

> ⚠️ `.env` is gitignored and never deployed — the key **must** be set as a Netlify environment variable. `bots.config.json` contains only assistant IDs (not secrets), so it is safe to commit.

## API routes (server-side proxy — your key never reaches the browser)

| Route | Purpose |
|---|---|
| `GET /api/assistants` | Bots with language + auto-detected variables |
| `GET /api/phone-numbers` | Your Vapi phone numbers (caller IDs) |
| `POST /api/call` | Triggers the outbound call via Vapi |
| `GET /api/calls` | Recent call logs |
