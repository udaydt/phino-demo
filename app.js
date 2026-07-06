require('dotenv').config();
const express = require('express');
const BOT_LANGUAGE_CONFIG = require('./bots.config.json');

const VAPI_BASE = 'https://api.vapi.ai';
const VAPI_KEY = (process.env.VAPI_API_KEY || '').trim();
const DEMO_MODE = !VAPI_KEY;

// Manual assistant-id -> language mapping (bots.config.json).
// When the mapping is non-empty, ONLY mapped assistants are shown.
const ID_TO_LANGUAGE = {};
for (const [lang, ids] of Object.entries(BOT_LANGUAGE_CONFIG)) {
  for (const id of ids) ID_TO_LANGUAGE[String(id).trim()] = lang;
}
const HAS_MAPPING = Object.keys(ID_TO_LANGUAGE).length > 0;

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
      `Vapi API error (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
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
  };
}

// ---------------------------------------------------------------------------
// Demo-mode mock data (used until VAPI_API_KEY is set)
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
    const list = DEMO_MODE ? DEMO_ASSISTANTS : await vapi('/assistant?limit=100');
    let bots = list.map(toBotSummary);
    if (!DEMO_MODE && HAS_MAPPING) {
      bots = bots.filter((b) => ID_TO_LANGUAGE[b.id]);
    }
    res.json(bots);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/phone-numbers', async (req, res) => {
  try {
    const list = DEMO_MODE ? DEMO_NUMBERS : await vapi('/phone-number?limit=100');
    res.json(
      list.map((n) => ({
        id: n.id,
        name: n.name || null,
        number: n.number || n.sipUri || 'Unknown number',
        provider: n.provider || null,
      }))
    );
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
    const list = DEMO_MODE ? DEMO_CALLS : await vapi('/call?limit=100');
    res.json(
      list.map((c) => ({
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
      }))
    );
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

const app = express();
app.use(express.json());
app.use('/api', router);
app.use('/.netlify/functions/api', router);

module.exports = { app, DEMO_MODE };
