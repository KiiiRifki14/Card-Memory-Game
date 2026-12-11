import test from 'node:test';
import assert from 'node:assert/strict';
import { isPropertyAvailable } from '../public/js/core/propertyAvailability.js';

test('Meja Properti requires enabled Rust transport and usable persistence', () => {
  assert.equal(isPropertyAvailable({ ws: true, property: { enabled: true, storeReady: true } }), true);
  for (const health of [null, {}, { ws: true }, { property: { enabled: true, storeReady: true } },
    { ws: false, property: { enabled: true, storeReady: true } },
    { ws: true, property: { enabled: false, storeReady: true } },
    { ws: true, property: { enabled: true, storeReady: false } },
    { ws: true, property: { enabled: 'true', storeReady: true } }]) {
    assert.equal(isPropertyAvailable(health), false);
  }
});
