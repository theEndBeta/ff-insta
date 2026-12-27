import { matchRules, parseTagInput, validateRule } from '../lib/rules.js';

const $ = (id) => document.getElementById(id);

let state = null;
let rules = [];
let persistTimer = null;

function send(message) {
  return browser.runtime.sendMessage(message);
}

function showError(text) {
  const banner = $('banner');
  banner.textContent = text;
  banner.classList.remove('hidden', 'success');
}

function showSuccess(text) {
  const banner = $('banner');
  banner.textContent = text;
  banner.classList.remove('hidden');
  banner.classList.add('success');
}

function clearBanner() {
  const banner = $('banner');
  banner.textContent = '';
  banner.classList.add('hidden');
  banner.classList.remove('success');
}

function newRuleId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function setButtonBusy(id, busy, label) {
  const button = $(id);
  button.disabled = busy;
  button.textContent = label;
}

function cloneRules(source) {
  return (Array.isArray(source) ? source : []).map((rule) => ({
    id: typeof rule.id === 'string' && rule.id ? rule.id : newRuleId(),
    type: rule.type === 'regex' ? 'regex' : 'contains',
    pattern: typeof rule.pattern === 'string' ? rule.pattern : '',
    tags: parseTagInput(Array.isArray(rule.tags) ? rule.tags : []),
    enabled: rule.enabled !== false,
  }));
}

async function load() {
  const response = await send({ type: 'GET_OPTIONS_STATE' });
  if (!response || !response.ok) {
    showError(response?.error?.message ?? 'Could not load settings.');
    return;
  }
  state = response;
  rules = cloneRules(response.rules);
  if (state.libraryError) {
    showError(`Could not refresh folders and tags: ${state.libraryError}`);
  }
  renderConnection();
  renderRules();
  renderSettings();
  renderSyncStatus();
}

function renderConnection() {
  const connected = !!state.connected;
  $('connected-view').classList.toggle('hidden', !connected);
  $('disconnected-view').classList.toggle('hidden', connected);
  if (!connected) return;
  $('account-username').textContent = state.account?.username ?? 'your account';
  $('account-plan').classList.toggle('hidden', state.account?.premium !== true);
}

async function onConnect() {
  clearBanner();
  const token = $('token-input').value.trim();
  if (!token) {
    showError('Paste an access token first.');
    return;
  }
  setButtonBusy('connect-button', true, 'Connecting…');
  try {
    const response = await send({ type: 'VALIDATE_TOKEN', token });
    if (!response || !response.ok) {
      showError(response?.error?.message ?? 'Could not connect.');
      return;
    }
    $('token-input').value = '';
    showSuccess(`Connected as ${response.account?.username ?? 'your account'}.`);
    await load();
  } finally {
    setButtonBusy('connect-button', false, 'Connect');
  }
}

async function onDisconnect() {
  const confirmed = window.confirm('Disconnect this Instapaper account? The stored token will be removed.');
  if (!confirmed) return;
  clearBanner();
  const response = await send({ type: 'DISCONNECT' });
  if (!response || !response.ok) {
    showError(response?.error?.message ?? 'Could not disconnect.');
    return;
  }
  showSuccess('Disconnected.');
  await load();
}

function validateRow(rule, errorEl) {
  const result = validateRule(rule);
  errorEl.textContent = result.message;
  errorEl.classList.toggle('hidden', result.ok);
  return result.ok;
}

