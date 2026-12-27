import { describeError, InstapaperError } from '../lib/errors.js';
import { InstapaperClient } from '../lib/api.js';
import { store } from '../lib/storage.js';
import { matchRules, parseTagInput } from '../lib/rules.js';
import {
  countEntries,
  lookup,
  removeEntryById,
  setArchived,
  upsertEntry,
} from '../lib/index-store.js';
import { getClient, getSyncProgress, isSyncing, runSync } from './sync.js';
import { setupOnboarding } from './onboarding.js';

const SYNC_STALE_SECONDS = 30 * 60;
const MAX_RULES = 500;

setupOnboarding();

function newRuleId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function indexInfo(index) {
  return { lastSyncAt: index.lastSyncAt ?? null, count: countEntries(index) };
}

function needsSync(index) {
  if (!index.lastSyncAt) return true;
  return Math.floor(Date.now() / 1000) - index.lastSyncAt > SYNC_STALE_SECONDS;
}

function sanitizeSettings(input) {
  const settings = input && typeof input === 'object' ? input : {};
  let defaultFolderId = null;
  if (Number.isInteger(settings.defaultFolderId) && settings.defaultFolderId > 0) {
    defaultFolderId = settings.defaultFolderId;
  }
  return {
    defaultFolderId,
    defaultTags: parseTagInput(Array.isArray(settings.defaultTags) ? settings.defaultTags : []),
    archiveOnSave: settings.archiveOnSave === true,
    version: 1,
  };
}

function sanitizeRules(input) {
  const list = Array.isArray(input) ? input.slice(0, MAX_RULES) : [];
  return list
    .filter((rule) => rule && typeof rule === 'object')
    .map((rule) => ({
      id: typeof rule.id === 'string' && rule.id ? rule.id : newRuleId(),
      type: rule.type === 'regex' ? 'regex' : 'contains',
      pattern: typeof rule.pattern === 'string' ? rule.pattern : '',
      tags: parseTagInput(Array.isArray(rule.tags) ? rule.tags : []),
      enabled: rule.enabled !== false,
    }));
}

async function getFolders(client) {
  const cached = await store.getFolders();
  if (cached) return cached;
  try {
    const folders = await client.listFolders();
    await store.setFolders(folders);
    return folders;
  } catch (err) {
    const stale = await store.getFolders(Infinity);
    if (stale) return stale;
    throw err;
  }
}

async function getTags(client) {
  const cached = await store.getTags();
  if (cached) return cached;
  try {
    const tags = await client.listTags();
    await store.setTags(tags);
    return tags;
  } catch (err) {
    const stale = await store.getTags(Infinity);
    if (stale) return stale;
    throw err;
  }
}

async function getPopupState({ url } = {}) {
  const record = await store.getToken();
  if (!record || !record.token) {
    return { ok: true, connected: false, syncing: isSyncing(), progress: getSyncProgress() };
  }
  const [settings, rules, index] = await Promise.all([
    store.getSettings(),
    store.getRules(),
    store.getIndex(),
  ]);
  const ruleResult = url ? matchRules(rules, url) : { tags: [], matched: [], errors: [] };
  const saved = url ? lookup(index, url) : null;

  let folders = [];
  let tags = [];
  let libraryError = null;
  try {
    const client = await getClient();
    folders = await getFolders(client);
    const tagObjects = await getTags(client);
    tags = tagObjects.map((tag) => tag.name).filter((name) => typeof name === 'string' && name);
  } catch (err) {
    libraryError = describeError(err);
    folders = (await store.getFolders(Infinity)) ?? [];
    tags = ((await store.getTags(Infinity)) ?? [])
      .map((tag) => tag.name)
      .filter((name) => typeof name === 'string' && name);
  }

  return {
    ok: true,
    connected: true,
    account: record.account ?? null,
    settings,
    folders,
    tags,
    libraryError,
    ruleTags: ruleResult.tags,
    saved,
    index: indexInfo(index),
    needsSync: needsSync(index),
    syncing: isSyncing(),
    progress: getSyncProgress(),
  };
}

async function getOptionsState() {
  const record = await store.getToken();
  const [settings, rules, index] = await Promise.all([
    store.getSettings(),
    store.getRules(),
    store.getIndex(),
  ]);
  const state = {
    ok: true,
    connected: !!(record && record.token),
    account: record?.account ?? null,
    settings,
    rules,
    folders: [],
    tags: [],
    index: indexInfo(index),
    syncing: isSyncing(),
  };
  if (!state.connected) return state;
  try {
    const client = await getClient();
    state.folders = await getFolders(client);
    state.tags = await getTags(client);
  } catch (err) {
    state.libraryError = describeError(err);
    state.folders = (await store.getFolders(Infinity)) ?? [];
    state.tags = (await store.getTags(Infinity)) ?? [];
  }
  return state;
}

