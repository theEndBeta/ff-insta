import { describeError, InstapaperError } from '../lib/errors.js';
import { InstapaperClient } from '../lib/api.js';
import { store } from '../lib/storage.js';
import { applyDeletedIds, countEntries, createEmptyIndex, upsertEntry } from '../lib/index-store.js';

const PAGE_SIZE = 500;
const MAX_PAGES = 10000;

let currentSync = null;
let lastProgress = null;

export function isSyncing() {
  return currentSync !== null;
}

export function getSyncProgress() {
  return lastProgress;
}

export async function getClient() {
  const record = await store.getToken();
  if (!record || !record.token) {
    throw new InstapaperError('Not connected to Instapaper.', { status: 401, code: 'not_connected' });
  }
  return new InstapaperClient({ token: record.token });
}

async function broadcast(payload) {
  try {
    await browser.runtime.sendMessage(payload);
  } catch {
    // No popup/options page is listening.
  }
}

export async function runFullBuild(client, report) {
  const startedAt = Math.floor(Date.now() / 1000);
  const [folders, tags] = await Promise.all([client.listFolders(), client.listTags()]);
  await store.setFolders(folders);
  await store.setTags(tags);

  const index = createEmptyIndex();
  const sections = [{ section: 'home' }, { section: 'archive' }];
  for (const folder of folders) sections.push({ section: 'folder', folderId: folder.id });

  let pages = 0;
  for (const section of sections) {
    let offset = 0;
    for (;;) {
      const page = await client.listBookmarks({ ...section, limit: PAGE_SIZE, offset });
      const bookmarks = Array.isArray(page?.bookmarks) ? page.bookmarks : [];
      for (const bookmark of bookmarks) {
        if (bookmark && bookmark.url) upsertEntry(index, bookmark);
      }
      if (typeof report === 'function') report({ phase: 'indexing', count: countEntries(index) });
      if (bookmarks.length < PAGE_SIZE) break;
      offset += bookmarks.length;
      pages += 1;
      if (pages > MAX_PAGES) {
        throw new InstapaperError('Library sync stopped after too many pages.', { status: 0, code: 'sync_guard' });
      }
    }
  }

  index.lastSyncAt = startedAt;
  await store.setIndex(index);
  return { mode: 'full', count: countEntries(index) };
}

export async function runIncrementalSync(client, report) {
  const stored = await store.getIndex();
  const since = stored.lastSyncAt;
  if (!since) return runFullBuild(client, report);

  const startedAt = Math.floor(Date.now() / 1000);
  const index = { lastSyncAt: since, entries: { ...stored.entries } };
  let offset = 0;
  let pages = 0;

  for (;;) {
    const page = await client.changes({ since, limit: PAGE_SIZE, offset });
    const bookmarks = Array.isArray(page?.bookmarks) ? page.bookmarks : [];
    const deleted = Array.isArray(page?.deleted_ids) ? page.deleted_ids : [];
    for (const bookmark of bookmarks) {
      if (bookmark && bookmark.url) upsertEntry(index, bookmark);
    }
    if (deleted.length) applyDeletedIds(index, deleted);
    if (typeof report === 'function') report({ phase: 'syncing', count: countEntries(index) });
    const received = bookmarks.length + deleted.length;
    if (received < PAGE_SIZE) break;
    offset += received;
    pages += 1;
    if (pages > MAX_PAGES) {
      throw new InstapaperError('Library sync stopped after too many pages.', { status: 0, code: 'sync_guard' });
    }
  }

  index.lastSyncAt = startedAt;
  await store.setIndex(index);
  return { mode: 'incremental', count: countEntries(index) };
}

export function runSync() {
  if (currentSync) return currentSync;
  currentSync = (async () => {
    try {
      const client = await getClient();
      lastProgress = { phase: 'starting', count: 0 };
      await broadcast({ type: 'SYNC_PROGRESS', progress: lastProgress });
      const report = (progress) => {
        lastProgress = progress;
        broadcast({ type: 'SYNC_PROGRESS', progress });
      };
      const stored = await store.getIndex();
      const result = stored.lastSyncAt
        ? await runIncrementalSync(client, report)
        : await runFullBuild(client, report);
      lastProgress = { phase: 'done', count: result.count };
      await broadcast({ type: 'SYNC_DONE', result });
      return result;
    } catch (err) {
      lastProgress = null;
      await broadcast({ type: 'SYNC_ERROR', error: describeError(err) });
      throw err;
    } finally {
      currentSync = null;
    }
  })();
  return currentSync;
}