function buildRuleRow(rule, index) {
  const row = document.createElement('div');
  row.className = 'rule-row';

  const top = document.createElement('div');
  top.className = 'rule-top';

  const enabledLabel = document.createElement('label');
  enabledLabel.className = 'check';
  const enabledInput = document.createElement('input');
  enabledInput.type = 'checkbox';
  enabledInput.checked = rule.enabled !== false;
  const enabledText = document.createElement('span');
  enabledText.textContent = 'Enabled';
  enabledLabel.append(enabledInput, enabledText);

  const typeSelect = document.createElement('select');
  for (const [value, label] of [
    ['contains', 'Contains'],
    ['regex', 'Regex'],
  ]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    typeSelect.appendChild(option);
  }
  typeSelect.value = rule.type;

  const order = document.createElement('div');
  order.className = 'rule-order';

  const upButton = document.createElement('button');
  upButton.type = 'button';
  upButton.className = 'btn small';
  upButton.textContent = '↑';
  upButton.title = 'Move up';
  upButton.disabled = index === 0;

  const downButton = document.createElement('button');
  downButton.type = 'button';
  downButton.className = 'btn small';
  downButton.textContent = '↓';
  downButton.title = 'Move down';
  downButton.disabled = index === rules.length - 1;

  const deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'btn small danger-text';
  deleteButton.textContent = 'Delete';

  order.append(upButton, downButton, deleteButton);
  top.append(enabledLabel, typeSelect, order);

  const patternField = document.createElement('label');
  patternField.className = 'field';
  const patternLabel = document.createElement('span');
  patternLabel.textContent = 'Pattern (tested against the full page URL)';
  const patternInput = document.createElement('input');
  patternInput.type = 'text';
  patternInput.className = 'rule-pattern';
  patternInput.value = rule.pattern;
  patternInput.autocomplete = 'off';
  patternInput.spellcheck = false;
  patternInput.placeholder =
    rule.type === 'regex' ? 'e.g. ^https://example\\.com/' : 'e.g. news.ycombinator.com';
  patternField.append(patternLabel, patternInput);

  const tagsField = document.createElement('label');
  tagsField.className = 'field';
  const tagsLabel = document.createElement('span');
  tagsLabel.textContent = 'Tags (comma separated)';
  const tagsInput = document.createElement('input');
  tagsInput.type = 'text';
  tagsInput.className = 'rule-tags';
  tagsInput.value = rule.tags.join(', ');
  tagsInput.autocomplete = 'off';
  tagsField.append(tagsLabel, tagsInput);

  const errorEl = document.createElement('p');
  errorEl.className = 'rule-error hidden';

  enabledInput.addEventListener('change', () => {
    rule.enabled = enabledInput.checked;
    schedulePersist();
    updatePreview();
  });

  typeSelect.addEventListener('change', () => {
    rule.type = typeSelect.value;
    patternInput.placeholder =
      rule.type === 'regex' ? 'e.g. ^https://example\\.com/' : 'e.g. news.ycombinator.com';
    validateRow(rule, errorEl);
    schedulePersist();
    updatePreview();
  });

  patternInput.addEventListener('input', () => {
    rule.pattern = patternInput.value;
    validateRow(rule, errorEl);
    schedulePersist();
    updatePreview();
  });

  tagsInput.addEventListener('input', () => {
    rule.tags = parseTagInput(tagsInput.value);
    validateRow(rule, errorEl);
    schedulePersist();
    updatePreview();
  });

  upButton.addEventListener('click', () => {
    if (index <= 0) return;
    [rules[index - 1], rules[index]] = [rules[index], rules[index - 1]];
    renderRules();
    schedulePersist();
  });

  downButton.addEventListener('click', () => {
    if (index >= rules.length - 1) return;
    [rules[index + 1], rules[index]] = [rules[index], rules[index + 1]];
    renderRules();
    schedulePersist();
  });

  deleteButton.addEventListener('click', () => {
    rules.splice(index, 1);
    renderRules();
    schedulePersist();
  });

  row.append(top, patternField, tagsField, errorEl);
  validateRow(rule, errorEl);
  return row;
}

function renderRules() {
  const list = $('rules-list');
  list.innerHTML = '';
  if (!rules.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No rules yet.';
    list.appendChild(empty);
  } else {
    rules.forEach((rule, index) => {
      list.appendChild(buildRuleRow(rule, index));
    });
  }
  updatePreview();
}

async function persistRules() {
  persistTimer = null;
  const response = await send({ type: 'SET_RULES', rules });
  if (!response || !response.ok) {
    showError(response?.error?.message ?? 'Could not save rules.');
  }
}

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(persistRules, 250);
}

function addRule() {
  const rule = { id: newRuleId(), type: 'contains', pattern: '', tags: [], enabled: true };
  rules.push(rule);
  renderRules();
  schedulePersist();
  const rows = $('rules-list').querySelectorAll('.rule-pattern');
  const last = rows[rows.length - 1];
  if (last) last.focus();
}

