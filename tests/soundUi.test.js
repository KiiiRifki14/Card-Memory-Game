import test from 'node:test';
import assert from 'node:assert/strict';
import { sound } from '../public/js/core/sound.js';

test('SoundEffects exposes all UI, modal, notification, and lobby SFX methods safely in Node', () => {
  const methods = [
    'playButtonClick',
    'playPrimaryAction',
    'playCancelClick',
    'playTabSwitch',
    'playGameSwitch',
    'playToggle',
    'playDropdownOpen',
    'playSelectChange',
    'playSliderTick',
    'playInputFocus',
    'playCopy',
    'playModalOpen',
    'playModalClose',
    'playDrawerOpen',
    'playDrawerClose',
    'playToastInfo',
    'playSuccess',
    'playError',
    'playPlayerJoin',
    'playPlayerLeave',
    'playReadyToggle',
    'playMatchStart',
    'playTurnNotify',
    'playCountdownTick',
    'playVoiceToggle',
    'playConnect',
    'playDisconnect',
    'initUiSounds',
    'markUiSfxHandled'
  ];

  for (const name of methods) {
    assert.equal(typeof sound[name], 'function', `Expected sound.${name} to be a function`);
    assert.doesNotThrow(() => sound[name](), `Calling sound.${name}() should not throw in Node`);
  }
});

test('markUiSfxHandled suppresses immediate duplicate global UI SFX', () => {
  sound.markUiSfxHandled();
  assert.equal(sound._wasRecentlyHandled(80), true);
});
