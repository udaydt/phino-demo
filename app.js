require('dotenv').config();
const express = require('express');
const BOTS_CONFIG = require('./bots.config.json');

// ---------------------------------------------------------------------------
// Provider — internal tag only ("S"); the UI never shows vendor names
// ---------------------------------------------------------------------------
const SARVAM_BASE = 'https://apps.sarvam.ai/api';
const SARVAM_KEY = (process.env.SARVAM_API_KEY || '').trim();
const SARVAM_ORG_ID = (process.env.SARVAM_ORG_ID || '').trim();
const SARVAM_WORKSPACE_ID = (process.env.SARVAM_WORKSPACE_ID || '').trim();
const SARVAM_CONNECTION_ID = (process.env.SARVAM_CONNECTION_ID || '').trim();
const SARVAM_AGENT_PHONE_NUMBER = (process.env.SARVAM_AGENT_PHONE_NUMBER || '').trim();
const SARVAM_LOG_DAYS = 7; // analytics requires an explicit window

const SARVAM_ENABLED = Boolean(
  SARVAM_KEY && SARVAM_ORG_ID && SARVAM_WORKSPACE_ID && SARVAM_CONNECTION_ID && SARVAM_AGENT_PHONE_NUMBER
);
const DEMO_MODE = !SARVAM_ENABLED;

// ---------------------------------------------------------------------------
// bots.config.json — { "sarvam": [{ "id", "name", "variables", "appVersion" }] }
// Sarvam agents have no list/introspection API, so each bot's display name and
// variables are declared in the config. Only bots listed here appear in the app.
// ---------------------------------------------------------------------------
const SARVAM_BOTS = {};
for (const bot of BOTS_CONFIG.sarvam || []) {
  SARVAM_BOTS[String(bot.id).trim()] = {
    id: String(bot.id).trim(),
    name: bot.name || bot.id,
    variables: Array.isArray(bot.variables) ? bot.variables : [],
    appVersion: bot.appVersion || 2,
  };
}

// ---------------------------------------------------------------------------
// Sarvam API helper
// ---------------------------------------------------------------------------
async function sarvam(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'X-API-Key': SARVAM_KEY,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!res.ok) {
    // Error shape: { error: { message, type, code, data: { details } } }
    let message;
    if (data && typeof data === 'object') {
      const e = data.error;
      message =
        (e && ((e.data && e.data.details) || e.message)) ||
        (data.detail ? JSON.stringify(data.detail) : data.message);
    }
    if (!message && typeof data === 'string' && data.trim() && !data.trim().startsWith('<')) {
      message = data.trim().slice(0, 300);
    }
    const err = new Error(
      (typeof message === 'string' ? message : message && JSON.stringify(message)) ||
        `Call service error (${res.status})`
    );
    err.status = res.status;
    throw err;
  }
  return data;
}

const sarvamOutboundsUrl = () =>
  `${SARVAM_BASE}/outbounds/v1/orgs/${SARVAM_ORG_ID}/workspaces/${SARVAM_WORKSPACE_ID}/outbounds`;
const sarvamAnalyticsUrl = (appId, resource) =>
  `${SARVAM_BASE}/analytics/v1/${SARVAM_ORG_ID}/${SARVAM_WORKSPACE_ID}/${encodeURIComponent(appId)}/${resource}`;

// Sarvam datetimes come back without a zone suffix but are UTC
function sarvamUtc(dt) {
  if (!dt) return null;
  return /Z$|[+-]\d\d:?\d\d$/.test(dt) ? dt : `${dt}Z`;
}

const SARVAM_ENDED_BY = {
  USER_ENDS: 'customer-ended-call',
  AGENT_ENDS: 'assistant-ended-call',
};

