import { InstapaperError } from './errors.js';

export const DEFAULT_BASE_URL = 'https://www.instapaper.com/api/2';
export const DEFAULT_TIMEOUT_MS = 30000;

function buildUrl(baseUrl, path, query) {
  let url = `${baseUrl}${path}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      params.append(key, String(value));
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }
  return url;
}

export class InstapaperClient {
  constructor({ token, fetchImpl, baseUrl = DEFAULT_BASE_URL, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    if (typeof token !== 'string' || !token) {
      throw new InstapaperError('An Instapaper access token is required.', { status: 401, code: 'missing_token' });
    }
    const fetchFn = fetchImpl ?? globalThis.fetch?.bind(globalThis);
    if (typeof fetchFn !== 'function') {
      throw new InstapaperError('This environment has no fetch implementation.', { status: 0, code: 'no_fetch' });
    }
    this.token = token;
    this.fetchImpl = fetchFn;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.host = new URL(this.baseUrl).host;
    this.timeoutMs = timeoutMs;
  }

  async request(method, path, { query, json } = {}) {
    const url = buildUrl(this.baseUrl, path, query);
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${this.token}`,
    };
    let body;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    }

    const controller = this.timeoutMs > 0 && typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, this.timeoutMs)
      : null;

    const timeoutError = () =>
      new InstapaperError(`Request to Instapaper timed out after ${this.timeoutMs}ms`, {
        status: 0,
        code: 'timeout',
      });

    try {
      let response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers,
          body,
          signal: controller ? controller.signal : undefined,
          redirect: 'follow',
        });
      } catch (err) {
        if (timedOut) throw timeoutError();
        if (err instanceof InstapaperError) throw err;
        throw new InstapaperError("Couldn't reach Instapaper", { status: 0, code: 'network', cause: err });
      }

      if (response.url) {
        let finalHost = '';
        try {
          finalHost = new URL(response.url).host;
        } catch {
          finalHost = '';
        }
        if (finalHost && finalHost !== this.host) {
          throw new InstapaperError(
            `Instapaper request was redirected to ${finalHost}. Check the API base URL.`,
            { status: 0, code: 'redirect' }
          );
        }
      } else if (response.redirected) {
        throw new InstapaperError('Instapaper request was redirected. Check the API base URL.', {
          status: 0,
          code: 'redirect',
        });
      }

      let text = '';
      try {
        text = await response.text();
      } catch (err) {
        if (timedOut) throw timeoutError();
        throw new InstapaperError('Could not read the response from Instapaper', {
          status: 0,
          code: 'network',
          cause: err,
        });
      }

      const trimmed = text.trim();
      if (!response.ok) {
        let message = `Instapaper request failed with status ${response.status}`;
        let code = null;
        if (trimmed) {
          try {
            const parsedError = JSON.parse(trimmed);
            if (parsedError && parsedError.error) {
              code = parsedError.error.code ?? null;
              if (typeof parsedError.error.message === 'string' && parsedError.error.message) {
                message = parsedError.error.message;
              }
            }
          } catch {
            // Keep the generic status message when the error body is not JSON.
          }
        }
        throw new InstapaperError(message, { status: response.status, code });
      }

      if (!trimmed) return undefined;
      try {
        return JSON.parse(trimmed);
      } catch (err) {
        throw new InstapaperError('Unexpected response from Instapaper', {
          status: response.status,
          code: 'parse',
          cause: err,
        });
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  me() {
    return this.request('GET', '/me');
  }

  async listFolders() {
    const response = await this.request('GET', '/folders');
    return Array.isArray(response?.folders) ? response.folders : [];
  }

  async listTags() {
    const response = await this.request('GET', '/tags');
    return Array.isArray(response?.tags) ? response.tags : [];
  }

  listBookmarks({ section, folderId, tag, limit, offset } = {}) {
    return this.request('GET', '/bookmarks', {
      query: { section, folder_id: folderId, tag, limit, offset },
    });
  }

  changes({ since, limit = 500, offset = 0 } = {}) {
    return this.request('GET', '/bookmarks', {
      query: { since, limit, offset },
    });
  }

  createBookmark(bookmark = {}) {
    const payload = {};
    if (bookmark.url !== undefined) payload.url = bookmark.url;
    if (bookmark.title !== undefined) payload.title = bookmark.title;
    if (bookmark.description !== undefined) payload.description = bookmark.description;
    if (bookmark.folderId !== undefined && bookmark.folderId !== null) payload.folder_id = bookmark.folderId;
    if (bookmark.archived !== undefined) payload.archived = bookmark.archived;
    if (bookmark.canonicalize !== undefined) payload.canonicalize = bookmark.canonicalize;
    if (Array.isArray(bookmark.tags) && bookmark.tags.length) {
      payload.tags = bookmark.tags.map((name) => ({ name }));
    }
    if (bookmark.content !== undefined) payload.content = bookmark.content;
    if (bookmark.privateSource !== undefined) payload.private_source = bookmark.privateSource;
    return this.request('POST', '/bookmarks', { json: payload });
  }

  async deleteBookmark(id) {
    await this.request('DELETE', `/bookmarks/${id}`);
  }

  moveBookmark(id, section) {
    return this.request('POST', `/bookmarks/${id}/move`, { json: { section: String(section) } });
  }

  archiveBookmark(id) {
    return this.moveBookmark(id, 'archive');
  }

  unarchiveBookmark(id) {
    return this.moveBookmark(id, 'home');
  }

  updateTags(id, { add = [], remove = [] } = {}) {
    return this.request('POST', `/bookmarks/${id}/tags`, {
      json: {
        add_tags: add.map((tag) => (typeof tag === 'number' ? { id: tag } : { name: String(tag) })),
        remove_tags: remove.map((tagId) => ({ id: tagId })),
      },
    });
  }
}
