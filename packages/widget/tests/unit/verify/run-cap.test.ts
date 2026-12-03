import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import type { CapClient } from '../../../src/cap/client.js';
import type { WidgetConfig } from '../../../src/config/widget.js';
import type { WidgetState } from '../../../src/verify/state.js';
import type { TriggerContext, TriggerStrategy } from '../../../src/triggers/index.js';
import type { WrappedToken } from '../../../src/token.js';
import { TOKEN_LIFETIME_MS, TOKEN_RENEW_MARGIN_MS } from '../../../src/verify/token-renewal.js';

// runCap renews the token it handed out before the server's ten-minute expiry
// (trigger auto) or hands the visitor back an idle widget (other triggers);
// resetCapWidget (widget.reset()) drops the token and re-arms the trigger.
// setupCapSession is stubbed so each run's solve and token are scripted.

type Run = { solve: () => Promise<void>; token: string | null; client: CapClient };
const runs: Run[] = [];
let script: Array<{ token: string | null; fail?: boolean; hold?: Promise<void> }> = [];

vi.mock('../../../src/verify/cap-session.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/verify/cap-session.js')>();
  return {
    ...real,
    setupCapSession: (state: WidgetState) => {
      const step = script.shift() ?? { token: null, fail: true };
      const client: CapClient = {
        solve: async () => {
          if (step.hold) await step.hold;
          if (step.fail) throw new Error('nope');
        },
        releaseGate: vi.fn(),
        abortGate: vi.fn(),
        reset: vi.fn(),
        dispose: vi.fn(),
      };
      runs.push({ solve: client.solve, token: step.token, client });
      state.capClient = client;
      const wrapped: WrappedToken | null = step.token ? { token: step.token, score: null, durationMs: null } : null;
      return {
        client,
        getWrappedToken: () => wrapped,
        awaitSeed: async () => null,
        isCleared: () => false,
      };
    },
  };
});

const { runCap, resetCapWidget } = await import('../../../src/verify/run-cap.js');

const DUE = TOKEN_LIFETIME_MS - TOKEN_RENEW_MARGIN_MS;

function mount(trigger: WidgetConfig['trigger']) {
  const form = document.createElement('form');
  const el = document.createElement('div');
  form.appendChild(el);
  document.body.appendChild(form);
  const presentation = { setState: vi.fn() };
  const triggerStrategy: TriggerStrategy = { activate: vi.fn(), deactivate: vi.fn() };
  const state = {
    config: { sitekey: 'k', trigger } as WidgetConfig,
    connected: true,
    presentation,
    trigger: triggerStrategy,
    capClient: null,
    cancelTokenRenewal: null,
    capRunEpoch: 0,
    lockedToken: null,
  } as unknown as WidgetState<WidgetConfig>;
  state.triggerCtx = { el, presentation, runVerification: async () => {}, capClient: null } as unknown as TriggerContext;
  const events = {
    start: [] as CustomEvent[], pass: [] as CustomEvent[], renew: [] as CustomEvent[],
    expire: [] as CustomEvent[], error: [] as CustomEvent[],
  };
  el.addEventListener('start', (e) => events.start.push(e as CustomEvent));
  el.addEventListener('pass', (e) => events.pass.push(e as CustomEvent));
  el.addEventListener('renew', (e) => events.renew.push(e as CustomEvent));
  el.addEventListener('expire', (e) => events.expire.push(e as CustomEvent));
  el.addEventListener('error', (e) => events.error.push(e as CustomEvent));
  const field = (): string | undefined =>
    form.querySelector<HTMLInputElement>('input[name="caputchin-token"]')?.value;
  return { el, state, presentation, triggerStrategy, events, field };
}

