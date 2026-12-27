const KEY_TOKEN = 'token';
const KEY_SETTINGS = 'settings';
const KEY_RULES = 'rules';
const KEY_INDEX = 'index';
const KEY_FOLDERS = 'folders';
const KEY_TAGS = 'tags';

export const CACHE_TTL_MS = 10 * 60 * 1000;

const DEFAULT_SETTINGS = {
  defaultFolderId: null,
  defaultTags: [],
  archiveOnSave: false,
  version: 1,
};

export function createStorage(area) {
  function getArea() {
    return area ?? globalThis.browser?.storage?.local ?? globalThis.chrome?.storage?.local;
  }

  async function getRaw(key) {
    const storageArea = getArea();
    if (!storageArea) throw new Error('storage.local is not available');
    const result = await storageArea.get(key);
    return result ? result[key] : undefined;
  }

  async function setRaw(key, value) {
    const storageArea = getArea();
    if (!storageArea) throw new Error('storage.local is not available');
    await storageArea.set({ [key]: value });
  }

  async function removeRaw(key) {
    const storageArea = getArea();
    if (!storageArea) throw new Error('storage.local is not available');
    await storageArea.remove(key);
  }

  async function getCached(key, maxAgeMs) {
    const record = await getRaw(key);
    if (!record || !Array.isArray(record.items)) return null;
    if (maxAgeMs !== Infinity && typeof record.fetchedAt === 'number') {
      if (Date.now() - record.fetchedAt > maxAgeMs) return null;
    }
    return record.items;
  }

  return {
    getToken: async () => (await getRaw(KEY_TOKEN)) ?? null,
    setToken: (record) => setRaw(KEY_TOKEN, record),
    clearToken: () => removeRaw(KEY_TOKEN),

    getSettings: async () => ({ ...DEFAULT_SETTINGS, ...((await getRaw(KEY_SETTINGS)) ?? {}) }),
    setSettings: (settings) => setRaw(KEY_SETTINGS, settings),

    getRules: async () => {
      const value = await getRaw(KEY_RULES);
      return Array.isArray(value?.rules) ? value.rules : [];
    },
    setRules: (rules) => setRaw(KEY_RULES, { rules }),

    getIndex: async () => {
      const value = await getRaw(KEY_INDEX);
      return {
        lastSyncAt: typeof value?.lastSyncAt === 'number' ? value.lastSyncAt : null,
        entries: value?.entries && typeof value.entries === 'object' ? value.entries : {},
      };
    },
    setIndex: (index) => setRaw(KEY_INDEX, index),

    getFolders: (maxAgeMs = CACHE_TTL_MS) => getCached(KEY_FOLDERS, maxAgeMs),
    setFolders: (items) => setRaw(KEY_FOLDERS, { fetchedAt: Date.now(), items }),

    getTags: (maxAgeMs = CACHE_TTL_MS) => getCached(KEY_TAGS, maxAgeMs),
    setTags: (items) => setRaw(KEY_TAGS, { fetchedAt: Date.now(), items }),
  };
}

export const store = createStorage();
