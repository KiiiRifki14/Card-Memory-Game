// Small DOM components shared by setup pages, lobbies and the room directory.
// Native selects remain the source of truth and keep all existing handlers.
const selects = new WeakMap();

export function enhanceSelect(select) {
  if (selects.has(select) || select.multiple || select.size > 1) return;
  const picker = document.createElement('details');
  picker.className = 'ui-select';
  const trigger = document.createElement('summary');
  trigger.className = 'ui-select-trigger';
  const menu = document.createElement('div');
  menu.className = 'ui-select-options';
  menu.setAttribute('role', 'group');
  picker.append(trigger, menu);
  select.after(picker);
  select.hidden = true;
  function sync() {
    trigger.textContent = select.selectedOptions[0]?.textContent || 'Pilih opsi';
    const label = select.getAttribute('aria-label') || select.labels?.[0]?.childNodes[0]?.textContent.trim() || 'Pilih opsi';
    trigger.setAttribute('aria-label', `${label}: ${trigger.textContent}`);
    trigger.setAttribute('aria-disabled', String(select.disabled));
    trigger.tabIndex = select.disabled ? -1 : 0;
    if (select.disabled) picker.open = false;
  }
  function render() {
    menu.replaceChildren(...Array.from(select.options, option => {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = option.textContent;
      button.disabled = option.disabled || Boolean(option.parentElement?.disabled);
      button.hidden = option.hidden;
      button.setAttribute('aria-pressed', String(option.selected));
      button.addEventListener('click', () => {
        select.value = option.value;
        picker.open = false; sync(); trigger.focus();
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      return button;
    }));
  }
  trigger.addEventListener('click', event => { if (select.disabled) event.preventDefault(); });
  picker.addEventListener('toggle', () => {
    if (picker.open) {
      sync();
      if (!menu.children.length) render();
    } else {
      menu.replaceChildren();
    }
  });
  picker.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); picker.open = false; trigger.focus(); }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const previous = [...menu.querySelectorAll('button:not(:disabled):not([hidden])')];
      const index = previous.indexOf(document.activeElement);
      picker.open = true;
      if (!menu.children.length) render();
      const buttons = [...menu.querySelectorAll('button:not(:disabled):not([hidden])')];
      buttons[event.key === 'Home' ? 0 : event.key === 'End' || (index === -1 && event.key === 'ArrowUp') ? buttons.length - 1 :
        (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
    }
  });
  picker.addEventListener('focusout', () => requestAnimationFrame(() => {
    if (!picker.contains(document.activeElement)) picker.open = false;
  }));
  select.addEventListener('change', sync);
  select.addEventListener('invalid', event => {
    event.preventDefault();
    trigger.focus();
    trigger.setAttribute('aria-invalid', 'true');
  });
  select.addEventListener('change', () => trigger.removeAttribute('aria-invalid'));
  const observer = new MutationObserver(() => {
    sync();
    if (picker.open) render();
  });
  observer.observe(select, { childList: true, subtree: true, attributes: true });
  selects.set(select, sync); sync();
}

export function applySharedUi(root = document) {
  root.querySelectorAll('.desk-subbar').forEach(header => {
    header.classList.add('ui-page-nav');
    header.querySelectorAll('button').forEach(button => button.classList.add('ui-back-button'));
  });
  root.querySelectorAll('.game-lobby-header').forEach(header => header.classList.add('ui-page-header'));
  root.querySelectorAll('.config-block').forEach(block => block.classList.add('ui-setting'));
  root.querySelectorAll('select').forEach(select => {
    if (select.hidden || select.closest('.tournament-shell, .trn-select, .feedback-dropdown, #trn-problem-modal')) return;
    enhanceSelect(select);
  });
}

export function refreshSharedSelects(root = document) {
  root.querySelectorAll('select').forEach(select => selects.get(select)?.());
}

export function initializeSharedUi(root = document.body) {
  applySharedUi(root);
  // Only inspect newly inserted UI. Canvas frames and text updates do not
  // trigger a full page traversal.
  const observer = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType !== 1) continue;
      applySharedUi(node.parentElement || root);
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}
