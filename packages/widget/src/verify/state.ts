import type { WidgetConfig } from '../config/widget.js';
import type { GameConfig } from '../config/game.js';
import type { CapClient } from '../cap/client.js';
import type { IframeHost } from '../iframe/host.js';
import type { Presentation } from '../modes/index.js';
import type { GamePresentation } from '../modes/game.js';
import type { TriggerStrategy, TriggerContext } from '../triggers/index.js';
import type { Layout } from '@caputchin/game-sdk';
import type { SizePair } from '../config/effective-size.js';
import type { ResolvedAxes } from '../bootstrap/types.js';

/** Per-mount mutable state. Generic in the config shape so both element
 *  classes share one definition; cap-only widgets simply leave the iframe
 *  / game fields undefined. Keeps every helper (run-cap, run-manual, the
 *  presentation hooks, methods) free of type juggling. */
export interface WidgetState<C extends WidgetConfig | GameConfig = WidgetConfig | GameConfig> {
  config: C | null;
  widgetId: string | null;
  presentation: Presentation | null;
  capClient: CapClient | null;
  trigger: TriggerStrategy | null;
  triggerCtx: TriggerContext | null;
  lockedToken: string | null;
  connected: boolean;
  /** Aborts the in-flight bootstrap fetch (and its resilient retry loop) when
   *  the element disconnects, so a removed widget stops fetching mid-flight. */
  bootstrapAbort: AbortController | null;
  // ---- cap-widget-only fields (left undefined on the game widget) ----
  /** Cancels the pending token renewal (see token-renewal.ts); null when no
   *  live token is waiting to be renewed. */
  cancelTokenRenewal?: (() => void) | null;
  /** Bumped by every cap-widget verification run, so only the latest run
   *  schedules the renewal of its token. */
  capRunEpoch?: number;
  // ---- game-only fields (left undefined on the cap widget) ----
  gamePresentation?: GamePresentation | null;
  iframeHost?: IframeHost | null;
  gameStartedEmitted?: boolean;
  gameErrored?: boolean;
  firstPassFired?: boolean;
  /** Server-RESOLVED game axes (locale/skin/config) from the bootstrap `game`
   *  block, captured at mount and forwarded into the iframe kickoff. Null when
   *  there's no bootstrap (no sitekey + no keyless game) or it timed out → the
   *  game runs its bundled defaults. */
  gameResolved?: ResolvedAxes | null;
  /** The game's preferred presentation (footprint + layout) from the bootstrap
   *  `game` block (was the deleted manifest message's preferredWidth/Height).
   *  `layout` feeds the shell pick when the embed leaves `layout` unset. */
  gamePreferred?: { width?: number | 'full'; height?: number | 'full'; layout?: Layout } | null;
  /** False only when the bootstrap `game` block says `responsive: false` (a
   *  fixed-aspect game): the presentation then scales the game down whole in a
   *  box narrower than its size. True when the field is absent or no bootstrap ran. */
  gameResponsive?: boolean;
  /** The layout resolved at mount (embed attr, then preferred.layout, then inline).
   *  `completeMount` sets this before activating the trigger that calls
   *  `runGame`, so the iframe sizer + `setLayoutContext` get the TRUE layout
   *  instead of re-deriving it preferred-blind. */
  resolvedLayout?: Layout | null;
  /** The resolved game-box footprint (inline iframe, or overlay dialog +
   *  iframe), already folded with `preferred`. `completeMount` sets this
   *  alongside `resolvedLayout`; `applyIframeSize` renders it directly. */
  gameFootprint?: SizePair | null;
  /** Marketplace bundle url + integrity from the SAME mount-time bootstrap
   *  `game` block, so the game-load path reuses that one round trip instead
   *  of a second `/widget/bootstrap` call.
   *  `gameId` records which id the bootstrap fetched for - the run-time
   *  resolver only reuses it when the resolved id matches (a `games` pool
   *  pick can differ from the mount-time `game`, so that path resolves
   *  fresh). Null when no bootstrap ran (no sitekey) or it timed out. */
  gameBundle?: { gameId: string | null; url: string | null; integrity: string | null } | null;
  /** Server game gate. `requiresGame` is true when the site key is
   *  gated: the server picked the game + signed `gateTicket` at bootstrap. The
   *  ticket is echoed to /verify/start (which sets the session's game from it,
   *  server-authoritative). Both null/false on an ungated key. */
  requiresGame?: boolean;
  gateTicket?: string | null;
}

export function createInitialState<C extends WidgetConfig | GameConfig>(): WidgetState<C> {
  return {
    config: null,
    widgetId: null,
    presentation: null,
    capClient: null,
    trigger: null,
    triggerCtx: null,
    lockedToken: null,
    connected: false,
    bootstrapAbort: null,
    cancelTokenRenewal: null,
    capRunEpoch: 0,
    gamePresentation: null,
    iframeHost: null,
    gameStartedEmitted: false,
    gameErrored: false,
    firstPassFired: false,
    gameResolved: null,
    gamePreferred: null,
    gameResponsive: true,
    gameBundle: null,
    requiresGame: false,
    gateTicket: null,
  };
}
