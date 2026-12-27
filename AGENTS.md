# AGENTS.md

## Repo shape

Firefox-only MV3 WebExtension ("Save for Instapaper"). Vanilla JavaScript ES modules, no build step, no dependencies, no linter/formatter/typecheck config. `package.json` exists only so Node treats `.js` files as ESM and can run tests; the extension loads files directly from `manifest.json` via `about:debugging` ("Load Temporary Add-on" → `manifest.json`).

- `src/lib/` — pure logic + `InstapaperClient`; must not touch `browser.*` at import time (inject `fetchImpl`/storage area so `node --test` works without a browser).
- `src/background/index.js` — only background entry; owns the token and all network calls. Popup/options talk to it with `browser.runtime.sendMessage({type, ...})`; handlers return `{ok: true, ...}` or `{ok: false, error: {message, status}}`.
- `src/background/sync.js` — full index build (`home`, `archive`, every folder) and incremental `GET /bookmarks?since=...` sync (handles `deleted_ids`). Replaces the index only on success; records `lastSyncAt` as a Unix **seconds** timestamp captured before the request.
- `src/popup/` — current-page save/remove UI. `src/options/` — token connection, URL rules editor, defaults, sync controls.
- `README.md` documents API constraints and user-facing behavior; update it when behavior changes.

## Firefox/MV3 quirks

- Firefox has no MV3 service worker. Background is an event page: `"background": {"scripts": [...], "type": "module"}` (`type: module` needs Firefox 112+; manifest sets min 121). No `background.service_worker`.
- Event pages unload at any time: keep all persistent state in `browser.storage.local` (`src/lib/storage.js` keys: `token`, `settings`, `rules`, `index`, `folders`, `tags`).
- No Web Workers (deliberate decision; work is I/O-bound). Don't introduce them without a concrete CPU-bound reason.
- `https://www.instapaper.com` sends no CORS headers; `host_permissions` for it is required.
- Do **not** switch API calls to `redirect: 'manual'`: Firefox returns an opaque response (status 0, no body). The client follows redirects and rejects cross-host redirects instead.

## Instapaper API constraints

- Base `https://www.instapaper.com/api/2`, `Authorization: Bearer <token>`, JSON. Personal access token only — OAuth code exchange needs a `client_secret`, which can't ship in an extension.
- No URL-lookup endpoint, no search/url query filter on `GET /bookmarks`, and no GET-single-bookmark. "Already saved" detection depends entirely on the local URL→bookmark index (`src/lib/index-store.js`, exact + fuzzy keys from `src/lib/url.js`).
- `POST /bookmarks` upserts (never creates duplicates); `POST /bookmarks/{id}/move` with `{"section":"archive"|"home"|"<folder_id>"}`; `DELETE /bookmarks/{id}` returns an empty 200 body and **400** "Bookmark not found" when missing (treat as already deleted).
- Errors are `{"error":{"code":<int>,"message":"..."}}`; map via status in `src/lib/errors.js`, don't match on message text.
- Never auto-save bookmarks; rules only pre-select tags and saving always requires the popup click (Instapaper API Terms).
- Coding rules: `contains`/`regex` match case-insensitively against the full URL; union tags, earlier rule wins; pattern cap 200 chars, URL truncated to 2048, patterns with nested quantifiers rejected.

## Commands

```sh
node --test                     # all tests (Node 22: `node --test tests/` fails; use this or tests/*.test.js)
node --check path/to/file.js    # syntax check any browser/background module
```

Tests only cover `src/lib/*` (`tests/`). Background, popup, and options have no automated tests — run `node --check` on touched files, `node --test`, and manually verify in `about:debugging` for UI/background changes.

## Conventions

- Split work into logical, self-contained commits: one task per commit.
- Keep the no-build/no-dependency setup unless explicitly asked otherwise.
- Extension display name follows Instapaper API Terms ("*X* for Instapaper"); do not imply endorsement.
