require('dotenv').config();
const express = require('express');
const BOTS_CONFIG = require('./bots.config.json');

// ---------------------------------------------------------------------------
// Providers — internal tags only ("V" and "S"); the UI never shows vendor names
// ---------------------------------------------------------------------------
const VAPI_BASE = 'https://api.vapi.ai';
const VAPI_KEY = (process.env.VAPI_API_KEY || '').trim();

const SARVAM_BASE = 'https://apps.sarvam.ai/api';
const SARVAM_KEY = (process.env.SARVAM_API_KEY || '').trim();
const SARVAM_ORG_ID = (process.env.SARVAM_ORG_ID || '').trim();
const SARVAM_WORKSPACE_ID = (process.env.SARVAM_WORKSPACE_ID || '').trim();
const SARVAM_CONNECTION_ID = (process.env.SARVAM_CONNECTION_ID || '').trim();
const SARVAM_AGENT_PHONE_NUMBER = (process.env.SARVAM_AGENT_PHONE_NUMBER || '').trim();
const SARVAM_LOG_DAYS = 7; // analytics requires an explicit window

const VAPI_ENABLED = Boolean(VAPI_KEY);
const SARVAM_ENABLED = Boolean(
  SARVAM_KEY && SARVAM_ORG_ID && SARVAM_WORKSPACE_ID && SARVAM_CONNECTION_ID && SARVAM_AGENT_PHONE_NUMBER
);
const DEMO_MODE = !VAPI_ENABLED && !SARVAM_ENABLED;

// ---------------------------------------------------------------------------
// bots.config.json — provider-aware shape:
//   { "vapi": { "<Language>": ["assistant-id", ...] },
//     "sarvam": { "<Language>": [{ "id", "name", "variables", "appVersion" }, ...] } }
// The legacy shape ("<Language>" -> [ids] at the top level) still works and is
// treated as the Vapi mapping.
// ---------------------------------------------------------------------------
const IS_PROVIDER_SHAPE = Boolean(BOTS_CONFIG.vapi || BOTS_CONFIG.sarvam);
const VAPI_LANGUAGE_CONFIG = IS_PROVIDER_SHAPE ? BOTS_CONFIG.vapi || {} : BOTS_CONFIG;
const SARVAM_LANGUAGE_CONFIG = IS_PROVIDER_SHAPE ? BOTS_CONFIG.sarvam || {} : {};

// Manual assistant-id -> language mapping. When non-empty, ONLY mapped Vapi
// assistants are shown.
const ID_TO_LANGUAGE = {};
for (const [lang, ids] of Object.entries(VAPI_LANGUAGE_CONFIG)) {
  for (const id of ids) ID_TO_LANGUAGE[String(id).trim()] = lang;
}
const HAS_MAPPING = Object.keys(ID_TO_LANGUAGE).length > 0;

// Sarvam agents have no list/introspection API, so each bot's display name,
// language and variables are declared in the config.
const SARVAM_BOTS = {};
for (const [lang, bots] of Object.entries(SARVAM_LANGUAGE_CONFIG)) {
  for (const bot of bots) {
    SARVAM_BOTS[String(bot.id).trim()] = {
      id: String(bot.id).trim(),
      name: bot.name || bot.id,
      language: lang,
      variables: Array.isArray(bot.variables) ? bot.variables : [],
      appVersion: bot.appVersion || 2,
    };
  }
}

