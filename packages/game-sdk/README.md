# @caputchin/game-sdk

TypeScript helpers and types for authors building games that run inside the Caputchin widget. First-party and third-party games use the same public API; no private contract.

## Install

```sh
npm install @caputchin/game-sdk
```

## Usage

```javascript
import { register } from '@caputchin/game-sdk';

register((container, bridge) => {
  // Render your game UI into container (inside the sandboxed iframe).
  // Call bridge.pass() only when the player passes the round.
  // If the player fails or abandons, do not call bridge.pass; silence is the failure signal.
  // trace is your game's own serialized record of the round (e.g. the inputs).
  bridge.pass({ trace: JSON.stringify(recordedInputs) });

  // Return an optional cleanup function.
  return () => { /* teardown */ };
});
```

`trace` is an opaque string only your game understands. The server replays it with your game's `run(seed, trace)` to decide the verdict, so the game never reports a score. The bridge is push-only: your game calls `bridge.pass()` (success only) or `bridge.error()` (game crashed); the widget drives the rest.

## Full reference

[docs/game-sdk.md](../../docs/game-sdk.md); `register()` signature, Bridge interface, trace and replay.

[Publishing to the marketplace](../../docs/guides/publish-to-marketplace.md); how to list your game.
