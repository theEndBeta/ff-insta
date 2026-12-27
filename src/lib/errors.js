export class InstapaperError extends Error {
  constructor(message, { status = 0, code = null, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'InstapaperError';
    this.status = status;
    this.code = code;
  }
}

export function describeError(err) {
  if (!(err instanceof InstapaperError)) {
    return (err && err.message) || 'Something went wrong.';
  }
  switch (err.status) {
    case 0:
      if (err.code === 'timeout') return 'Instapaper did not respond in time. Try again.';
      if (err.code === 'redirect') return err.message;
      return "Couldn't reach Instapaper. Check your connection and that this extension is allowed to contact www.instapaper.com.";
    case 400:
      return err.message || 'Instapaper rejected the request.';
    case 401:
      return 'Your Instapaper token is invalid or was revoked. Reconnect in Settings.';
    case 402:
      return err.message || 'An Instapaper quota was exceeded.';
    case 403:
      return 'Instapaper refused this request. The app may not be approved for this account, or it may be suspended.';
    case 404:
      return 'Instapaper could not find that resource.';
    case 429:
      return 'Instapaper rate limit reached. Try again shortly.';
    default:
      if (err.status >= 500) return 'Instapaper had a server error. Try again later.';
      return err.message || 'Instapaper request failed.';
  }
}
