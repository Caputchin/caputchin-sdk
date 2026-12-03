import type { CaputchinGameShape } from '../types.js';

/** Customer-supplied payload for `<caputchin-game>` manual mode `pass()`.
 *  The customer-hosted game hands its opaque TRACE; the server
 *  replays it for the verdict. (No score - the gate is the server replay.)
 *  Derived from the public method so the published type and runtime agree. */
export type ManualPassPayload = NonNullable<Parameters<CaputchinGameShape['pass']>[0]>;

/** Customer-supplied payload for `<caputchin-game>` manual mode `fail()`. */
export interface ManualFailPayload {
  code?: string;
  message?: string;
}

/** Normalize an optional number coming from a customer-passed object literal.
 *  Anything that isn't a finite number coerces to `null`. */
export function normalizeOptionalNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' ? value : null;
}
