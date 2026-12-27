export const MAX_PATTERN_LENGTH = 200;
export const MAX_URL_LENGTH = 2048;

export function parseTagInput(value) {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(',');
  const seen = new Set();
  const tags = [];
  for (const part of parts) {
    if (typeof part !== 'string') continue;
    const tag = part.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

export function hasNestedQuantifier(pattern) {
  const stack = [];
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '[') {
      i += 1;
      while (i < pattern.length && pattern[i] !== ']') {
        if (pattern[i] === '\\') i += 1;
        i += 1;
      }
      continue;
    }
    if (ch === '(') {
      stack.push({ innerQuant: false });
      continue;
    }
    if (ch === ')') {
      const group = stack.pop();
      const next = pattern[i + 1];
      const outerQuant = next === '+' || next === '*' || next === '{';
      if (group && group.innerQuant && outerQuant) return true;
      if (outerQuant && stack.length) stack[stack.length - 1].innerQuant = true;
      continue;
    }
    if (ch === '+' || ch === '*' || ch === '{') {
      if (stack.length) stack[stack.length - 1].innerQuant = true;
    }
  }
  return false;
}

export function validateRule(rule) {
  if (!rule || typeof rule !== 'object') return { ok: false, message: 'Invalid rule.' };
  if (rule.type !== 'contains' && rule.type !== 'regex') {
    return { ok: false, message: 'Type must be contains or regex.' };
  }
  const pattern = typeof rule.pattern === 'string' ? rule.pattern : '';
  if (!pattern.trim()) return { ok: false, message: 'Pattern is required.' };
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return { ok: false, message: `Pattern must be ${MAX_PATTERN_LENGTH} characters or fewer.` };
  }
  const tags = parseTagInput(Array.isArray(rule.tags) ? rule.tags : String(rule.tags ?? ''));
  if (tags.length === 0) return { ok: false, message: 'Add at least one tag.' };
  if (rule.type === 'regex') {
    if (hasNestedQuantifier(pattern)) {
      return {
        ok: false,
        message: 'Nested quantifiers (like (a+)+) can freeze the browser. Simplify the pattern.',
      };
    }
    try {
      new RegExp(pattern, 'i');
    } catch (err) {
      return { ok: false, message: `Invalid regular expression: ${err.message}` };
    }
  }
  return { ok: true, message: '' };
}

export function matchRules(rules, url) {
  const result = { tags: [], matched: [], errors: [] };
  if (!Array.isArray(rules)) return result;
  const testUrl = String(url ?? '').slice(0, MAX_URL_LENGTH);
  const seen = new Set();
  rules.forEach((rule, index) => {
    if (!rule || rule.enabled === false) return;
    const ruleId = typeof rule.id === 'string' ? rule.id : String(index);
    const validation = validateRule(rule);
    if (!validation.ok) {
      result.errors.push({ ruleId, message: validation.message });
      return;
    }
    const pattern = rule.pattern;
    let matched = false;
    if (rule.type === 'contains') {
      matched = testUrl.toLowerCase().includes(pattern.toLowerCase());
    } else {
      try {
        matched = new RegExp(pattern, 'i').test(testUrl);
      } catch {
        matched = false;
      }
    }
    if (!matched) return;
    result.matched.push(ruleId);
    for (const tag of parseTagInput(Array.isArray(rule.tags) ? rule.tags : String(rule.tags ?? ''))) {
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.tags.push(tag);
    }
  });
  return result;
}