// Let the scripted solve and the awaits behind it settle.
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  runs.length = 0;
  script = [];
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('runCap token renewal', () => {
  it('auto: renews before expiry without leaving verified, keeping the old token until the new one lands', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    script = [{ token: 'first' }, { token: 'second', hold: held }];
    const m = mount('auto');

    await runCap(m.el, m.state, 'https://api.test');
    expect(m.field()).toBe('first');
    expect(m.events.pass).toHaveLength(1);
    expect(m.presentation.setState.mock.calls.map((c) => c[0])).toEqual(['verifying', 'verified']);

    vi.advanceTimersByTime(DUE - 1);
    expect(runs).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(runs).toHaveLength(2);
    // the finished client is disposed when the renewal starts
    expect(runs[0].client.dispose).toHaveBeenCalled();
    // while the renewal solves, the form still posts the old token
    expect(m.field()).toBe('first');

    release();
    await settle();
    expect(m.field()).toBe('second');
    // a renewal is not a new verification for the page: renew, not start + pass
    expect(m.events.pass.map((e) => e.detail.token)).toEqual(['first']);
    expect(m.events.start).toHaveLength(1);
    expect(m.events.renew.map((e) => e.detail)).toEqual([{ token: 'second' }]);
    expect(m.events.expire).toHaveLength(0);
    // never flipped back to verifying or idle
    expect(m.presentation.setState.mock.calls.map((c) => c[0])).toEqual(['verifying', 'verified', 'verified']);

    // and the renewed token is renewed in turn
    script = [{ token: 'third' }];
    vi.advanceTimersByTime(DUE);
    await settle();
    expect(m.field()).toBe('third');
  });

  it.each(['click', 'form-submit', 'manual'] as const)(
    '%s: at expiry empties the token, goes idle, re-arms the trigger and fires expire',
    async (trigger) => {
      script = [{ token: 'first' }];
      const m = mount(trigger);
      await runCap(m.el, m.state, 'https://api.test');
      expect(m.field()).toBe('first');

      vi.advanceTimersByTime(DUE);
      expect(m.field()).toBe('');
      expect(m.state.lockedToken).toBeNull();
      expect(m.presentation.setState).toHaveBeenLastCalledWith('idle');
      expect(m.triggerStrategy.deactivate).toHaveBeenCalledTimes(1);
      expect(m.triggerStrategy.activate).toHaveBeenCalledWith(m.state.triggerCtx);
      expect(m.events.expire).toHaveLength(1);
      expect(runs).toHaveLength(1);
    },
  );

  it('a failed run schedules nothing', async () => {
    script = [{ token: null, fail: true }];
    const m = mount('auto');
    await runCap(m.el, m.state, 'https://api.test');
    expect(m.events.error.some((e) => e.detail.code === 'verification-failed')).toBe(true);
    expect(m.state.cancelTokenRenewal).toBeNull();
    vi.advanceTimersByTime(TOKEN_LIFETIME_MS);
    expect(runs).toHaveLength(1);
  });

  it('auto: a failed renewal starts over once with a fresh verification, then stops', async () => {
    script = [{ token: 'first' }, { token: null, fail: true }];
    const m = mount('auto');
    await runCap(m.el, m.state, 'https://api.test');
    // the re-armed auto trigger runs verification again through the trigger
    (m.triggerStrategy.activate as ReturnType<typeof vi.fn>).mockImplementation(() => {
      script = [{ token: null, fail: true }];
      void runCap(m.el, m.state, 'https://api.test');
    });

    vi.advanceTimersByTime(DUE);
    await settle();
    expect(runs).toHaveLength(3);
    expect(m.field()).toBe('');
    expect(m.presentation.setState).toHaveBeenLastCalledWith('error');
    // the failed renewal itself was silent: no error flash before the reset,
    // only the visible run reports its failure
    const states = m.presentation.setState.mock.calls.map((c) => c[0]);
    expect(states.slice(2)).toEqual(['idle', 'verifying', 'error']);
    expect(m.events.error).toHaveLength(1);
    expect(m.triggerStrategy.activate).toHaveBeenCalledTimes(1);
    expect(m.state.cancelTokenRenewal).toBeNull();
  });

  it('auto: a tab hidden past expiry comes back to an empty field and a visible run, not a silent renewal', async () => {
    script = [{ token: 'first' }];
    const m = mount('auto');
    await runCap(m.el, m.state, 'https://api.test');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    vi.advanceTimersByTime(TOKEN_LIFETIME_MS + 60_000);
    expect(runs).toHaveLength(1);

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(m.field()).toBe('');
    expect(m.state.lockedToken).toBeNull();
    expect(m.presentation.setState).toHaveBeenLastCalledWith('idle');
    expect(m.triggerStrategy.activate).toHaveBeenCalledWith(m.state.triggerCtx);
    expect(m.events.expire).toHaveLength(0);
    expect(m.events.renew).toHaveLength(0);
  });

  it('auto: back visible a few seconds before expiry also takes the visible path', async () => {
    script = [{ token: 'first' }];
    const m = mount('auto');
    await runCap(m.el, m.state, 'https://api.test');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    vi.advanceTimersByTime(TOKEN_LIFETIME_MS - 5_000);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(m.field()).toBe('');
    expect(m.presentation.setState).toHaveBeenLastCalledWith('idle');
    expect(m.events.renew).toHaveLength(0);
  });

  it('a disconnected widget does not renew', async () => {
    script = [{ token: 'first' }];
    const m = mount('auto');
    await runCap(m.el, m.state, 'https://api.test');
    m.state.connected = false;
    vi.advanceTimersByTime(DUE);
    expect(runs).toHaveLength(1);
  });
});

describe('resetCapWidget', () => {
  it('drops the token and renewal, disposes the client, goes idle and re-arms the trigger', async () => {
    script = [{ token: 'first' }];
    const m = mount('auto');
    await runCap(m.el, m.state, 'https://api.test');

    resetCapWidget(m.el, m.state);
    expect(m.field()).toBe('');
    expect(m.state.lockedToken).toBeNull();
    expect(m.state.cancelTokenRenewal).toBeNull();
    expect(runs[0].client.dispose).toHaveBeenCalled();
    expect(m.state.capClient).toBeNull();
    expect(m.presentation.setState).toHaveBeenLastCalledWith('idle');
    expect(m.triggerStrategy.deactivate).toHaveBeenCalledTimes(1);
    expect(m.triggerStrategy.activate).toHaveBeenCalledWith(m.state.triggerCtx);
    // the old token's renewal no longer fires
    vi.advanceTimersByTime(TOKEN_LIFETIME_MS);
    expect(runs).toHaveLength(1);
  });

  it('drops the outcome of a run still in flight', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    script = [{ token: 'stale', hold: held }];
    const m = mount('click');
    const pending = runCap(m.el, m.state, 'https://api.test');

    resetCapWidget(m.el, m.state);
    release();
    await pending;
    expect(m.field()).toBeUndefined();
    expect(m.events.pass).toHaveLength(0);
    expect(m.events.error).toHaveLength(0);
    expect(m.state.cancelTokenRenewal).toBeNull();
  });

  it('gives the next run a fresh widget id, so a disposed solve cannot reach its session', async () => {
    script = [{ token: 'first' }];
    const m = mount('auto');
    m.state.widgetId = 'w-old';
    await runCap(m.el, m.state, 'https://api.test');
    resetCapWidget(m.el, m.state);
    expect(m.state.widgetId).toBeNull();
  });

  it('is a no-op before the widget has mounted', () => {
    const m = mount('auto');
    m.state.trigger = null;
    expect(() => resetCapWidget(m.el, m.state)).not.toThrow();
    expect(m.presentation.setState).not.toHaveBeenCalled();
  });
});