// ---------------------------------------------------------------------------
// Vapi API helper
// ---------------------------------------------------------------------------
async function vapi(pathname, options = {}) {
  const res = await fetch(`${VAPI_BASE}${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${VAPI_KEY}`,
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
    const message =
      (data && typeof data === 'object' && (Array.isArray(data.message) ? data.message.join(', ') : data.message)) ||
      `Call service error (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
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

// ---------------------------------------------------------------------------
// Language detection — manual mapping first, name second, transcriber third
// ---------------------------------------------------------------------------
const NAME_LANGUAGES = [
  'English', 'Hinglish', 'Hindi', 'Marathi', 'Gujarati', 'Tamil', 'Telugu',
  'Kannada', 'Malayalam', 'Bengali', 'Punjabi', 'Urdu', 'Odia', 'Assamese',
  'Spanish', 'French', 'German', 'Arabic', 'Portuguese', 'Italian',
  'Japanese', 'Korean', 'Chinese', 'Mandarin', 'Dutch', 'Russian',
  'Turkish', 'Indonesian', 'Vietnamese', 'Thai', 'Polish',
];

const ISO_LANGUAGES = {
  en: 'English', hi: 'Hindi', mr: 'Marathi', gu: 'Gujarati', ta: 'Tamil',
  te: 'Telugu', kn: 'Kannada', ml: 'Malayalam', bn: 'Bengali', pa: 'Punjabi',
  ur: 'Urdu', or: 'Odia', as: 'Assamese', es: 'Spanish', fr: 'French',
  de: 'German', ar: 'Arabic', pt: 'Portuguese', it: 'Italian', ja: 'Japanese',
  ko: 'Korean', zh: 'Chinese', nl: 'Dutch', ru: 'Russian', tr: 'Turkish',
  id: 'Indonesian', vi: 'Vietnamese', th: 'Thai', pl: 'Polish',
};

function detectLanguage(assistant) {
  if (ID_TO_LANGUAGE[assistant.id]) return ID_TO_LANGUAGE[assistant.id];
  const name = assistant.name || '';
  for (const lang of NAME_LANGUAGES) {
    if (new RegExp(`\\b${lang}\\b`, 'i').test(name)) return lang;
  }
  const code = (assistant.transcriber && assistant.transcriber.language) || '';
  const base = String(code).toLowerCase().split('-')[0];
  if (ISO_LANGUAGES[base]) return ISO_LANGUAGES[base];
  return 'Other';
}

// Vapi built-in dynamic variables that should not become form fields
const BUILTIN_VARS = new Set([
  'now', 'date', 'time', 'month', 'day', 'year', 'customer.number', 'customer.name',
]);

function extractVariables(assistant) {
  const vars = new Set();
  const scan = (text) => {
    if (typeof text !== 'string') return;
    for (const match of text.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)) {
      if (!BUILTIN_VARS.has(match[1])) vars.add(match[1]);
    }
  };
  scan(assistant.firstMessage);
  scan(assistant.voicemailMessage);
  scan(assistant.endCallMessage);
  const messages = assistant.model && assistant.model.messages;
  if (Array.isArray(messages)) messages.forEach((m) => scan(m.content));
  return [...vars];
}

function toBotSummary(assistant) {
  return {
    id: assistant.id,
    name: assistant.name || 'Unnamed assistant',
    language: detectLanguage(assistant),
    variables: extractVariables(assistant),
    voice: (assistant.voice && (assistant.voice.voiceId || assistant.voice.provider)) || null,
    model: (assistant.model && assistant.model.model) || null,
    provider: 'V',
  };
}

function sarvamBotSummary(bot) {
  return {
    id: bot.id,
    name: bot.name,
    language: bot.language,
    variables: bot.variables,
    voice: null,
    model: null,
    provider: 'S',
  };
}

function mapVapiCall(c) {
  return {
    id: c.id,
    assistantId: c.assistantId || (c.assistant && c.assistant.id) || null,
    phoneNumberId: c.phoneNumberId || null,
    customerNumber: (c.customer && c.customer.number) || null,
    status: c.status || 'unknown',
    endedReason: c.endedReason || null,
    createdAt: c.createdAt || null,
    startedAt: c.startedAt || null,
    endedAt: c.endedAt || null,
    recordingUrl:
      (c.artifact && (c.artifact.recordingUrl || c.artifact.stereoRecordingUrl)) ||
      c.recordingUrl ||
      null,
    provider: 'V',
  };
}

// ---------------------------------------------------------------------------
// Demo-mode mock data (used until an API key is set)
// ---------------------------------------------------------------------------
const DEMO_ASSISTANTS = [
  { id: 'demo-a1', name: 'Real Estate Bot - English', transcriber: { language: 'en' }, firstMessage: 'Hi {{name}}, I am calling from {{firm_name}}.', model: { model: 'gpt-4o' }, voice: { voiceId: 'Neha' } },
  { id: 'demo-a2', name: 'Real Estate Bot - Hindi', transcriber: { language: 'hi' }, firstMessage: 'Namaste {{name}} ji, main {{firm_name}} se bol rahi hoon.', model: { model: 'gpt-4o' }, voice: { voiceId: 'Asha' } },
  { id: 'demo-a3', name: 'Clinic Receptionist - Hindi', transcriber: { language: 'hi' }, firstMessage: 'Namaste {{name}}, {{firm_name}} clinic se call hai.', model: { model: 'gpt-4o-mini' }, voice: { voiceId: 'Asha' } },
  { id: 'demo-a4', name: 'Jewellery Store Bot - Gujarati', transcriber: { language: 'gu' }, firstMessage: 'Kem cho {{name}}? Hu {{firm_name}} thi boli rahi chu.', model: { model: 'gpt-4o' }, voice: { voiceId: 'Diya' } },
  { id: 'demo-a5', name: 'Salon Booking Bot - Marathi', transcriber: { language: 'mr' }, firstMessage: 'Namaskar {{name}}, mi {{firm_name}} madhun bolat aahe.', model: { model: 'gpt-4o-mini' }, voice: { voiceId: 'Mira' } },
  { id: 'demo-a6', name: 'Fashion Brand Bot - Hinglish', transcriber: { language: 'hi' }, firstMessage: 'Hi {{name}}! {{firm_name}} se calling.', model: { model: 'gpt-4o' }, voice: { voiceId: 'Riya' } },
  { id: 'demo-a7', name: 'Furniture Showroom - English', transcriber: { language: 'en' }, firstMessage: 'Hello {{name}}, this is {{firm_name}} furniture studio.', model: { model: 'gpt-4o' }, voice: { voiceId: 'Neha' } },
  { id: 'demo-a8', name: 'Loan Follow-up Bot - Tamil', transcriber: { language: 'ta' }, firstMessage: 'Vanakkam {{name}}, {{firm_name}} irundhu pesuren.', model: { model: 'gpt-4o-mini' }, voice: { voiceId: 'Kavya' } },
];

const DEMO_NUMBERS = [
  { id: 'demo-n1', name: 'Primary (India)', number: '+918000174676', provider: 'twilio' },
  { id: 'demo-n2', name: 'Sales Line', number: '+912692222111', provider: 'vapi' },
  { id: 'demo-n3', name: 'US Demo Line', number: '+14155550142', provider: 'twilio' },
];

let demoCallCounter = 0;
const DEMO_CALLS = [];
(function seedDemoCalls() {
  const samples = [
    ['demo-a2', '+919876543210', 'ended', 'customer-ended-call', 184],
    ['demo-a1', '+919812345678', 'ended', 'assistant-ended-call', 96],
    ['demo-a4', '+917600174676', 'ended', 'customer-did-not-answer', 0],
    ['demo-a6', '+919922334455', 'ended', 'customer-ended-call', 245],
    ['demo-a3', '+918899776655', 'ended', 'voicemail', 12],
    ['demo-a5', '+917788990011', 'ended', 'assistant-ended-call', 133],
  ];
  let t = Date.now() - 1000 * 60 * 14;
  for (const [assistantId, number, status, endedReason, secs] of samples) {
    t -= 1000 * 60 * (30 + Math.floor(Math.random() * 90));
    DEMO_CALLS.push({
      id: `demo-call-${++demoCallCounter}`,
      assistantId,
      phoneNumberId: 'demo-n1',
      customer: { number },
      status,
      endedReason,
      startedAt: new Date(t).toISOString(),
      endedAt: secs ? new Date(t + secs * 1000).toISOString() : null,
      createdAt: new Date(t - 8000).toISOString(),
      recordingUrl: secs ? 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3' : null,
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

router.get('/assistants', async (req, res) => {
  try {
    if (DEMO_MODE) return res.json(DEMO_ASSISTANTS.map(toBotSummary));
    let bots = [];
    if (VAPI_ENABLED) {
      const list = await vapi('/assistant?limit=100');
      let vapiBots = list.map(toBotSummary);
      if (HAS_MAPPING) vapiBots = vapiBots.filter((b) => ID_TO_LANGUAGE[b.id]);
      bots = bots.concat(vapiBots);
    }
    if (SARVAM_ENABLED) {
      bots = bots.concat(Object.values(SARVAM_BOTS).map(sarvamBotSummary));
    }
    res.json(bots);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/phone-numbers', async (req, res) => {
  try {
    if (DEMO_MODE) {
      return res.json(DEMO_NUMBERS.map((n) => ({ id: n.id, name: n.name || null, number: n.number, source: 'V' })));
    }
    const numbers = [];
    if (VAPI_ENABLED) {
      const list = await vapi('/phone-number?limit=100');
      for (const n of list) {
        numbers.push({
          id: n.id,
          name: n.name || null,
          number: n.number || n.sipUri || 'Unknown number',
          source: 'V',
        });
      }
    }
    if (SARVAM_ENABLED) {
      numbers.push({
        id: 'S-caller-1',
        name: 'Primary Caller ID',
        number: SARVAM_AGENT_PHONE_NUMBER,
        source: 'S',
      });
    }
    res.json(numbers);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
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
      customer: { number: customerNumber },
      status: 'queued',
      endedReason: null,
      startedAt: null,
      endedAt: null,
      createdAt: new Date().toISOString(),
      variableValues: variableValues || {},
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

  const sarvamBot = SARVAM_ENABLED ? SARVAM_BOTS[assistantId] : null;
  if (sarvamBot) {
    try {
      const payload = {
        app_config: {
          app_id: sarvamBot.id,
          app_version: sarvamBot.appVersion,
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
      return res.json({ id: out.attempt_id, status: 'queued' });
    } catch (err) {
      console.error(`S call trigger failed (bot ${sarvamBot.id}):`, err.status || '', err.message);
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (!VAPI_ENABLED) {
    return res.status(400).json({ error: 'This bot is not configured for calling.' });
  }

  try {
    const payload = {
      assistantId,
      phoneNumberId,
      customer: { number: customerNumber },
    };
    if (variableValues && Object.keys(variableValues).length > 0) {
      payload.assistantOverrides = { variableValues };
    }
    const call = await vapi('/call', { method: 'POST', body: JSON.stringify(payload) });
    res.json({ id: call.id, status: call.status });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/calls', async (req, res) => {
  try {
    if (DEMO_MODE) return res.json(DEMO_CALLS.map(mapVapiCall));

    const tasks = [];
    if (VAPI_ENABLED) {
      tasks.push(vapi('/call?limit=100').then((list) => list.map(mapVapiCall)));
    }
    if (SARVAM_ENABLED) {
      for (const bot of Object.values(SARVAM_BOTS)) tasks.push(fetchSarvamAttempts(bot));
    }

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
