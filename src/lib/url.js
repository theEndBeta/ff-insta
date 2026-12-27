const TRACKING_PARAM_NAMES = new Set(['fbclid', 'gclid', 'mc_cid', 'mc_eid', 'igshid', 'si']);

function isTrackingParam(name) {
  const key = name.toLowerCase();
  return TRACKING_PARAM_NAMES.has(key) || key.startsWith('utm_');
}

export function exactKey(url) {
  return `e:${String(url)}`;
}

export function fuzzyKey(rawUrl) {
  const input = String(rawUrl ?? '').trim();
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return `f:${input.toLowerCase()}`;
  }
  parsed.hash = '';
  const pairs = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (!isTrackingParam(key)) pairs.push([key, value]);
  }
  pairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const params = new URLSearchParams();
  for (const [key, value] of pairs) params.append(key, value);
  const query = params.toString();
  const base = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  return `f:${base}${query ? `?${query}` : ''}`;
}