function mapSarvamAttempt(bot, a) {
  let status = 'ended';
  let endedReason = null;
  switch (a.connectivity_status) {
    case 'connected':
      endedReason = SARVAM_ENDED_BY[a.ended_by] || null;
      break;
    case 'no_answer':
      endedReason = 'customer-did-not-answer';
      break;
    case 'busy':
      endedReason = 'customer-busy';
      break;
    case 'failed':
      status = 'failed';
      endedReason = a.failure_reason && a.failure_reason !== 'NO_FAILURE_REASON' ? a.failure_reason : 'failed';
      break;
    default:
      status = a.connectivity_status || 'unknown';
  }
  const started = sarvamUtc(a.start_datetime);
  return {
    id: a.interaction_id || a.attempt_id,
    assistantId: bot.id,
    phoneNumberId: null,
    customerNumber: a.user_contact || a.user_contact_masked || null,
    status,
    endedReason,
    createdAt: started,
    startedAt: started,
    endedAt: sarvamUtc(a.end_datetime),
    // Recordings need the API key, so they are proxied through our backend
    recordingUrl:
      a.interaction_id && a.connectivity_status === 'connected'
        ? `/api/recording?appId=${encodeURIComponent(bot.id)}&interactionId=${encodeURIComponent(a.interaction_id)}`
        : null,
    provider: 'S',
  };
}

async function fetchSarvamAttempts(bot) {
  const end = new Date();
  const start = new Date(end.getTime() - SARVAM_LOG_DAYS * 24 * 60 * 60 * 1000);
  const iso = (d) => `${d.toISOString().split('.')[0]}Z`;
  const qs = new URLSearchParams({
    start_datetime: iso(start),
    end_datetime: iso(end),
    limit: '100',
  });
  const data = await sarvam(`${sarvamAnalyticsUrl(bot.id, 'attempts')}?${qs}`);
  return (data.items || []).map((a) => mapSarvamAttempt(bot, a));
}

function botSummary(bot) {
  return {
    id: bot.id,
    name: bot.name,
    variables: bot.variables,
    provider: 'S',
  };
}

// ---------------------------------------------------------------------------
// Demo-mode mock data (used until an API key is set)
// ---------------------------------------------------------------------------
const DEMO_BOTS = [
  { id: 'demo-a1', name: 'Real Estate Follow-up Bot', variables: ['name', 'firm_name'], provider: 'S' },
  { id: 'demo-a2', name: 'Clinic Receptionist', variables: ['patient_name'], provider: 'S' },
  { id: 'demo-a3', name: 'Jewellery Store Bot', variables: ['name', 'firm_name'], provider: 'S' },
  { id: 'demo-a4', name: 'Salon Booking Bot', variables: ['name'], provider: 'S' },
  { id: 'demo-a5', name: 'Loan Reminder Bot', variables: ['name', 'firm_name'], provider: 'S' },
];

const DEMO_NUMBERS = [
  { id: 'demo-n1', name: 'Primary Caller ID', number: '+918000174676', source: 'S' },
];

let demoCallCounter = 0;
const DEMO_CALLS = [];
(function seedDemoCalls() {
  const samples = [
    ['demo-a1', '+919876543210', 'customer-ended-call', 184],
    ['demo-a2', '+919812345678', 'assistant-ended-call', 96],
    ['demo-a3', '+917600174676', 'customer-did-not-answer', 0],
    ['demo-a4', '+919922334455', 'customer-ended-call', 245],
    ['demo-a5', '+918899776655', 'assistant-ended-call', 133],
  ];
  let t = Date.now() - 1000 * 60 * 14;
  for (const [assistantId, customerNumber, endedReason, secs] of samples) {
    t -= 1000 * 60 * (30 + Math.floor(Math.random() * 90));
    DEMO_CALLS.push({
      id: `demo-call-${++demoCallCounter}`,
      assistantId,
      phoneNumberId: 'demo-n1',
      customerNumber,
      status: 'ended',
      endedReason,
      createdAt: new Date(t - 8000).toISOString(),
      startedAt: new Date(t).toISOString(),
      endedAt: secs ? new Date(t + secs * 1000).toISOString() : null,
      recordingUrl: secs ? 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3' : null,
      provider: 'S',
    });
  }
})();

// ---------------------------------------------------------------------------
// API routes (mounted at /api locally and /.netlify/functions/api on Netlify)
// ---------------------------------------------------------------------------
const router = express.Router();

router.get('/config', (req, res) => {
  res.json({ demoMode: DEMO_MODE });
});

router.get('/assistants', (req, res) => {
  if (DEMO_MODE) return res.json(DEMO_BOTS);
  res.json(Object.values(SARVAM_BOTS).map(botSummary));
});

