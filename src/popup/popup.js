import { parseTagInput } from '../lib/rules.js';

const PANELS = ['loading', 'disconnected', 'unsavable', 'save-view', 'saved-view'];

const $ = (id) => document.getElementById(id);

let tab = null;
let popupState = null;
let busy = false;
let formDirty = false;
let syncing = false;
let liveProgress = null;

function send(message) {
  return browser.runtime.sendMessage(message);
}

function showPanel(name) {
  for (const id of PANELS) {
    $(id).classList.toggle('hidden', id !== name);
  }
}

function showBanner(text) {
  const banner = $('banner');
  banner.textContent = text;
  banner.classList.remove('hidden');
}

function clearBanner() {
  const banner = $('banner');
  banner.textContent = '';
  banner.classList.add('hidden');
}

function setFooter(text) {
  $('footer').textContent = text;
}

function isSavableUrl(url) {
  if (!url) return { ok: false, reason: 'This page has no address that Instapaper can save.' };
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: 'This page has no address that Instapaper can save.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http and https pages can be saved to Instapaper.' };
  }
  return { ok: true, reason: '' };
}

function formatWhen(unixSeconds) {
  if (typeof unixSeconds !== 'number') return '';
  const date = new Date(unixSeconds * 1000);
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60000 && diffMs >= 0) return 'just now';
  if (diffMs < 3600000 && diffMs >= 0) {
    const minutes = Math.round(diffMs / 60000);
    return `${minutes} min ago`;
  }
  return date.toLocaleString();
}

function updateFooter() {
  const state = popupState;
  if (!state || !state.connected) {
    setFooter('');
    return;
  }
  if (state.syncing || syncing) {
    const progress = liveProgress ?? state.progress;
    const phase = progress?.phase === 'syncing' ? 'Syncing' : 'Indexing';
    const count = progress?.count ?? 0;
    setFooter(`${phase} your library… ${count} item${count === 1 ? '' : 's'}`);
    return;
  }
  const parts = [];
  if (state.index) {
    if (state.index.lastSyncAt) {
      const count = state.index.count ?? 0;
      parts.push(
        `${count} item${count === 1 ? '' : 's'} indexed · synced ${formatWhen(state.index.lastSyncAt)}`
      );
    } else {
      parts.push('Not synced yet');
    }
  }
  if (state.libraryError) parts.push('Folders may be out of date');
  setFooter(parts.join(' · '));
}

function renderDatalist(names) {
  const datalist = $('tags-datalist');
  datalist.innerHTML = '';
  for (const name of names ?? []) {
    const option = document.createElement('option');
    option.value = name;
    datalist.appendChild(option);
  }
}

function fillSaveForm(state) {
  $('save-page-title').textContent = tab?.title || tab?.url || '';

  const select = $('folder-select');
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

  const mergedTags = parseTagInput([
    ...(state.ruleTags ?? []),
    ...(state.settings?.defaultTags ?? []),
  ]);
  $('tags-input').value = mergedTags.join(', ');
  renderDatalist(state.tags);

  const hint = $('rule-hint');
  if ((state.ruleTags ?? []).length) {
    hint.textContent = `Tags from rules: ${state.ruleTags.join(', ')}`;
    hint.classList.remove('hidden');
  } else {
    hint.classList.add('hidden');
  }
}

function refreshSaveView(state) {
  $('save-page-title').textContent = tab?.title || tab?.url || '';
  renderDatalist(state.tags);
  const select = $('folder-select');
  const current = select.value;
  const values = new Set(['', ...(state.folders ?? []).map((folder) => String(folder.id))]);
  if (!values.has(current)) select.value = '';
}

function renderSaved(saved) {
  $('saved-status').textContent = saved.archived ? 'Archived in Instapaper' : 'Saved to Instapaper';
  $('matched-title').textContent = saved.title || '(untitled)';
  $('fuzzy-warning').classList.toggle('hidden', saved.confidence !== 'fuzzy');
  $('restore-button').classList.toggle('hidden', !saved.archived);
  $('remove-button').classList.remove('hidden');
  $('confirm-panel').classList.add('hidden');
  $('confirm-archive').classList.toggle('hidden', !!saved.archived);
}

function render() {
  const state = popupState;
  if (!state) {
    showPanel('loading');
    return;
  }
  if (!state.connected) {
    $('account').textContent = '';
    setFooter('');
    showPanel('disconnected');
    return;
  }
  $('account').textContent = state.account?.username ?? '';

  const savable = isSavableUrl(tab?.url);
  if (!savable.ok) {
    $('unsavable-text').textContent = savable.reason;
    showPanel('unsavable');
    updateFooter();
    return;
  }

  if (state.saved) {
    renderSaved(state.saved);
    showPanel('saved-view');
  } else {
    if (!formDirty) fillSaveForm(state);
    else refreshSaveView(state);
    showPanel('save-view');
  }
  updateFooter();
}

