import { createCapClient, type CapClient } from '../cap/client.js';
import { awaitSeed, resolveSeedGate, type SessionContext } from '../cap/custom-fetch.js';
import { fireError } from '../errors.js';
import { emitPass, emitRenew } from './events.js';
import { injectTokenIntoEnclosingForm } from './form.js';
import { makeWidgetId } from './id.js';
import { readClearance } from '../clearance-store.js';
import type { WidgetState } from './state.js';
import type { WrappedToken } from '../token.js';
import type { Seed } from '@caputchin/game-sdk';

/**
 * Facade over the cap client lifecycle. Two helpers cover the boilerplate
 * shared by every runner (run-cap, run-manual, run-game):
 *
 *   1. `setupCapSession`; build the per-widget id + session context + cap
 *      client; wire onto state; return a closure to read the wrapped token
 *      once redeem completes.
 *   2. `awaitCapAndEmitPass`; wait for cap.solve; on success inject the
 *      token into the enclosing form, set verified state, lock the token,
 *      and emit the pass event. On failure / aborted gate, fire the
 *      appropriate error and set error state - UNLESS the platform short-
 *      circuited on a stored clearance (no game replayed), in which case it
 *      reaches solved instead (see the cleared branch below).
 *
 * Runners differ on how the gate gets released (immediately vs via iframe
 * postMessage vs via customer pass() method); that's the "strategy"
 * portion left to each caller. Everything else flows through here.
 */

export interface CapSessionHandle {
  client: CapClient;
  getWrappedToken: () => WrappedToken | null;
  /** Resolves with the per-round seed once /verify/start responds (null on a
   *  start failure / gameless session) - the game-iframe kickoff waits on it. */
  awaitSeed: () => Promise<Seed | null>;
  /** True once /verify/start answered with a reuse short-circuit (a stored
   *  clearance was still valid). Settles alongside awaitSeed - a caller that
   *  needs to skip an iframe mount should await the seed gate first, then
   *  check this. */
  isCleared: () => boolean;
}

/** Build a cap session and wire it onto `state.capClient` (+ triggerCtx if
 *  present). Returns the client + a closure for the wrapped token + the seed.
 *  On a GATED key the server ignores `gameId` and reads `ticket`:
 *  it verifies the signature and sets the session's game from the ticket, so
 *  gameId becomes server-authoritative. `gameId` is still sent (harmless,
 *  server-ignored when gated; the live iframe + start event use it locally). */
export function setupCapSession(
  state: WidgetState,
  apiHost: string,
  sitekey: string,
  gameId: string | null,
  ticket: string | null = null,
): CapSessionHandle {
  let wrappedToken: WrappedToken | null = null;
  let cleared = false;
  const platform: Record<string, unknown> = { sitekey, gameId };
  if (ticket) platform.ticket = ticket;
  // Reuse: forward a stored clearance (if any) so /verify/start can grant an
  // instant short-circuit. Omitted entirely when nothing is stored - the
  // server treats that identically to reuse being off.
  const clearance = readClearance();
  if (clearance) platform.clearance = clearance;
  const sessionCtx: SessionContext = {
    platform,
    onWrappedToken: (token: WrappedToken) => { wrappedToken = token; },
    onCleared: () => { cleared = true; },
  };

  // Per-widget id encoded into the Cap library's apiEndpoint path so the
  // custom-fetch router can attach session context without any shared
  // mutable state. 50 widgets solve in parallel; no queue, no race.
  if (!state.widgetId) state.widgetId = makeWidgetId();
  const client = createCapClient(state.widgetId, apiHost, sessionCtx);
  state.capClient = client;
  if (state.triggerCtx) state.triggerCtx.capClient = client;

  const widgetId = state.widgetId;
  return {
    client,
    getWrappedToken: () => wrappedToken,
    awaitSeed: () => awaitSeed(widgetId),
    isCleared: () => cleared,
  };
}

/** The tail shared by every solved path (a genuine cap.js redeem, or a
 *  reuse short-circuit): inject the token into the enclosing form, flip the
 *  presentation to verified, lock the token on state, and emit `pass`. */
