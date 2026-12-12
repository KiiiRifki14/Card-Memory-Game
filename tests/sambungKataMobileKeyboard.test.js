import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindMobileWordInput } from '../public/games/sambung-kata/mobileKeyboard.js';

function setup({ height = 800, visibleHeight = 420, offsetTop = 0, width = 393 } = {}) {
  const values = new Map();
  const classes = new Set();
  const stage = {
    hidden: false,
    style: { setProperty: (k, v) => values.set(k, v), removeProperty: (k) => values.delete(k) },
    classList: { add: (k) => classes.add(k), remove: (k) => classes.delete(k) }
  };
  const input = new EventTarget();
  const viewport = Object.assign(new EventTarget(), { height: visibleHeight, offsetTop });
  const win = Object.assign(new EventTarget(), { innerWidth: width, innerHeight: height, visualViewport: viewport });
  const doc = { activeElement: input };
  const layout = bindMobileWordInput(stage, input, { win, doc });
  return { stage, input, viewport, win, doc, values, classes, layout };
}

test('answer dock follows the visible keyboard edge, including browser panning', () => {
  const ctx = setup({ offsetTop: 35 });
  ctx.input.dispatchEvent(new Event('focus'));
  assert.equal(ctx.values.get('--sambung-vv-bottom'), '455px');
  assert.ok(ctx.classes.has('is-keyboard-open'));
  ctx.viewport.height = 300;
  ctx.viewport.offsetTop = 60;
  ctx.viewport.dispatchEvent(new Event('resize'));
  assert.equal(ctx.values.get('--sambung-vv-bottom'), '360px');
  ctx.viewport.offsetTop = 80;
  ctx.viewport.dispatchEvent(new Event('scroll'));
  assert.equal(ctx.values.get('--sambung-vv-bottom'), '380px');
});

test('answer remains docked when browser resizes its layout viewport too', () => {
  const ctx = setup({ height: 360, visibleHeight: 360 });
  ctx.layout.sync();
  assert.equal(ctx.values.get('--sambung-vv-bottom'), '360px');
  ctx.win.visualViewport = null;
  ctx.win.innerHeight = 320;
  ctx.win.dispatchEvent(new Event('resize'));
  assert.equal(ctx.values.get('--sambung-vv-bottom'), '320px');
});

test('keyboard animation keeps dock until viewport recovers; desktop and hidden stages clear it', () => {
  const ctx = setup();
  ctx.doc.activeElement = null;
  ctx.layout.sync();
  assert.ok(ctx.classes.has('is-keyboard-open'));
  ctx.viewport.height = 800;
  ctx.viewport.dispatchEvent(new Event('resize'));
  assert.equal(ctx.classes.has('is-keyboard-open'), false);
  assert.equal(ctx.values.size, 0);
  ctx.doc.activeElement = ctx.input;
  ctx.layout.sync();
  ctx.win.innerWidth = 1200;
  ctx.win.dispatchEvent(new Event('resize'));
  assert.equal(ctx.values.size, 0);
  ctx.win.innerWidth = 393;
  ctx.layout.sync();
  ctx.stage.hidden = true;
  ctx.layout.sync();
  assert.equal(ctx.values.size, 0);
});
