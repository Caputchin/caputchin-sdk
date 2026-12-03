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

/**
 * Call `onDue` once, `TOKEN_LIFETIME_MS - TOKEN_RENEW_MARGIN_MS` after
 * `startedAtMs` (wall clock). Background tabs throttle or freeze timers, so
 * the due time is also checked whenever the page becomes visible again or is
 * restored from the back/forward cache. Returns a cancel function.
 */
export function scheduleTokenRenewal(
  startedAtMs: number,
  onDue: () => void,
  now: () => number = Date.now,
): () => void {
  const dueAtMs = startedAtMs + TOKEN_LIFETIME_MS - TOKEN_RENEW_MARGIN_MS;
  let done = false;

  const fire = (): void => {
    if (done) return;
    cancel();
    onDue();
  };
  const checkDue = (): void => {
    if (document.visibilityState === 'hidden') return;
    if (now() >= dueAtMs) fire();
  };
  const timer = setTimeout(fire, Math.max(0, dueAtMs - now()));
  document.addEventListener('visibilitychange', checkDue);
  window.addEventListener('pageshow', checkDue);

  function cancel(): void {
    done = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', checkDue);
    window.removeEventListener('pageshow', checkDue);
  }

  return cancel;
}