async function validateToken({ token } = {}) {
  const value = typeof token === 'string' ? token.trim() : '';
  if (!value) throw new InstapaperError('Paste an access token first.', { status: 400 });
  const client = new InstapaperClient({ token: value });
  const account = await client.me();
  await store.setToken({ token: value, account });
  return { ok: true, account };
}

function assertSavableUrl(url) {
  if (typeof url !== 'string' || !url) {
    throw new InstapaperError('This page has no address that Instapaper can save.', { status: 400 });
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new InstapaperError('This page has no address that Instapaper can save.', { status: 400 });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InstapaperError('Only http and https pages can be saved to Instapaper.', { status: 400 });
  }
}

async function saveBookmark({ url, title, folderId, tags, archived } = {}) {
  assertSavableUrl(url);
  const client = await getClient();
  const payload = { url };
  if (typeof title === 'string' && title.trim()) payload.title = title.trim();
  if (Number.isInteger(folderId) && folderId > 0) payload.folderId = folderId;
  const cleanTags = parseTagInput(Array.isArray(tags) ? tags : []);
  if (cleanTags.length) payload.tags = cleanTags;
  if (archived === true && payload.folderId === undefined) payload.archived = true;

  const bookmark = await client.createBookmark(payload);
  const index = await store.getIndex();
  upsertEntry(index, bookmark, url);
  await store.setIndex(index);
  return { ok: true, bookmark, saved: lookup(index, url) };
}

async function removeBookmark({ id, mode } = {}) {
  const bookmarkId = Number(id);
  if (!Number.isInteger(bookmarkId) || bookmarkId <= 0) {
    throw new InstapaperError('Unknown bookmark.', { status: 400 });
  }
  const client = await getClient();
  const index = await store.getIndex();
  if (mode === 'archive') {
    await client.archiveBookmark(bookmarkId);
    setArchived(index, bookmarkId, true);
    await store.setIndex(index);
    return { ok: true, mode };
  }
  if (mode === 'delete') {
    try {
      await client.deleteBookmark(bookmarkId);
    } catch (err) {
      if (!(err instanceof InstapaperError && err.status === 400)) throw err;
    }
    removeEntryById(index, bookmarkId);
    await store.setIndex(index);
    return { ok: true, mode };
  }
  throw new InstapaperError('Unknown removal action.', { status: 400 });
}

async function restoreBookmark({ id } = {}) {
  const bookmarkId = Number(id);
  if (!Number.isInteger(bookmarkId) || bookmarkId <= 0) {
    throw new InstapaperError('Unknown bookmark.', { status: 400 });
  }
  const client = await getClient();
  await client.unarchiveBookmark(bookmarkId);
  const index = await store.getIndex();
  setArchived(index, bookmarkId, false);
  await store.setIndex(index);
  return { ok: true };
}

async function handleMessage(message) {
  const type = message?.type;
  switch (type) {
    case 'GET_POPUP_STATE':
      return getPopupState(message);
    case 'GET_OPTIONS_STATE':
      return getOptionsState();
    case 'GET_SETTINGS':
      return { ok: true, settings: await store.getSettings() };
    case 'SET_SETTINGS': {
      const settings = sanitizeSettings(message.settings);
      await store.setSettings(settings);
      return { ok: true, settings };
    }
    case 'GET_RULES':
      return { ok: true, rules: await store.getRules() };
    case 'SET_RULES': {
      const rules = sanitizeRules(message.rules);
      await store.setRules(rules);
      return { ok: true, rules };
    }
    case 'VALIDATE_TOKEN':
      return validateToken(message);
    case 'DISCONNECT':
      await store.clearToken();
      return { ok: true };
    case 'SAVE_BOOKMARK':
      return saveBookmark(message);
    case 'REMOVE_BOOKMARK':
      return removeBookmark(message);
    case 'RESTORE_BOOKMARK':
      return restoreBookmark(message);
    case 'RUN_SYNC': {
      const result = await runSync();
      const index = await store.getIndex();
      return { ok: true, result, index: indexInfo(index) };
    }
    default:
      throw new InstapaperError(`Unknown message: ${String(type)}`, { status: 400 });
  }
}

browser.runtime.onMessage.addListener((message) => {
  return handleMessage(message).catch((err) => ({
    ok: false,
    error: {
      message: describeError(err),
      status: err instanceof InstapaperError ? err.status : 0,
    },
  }));
});
