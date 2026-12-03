/**
 * Token lifetime for `<caputchin-widget>`.
 *
 * A wrapped token is single-use and the server refuses it with
 * `timeout-or-duplicate` once its game nonce expires, ten minutes after
 * /verify/start (GAME_NONCE_TTL_MS in caputchin-platform core). An `auto`
 * widget verifies on page load, so a visitor who takes longer than that to
 * fill the form would post a dead token. The widget therefore renews the
 * token before it dies (trigger `auto`) or hands the visitor back an idle
 * widget (every other trigger).
 */

/** How long a token stays valid, counted from the moment verification starts. */
export const TOKEN_LIFETIME_MS = 10 * 60 * 1000;

/** Renew this long before the token dies, so the form keeps a live token
 *  while the renewal runs. */
export const TOKEN_RENEW_MARGIN_MS = 60 * 1000;

/** How often the due time is compared with the wall clock. */
export const TOKEN_CHECK_INTERVAL_MS = 15 * 1000;

/**
 * Call `onDue` once, `TOKEN_LIFETIME_MS - TOKEN_RENEW_MARGIN_MS` after
 * `startedAtMs` (wall clock), and only while the page is visible: a forgotten
 * background tab does not renew forever, it renews as soon as the visitor
 * comes back. The due time is compared with `Date.now()` on a short interval
 * and on every return (visible again, back/forward cache, focus, online),
 * because a single long timer stalls in throttled tabs and while a laptop
 * sleeps. Returns a cancel function.
 */
export function scheduleTokenRenewal(
  startedAtMs: number,
  onDue: () => void,
  now: () => number = Date.now,
): () => void {
  const dueAtMs = startedAtMs + TOKEN_LIFETIME_MS - TOKEN_RENEW_MARGIN_MS;
  let done = false;

  const checkDue = (): void => {
    if (done || document.visibilityState === 'hidden') return;
    if (now() < dueAtMs) return;
    cancel();
    onDue();
  };
  const timer = setInterval(checkDue, TOKEN_CHECK_INTERVAL_MS);
  document.addEventListener('visibilitychange', checkDue);
  window.addEventListener('pageshow', checkDue);
  window.addEventListener('focus', checkDue);
  window.addEventListener('online', checkDue);

  function cancel(): void {
    done = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', checkDue);
    window.removeEventListener('pageshow', checkDue);
    window.removeEventListener('focus', checkDue);
    window.removeEventListener('online', checkDue);
  }

  return cancel;
}
