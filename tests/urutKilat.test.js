import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, it } from 'node:test';

function setupMockCanvasEnv() {
  const noop = () => {};
  if (!globalThis.window) {
    globalThis.window = {
      devicePixelRatio: 1,
      addEventListener: noop,
      removeEventListener: noop,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: noop,
      matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop })
    };
  }
  if (!globalThis.document) {
    globalThis.document = {
      addEventListener: noop,
      removeEventListener: noop
    };
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
  }
  if (!globalThis.requestAnimationFrame) {
    globalThis.requestAnimationFrame = () => 1;
  }
  if (!globalThis.cancelAnimationFrame) {
    globalThis.cancelAnimationFrame = noop;
  }
  if (!globalThis.localStorage) {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, String(v))
    };
  }

  const mockCtx = new Proxy(
    {
      measureText: () => ({ width: 20 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      roundRect: noop
    },
    {
      get(target, prop) {
        return prop in target ? target[prop] : noop;
      },
      set() {
        return true;
      }
    }
  );

  return {
    parentElement: { getBoundingClientRect: () => ({ width: 800, height: 500 }) },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 500 }),
    getContext: () => mockCtx,
    addEventListener: noop,
    removeEventListener: noop,
    width: 800,
    height: 500,
    style: {}
  };
}

describe('SequenceCanvasGame (Urut Kilat)', () => {
  it('runs solo playback to input, awards score on cleared round, and handles surrender', async () => {
    const mockCanvas = setupMockCanvasEnv();
    const { SequenceCanvasGame } = await import('../public/games/urut-kilat/sequenceGame.js');

    let lastState = null;
    const game = new SequenceCanvasGame(mockCanvas, {
      onStateChange: (s) => {
        lastState = s;
      }
    });

    game.start({
      mode: 'solo',
      tileCount: 4,
      speedMode: 'kilat',
      playerNames: ['Tester']
    });

    assert.equal(lastState.phase, 'showing');
    assert.equal(lastState.tileCount, 4);
    assert.equal(lastState.sequenceLength, 2);

    for (let i = 0; i < 30 && lastState.phase !== 'input'; i += 1) {
      await delay(100);
    }
    assert.equal(lastState.phase, 'input');

    game.handleTilePress(game.sequence[0]);
    game.handleTilePress(game.sequence[1]);
    assert.ok(lastState.players[0].score > 0);
    assert.equal(lastState.roundLevel, 2);

    game.surrender();
    assert.equal(lastState.phase, 'finished');
    assert.equal(lastState.endedBySurrender, true);
    game.destroy();
  });

  it('handles 3-player local elimination on surrender and advances active turn', async () => {
    const mockCanvas = setupMockCanvasEnv();
    const { SequenceCanvasGame } = await import('../public/games/urut-kilat/sequenceGame.js');

    let lastState = null;
    const game = new SequenceCanvasGame(mockCanvas, {
      onStateChange: (s) => {
        lastState = s;
      }
    });

    game.start({
      mode: 'multi',
      tileCount: 6,
      speedMode: 'kilat',
      playerCount: 3,
      playerNames: ['Rifki', 'Budi', 'Citra']
    });

    assert.equal(lastState.players.length, 3);
    assert.equal(lastState.players[0].lives, 2);

    game.surrender();
    assert.notEqual(lastState.phase, 'finished');
    assert.equal(lastState.players[0].surrendered, true);
    assert.equal(lastState.currentTurn, 1);

    game.destroy();
  });
});
