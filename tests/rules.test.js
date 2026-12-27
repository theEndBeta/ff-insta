import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasNestedQuantifier,
  matchRules,
  parseTagInput,
  validateRule,
  MAX_URL_LENGTH,
} from '../src/lib/rules.js';

test('contains matches case-insensitively against the full URL', () => {
  const rules = [
    { id: '1', type: 'contains', pattern: 'News.YCombinator.com', tags: ['Tech'], enabled: true },
  ];
  const result = matchRules(rules, 'https://news.ycombinator.com/item?id=1');
  assert.deepEqual(result.tags, ['Tech']);
  assert.deepEqual(result.matched, ['1']);
});

test('regex matches case-insensitively', () => {
  const rules = [
    { id: 'r', type: 'regex', pattern: '^https://example\\.com/blog/\\d+', tags: ['Blog'], enabled: true },
  ];
  const result = matchRules(rules, 'HTTPS://EXAMPLE.COM/blog/42');
  assert.deepEqual(result.tags, ['Blog']);
});

test('invalid regex rules are skipped and reported', () => {
  const rules = [
    { id: 'bad', type: 'regex', pattern: '([a-z', tags: ['Broken'], enabled: true },
    { id: 'good', type: 'contains', pattern: 'example.com', tags: ['Good'], enabled: true },
  ];
  const result = matchRules(rules, 'https://example.com/x');
  assert.deepEqual(result.tags, ['Good']);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].ruleId, 'bad');
});

test('nested quantifiers are detected', () => {
  assert.equal(hasNestedQuantifier('(a+)+'), true);
  assert.equal(hasNestedQuantifier('(.*)*'), true);
  assert.equal(hasNestedQuantifier('(a+){2}'), true);
  assert.equal(hasNestedQuantifier('(a+)?'), false);
  assert.equal(hasNestedQuantifier('(https?://)?example'), false);
  assert.equal(hasNestedQuantifier('^https://example\\.com/'), false);
});

test('validateRule rejects nested quantifiers and other invalid rules', () => {
  assert.equal(validateRule({ type: 'regex', pattern: '(a+)+$', tags: ['x'] }).ok, false);
  assert.equal(validateRule({ type: 'regex', pattern: '([a-z', tags: ['x'] }).ok, false);
  assert.equal(validateRule({ type: 'contains', pattern: '', tags: ['x'] }).ok, false);
  assert.equal(validateRule({ type: 'contains', pattern: 'a'.repeat(201), tags: ['x'] }).ok, false);
  assert.equal(validateRule({ type: 'contains', pattern: 'a', tags: [] }).ok, false);
  assert.equal(validateRule({ type: 'contains', pattern: 'a', tags: ['x'] }).ok, true);
  assert.equal(validateRule({ type: 'regex', pattern: '^https://example\\.com/', tags: ['x'] }).ok, true);
});

test('matching rules merge tags with first spelling winning', () => {
  const rules = [
    { id: 'a', type: 'contains', pattern: 'example', tags: ['Tech', 'Reading'], enabled: true },
    { id: 'b', type: 'contains', pattern: 'blog', tags: ['reading', 'Blog'], enabled: true },
  ];
  const result = matchRules(rules, 'https://example.com/blog');
  assert.deepEqual(result.tags, ['Tech', 'Reading', 'Blog']);
  assert.deepEqual(result.matched, ['a', 'b']);
  assert.deepEqual(result.errors, []);
});

test('disabled rules are ignored', () => {
  const rules = [
    { id: 'd', type: 'contains', pattern: 'example', tags: ['Off'], enabled: false },
  ];
  const result = matchRules(rules, 'https://example.com/');
  assert.deepEqual(result.tags, []);
  assert.deepEqual(result.matched, []);
});

test('rules are tested against the URL truncated to MAX_URL_LENGTH', () => {
  const longUrl = `https://example.com/${'a'.repeat(3000)}xyz`;
  assert.ok(longUrl.length > MAX_URL_LENGTH);
  const rules = [{ id: 'tail', type: 'contains', pattern: 'xyz', tags: ['Tail'], enabled: true }];
  assert.deepEqual(matchRules(rules, longUrl).tags, []);
  const shortRules = [{ id: 'head', type: 'contains', pattern: 'https://example.com/', tags: ['Head'], enabled: true }];
  assert.deepEqual(matchRules(shortRules, longUrl).tags, ['Head']);
});

test('parseTagInput trims, splits, and dedupes case-insensitively', () => {
  assert.deepEqual(parseTagInput(' Tech, reading ,tech,, Blog '), ['Tech', 'reading', 'Blog']);
  assert.deepEqual(parseTagInput(['A', 'a', 'b']), ['A', 'b']);
  assert.deepEqual(parseTagInput(''), []);
});
