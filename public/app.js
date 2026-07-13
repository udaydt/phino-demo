/* CallBean frontend */
(() => {
  'use strict';

  // ------------------------- State -------------------------
  const state = {
    bots: [],
    numbers: [],
    demoMode: false,
    selectedLanguage: null,
    selectedBot: null,
    logsTimer: null,
  };

  const $ = (sel) => document.querySelector(sel);

  // ------------------------- Theme -------------------------
  const themeToggle = $('#theme-toggle');
  const savedTheme = localStorage.getItem('callbean-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    document.documentElement.dataset.theme = savedTheme;
  }
  themeToggle.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('callbean-theme', next);
  });

  // ------------------------- Tabs -------------------------
  document.querySelectorAll('.tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => switchTab(tabBtn.dataset.tab));
  });

  function switchTab(name) {
    document.querySelectorAll('.tab').forEach((b) => {
      const active = b.dataset.tab === name;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${name}`);
    });
    if (name === 'logs') {
      loadLogs();
      state.logsTimer = setInterval(loadLogs, 15000);
    } else if (state.logsTimer) {
      clearInterval(state.logsTimer);
      state.logsTimer = null;
    }
  }

  // ------------------------- API helper -------------------------
  async function api(path, options) {
    const res = await fetch(path, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // ------------------------- Init -------------------------
  async function init() {
    try {
      const [config, bots, numbers] = await Promise.all([
        api('/api/config'),
        api('/api/assistants'),
        api('/api/phone-numbers'),
      ]);
      state.demoMode = config.demoMode;
      state.bots = bots;
      state.numbers = numbers;
      if (config.demoMode) $('#demo-banner').classList.remove('hidden');
      renderLanguages();
      renderNumbers();
    } catch (err) {
      const box = $('#load-error');
      box.textContent = `Could not load bots: ${err.message}. Check the API keys in .env and restart the server.`;
      box.classList.remove('hidden');
    }
  }

  // ------------------------- Step 1: languages -------------------------
  function renderLanguages() {
    const counts = new Map();
    state.bots.forEach((b) => counts.set(b.language, (counts.get(b.language) || 0) + 1));
    const languages = [...counts.keys()].sort((a, b) => {
      if (a === 'Other') return 1;
      if (b === 'Other') return -1;
      return a.localeCompare(b);
    });

    const wrap = $('#language-chips');
    wrap.innerHTML = '';
    if (languages.length === 0) {
      wrap.innerHTML = '<p class="placeholder">No assistants found in your Vapi account.</p>';
      return;
    }
    languages.forEach((lang) => {
      const chip = document.createElement('button');
      chip.className = 'chip';
      chip.innerHTML = `${escapeHtml(lang)} <span class="count">${counts.get(lang)}</span>`;
      chip.addEventListener('click', () => selectLanguage(lang, chip));
      wrap.appendChild(chip);
    });
  }

  function selectLanguage(lang, chip) {
    state.selectedLanguage = lang;
    state.selectedBot = null;
    document.querySelectorAll('#language-chips .chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    $('#step-bot').classList.remove('disabled');
    $('#step-number').classList.add('disabled');
    $('#step-vars').classList.add('disabled');
    renderBots();
    updateTriggerState();
  }

  // ------------------------- Step 2: bots -------------------------
  function renderBots() {
    const grid = $('#bot-grid');
    grid.innerHTML = '';
    const bots = state.bots.filter((b) => b.language === state.selectedLanguage);
    bots.forEach((bot) => {
      const card = document.createElement('button');
      card.className = 'bot-card';
      const meta = [];
      meta.push(`<span class="badge">${escapeHtml(bot.language)}</span>`);
      if (bot.voice) meta.push(`<span>${escapeHtml(String(bot.voice))}</span>`);
      if (bot.model) meta.push(`<span>${escapeHtml(String(bot.model))}</span>`);
      card.innerHTML = `
        ${providerTag(bot.provider)}
        <div class="bot-name">${escapeHtml(bot.name)}</div>
        <div class="bot-meta">${meta.join('')}</div>`;
      card.addEventListener('click', () => selectBot(bot, card));
      grid.appendChild(card);
    });
  }

  function selectBot(bot, card) {
    state.selectedBot = bot;
    document.querySelectorAll('#bot-grid .bot-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    $('#step-number').classList.remove('disabled');
    renderNumbers();
    renderVarFields(bot);
    updateTriggerState();
  }

  // ------------------------- Step 3: numbers -------------------------
  // Internal provider tag for reference only ("S" / "V") — never vendor names
  function providerTag(provider) {
    return provider ? `<span class="provider-tag">${escapeHtml(provider)}</span>` : '';
  }

  function renderNumbers() {
    const select = $('#from-number');
    const previous = select.value;
    select.innerHTML = '';
    // Each bot dials out from its own network — only show matching caller IDs
    const numbers = state.selectedBot
      ? state.numbers.filter((n) => (n.source || 'V') === (state.selectedBot.provider || 'V'))
      : state.numbers;
    if (numbers.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No caller numbers available';
      select.appendChild(opt);
      return;
    }
    numbers.forEach((n) => {
      const opt = document.createElement('option');
      opt.value = n.id;
      opt.textContent = n.name ? `${n.name} — ${n.number}` : n.number;
      select.appendChild(opt);
    });
    if (previous && numbers.some((n) => n.id === previous)) select.value = previous;
  }

  // ------------------------- Step 4: variables -------------------------
  function renderVarFields(bot) {
    const wrap = $('#var-fields');
    wrap.innerHTML = '';
    const vars = bot.variables && bot.variables.length > 0 ? bot.variables : [];
    if (vars.length === 0) {
      $('#step-vars').classList.add('disabled');
      wrap.innerHTML = '<p class="placeholder">This bot has no variables to fill.</p>';
      return;
    }
    $('#step-vars').classList.remove('disabled');
    vars.forEach((v) => {
      const field = document.createElement('div');
      field.className = 'field';
      const label = prettifyVar(v);
      field.innerHTML = `
        <label for="var-${escapeHtml(v)}">${escapeHtml(label)}</label>
        <input id="var-${escapeHtml(v)}" data-var="${escapeHtml(v)}" type="text" placeholder="${escapeHtml(label)}" autocomplete="off" />`;
      wrap.appendChild(field);
    });
    wrap.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', updateTriggerState));
  }

  function prettifyVar(name) {
    return name
      .replace(/[_.-]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  // ------------------------- Trigger -------------------------
  const triggerBtn = $('#trigger-btn');
  const customerInput = $('#customer-number');
  customerInput.addEventListener('input', updateTriggerState);
  $('#from-number').addEventListener('change', updateTriggerState);

  function updateTriggerState() {
    const numberOk = /^\+[1-9]\d{7,14}$/.test(customerInput.value.trim());
    const ready = Boolean(state.selectedBot) && Boolean($('#from-number').value) && numberOk;
    triggerBtn.disabled = !ready;
  }

  triggerBtn.addEventListener('click', async () => {
    const resultBox = $('#call-result');
    resultBox.classList.add('hidden');

    const variableValues = {};
    document.querySelectorAll('#var-fields input').forEach((inp) => {
      const val = inp.value.trim();
      if (val) variableValues[inp.dataset.var] = val;
    });

    triggerBtn.classList.add('loading');
    triggerBtn.querySelector('span').textContent = 'Calling…';
    try {
      const call = await api('/api/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assistantId: state.selectedBot.id,
          phoneNumberId: $('#from-number').value,
          customerNumber: customerInput.value.trim(),
          variableValues,
        }),
      });
      resultBox.className = 'call-result';
      resultBox.innerHTML = `
        <h3>📞 Call triggered${call.demo ? ' (simulated — demo mode)' : ''}!</h3>
        <p><strong>${escapeHtml(state.selectedBot.name)}</strong> is calling <strong>${escapeHtml(customerInput.value.trim())}</strong></p>
        <p class="call-id">Call ID: ${escapeHtml(call.id)} · status: ${escapeHtml(call.status)}</p>
        <p><a id="goto-logs">View in Call Logs →</a></p>`;
      resultBox.classList.remove('hidden');
      $('#goto-logs').addEventListener('click', () => switchTab('logs'));
    } catch (err) {
      resultBox.className = 'call-result error';
      resultBox.innerHTML = `
        <h3>Call failed</h3>
        <p>${escapeHtml(err.message)}</p>`;
      resultBox.classList.remove('hidden');
    } finally {
      triggerBtn.classList.remove('loading');
      triggerBtn.querySelector('span').textContent = 'Trigger Call';
    }
  });

  // ------------------------- Call logs -------------------------
  const refreshBtn = $('#refresh-logs');
  refreshBtn.addEventListener('click', loadLogs);

  // Shared audio player — survives the 15s table re-render
  const player = { audio: new Audio(), callId: null };
  player.audio.addEventListener('ended', () => {
    player.callId = null;
    syncPlayButtons();
  });
  player.audio.addEventListener('timeupdate', () => {
    if (!player.callId) return;
    const label = document.querySelector(`.rec-time[data-call-id="${player.callId}"]`);
    if (label) label.textContent = `${fmtSecs(player.audio.currentTime)}${player.audio.duration ? ' / ' + fmtSecs(player.audio.duration) : ''}`;
  });

  function fmtSecs(s) {
    if (!isFinite(s)) return '0:00';
    const m = Math.floor(s / 60);
    const sec = String(Math.floor(s % 60)).padStart(2, '0');
    return `${m}:${sec}`;
  }

  function syncPlayButtons() {
    document.querySelectorAll('.play-btn').forEach((btn) => {
      const active = player.callId === btn.dataset.callId && !player.audio.paused;
      btn.classList.toggle('playing', active);
      btn.title = active ? 'Pause recording' : 'Play recording';
      btn.querySelector('.icon-play').classList.toggle('hidden', active);
      btn.querySelector('.icon-pause').classList.toggle('hidden', !active);
    });
  }

  $('#logs-body').addEventListener('click', (e) => {
    const btn = e.target.closest('.play-btn');
    if (!btn) return;
    if (player.callId === btn.dataset.callId) {
      if (player.audio.paused) player.audio.play();
      else player.audio.pause();
    } else {
      player.audio.src = btn.dataset.url;
      player.callId = btn.dataset.callId;
      player.audio.play();
    }
    syncPlayButtons();
  });

  async function loadLogs() {
    refreshBtn.classList.add('spinning');
    try {
      const calls = await api('/api/calls');
      renderLogs(calls);
      $('#logs-meta').textContent = `${calls.length} recent call${calls.length === 1 ? '' : 's'}${state.demoMode ? ' (demo data)' : ''} · auto-refreshes every 15s`;
    } catch (err) {
      $('#logs-body').innerHTML = `<tr><td colspan="6" class="placeholder">Failed to load logs: ${escapeHtml(err.message)}</td></tr>`;
    } finally {
      refreshBtn.classList.remove('spinning');
    }
  }

  function renderLogs(calls) {
    const body = $('#logs-body');
    if (!calls || calls.length === 0) {
      body.innerHTML = '<tr><td colspan="7" class="placeholder">No calls yet. Trigger your first demo call!</td></tr>';
      return;
    }
    const botName = (id) => {
      const bot = state.bots.find((b) => b.id === id);
      return bot ? bot.name : (id ? id.slice(0, 8) + '…' : '—');
    };
    body.innerHTML = calls
      .map((c) => {
        const statusClass = ['ended', 'in-progress', 'queued', 'ringing', 'failed'].includes(c.status)
          ? `status-${c.status}`
          : 'status-unknown';
        return `
        <tr>
          <td class="muted">${formatTime(c.createdAt || c.startedAt)}</td>
          <td>${escapeHtml(botName(c.assistantId))} ${providerTag(c.provider)}</td>
          <td class="mono">${escapeHtml(c.customerNumber || '—')}</td>
          <td><span class="status-badge ${statusClass}">${escapeHtml(c.status)}</span></td>
          <td class="mono">${formatDuration(c.startedAt, c.endedAt)}</td>
          <td>${recordingCell(c)}</td>
          <td class="muted">${escapeHtml(prettifyReason(c.endedReason))}</td>
        </tr>`;
      })
      .join('');
    syncPlayButtons();
  }

  function recordingCell(c) {
    if (!c.recordingUrl) return '<span class="muted">—</span>';
    const id = escapeHtml(c.id);
    const url = escapeHtml(c.recordingUrl);
    return `
      <span class="rec-cell">
        <button class="play-btn" data-call-id="${id}" data-url="${url}" title="Play recording">
          <svg class="icon-play" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
          <svg class="icon-pause hidden" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>
        </button>
        <span class="rec-time mono" data-call-id="${id}"></span>
        <a class="rec-download" href="${url}" target="_blank" rel="noopener" title="Open / download recording">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/></svg>
        </a>
      </span>`;
  }

  function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return sameDay ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
  }

  function formatDuration(start, end) {
    if (!start || !end) return '—';
    const secs = Math.max(0, Math.round((new Date(end) - new Date(start)) / 1000));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  }

  function prettifyReason(reason) {
    if (!reason) return '—';
    return String(reason).replace(/-/g, ' ');
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  init();
})();