router.get('/phone-numbers', (req, res) => {
  if (DEMO_MODE) return res.json(DEMO_NUMBERS);
  res.json([
    {
      id: 'S-caller-1',
      name: 'Primary Caller ID',
      number: SARVAM_AGENT_PHONE_NUMBER,
      source: 'S',
    },
  ]);
});

router.post('/call', async (req, res) => {
  const { assistantId, phoneNumberId, customerNumber, variableValues } = req.body || {};
  if (!assistantId || !phoneNumberId || !customerNumber) {
    return res.status(400).json({ error: 'assistantId, phoneNumberId and customerNumber are required.' });
  }
  if (!/^\+[1-9]\d{7,14}$/.test(customerNumber)) {
    return res.status(400).json({ error: 'Customer number must be in E.164 format, e.g. +919876543210.' });
  }

  if (DEMO_MODE) {
    const call = {
      id: `demo-call-${++demoCallCounter}`,
      assistantId,
      phoneNumberId,
      customerNumber,
      status: 'queued',
      endedReason: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      endedAt: null,
      recordingUrl: null,
      provider: 'S',
    };
    DEMO_CALLS.unshift(call);
    // Simulate the demo call progressing so the logs tab feels alive
    setTimeout(() => { call.status = 'ringing'; }, 3000);
    setTimeout(() => { call.status = 'in-progress'; call.startedAt = new Date().toISOString(); }, 8000);
    setTimeout(() => {
      call.status = 'ended';
      call.endedReason = 'customer-ended-call';
      call.endedAt = new Date().toISOString();
    }, 45000);
    return res.json({ id: call.id, status: call.status, demo: true });
  }

  const bot = SARVAM_BOTS[assistantId];
  if (!bot) {
    return res.status(404).json({ error: 'This bot is not configured for calling.' });
  }

  try {
    const payload = {
      app_config: {
        app_id: bot.id,
        app_version: bot.appVersion,
        app_type: 'agent',
        connection_config: {
          connection_id: SARVAM_CONNECTION_ID,
          agent_phone_number: SARVAM_AGENT_PHONE_NUMBER,
        },
      },
      user_config: { user_phone_number: customerNumber },
    };
    if (variableValues && Object.keys(variableValues).length > 0) {
      payload.app_config.agent_variables = variableValues;
    }
    const out = await sarvam(sarvamOutboundsUrl(), { method: 'POST', body: JSON.stringify(payload) });
    res.json({ id: out.attempt_id, status: 'queued' });
  } catch (err) {
    console.error(`S call trigger failed (bot ${bot.id}):`, err.status || '', err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/calls', async (req, res) => {
  try {
    if (DEMO_MODE) return res.json(DEMO_CALLS);

    const tasks = Object.values(SARVAM_BOTS).map((bot) => fetchSarvamAttempts(bot));
    const settled = await Promise.allSettled(tasks);
    const fulfilled = settled.filter((s) => s.status === 'fulfilled');
    if (tasks.length > 0 && fulfilled.length === 0) {
      throw settled[0].reason || new Error('Failed to load call logs.');
    }
    settled
      .filter((s) => s.status === 'rejected')
      .forEach((s) => console.warn('Call log source failed:', s.reason && s.reason.message));

    const calls = fulfilled
      .flatMap((s) => s.value)
      .sort((a, b) => new Date(b.createdAt || b.startedAt || 0) - new Date(a.createdAt || a.startedAt || 0))
      .slice(0, 100);
    res.json(calls);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Proxies "S" recordings so the browser can play them without any credentials
router.get('/recording', async (req, res) => {
  const { appId, interactionId } = req.query;
  if (!SARVAM_ENABLED || !appId || !interactionId || !SARVAM_BOTS[appId]) {
    return res.status(404).json({ error: 'Recording not found.' });
  }
  try {
    const url = `${sarvamAnalyticsUrl(appId, 'recordings')}/${encodeURIComponent(interactionId)}`;
    const upstream = await fetch(url, { headers: { 'X-API-Key': SARVAM_KEY } });
    if (!upstream.ok) {
      return res.status(upstream.status === 404 ? 404 : 502).json({ error: `Recording unavailable (${upstream.status}).` });
    }
    res.set('Content-Type', upstream.headers.get('content-type') || 'audio/wav');
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const app = express();
app.use(express.json());
app.use('/api', router);
app.use('/.netlify/functions/api', router);

module.exports = { app, DEMO_MODE };
