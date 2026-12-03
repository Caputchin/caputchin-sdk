import { setupCapSession, awaitCapAndEmitPass } from './cap-session.js';
import { emitExpire, emitStart } from './events.js';
import { clearTokenFromEnclosingForm } from './form.js';
import { TOKEN_LIFETIME_MS, TOKEN_RENEW_MARGIN_MS, scheduleTokenRenewal } from './token-renewal.js';
import type { WidgetState } from './state.js';
import type { WidgetConfig } from '../config/widget.js';

/**
 * Cap-only verification path for `<caputchin-widget>` (modes invisible | simple).
 * No iframe, no game gating; cap.solve runs end-to-end and the wrapped
 * token is dispatched as the `pass` event.
 *
 * A successful run schedules the token's renewal (see token-renewal.ts):
 * `renewal: true` is that rerun, which keeps the widget showing verified
 * because the form still holds the old, still-valid token until the new one
 * replaces it, and fires `renew` rather than `start` + `pass`.
 */
export async function runCap(
  el: HTMLElement,
  state: WidgetState<WidgetConfig>,
  apiHost: string,
  opts: { renewal?: boolean } = {},
): Promise<void> {
  if (!state.config) return;
  const epoch = (state.capRunEpoch ?? 0) + 1;
  state.capRunEpoch = epoch;
  stopTokenRenewal(state);
  // A rerun replaces the finished client: dispose it so its cap-widget element
  // and window listeners don't pile up under <html>.
  disposeCapClient(state);
  if (!opts.renewal) state.presentation?.setState('verifying');
  // Taken before /verify/start, so the local due time is never later than the
  // server's expiry.
  const startedAtMs = Date.now();
  // Cap-only widget (no game) → gameId null → server verifies on cap-PoW alone.
  const { client, getWrappedToken, isCleared } = setupCapSession(state, apiHost, state.config.sitekey, null);
  // No game/trace to wait for; release the gate immediately so Cap's redeem
  // can proceed end-to-end.
  client.releaseGate({});
  // A renewal is not a new verification for the host page: no `start`, and
  // `renew` instead of `pass` (see awaitCapAndEmitPass).
  if (!opts.renewal) emitStart(el, null);
  const isCurrent = (): boolean => state.capRunEpoch === epoch;
  await awaitCapAndEmitPass(
    el, state, client, getWrappedToken, state.presentation, isCleared, isCurrent, opts.renewal === true,
  );

  if (!isCurrent() || !state.connected) return;
  const wrapped = getWrappedToken();
  if (!wrapped || state.lockedToken !== wrapped.token) {
    // A failed renewal (silent, see awaitCapAndEmitPass; say, a laptop waking
    // before its network is back) would leave the old token to die in the form.
    // Start over once, visibly: the fresh run is not a renewal, so a second
    // failure reports the error and ends there.
    if (opts.renewal) resetCapWidget(el, state);
    return;
  }
  state.cancelTokenRenewal = scheduleTokenRenewal(startedAtMs, () => onTokenDue(el, state, apiHost, startedAtMs));
}

/** The token is about to expire: an `auto` widget renews it silently while
 *  it still has headroom; any other trigger, or an `auto` widget whose token
 *  already died (a tab hidden past its expiry), goes back to idle with an
 *  empty token input, so the form never posts a dead token as verified. */
function onTokenDue(
  el: HTMLElement,
  state: WidgetState<WidgetConfig>,
  apiHost: string,
  startedAtMs: number,
): void {
  state.cancelTokenRenewal = null;
  if (!state.connected || !state.config) return;
  // Alive with headroom: the old token must outlast the renewal's own solve,
  // since the form keeps posting it until the new one lands.
  const alive = Date.now() < startedAtMs + TOKEN_LIFETIME_MS - TOKEN_RENEW_MARGIN_MS / 2;
  if (state.config.trigger === 'auto' && alive) {
    void runCap(el, state, apiHost, { renewal: true });
    return;
  }
  resetCapWidget(el, state);
  // An `auto` widget verifies again at once (start + pass); `expire` is for
  // the triggers that wait for the visitor.
  if (state.config?.trigger !== 'auto') emitExpire(el);
}

/**
 * `widget.reset()`: drop the current token (and any run in flight), empty the
 * form's token input, show idle and re-arm the trigger. An `auto` widget
 * verifies again right away; the others wait for their click, submit or
 * `start()`. No-op before the widget has mounted.
 */
export function resetCapWidget(el: HTMLElement, state: WidgetState<WidgetConfig>): void {
  if (!state.config || !state.trigger || !state.triggerCtx) return;
  // Invalidate any run in flight before its client goes away.
  state.capRunEpoch = (state.capRunEpoch ?? 0) + 1;
  stopTokenRenewal(state);
  disposeCapClient(state);
  clearTokenFromEnclosingForm(el);
  state.lockedToken = null;
  state.presentation?.setState('idle');
  state.trigger.deactivate();
  state.trigger.activate(state.triggerCtx);
}

export function stopTokenRenewal(state: WidgetState<WidgetConfig>): void {
  state.cancelTokenRenewal?.();
  state.cancelTokenRenewal = null;
}

function disposeCapClient(state: WidgetState<WidgetConfig>): void {
  if (!state.capClient) return;
  state.capClient.dispose();
  state.capClient = null;
  if (state.triggerCtx) state.triggerCtx.capClient = null;
  // cap.js cannot abort a solve, so a disposed client's fetches may still land
  // later. They are routed by widget id: a fresh id keeps them away from the
  // next run's session (same as remountGame in elements/game.ts).
  state.widgetId = null;
}
