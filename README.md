# Save for Instapaper (Firefox extension)

A small Manifest V3 Firefox extension that saves the current page to Instapaper, removes (archives or permanently deletes) it if it is already saved, and pre-selects tags based on URL rules.

Not affiliated with Instapaper. The name follows Instapaper's API Terms guidance ("*X* for Instapaper").

## Features

- **Toolbar popup** for the current page:
  - Save to Instapaper with an optional folder and comma-separated tags.
  - Detects pages that are already saved and offers **Archive** (default, reversible) or **Delete permanently** (with an inline confirmation that shows the matched bookmark's title).
  - Restores archived bookmarks to the reading list.
- **URL rules** (options page): `contains` (case-insensitive substring) or `regex` (case-insensitive) tested against the full page URL. All matching rules contribute tags; earlier rules win on duplicate tag names. Rules only **pre-select** tags in the popup — saving always requires clicking the button.
- **Save defaults**: default folder, default tags, and "save directly to archive".
- **Local URL → bookmark index**: Instapaper's API has no URL lookup, so the extension keeps a local index built from a full library scan and refreshed with incremental `since` syncs every 30 minutes and whenever the popup opens while stale.

## Install (development)

Requirements: Firefox 121 or newer.

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on…** and select `manifest.json` in this directory.
3. Firefox opens the options page (on first install). Follow the connection steps below.

Temporary add-ons are removed when Firefox closes; for a persistent install, package the extension (see below) or load it in a development profile.

## Connect your Instapaper account

The extension uses a **personal access token** instead of OAuth. This is deliberate: Instapaper's OAuth token exchange requires a `client_secret`, which cannot be kept secret inside a browser extension.

1. Create an application at <https://www.instapaper.com/developers/applications/create>. While the application is in **Owner Only** mode it works with the account that registered it.
2. Open the application on the Instapaper Applications page and choose **Generate access token**.
3. Copy the token (shown only once) and paste it into the extension's **Connection** section, then click **Connect**.

The token is stored in `browser.storage.local` and is only sent to `https://www.instapaper.com/api/2`. It does not expire; regenerating or revoking it on Instapaper invalidates it here too.

## How "already saved" works

Instapaper API v2 has **no endpoint to look up a bookmark by URL** and `GET /bookmarks` has no URL or search filter. The extension therefore:

- Builds a local map of `URL → bookmark id` the first time it syncs (paging through `home`, `archive`, and every folder), then refreshes it with `GET /bookmarks?since=…` (including `deleted_ids`).
- Stores an exact key plus a normalized ("fuzzy") key per bookmark. The fuzzy key ignores host case, default port, the `#fragment`, tracking parameters (`utm_*`, `fbclid`, `gclid`, `mc_cid`, `mc_eid`, `igshid`, `si`), and query-parameter order.
- Shows the matched bookmark's title and a warning whenever a match came from the fuzzy key.
- Keeps the index consistent after saves (both the raw URL and the canonical URL returned by Instapaper are indexed), archives, restores, and deletes.

`POST /bookmarks` upserts, so a stale index can cause an extra click at worst — never a duplicate bookmark. If a bookmark was deleted elsewhere, it disappears from the index on the next sync.

## URL rules

- `contains`: case-insensitive substring match against the full page URL. Example pattern: `news.ycombinator.com`.
- `regex`: JavaScript regular expression compiled with the `i` flag. Example pattern: `^https://example\.com/blog/\d+`.
- Patterns are capped at 200 characters, the tested URL is truncated to 2048 characters, and patterns with nested quantifiers (such as `(a+)+`) are rejected to avoid catastrophic backtracking. Invalid rules are skipped and reported inline.
- Rules are evaluated in order; every matching rule adds its tags, and the first spelling of a tag wins.

## Sync

- First sync: full scan of `home`, `archive`, and each folder (500 per page).
- Later syncs: incremental `since` sync using deletions too.
- Triggers: a 30-minute `alarms` timer, "Sync now" in options, and opening the popup when the index is older than 30 minutes.
- Rate limit (HTTP 429): the sync stops, the last-sync timestamp is left unchanged, and a message is shown.

## Limitations

- Firefox only: uses the MV3 event page (`background.scripts`) because Firefox does not support `background.service_worker` yet.
- No Web Workers or build step; plain ES modules.
- A match cannot be re-verified against Instapaper before deleting (the API has no per-bookmark GET and no URL lookup). The UI mitigates this by showing the matched title, warning on fuzzy matches, and defaulting to Archive.
- Saving from one browser/device only updates the local index; other devices' changes arrive with the next sync.
- Intended for the account that owns the Instapaper application (Owner Only / personal token).
- No reading view, highlights, full library browser, or OAuth flow.

## Tests

Zero dependencies; uses Node's built-in test runner. `package.json` exists only to mark `.js` files as ES modules for Node.

```sh
node --test
# or
npm test
```

## Project layout

```
manifest.json
icons/icon.svg
src/
  background/index.js     message router (background event page entry point)
  background/sync.js      full index build + incremental since sync
  background/onboarding.js install hook + sync alarm
  lib/api.js              InstapaperClient (fetch injectable)
  lib/errors.js           InstapaperError + user-facing messages
  lib/index-store.js      URL → bookmark index (pure)
  lib/rules.js            rule validation/matching (pure)
  lib/storage.js          storage.local wrapper
  lib/url.js              exact/fuzzy URL keys (pure)
  popup/                  toolbar popup
  options/                settings, rules editor, sync controls
tests/                    node --test suites
.kilo/plans/              implementation plan
```

## Packaging

Zip the extension files (`manifest.json`, `icons/`, `src/`) or run Mozilla's `web-ext`:

```sh
npx web-ext build
```
