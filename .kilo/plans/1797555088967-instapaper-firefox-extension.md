# Firefox Extension: Save to Instapaper

## Goal

A Firefox extension that lets the user save the current page to Instapaper (with an optional folder and tags), remove it if already saved (permanent delete **or** archive, with confirmation), and define URL rules that automatically pre-select tags when saving.

Repo is currently empty (`.kilo/plans/` only, git repo with no commits). Everything below is new code.

## Decisions (already settled with the user)

| Decision | Choice | Rationale |
|---|---|---|
| Feature scope | Toolbar popup: save / remove; options page: rules + settings | Rules must be configurable somewhere; popup for per-page actions |
| Auth | Personal access token, pasted by the user | OAuth code exchange needs `client_secret`, which cannot be shipped in an extension. Personal tokens never expire. |
| Already-saved detection | Local URL→id index, built once then kept fresh with `since` sync | API has **no** URL lookup endpoint (see API Facts) |
| Rule matching | Full-URL match; `contains` and `regex` types; union of tags from all matching rules; earlier rule wins on duplicate tag name | |
| Removal | Confirmation dialog offering **Archive** (default/safe) and **Delete permanently** | Delete is irreversible |
| Tooling | Vanilla JS ES modules, **no build step**, no npm dependencies | Loads directly in `about:debugging`; trivially reviewable |
| Rules | Only *pre-select* tags; saving always requires an explicit click | Required by Instapaper API Terms (no auto-saving) |

## API Facts That Constrain the Design

Verified against `https://www.instapaper.com/api/2/openapi.json` and the live v2 reference docs (2026-12-18).

