import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initMicroMotion,
  refreshMicroMotion,
  triggerCopyMorph,
  triggerInputShake
} from '../public/js/core/microMotion.js';

function createClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    contains: (name) => set.has(name),
    toggle: (name, force) => {
      if (force === undefined) {
        if (set.has(name)) set.delete(name);
        else set.add(name);
        return set.has(name);
      }
      if (force) set.add(name);
      else set.delete(name);
      return force;
    }
  };
}

test('microMotion exports are safe in Node without DOM', () => {
  assert.doesNotThrow(() => initMicroMotion());
  assert.doesNotThrow(() => refreshMicroMotion());
  assert.doesNotThrow(() => triggerCopyMorph(null, 'Salin'));
  assert.doesNotThrow(() => triggerInputShake(null));
});

test('triggerCopyMorph marks button .is-copied and restores original text after duration', async () => {
  const btn = {
    textContent: 'Salin Kode',
    dataset: {},
    classList: createClassList()
  };

  triggerCopyMorph(btn, 'Salin Kode', 400);
  assert.equal(btn.classList.contains('is-copied'), true);
  assert.equal(btn.textContent, 'Tersalin');

  await new Promise((r) => setTimeout(r, 460));
  assert.equal(btn.classList.contains('is-copied'), false);
  assert.equal(btn.textContent, 'Salin Kode');
});

test('triggerInputShake clears safely when reduced motion / Node guard is active', () => {
  const input = {
    classList: createClassList(['am-shake'])
  };
  assert.doesNotThrow(() => triggerInputShake(input));
});
