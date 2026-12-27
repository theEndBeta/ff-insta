import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDeletedIds,
  countEntries,
  createEmptyIndex,
  lookup,
  rebuildFromList,
  removeEntryById,
  setArchived,
  upsertEntry,
} from '../src/lib/index-store.js';

test('upsertEntry then lookup by the exact URL returns exact confidence', () => {
  const index = createEmptyIndex();
  upsertEntry(index, { id: 1, url: 'https://example.com/a', title: 'A', archived: false });
  const match = lookup(index, 'https://example.com/a');
  assert.deepEqual(match, { id: 1, title: 'A', archived: false, confidence: 'exact' });
});

test('lookup falls back to fuzzy matching and reports fuzzy confidence', () => {
  const index = createEmptyIndex();
  upsertEntry(index, { id: 2, url: 'https://example.com/a?id=5', title: 'A', archived: true });
  const match = lookup(index, 'https://example.com/a?id=5&utm_source=news#top');
  assert.deepEqual(match, { id: 2, title: 'A', archived: true, confidence: 'fuzzy' });
});

test('upsertEntry stores the raw saved URL as exact as well as the canonical URL', () => {
  const index = createEmptyIndex();
  upsertEntry(
    index,
    { id: 3, url: 'https://example.com/canonical', title: 'C', archived: false },
    'https://example.com/raw?utm_source=x'
  );
  assert.equal(lookup(index, 'https://example.com/raw?utm_source=x').confidence, 'exact');
  assert.equal(lookup(index, 'https://example.com/raw?utm_source=x').id, 3);
  assert.equal(lookup(index, 'https://example.com/canonical').confidence, 'exact');
  assert.equal(lookup(index, 'https://example.com/canonical').id, 3);
});

test('upserting an existing id removes stale keys for the old URL', () => {
  const index = createEmptyIndex();
  upsertEntry(index, { id: 4, url: 'https://example.com/old', title: 'Old', archived: false });
  upsertEntry(index, { id: 4, url: 'https://example.com/new', title: 'New', archived: false });
  assert.equal(lookup(index, 'https://example.com/old'), null);
  assert.equal(lookup(index, 'https://example.com/new').title, 'New');
  assert.equal(countEntries(index), 1);
});

test('removeEntryById removes every key that points at the id', () => {
  const index = createEmptyIndex();
  upsertEntry(index, { id: 5, url: 'https://example.com/a', title: 'A', archived: false });
  upsertEntry(
    index,
    { id: 5, url: 'https://example.com/canonical', title: 'A', archived: false },
    'https://example.com/raw'
  );
  removeEntryById(index, 5);
  assert.equal(lookup(index, 'https://example.com/a'), null);
  assert.equal(lookup(index, 'https://example.com/canonical'), null);
  assert.equal(lookup(index, 'https://example.com/raw'), null);
  assert.equal(countEntries(index), 0);
});

test('applyDeletedIds removes deleted bookmarks and leaves the rest', () => {
  const index = createEmptyIndex();
  upsertEntry(index, { id: 6, url: 'https://example.com/6', title: 'Six', archived: false });
  upsertEntry(index, { id: 7, url: 'https://example.com/7', title: 'Seven', archived: false });
  applyDeletedIds(index, [6]);
  assert.equal(lookup(index, 'https://example.com/6'), null);
  assert.equal(lookup(index, 'https://example.com/7').id, 7);
  assert.equal(countEntries(index), 1);
});

test('setArchived updates every key for the bookmark', () => {
  const index = createEmptyIndex();
  upsertEntry(
    index,
    { id: 8, url: 'https://example.com/canonical', title: 'Eight', archived: false },
    'https://example.com/raw'
  );
  setArchived(index, 8, true);
  assert.equal(lookup(index, 'https://example.com/canonical').archived, true);
  assert.equal(lookup(index, 'https://example.com/raw').archived, true);
  setArchived(index, 8, false);
  assert.equal(lookup(index, 'https://example.com/canonical').archived, false);
});

test('countEntries counts unique bookmark ids, not keys', () => {
  const index = createEmptyIndex();
  upsertEntry(index, { id: 9, url: 'https://example.com/a', title: 'A', archived: false });
  upsertEntry(index, { id: 9, url: 'https://example.com/a', title: 'A', archived: false });
  upsertEntry(index, { id: 10, url: 'https://example.com/b', title: 'B', archived: false });
  assert.equal(countEntries(index), 2);
  assert.ok(Object.keys(index.entries).length > 2);
});

test('rebuildFromList resets previous entries', () => {
  const index = createEmptyIndex();
  upsertEntry(index, { id: 11, url: 'https://example.com/old', title: 'Old', archived: false });
  rebuildFromList(index, [
    { id: 12, url: 'https://example.com/12', title: 'Twelve', archived: false },
    { id: 13, url: null, title: 'No URL', archived: false },
  ]);
  assert.equal(lookup(index, 'https://example.com/old'), null);
  assert.equal(lookup(index, 'https://example.com/12').id, 12);
  assert.equal(countEntries(index), 1);
});