function reachSolved(
  el: HTMLElement,
  state: WidgetState,
  presentation: { setState: (s: 'verifying' | 'verified' | 'error' | 'idle') => void } | null,
  wrappedToken: WrappedToken,
  renewal = false,
): void {
  const { token, score, durationMs } = wrappedToken;
  injectTokenIntoEnclosingForm(el, token);
  presentation?.setState('verified');
  state.lockedToken = token;
  if (renewal) emitRenew(el, { token });
  else emitPass(el, { token, score, durationMs });
}

/** Await cap.solve and complete the verification: inject token into form,
 *  setState verified, lock token, emit pass event. Handles the standard
 *  failure paths (solve threw, no wrapped token, game-errored guard).
 *
 *  `presentation` is whichever Presentation the runner has live (cap's
 *  invisible/simple, or the game's GamePresentation). The pass event
 *  carries the same shape regardless. `isCurrent` lets a runner that can be
 *  restarted mid-solve drop the outcome of a run it replaced. `renewal` (a
 *  background token renewal) emits `renew` instead of `pass` and leaves a
 *  failure silent for the caller to handle. */
export async function awaitCapAndEmitPass(
  el: HTMLElement,
  state: WidgetState,
  client: CapClient,
  getWrappedToken: () => WrappedToken | null,
  presentation: { setState: (s: 'verifying' | 'verified' | 'error' | 'idle') => void } | null,
  isCleared: () => boolean,
  isCurrent: () => boolean = () => true,
  renewal = false,
): Promise<void> {
  try {
    await client.solve();
  } catch (err) {
    // Solve may have thrown before (or without) firing /verify/start, so the
    // seed gate was never settled by the challenge branch. Settle it null now
    // so a game-iframe kickoff awaiting the seed unblocks immediately instead
    // of waiting out the timeout backstop (verification is already dead; the
    // error fires below). No-op for the cap-only / manual paths (no kickoff
    // awaits the seed).
    if (state.widgetId) resolveSeedGate(state.widgetId);
    // Disposed widget: the host element was removed from DOM (React effect
    // cleanup) while cap.solve was still in flight, so the rejection lands on
    // a widget the user can no longer see. Surfacing verification-failed here
    // would still reach any addEventListener bound directly to the (now
    // detached) element, leaking the noisy event into the parent UI's log.
    // Drop silently. Same for a run a newer one replaced (widget.reset()
    // disposed its client mid-solve): the newer run owns the visuals.
    if (!state.connected || !isCurrent()) return;

    // Reuse short-circuit: /verify/start already handed back a wrapped token
    // off a stored clearance, then fed cap.js a synthetic response so this
    // solve() was always going to fail fast (there was never a real
    // challenge to run). Reach solved instead of treating that as an error.
    if (isCleared()) {
      const wrappedToken = getWrappedToken();
      if (wrappedToken) {
        reachSolved(el, state, presentation, wrappedToken, renewal);
        return;
      }
      // Cleared but no token arrived - custom-fetch always pairs the two, so
      // this shouldn't happen. Fall through to the normal error path below.
    }

    if (renewal) return;
    if (!state.gameErrored) {
      fireError(el, 'verification-failed', String(err), 'cap-solve-failed');
    }
    presentation?.setState('error');
    return;
  }

  // Same disposed-widget guard for the success path: a stale cap.solve from
  // the disposed widget that managed to resolve cleanly shouldn't emit the
  // pass event on a detached element, nor one from a replaced run.
  if (!state.connected || !isCurrent()) return;

  if (state.gameErrored) {
    presentation?.setState('error');
    return;
  }

  const wrappedToken = getWrappedToken();
  if (!wrappedToken) {
    if (renewal) return;
    fireError(el, 'verification-failed', 'No wrapped token received from platform', 'cap-redeem-failed');
    presentation?.setState('error');
    return;
  }

  reachSolved(el, state, presentation, wrappedToken, renewal);
}