- Base URL `https://www.instapaper.com/api/2`, auth `Authorization: Bearer <token>`, JSON in/out.
- **No "get bookmark by URL" endpoint and no `url`/search/query filter on `GET /bookmarks`.** Its only params are `section` (`home|archive|liked|folder|tag`), `folder_id`, `tag`, `limit` (1–500, default 25), `offset`, `since`. → The local index is the only way to answer "is this page saved?".
- `GET /bookmarks` has **no per-bookmark GET**. Only `GET /bookmarks/{id}/parse` exists, and its metadata has no `url`. → We **cannot** re-verify a bookmark's URL before deleting it. Mitigation below (title shown, fuzzy-match warning).
- `POST /bookmarks` **upserts**: "Saving a URL the account already has doesn't create a duplicate." → a stale index can never create a duplicate bookmark.
- `DELETE /bookmarks/{id}` → 200 with **empty body**; missing bookmark → **400** "Bookmark not found" (not 404).
- Error body shape: `{"error": {"code": <int>, "message": "<string>"}}`. Message text may change; never match on it.
- `POST /bookmarks/{id}/move` body `{"section": "archive" | "home" | "<folder_id>"}`.
- `POST /bookmarks` body: `url`, `title`, `description`, `folder_id`, `archived`, `canonicalize` (default true), `tags: [{"name": "..."}]`, `content`, `private_source`.
- `GET /folders` → `{"folders":[{id,title,slug,position,public,count}]}` (user's own order — do not re-sort).
- `GET /tags` → `{"tags":[{id,name,slug,count,baton}]}`.
- `GET /me` → `{id, username, premium}`.
- 429 = rate limited (no published number); 403 = app not approved / not the owner's account; 401 = token revoked.
- Personal access token: generated on the application's page ("Generate access token"), shown once, revocable, never expires, **no scopes**.

### Firefox-specific constraints (verified)

- **Firefox has no MV3 service worker** (bug 1573659). Must use `"background": {"scripts": [...], "type": "module"}` (event page). `type: "module"` supported since **Firefox 112** → set `strict_min_version: "121.0"`.
- **Web Workers are not a substitute for the service worker.** A Service Worker (Chrome's MV3 background) is the extension background itself; a Web Worker (`new Worker(url)`) is a plain thread spawned from a document, has no `browser.*` APIs, receives no `runtime.onMessage`/`action`/`alarms` events, and dies with its owning document. Do not attempt to move the background or message handling into a worker. The event page is a document context and already has `fetch`, `storage.local`, `alarms`, and DOM APIs. **Decision: use no Web Workers anywhere in this extension** — all work is I/O-bound (`fetch`), JSON pages are small (≤500 bookmarks), and rule matching is one regex/substring per rule against one URL. Worker overhead and event-page unload lifecycle would add complexity for no gain.
- The event page **can be unloaded at any time** → no state in RAM. All state in `browser.storage.local`.
- `instapaper.com` sends **no CORS headers** → the extension needs `host_permissions: ["https://www.instapaper.com/*"]` or every API call fails.
- `Tab.url` / `Tab.title` need the `tabs` permission (the `activeTab` + popup route has known Firefox bugs returning `undefined`). Use `tabs`.
- `browser.storage.local` in Firefox is IndexedDB-backed; add `unlimitedStorage` so the index is not evicted.
- Do **not** use the official `instapaper-api` npm SDK: it hardcodes `redirect: 'manual'`, and in Firefox a manual redirect yields an *opaque* response (status 0, empty body) which the SDK reports as an API error. Hand-roll a ~120-line client instead.

## Architecture

```
ff-insta/
├── manifest.json
├── README.md
├── icons/icon.svg
├── src/
│   ├── background/
│   │   ├── index.js          # message router (entry point for background.scripts)
│   │   ├── sync.js           # full index build + incremental since-sync
│   │   └── onboarding.js     # install hook, alarms setup
│   ├── lib/                  # pure, browser-API-free where possible
│   │   ├── api.js            # InstapaperClient (fetch injected)
│   │   ├── errors.js         # InstapaperError + status→message mapping
│   │   ├── index-store.js    # URL→bookmark-id index (pure over a plain object)
│   │   ├── rules.js          # rule engine (pure)
│   │   ├── storage.js        # storage.local wrapper (area injected)
│   │   └── url.js            # URL normalization / variant generation (pure)
│   ├── popup/
│   │   ├── popup.html
│   │   ├── popup.js
│   │   └── popup.css
│   └── options/
│       ├── options.html
│       ├── options.js
│       └── options.css
└── tests/                    # node --test, zero dependencies
    ├── url.test.js
    ├── rules.test.js
    ├── api.test.js
    └── index-store.test.js
```

`lib/*` modules must not reference `browser.*` at import time. `api.js` takes `fetchImpl` (default `globalThis.fetch`); `storage.js` takes a storage area (default `browser.storage.local`). This is what makes them unit-testable under `node --test` with no browser present.

### Data flow

```
popup (page URL/title)
  └─ runtime.sendMessage ──► background/index.js
                                ├─ lib/storage.js  (token, settings, rules, index)
                                ├─ lib/rules.js    (URL → suggested tags)
                                ├─ lib/index-store.js (URL → bookmark id, confidence)
                                └─ lib/api.js      (fetch → www.instapaper.com/api/2)
```

The background owns the token and all network calls. The popup never holds the token.

### Storage keys (`browser.storage.local`)

| Key | Shape |
|---|---|
| `token` | `{ token: string, account: { id, username, premium } }` |
| `settings` | `{ defaultFolderId: number\|null, defaultTags: string[], archiveOnSave: boolean, version: 1 }` |
| `rules` | `{ rules: Rule[] }` — `Rule = { id, type: 'contains'\|'regex', pattern, tags: string[], enabled }` |
| `index` | `{ lastSyncAt: number\|null, entries: { [urlKey]: { id, title, archived } } }` |
| `folders` | `{ fetchedAt: number, folders: Folder[] }` — TTL 10 min |
| `tags` | `{ fetchedAt: number, tags: Tag[] }` — TTL 10 min |

### URL index design (the core of "already saved")

Since the API cannot look up by URL and cannot re-verify a bookmark's URL by id, the index must be trustworthy and the UI must make a wrong match visible.

**Key generation** (`lib/url.js`):
- `exactKey(url)` — the URL string exactly as stored by the API (`bookmark.url`) or exactly as we saved it (raw tab URL).
- `fuzzyKey(url)` — normalized: lowercase scheme+host, drop default port, drop fragment, drop tracking params (`utm_*`, `fbclid`, `gclid`, `mc_cid`, `mc_eid`, `igshid`, `si`), sort remaining query params, drop empty query.
- The index stores **both** keys per bookmark pointing at the same `{ id, title, archived }`.
- A *tracking param* set lives in one exported constant so it is easy to trim.

**Lookup** returns a confidence level:
- `exact` — an exact key matched. High confidence.
- `fuzzy` — only a normalized key matched. Possible match.

**Safety against deleting the wrong bookmark** (there is no re-verify API):
- The popup always displays the **matched bookmark's title** next to the Remove action.
- A `fuzzy` match additionally shows: *"Matched after ignoring tracking parameters and the #fragment — check the title matches."*
- The confirmation panel shows the title and the canonical URL from Instapaper before offering Archive / Delete permanently.
- **Archive is the default, visually primary action; "Delete permanently" is the secondary/destructive one.**

**Insertion points**:
- On save: insert both the raw URL and the canonical URL returned by the API.
- On sync: insert `bookmark.url` exactly as returned.

**Lookup order**: exact key → fuzzy key.

### Sync strategy

- **Initial build** (when `index.lastSyncAt === null`):
  1. Record `startedAt = Date.now()` **before** any request.
  2. `GET /folders`, then `GET /tags`.
  3. Page each section with plain offset paging: `section=home`, `section=archive`, then `section=folder&folder_id=<id>` for each folder. (Union covers every live bookmark; `section=liked` is a subset and is skipped.)
  4. Set `lastSyncAt = startedAt` (not "now") so anything changed *during* the build is caught by the next incremental sync.
  5. Progress is reported to the popup ("Indexing your library… n items").
- **Incremental**: `GET /bookmarks?since=<lastSyncAt>&limit=500&offset=…`.
  In `since` mode a page holds up to `limit` entries counting deleted IDs: advance `offset` by `bookmarks.length + deleted_ids.length`, and stop when a page returns fewer than `limit` combined. Apply changed bookmarks (upsert into index), apply `deleted_ids` (remove those ids from the index).
  Set `lastSyncAt` to the timestamp recorded **before** the sync request started.
- **Trigger**: `browser.alarms` every 30 min (needs the `alarms` permission) + on popup open if stale, + a "Sync now" button. The popup must never block on a sync — it renders current state and updates when the sync resolves.
- Rate limiting: on 429, abort the sync, keep `lastSyncAt` unchanged, and surface "Rate limited — try again shortly". No aggressive retry.

### Rule engine (`lib/rules.js`)

- `contains` — case-insensitive substring test against the full page URL.
- `regex` — `new RegExp(pattern, 'i')`, tested against the full page URL. Invalid pattern → the rule is **skipped** (never throws into the popup) and reported as an error for the options page to display inline.
- All matching rules contribute tags; the result is the **union**, deduplicated case-insensitively, first occurrence wins (rules are ordered; earlier rule wins the casing).
- The rules UI supports reordering (up/down) because order determines the winner.
- Rules only pre-select tags. The user can edit them in the popup before saving.
- Pattern length capped (200 chars) to bound accidental pathological input.
- **ReDoS guard without workers**: `validateRule` rejects patterns with nested quantifiers (e.g. `(a+)+`, `(.*)*`, `(a|aa)+` forms) and reports them inline on the options page; the tested URL is truncated to 2048 chars before matching. Catastrophic backtracking by a pattern the user deliberately circumvents is an accepted, documented limitation (rules are authored by the extension's owner; there is no untrusted input, and a worker-based timeout is intentionally out of scope).

### Popup UX states

| State | UI |
|---|---|
| No token | "Connect to Instapaper" → opens the options page |
| Index building | Progress text ("Indexing your library… n items"), actions disabled |
| Not saved | Page title, folder `<select>`, tags text input (prefilled with rule tags + default tags, `<datalist>` of known tag names), **Save** button |
| Saved (exact) | "Saved to Instapaper" + matched title + saved date + **Remove** button |
| Saved (fuzzy) | Same, plus the fuzzy-match warning line |
| Archived match | "Archived in Instapaper" + **Restore** (`move → home`) + **Remove** |
| Error | Inline error banner with a Retry action and a link to settings |

Remove → inline confirmation panel (not `window.confirm`) with:
- **Archive** (primary/safe) → `POST /bookmarks/{id}/move {"section":"archive"}`
- **Delete permanently** (destructive) → `DELETE /bookmarks/{id}`
- **Cancel**

After either: update the local index immediately (delete → drop the entry; archive → set `archived: true`, keep the entry).

### Save flow

1. Re-read the active tab (`tabs.query({active:true, currentWindow:true})`) at click time — the tab may have navigated since the popup opened.
2. If the URL scheme is not `http`/`https` → disable Save and explain ("This page can't be saved to Instapaper").
3. Tags = rule-suggested ∪ default tags ∪ user-edited tags, deduplicated case-insensitively.
4. `POST /bookmarks` with `url`, `title` (from `tab.title`), `folder_id` (if a folder is chosen), `tags` (only if non-empty), `archived` (only if `settings.archiveOnSave`).
5. On success: insert both raw and canonical URLs into the index; show "Saved to Instapaper".

### Options page

- **Connection**: token `<input type="password">` + Connect (validates via `GET /me`, then stores token + account) + Disconnect + "How to get a token" instructions (create an application at `https://www.instapaper.com/developers/applications/create`, then "Generate access token" on the application page).
- **Rules**: ordered list. Each row: enable checkbox, type select (`contains`/`regex`), pattern input, tags input (comma-separated), move up/down, delete. Inline validation error for an invalid regex. A "Preview" box: paste a sample URL → shows which rules match and the resulting tag list.
- **Settings**: default folder (`<select>` from `GET /folders`), default tags (comma-separated), "save directly to archive" checkbox, "Sync now" button, and a status line (last sync time, indexed item count).

## Manifest

```json
{
  "manifest_version": 3,
  "name": "Save for Instapaper",
  "version": "1.0.0",
  "description": "Save the current page to Instapaper, with folder, tag, and URL-rule support.",
  "browser_specific_settings": {
    "gecko": { "id": "save-for-instapaper@example.com", "strict_min_version": "121.0" }
  },
  "permissions": ["tabs", "storage", "alarms", "unlimitedStorage"],
  "host_permissions": ["https://www.instapaper.com/*"],
  "background": { "scripts": ["src/background/index.js"], "type": "module" },
  "action": {
    "default_title": "Save to Instapaper",
    "default_popup": "src/popup/popup.html",
    "default_icon": { "16": "icons/icon.svg", "32": "icons/icon.svg" }
  },
  "icons": { "48": "icons/icon.svg", "96": "icons/icon.svg" },
  "options_ui": { "page": "src/options/options.html", "open_in_tab": true }
}
```

Name follows the API Terms' trademark guidance ("*X* for Instapaper", e.g. "IReader for Instapaper"); adjust freely, but do not imply endorsement.

## Implementation Tasks (ordered)

1. `manifest.json` + `icons/icon.svg` (simple SVG bookmark glyph) + directory skeleton.
2. `src/lib/errors.js` — `InstapaperError` with `status`, plus a `describeError(err)` helper mapping status → user-facing text (401 → "Token is invalid or revoked", 403 → "This Instapaper app isn't approved for this account", 429 → "Rate limited", 5xx/network → "Couldn't reach Instapaper").
3. `src/lib/url.js` — `exactKey`, `fuzzyKey`, tracking-param list, `normalizeForCompare`.
4. `src/lib/rules.js` — `matchRules(rules, url)` → `{ tags: string[], matched: Rule[], errors: {ruleId, message}[] }`; `validateRule(rule)`.
5. `src/lib/api.js` — `InstapaperClient`:
   - `constructor({ token, fetchImpl, baseUrl = 'https://www.instapaper.com/api/2', timeoutMs = 30000 })`
   - `request(method, path, { query, json })` — JSON body, `Content-Type: application/json`, `Authorization: Bearer`, `AbortController` timeout, empty-body-tolerant, parses `{"error":{code,message}}` into `InstapaperError`.
   - Redirect policy: use the default follow mode, then verify `response.redirected === false` and `new URL(response.url).host === 'www.instapaper.com'`; otherwise throw a clear `InstapaperError` explaining the API base URL is wrong. (Do **not** use `redirect: 'manual'` — Firefox returns an opaque response for it.)
   - Methods: `me()`, `listFolders()`, `listTags()`, `listBookmarks({section, folderId, limit, offset})`, `changes({since, limit, offset})`, `createBookmark(payload)`, `deleteBookmark(id)` (empty body, never JSON-parses), `moveBookmark(id, section)`, `updateTags(id, {add, remove})`.
6. `src/lib/index-store.js` — pure functions over a plain index object: `upsertEntry(index, bookmark, rawUrl?)`, `removeEntryById(index, id)`, `lookup(index, url)` → `{ id, title, archived, confidence }`, `rebuildFromList(index, bookmarks)`, `countEntries(index)`.
7. `src/lib/storage.js` — `get/set/remove` wrappers over an injected storage area; `getToken()`, `setToken()`, `getSettings()`, `getRules()`, `getIndex()`, `setIndex()`, `getFolders()/getTags()` with a 10-minute TTL helper.
8. `src/background/index.js` — `browser.runtime.onMessage` router. Message types: `GET_POPUP_STATE`, `SAVE_BOOKMARK`, `REMOVE_BOOKMARK`, `RESTORE_BOOKMARK`, `RUN_SYNC`, `GET_SETTINGS`, `SET_SETTINGS`, `GET_RULES`, `SET_RULES`, `VALIDATE_TOKEN`, `DISCONNECT`. Each handler returns `{ ok: true, ... }` or `{ ok: false, error: { message } }` — never throws across the message boundary.
9. `src/background/sync.js` — `runFullBuild()`, `runIncrementalSync()`, `syncNow()`; both update `index.lastSyncAt` to the pre-request timestamp; a 429 aborts cleanly leaving `lastSyncAt` untouched.
10. `src/background/onboarding.js` — `browser.runtime.onInstalled` → open the options page; `browser.alarms.create('instapaper-sync', { periodInMinutes: 30 })` + an `alarms.onAlarm` listener.
11. `src/popup/*` — HTML/CSS/JS implementing the states table, the inline confirmation panel, folder select, tags input with `<datalist>`, and the sync/status footer.
12. `src/options/*` — connection panel, rules editor with reorder + inline regex validation + preview box, settings panel, sync status.
13. `tests/` — `node --test tests/`:
    - `url.test.js` — fuzzy normalization: trailing tracking params, fragment, default port, host case, query ordering.
    - `rules.test.js` — contains case-insensitivity, regex case-insensitivity, invalid regex skipped not thrown, nested-quantifier patterns rejected by validation, URL truncated to 2048 chars, union + first-wins dedupe, disabled rules ignored.
    - `api.test.js` — with a fake `fetch`: correct URL/headers/body; error body → `InstapaperError` with the right status; empty 200 body (DELETE) does not throw; 401/429 mapping; `redirect: 'follow'` policy rejects a foreign redirect.
    - `index-store.test.js` — exact vs fuzzy confidence, upsert by id, delete removes the entry, `deleted_ids` removal.
14. `README.md` — install (temporary load via `about:debugging`, and `web-ext build`/AMO packaging notes), how to obtain a token, how rules work, known limitations, and the trademark/API-Terms notes.

## Failure Modes and Handling

| Situation | Behavior |
|---|---|
| No token | Popup shows Connect; options page explains token creation |
| Invalid/revoked token (401) | Clear the stored token, show "Reconnect", link to options |
| App not approved (403) | Show the API's message verbatim-ish; explain the app is Owner-Only or suspended |
| Rate limited (429) | Abort the operation, do not update `lastSyncAt`, surface "try again shortly" |
| Network failure | Distinguish from an API error; offer Retry |
| Bookmark not found on DELETE (400) | Treat as success (already deleted) and drop it from the index |
| DELETE returns an empty body | Never JSON-parse it |
| Stale index, page actually saved elsewhere | Popup says "not saved"; clicking Save POSTs and **upserts** — no duplicate is created; the index is corrected on the next sync |
| Fuzzy URL match | Show the matched title + the explicit fuzzy-match warning before any destructive action |
| User saves from a non-http(s) page | Save disabled with an explanation |
| Restricted page (`about:`, `moz-extension:`, PDF viewer) | `tab.url` may be missing or unsaveable → disable Save, explain |
| Event page unloaded mid-operation | All state is in `storage.local`; in-flight fetches are simply lost and retried on the next trigger |

## Validation Plan

**Automated** (no dependencies):
```
node --test tests/
```
Must pass before manual testing.

**Manual** (load unpacked from `about:debugging` → This Firefox → Load Temporary Add-on → `manifest.json`):
1. Options page → paste a personal access token → Connect → the account username appears.
2. Trigger the first sync → the indexed item count appears and is plausible.
3. Open a normal article → popup shows "not saved" with the rule-suggested tags pre-filled.
4. Save → popup flips to "Saved to Instapaper" with the title.
5. Reload the page → the popup still shows "Saved to Instapaper" (index lookup works).
6. Save the same page again from a different tab → still one bookmark in Instapaper (upsert, no duplicate).
7. Create a rule (`contains` + a tag) → reopen the popup → the tag is pre-selected.
8. Create an invalid regex rule → the popup still works and the options page shows the inline error.
9. Click Remove → the confirmation panel shows the title → **Archive** → the bookmark is in the Instapaper archive and the popup shows "Archived".
10. Click Remove → **Delete permanently** → the bookmark is gone from Instapaper and the popup shows "not saved".
11. Delete a bookmark from Instapaper directly → open the popup → it should still say "Saved" until the next sync, then correct itself (verify the sync fixes it).
12. Open a `about:` page and a PDF → the Save button is disabled with an explanation.
13. Stop and restart Firefox → the token, rules, settings, and index all persist.
14. `web-ext lint` (optional, Mozilla's linter) reports no errors.

**Out of scope** (explicitly): reading/syncing the full library in a sidebar UI, article parsing/reading view, highlights, OAuth authorization-code flow, sharing the extension publicly with third-party accounts, Instaparser keys, file uploads.

## Risks

- **Wrong-bookmark deletion** is the highest-severity risk, and it cannot be fully eliminated (no URL-lookup and no per-bookmark GET exist). Mitigations: exact-vs-fuzzy confidence, always showing the matched title, Archive as the safe default, explicit destructive confirmation. Accept residual risk.
- **`instapaper.com` CORS** — mitigated by `host_permissions`. If a future Instapaper change breaks this, every request fails with a network error; the error message should say "check that the extension has permission to reach www.instapaper.com".
- **Index staleness** (up to 30 min) — mitigated by the upsert behaviour of `POST /bookmarks`; a stale "not saved" can only cost one extra click, never a duplicate.
- **Large libraries** — the full build is O(bookmarks/500) requests per section; the index is stored as one JSON blob in `storage.local`, rewritten on each sync. Acceptable to a few thousand bookmarks; `unlimitedStorage` avoids eviction. If it becomes a problem, shard the index by key hash.
- **ReDoS** from a user's own rule — rejected nested quantifiers + 200-char pattern cap + 2048-char URL cap; a worker-based regex timeout was considered and deliberately excluded (see Rule engine).
- **Redirect handling** — the client follows redirects by default and rejects a foreign redirect; if Instapaper ever redirects `GET /api/2/...` cross-origin, the Authorization header is stripped by the browser and the request fails with 401. The error message should mention the base URL.

## Open Questions

None blocking. Two optional follow-ups, both deferrable:
- A separate "recently saved" list in the popup (needs no new API work, just index reads).
- Restoring archived bookmarks directly from the popup (`move → home`) — already included in the popup states, so only a styling tweak if it proves noisy.
