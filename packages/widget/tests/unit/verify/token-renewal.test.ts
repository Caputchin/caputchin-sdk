import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  TOKEN_CHECK_INTERVAL_MS,
  TOKEN_LIFETIME_MS,
  TOKEN_RENEW_MARGIN_MS,
  scheduleTokenRenewal,
} from '../../../src/verify/token-renewal.js';

// The token dies TOKEN_LIFETIME_MS after /verify/start; the renewal is due one
// margin earlier, by the wall clock, and is re-checked when a throttled or
// frozen background tab comes back.

const DUE = TOKEN_LIFETIME_MS - TOKEN_RENEW_MARGIN_MS;

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  setVisibility('visible');
});
afterEach(() => {
  vi.useRealTimers();
  setVisibility('visible');
});

describe('scheduleTokenRenewal', () => {
  it('matches the server token lifetime of ten minutes, renewing one minute early', () => {
    expect(TOKEN_LIFETIME_MS).toBe(10 * 60 * 1000);
    expect(TOKEN_RENEW_MARGIN_MS).toBe(60 * 1000);
  });

  it('fires once, a margin before the token expires', () => {
    const onDue = vi.fn();
    scheduleTokenRenewal(Date.now(), onDue);
    vi.advanceTimersByTime(DUE - 1);
    expect(onDue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDue).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(DUE);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('counts from the start time, not from the call', () => {
    const onDue = vi.fn();
    scheduleTokenRenewal(Date.now() - 2 * 60 * 1000, onDue);
    vi.advanceTimersByTime(DUE - 2 * 60 * 1000);
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('fires on the first check when already past due', () => {
    const onDue = vi.fn();
    scheduleTokenRenewal(Date.now() - TOKEN_LIFETIME_MS, onDue);
    expect(onDue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TOKEN_CHECK_INTERVAL_MS);
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('a hidden tab waits past due and renews when the visitor comes back', () => {
    const onDue = vi.fn();
    scheduleTokenRenewal(Date.now(), onDue);
    setVisibility('hidden');
    vi.advanceTimersByTime(TOKEN_LIFETIME_MS * 3);
    expect(onDue).not.toHaveBeenCalled();
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it.each(['focus', 'online'])('a %s event past due fires (a laptop waking from sleep)', (type) => {
    const onDue = vi.fn();
    let clock = 1_000;
    scheduleTokenRenewal(clock, onDue, () => clock);
    clock += DUE;
    window.dispatchEvent(new Event(type));
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('cancel stops it', () => {
    const onDue = vi.fn();
    const cancel = scheduleTokenRenewal(Date.now(), onDue);
    cancel();
    vi.advanceTimersByTime(TOKEN_LIFETIME_MS);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onDue).not.toHaveBeenCalled();
  });

  it('a tab coming back visible past due fires even if its checks were held back', () => {
    const onDue = vi.fn();
    let clock = 1_000;
    scheduleTokenRenewal(clock, onDue, () => clock);
    clock += DUE + 5_000;
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onDue).not.toHaveBeenCalled();
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('a page restored from the back/forward cache past due fires', () => {
    const onDue = vi.fn();
    let clock = 1_000;
    scheduleTokenRenewal(clock, onDue, () => clock);
    window.dispatchEvent(new Event('pageshow'));
    expect(onDue).not.toHaveBeenCalled();
    clock += DUE;
    window.dispatchEvent(new Event('pageshow'));
    expect(onDue).toHaveBeenCalledTimes(1);
  });
});
