// Use the visible viewport's bottom edge rather than subtracting keyboard height
// from a fixed bottom inset (whose reference differs between mobile browsers).
export function bindMobileWordInput(stage, input, { win = window, doc = document } = {}) {
  let blurTimer;
  const clear = () => {
    stage.classList.remove('is-keyboard-open');
    stage.style.removeProperty('--sambung-vv-bottom');
  };
  const sync = () => {
    if (stage.hidden || win.innerWidth > 820) {
      clear();
      return;
    }
    const viewport = win.visualViewport;
    const focused = doc.activeElement === input;
    const keyboardOpen = focused || (viewport && viewport.height < win.innerHeight - 110);
    if (!keyboardOpen) {
      clear();
      return;
    }
    const bottom = (viewport?.offsetTop || 0) + (viewport?.height || win.innerHeight);
    stage.style.setProperty('--sambung-vv-bottom', `${Math.round(bottom)}px`);
    stage.classList.add('is-keyboard-open');
  };
  input.addEventListener('focus', () => {
    clearTimeout(blurTimer);
    sync();
  });
  input.addEventListener('blur', () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(sync, 80);
  });
  win.visualViewport?.addEventListener('resize', sync);
  win.visualViewport?.addEventListener('scroll', sync);
  win.addEventListener('resize', sync);
  return { sync, clear };
}
