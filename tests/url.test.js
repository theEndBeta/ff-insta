import test from 'node:test';
import assert from 'node:assert/strict';
import { exactKey, fuzzyKey } from '../src/lib/url.js';

test('exactKey preserves the URL and is namespaced', () => {
  const url = 'https://Example.com/Path?utm_source=x#frag';
  assert.equal(exactKey(url), `e:${url}`);
  assert.notEqual(exactKey(url), fuzzyKey(url));
});

test('fuzzyKey ignores host case, default port, fragment, tracking params, and query order', () => {
  assert.equal(
    fuzzyKey('HTTPS://Example.COM:443/article?utm_source=news&b=2&a=1#comments'),
    fuzzyKey('https://example.com/article?a=1&b=2')
  );
});

test('fuzzyKey drops tracking parameters and empty query strings', () => {
  assert.equal(
    fuzzyKey('https://example.com/a?utm_medium=email&utm_source=x&fbclid=abc'),
    fuzzyKey('https://example.com/a')
  );
});

test('fuzzyKey keeps non-tracking query parameters', () => {
  assert.notEqual(
    fuzzyKey('https://example.com/a?id=1'),
    fuzzyKey('https://example.com/a?id=2')
  );
});

test('fuzzyKey falls back for non-URL input', () => {
  assert.equal(fuzzyKey('  Not A URL  '), 'f:not a url');
});
