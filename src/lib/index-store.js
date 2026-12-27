import { exactKey, fuzzyKey } from './url.js';

export function createEmptyIndex() {
  return { lastSyncAt: null, entries: {} };
}

function ensureIndex(index) {
  if (!index || typeof index !== 'object') return createEmptyIndex();
  if (!index.entries || typeof index.entries !== 'object') index.entries = {};
  if (index.lastSyncAt === undefined) index.lastSyncAt = null;
  return index;
}

function entryFor(bookmark) {
  return {
    id: bookmark.id,
    title: bookmark.title ?? null,
    archived: !!bookmark.archived,
  };
}

export function upsertEntry(index, bookmark, rawUrl) {
  ensureIndex(index);
  if (!bookmark || !Number.isInteger(bookmark.id)) return index;
  for (const [key, value] of Object.entries(index.entries)) {
    if (value && value.id === bookmark.id) delete index.entries[key];
  }
  const entry = entryFor(bookmark);
  const urls = new Set();
  if (rawUrl) urls.add(rawUrl);
  if (bookmark.url) urls.add(bookmark.url);
  for (const url of urls) {
    index.entries[exactKey(url)] = { ...entry };
    index.entries[fuzzyKey(url)] = { ...entry };
  }
  return index;
}

export function removeEntryById(index, id) {
  ensureIndex(index);
  for (const [key, value] of Object.entries(index.entries)) {
    if (value && value.id === id) delete index.entries[key];
  }
  return index;
}

export function applyDeletedIds(index, ids) {
  ensureIndex(index);
  if (!Array.isArray(ids)) return index;
  for (const id of ids) removeEntryById(index, id);
  return index;
}

export function setArchived(index, id, archived) {
  ensureIndex(index);
  for (const value of Object.values(index.entries)) {
    if (value && value.id === id) value.archived = !!archived;
  }
  return index;
}

export function lookup(index, url) {
  if (!index || typeof index !== 'object' || !index.entries || !url) return null;
  const exact = index.entries[exactKey(url)];
  if (exact) return { ...exact, confidence: 'exact' };
  const fuzzy = index.entries[fuzzyKey(url)];
  if (fuzzy) return { ...fuzzy, confidence: 'fuzzy' };
  return null;
}

export function rebuildFromList(index, bookmarks) {
  ensureIndex(index);
  index.entries = {};
  if (Array.isArray(bookmarks)) {
    for (const bookmark of bookmarks) {
      if (bookmark && bookmark.url) upsertEntry(index, bookmark);
    }
  }
  return index;
}

export function countEntries(index) {
  if (!index || typeof index !== 'object' || !index.entries) return 0;
  const ids = new Set();
  for (const value of Object.values(index.entries)) {
    if (value && Number.isInteger(value.id)) ids.add(value.id);
  }
  return ids.size;
}