async function refresh() {
  let response;
  try {
    response = await send({ type: 'GET_POPUP_STATE', url: tab?.url ?? null });
  } catch (err) {
    showBanner(err?.message ?? 'Could not reach the extension background.');
    showPanel('loading');
    return;
  }
  if (!response || !response.ok) {
    showBanner(response?.error?.message ?? 'Something went wrong.');
    showPanel('loading');
    return;
  }
  popupState = response;
  if (response.syncing) {
    syncing = true;
    liveProgress = response.progress ?? liveProgress;
  }
  render();
}

function setBusy(nextBusy) {
  busy = nextBusy;
  for (const id of [
    'save-button',
    'remove-button',
    'restore-button',
    'confirm-archive',
    'confirm-delete',
    'confirm-cancel',
    'open-options',
  ]) {
    $(id).disabled = nextBusy;
  }
}

async function triggerSync() {
  if (syncing) return;
  syncing = true;
  updateFooter();
  try {
    const response = await send({ type: 'RUN_SYNC' });
    if (!response || !response.ok) {
      showBanner(response?.error?.message ?? 'Sync failed.');
    }
  } catch (err) {
    showBanner(err?.message ?? 'Sync failed.');
  } finally {
    syncing = false;
    liveProgress = null;
  }
  await refresh();
}

async function onSave() {
  if (busy) return;
  clearBanner();
  setBusy(true);
  try {
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!active || active.url !== tab?.url) {
      tab = active ?? null;
      formDirty = false;
      await refresh();
      return;
    }
    tab = active;
    const url = tab.url;
    const tags = parseTagInput($('tags-input').value);
    const folderValue = $('folder-select').value;
    const folderId = folderValue ? Number(folderValue) : null;
    const archived =
      folderId === null && popupState?.settings?.archiveOnSave === true ? true : undefined;
    const response = await send({
      type: 'SAVE_BOOKMARK',
      url,
      title: tab.title ?? '',
      folderId,
      tags,
      archived,
    });
    if (!response || !response.ok) {
      showBanner(response?.error?.message ?? 'Save failed.');
      return;
    }
    formDirty = false;
    await refresh();
  } finally {
    setBusy(false);
  }
}

async function onRemove(mode) {
  const saved = popupState?.saved;
  if (busy || !saved) return;
  clearBanner();
  setBusy(true);
  try {
    const response = await send({ type: 'REMOVE_BOOKMARK', id: saved.id, mode });
    if (!response || !response.ok) {
      showBanner(response?.error?.message ?? 'Remove failed.');
      return;
    }
    await refresh();
  } finally {
    setBusy(false);
  }
}

async function onRestore() {
  const saved = popupState?.saved;
  if (busy || !saved) return;
  clearBanner();
  setBusy(true);
  try {
    const response = await send({ type: 'RESTORE_BOOKMARK', id: saved.id });
    if (!response || !response.ok) {
      showBanner(response?.error?.message ?? 'Restore failed.');
      return;
    }
    await refresh();
  } finally {
    setBusy(false);
  }
}

function openConfirm() {
  const saved = popupState?.saved;
  if (!saved) return;
  const title = saved.title || '(untitled)';
  const parts = [`Remove “${title}” from Instapaper?`];
  if (!saved.archived) parts.push('Archive keeps it in your archive.');
  parts.push('Delete permanently cannot be undone.');
  $('confirm-text').textContent = parts.join(' ');
  $('confirm-panel').classList.remove('hidden');
}

function wireEvents() {
  $('open-options').addEventListener('click', () => browser.runtime.openOptionsPage());
  $('save-button').addEventListener('click', onSave);
  $('tags-input').addEventListener('input', () => {
    formDirty = true;
  });
  $('folder-select').addEventListener('change', () => {
    formDirty = true;
  });
  $('remove-button').addEventListener('click', openConfirm);
  $('restore-button').addEventListener('click', onRestore);
  $('confirm-archive').addEventListener('click', () => onRemove('archive'));
  $('confirm-delete').addEventListener('click', () => onRemove('delete'));
  $('confirm-cancel').addEventListener('click', () => {
    $('confirm-panel').classList.add('hidden');
  });
}

browser.runtime.onMessage.addListener((message) => {
  if (message?.type === 'SYNC_PROGRESS') {
    syncing = true;
    liveProgress = message.progress ?? null;
    updateFooter();
    return;
  }
  if (message?.type === 'SYNC_DONE') {
    syncing = false;
    liveProgress = null;
    refresh();
    return;
  }
  if (message?.type === 'SYNC_ERROR') {
    syncing = false;
    liveProgress = null;
    showBanner(message.error ?? 'Sync failed.');
    refresh();
  }
});

async function init() {
  wireEvents();
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  tab = active ?? null;
  await refresh();
  if (popupState?.connected && popupState.needsSync && !syncing) {
    triggerSync();
  }
}

init();
