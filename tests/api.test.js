import test from 'node:test';
import assert from 'node:assert/strict';
import { InstapaperClient } from '../src/lib/api.js';
import { InstapaperError, describeError } from '../src/lib/errors.js';

function makeResponse({
  status = 200,
  body,
  url = 'https://www.instapaper.com/api/2/bookmarks',
  redirected = false,
} = {}) {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    redirected,
    url,
    text: async () => text,
  };
}

function makeCapturingClient(response, token = 'tok') {
  const calls = [];
  const client = new InstapaperClient({
    token,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return response;
    },
  });
  return { client, calls };
}

test('createBookmark sends the expected request', async () => {
  const { client, calls } = makeCapturingClient(
    makeResponse({ body: { id: 1, url: 'https://example.com/a', title: 'A', archived: false } })
  );
  const result = await client.createBookmark({
    url: 'https://example.com/a',
    title: 'A',
    folderId: 99,
    tags: ['Recipes', 'Work'],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://www.instapaper.com/api/2/bookmarks');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.redirect, 'follow');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    url: 'https://example.com/a',
    title: 'A',
    folder_id: 99,
    tags: [{ name: 'Recipes' }, { name: 'Work' }],
  });
  assert.equal(result.id, 1);
});

test('createBookmark omits empty optional fields and includes archived when true', async () => {
  const { client, calls } = makeCapturingClient(makeResponse({ body: { id: 2 } }));
  await client.createBookmark({
    url: 'https://example.com/b',
    tags: [],
    folderId: null,
    archived: true,
  });
  const payload = JSON.parse(calls[0].init.body);
  assert.deepEqual(payload, { url: 'https://example.com/b', archived: true });
});

test('listBookmarks encodes query parameters', async () => {
  const { client, calls } = makeCapturingClient(makeResponse({ body: { bookmarks: [], total: 0 } }));
  await client.listBookmarks({ section: 'folder', folderId: 99, limit: 50, offset: 10 });
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/api/2/bookmarks');
  assert.equal(url.searchParams.get('section'), 'folder');
  assert.equal(url.searchParams.get('folder_id'), '99');
  assert.equal(url.searchParams.get('limit'), '50');
  assert.equal(url.searchParams.get('offset'), '10');
  assert.equal(calls[0].init.method, 'GET');
});

test('changes sends since, limit, and offset', async () => {
  const { client, calls } = makeCapturingClient(
    makeResponse({ body: { bookmarks: [], deleted_ids: [], total: 0 } })
  );
  await client.changes({ since: 1700000000, limit: 500, offset: 20 });
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/api/2/bookmarks');
  assert.equal(url.searchParams.get('since'), '1700000000');
  assert.equal(url.searchParams.get('limit'), '500');
  assert.equal(url.searchParams.get('offset'), '20');
});

test('API error bodies become InstapaperError with status and message', async () => {
  const { client } = makeCapturingClient(
    makeResponse({ status: 400, body: { error: { code: 400, message: 'Bookmark not found' } } })
  );
  await assert.rejects(client.deleteBookmark(123), (err) => {
    assert.ok(err instanceof InstapaperError);
    assert.equal(err.status, 400);
    assert.equal(err.code, 400);
    assert.equal(err.message, 'Bookmark not found');
    return true;
  });
});

test('deleteBookmark accepts an empty 200 body without throwing', async () => {
  const { client, calls } = makeCapturingClient(makeResponse({ status: 200, body: '' }));
  assert.equal(await client.deleteBookmark(42), undefined);
  assert.equal(calls[0].init.method, 'DELETE');
  assert.equal(new URL(calls[0].url).pathname, '/api/2/bookmarks/42');
});

test('401 maps to a token message', async () => {
  const { client } = makeCapturingClient(
    makeResponse({ status: 401, body: { error: { code: 401, message: 'Authentication failed' } } }),
    'tok'
  );
  await assert.rejects(client.me(), (err) => {
    assert.ok(err instanceof InstapaperError);
    assert.equal(err.status, 401);
    assert.match(describeError(err), /token/i);
    return true;
  });
});

test('429 maps to a rate-limit message', async () => {
  const { client } = makeCapturingClient(
    makeResponse({ status: 429, body: { error: { code: 429, message: 'Rate limit exceeded' } } })
  );
  await assert.rejects(client.createBookmark({ url: 'https://example.com/' }), (err) => {
    assert.equal(err.status, 429);
    assert.match(describeError(err), /rate limit/i);
    return true;
  });
});

test('redirects to another host are rejected', async () => {
  const { client } = makeCapturingClient(
    makeResponse({
      status: 200,
      body: { id: 1 },
      url: 'https://evil.example/api/2/bookmarks',
      redirected: true,
    })
  );
  await assert.rejects(client.me(), (err) => {
    assert.ok(err instanceof InstapaperError);
    assert.equal(err.status, 0);
    assert.equal(err.code, 'redirect');
    assert.match(err.message, /redirected to evil\.example/);
    return true;
  });
});

test('network failures become a status 0 network InstapaperError', async () => {
  const client = new InstapaperClient({
    token: 'tok',
    fetchImpl: async () => {
      throw new TypeError('boom');
    },
  });
  await assert.rejects(client.me(), (err) => {
    assert.ok(err instanceof InstapaperError);
    assert.equal(err.status, 0);
    assert.equal(err.code, 'network');
    assert.match(describeError(err), /reach Instapaper/);
    return true;
  });
});

test('requests time out via AbortController', async () => {
  const client = new InstapaperClient({
    token: 'tok',
    timeoutMs: 20,
    fetchImpl: (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  await assert.rejects(client.me(), (err) => {
    assert.ok(err instanceof InstapaperError);
    assert.equal(err.status, 0);
    assert.equal(err.code, 'timeout');
    assert.match(describeError(err), /did not respond in time/);
    return true;
  });
});

test('listFolders and listTags extract their arrays', async () => {
  const foldersClient = new InstapaperClient({
    token: 'tok',
    fetchImpl: async () =>
      makeResponse({
        body: { folders: [{ id: 1, title: 'Recipes', slug: 'recipes', position: 1, public: false, count: 2 }] },
        url: 'https://www.instapaper.com/api/2/folders',
      }),
  });
  assert.deepEqual(await foldersClient.listFolders(), [
    { id: 1, title: 'Recipes', slug: 'recipes', position: 1, public: false, count: 2 },
  ]);
  const tagsClient = new InstapaperClient({
    token: 'tok',
    fetchImpl: async () =>
      makeResponse({
        body: { tags: [{ id: 9, name: 'Recipes', slug: 'recipes', count: 12, baton: null }] },
        url: 'https://www.instapaper.com/api/2/tags',
      }),
  });
  assert.deepEqual(await tagsClient.listTags(), [
    { id: 9, name: 'Recipes', slug: 'recipes', count: 12, baton: null },
  ]);
});