function updatePreview() {
  const url = $('preview-url').value.trim();
  const out = $('preview-result');
  if (!url) {
    out.textContent = 'Enter a URL to test which rules match.';
    return;
  }
  const result = matchRules(rules, url);
  const parts = [];
  if (result.matched.length) {
    parts.push(`Matched ${result.matched.length} rule${result.matched.length === 1 ? '' : 's'}.`);
  } else {
    parts.push('No rules match.');
  }
  if (result.tags.length) parts.push(`Tags: ${result.tags.join(', ')}`);
  if (result.errors.length) {
    parts.push(
      `${result.errors.length} rule${result.errors.length === 1 ? '' : 's'} skipped due to errors.`
    );
  }
  out.textContent = parts.join(' ');
}

function renderSettings() {
  const select = $('default-folder');
  select.innerHTML = '';
  const home = document.createElement('option');
  home.value = '';
  home.textContent = 'Home';
  select.appendChild(home);
  for (const folder of state.folders ?? []) {
    const option = document.createElement('option');
    option.value = String(folder.id);
    option.textContent = folder.title;
    select.appendChild(option);
  }
  const defaultFolder = state.settings?.defaultFolderId;
  if (
    Number.isInteger(defaultFolder) &&
    (state.folders ?? []).some((folder) => folder.id === defaultFolder)
  ) {
    select.value = String(defaultFolder);
  } else {
    select.value = '';
  }
  $('default-tags').value = parseTagInput(state.settings?.defaultTags ?? []).join(', ');
  $('archive-on-save').checked = state.settings?.archiveOnSave === true;
}

async function onSaveSettings() {
  clearBanner();
  const folderValue = $('default-folder').value;
  const settings = {
    defaultFolderId: folderValue ? Number(folderValue) : null,
    defaultTags: parseTagInput($('default-tags').value),
    archiveOnSave: $('archive-on-save').checked,
  };
  setButtonBusy('save-settings-button', true, 'Saving…');
  try {
    const response = await send({ type: 'SET_SETTINGS', settings });
    if (!response || !response.ok) {
      showError(response?.error?.message ?? 'Could not save settings.');
      return;
    }
    if (state) state.settings = response.settings ?? settings;
    showSuccess('Settings saved.');
  } finally {
    setButtonBusy('save-settings-button', false, 'Save settings');
  }
}

function renderSyncStatus() {
  const parts = [];
  if (state.index?.lastSyncAt) {
    parts.push(`Last synced ${new Date(state.index.lastSyncAt * 1000).toLocaleString()}.`);
  } else {
    parts.push('Not synced yet.');
  }
  if (typeof state.index?.count === 'number') {
    const count = state.index.count;
    parts.push(`${count} bookmark${count === 1 ? '' : 's'} indexed.`);
  }
  $('sync-status').textContent = parts.join(' ');
}

async function onSyncNow() {
  clearBanner();
  setButtonBusy('sync-now-button', true, 'Syncing…');
  $('sync-status').textContent = 'Syncing your library…';
  try {
    const response = await send({ type: 'RUN_SYNC' });
    if (!response || !response.ok) {
      showError(response?.error?.message ?? 'Sync failed.');
      await load();
      return;
    }
    showSuccess('Library synced.');
    await load();
  } finally {
    setButtonBusy('sync-now-button', false, 'Sync now');
  }
}

browser.runtime.onMessage.addListener((message) => {
  if (message?.type === 'SYNC_PROGRESS') {
    const progress = message.progress ?? {};
    const phase = progress.phase === 'syncing' ? 'Syncing' : 'Indexing';
    const count = progress.count ?? 0;
    $('sync-status').textContent = `${phase} your library… ${count} bookmark${count === 1 ? '' : 's'}`;
  } else if (message?.type === 'SYNC_DONE') {
    load();
  } else if (message?.type === 'SYNC_ERROR') {
    showError(message.error ?? 'Sync failed.');
  }
});

function wireEvents() {
  $('connect-button').addEventListener('click', onConnect);
  $('token-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') onConnect();
  });
  $('disconnect-button').addEventListener('click', onDisconnect);
  $('add-rule-button').addEventListener('click', addRule);
  $('preview-url').addEventListener('input', updatePreview);
  $('preview-button').addEventListener('click', updatePreview);
  $('save-settings-button').addEventListener('click', onSaveSettings);
  $('sync-now-button').addEventListener('click', onSyncNow);
}

wireEvents();
load();
