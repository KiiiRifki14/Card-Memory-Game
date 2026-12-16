import { renderAllRuleVisuals } from './ruleCardsRenderer.js';
import { sound } from './sound.js?v=45';

renderAllRuleVisuals(document);
sound.initUiSounds();


const byId = (id) => document.getElementById(id);
const go = (url) => { window.location.href = url; };
byId('brand-home-btn')?.addEventListener('click', () => go('/'));
for (const id of ['nav-quick-memory-btn', 'mobile-nav-hub-btn']) {
  byId(id)?.addEventListener('click', () => go('/?view=hub'));
}
for (const id of ['nav-tournament-btn', 'mobile-nav-tournament-btn']) {
  byId(id)?.addEventListener('click', () => go('/?view=tournament'));
}
for (const id of ['nav-servers-btn', 'mobile-nav-servers-btn']) {
  byId(id)?.addEventListener('click', () => go('/?view=servers'));
}
const drawer = byId('mobile-nav-drawer');
const backdrop = byId('mobile-nav-backdrop');
const menuButton = byId('mobile-menu-toggle-btn');
function setMenu(open) {
  drawer.hidden = !open;
  backdrop.hidden = !open;
  menuButton.setAttribute('aria-expanded', String(open));
  if (open) byId('mobile-nav-close-btn').focus();
  else menuButton.focus();
}
menuButton?.addEventListener('click', () => setMenu(true));
byId('mobile-nav-close-btn')?.addEventListener('click', () => setMenu(false));
backdrop?.addEventListener('click', () => setMenu(false));
const joinButton = byId('header-join-room-btn');
const joinMenu = byId('join-room-menu');
joinButton?.addEventListener('click', () => {
  joinMenu.hidden = !joinMenu.hidden;
  joinButton.setAttribute('aria-expanded', String(!joinMenu.hidden));
});
const games = { memory: 'meja-memori', uno: 'uno-klasik', catur: 'catur', ludo: 'ludo-kayu', snakes: 'ular-tangga', sambung: 'sambung-kata' };
for (const [key, game] of Object.entries(games)) {
  byId(`join-menu-${key}-btn`)?.addEventListener('click', () => go(`/?game=${game}`));
}
document.addEventListener('click', (event) => {
  if (!event.target.closest('#join-room-dropdown')) {
    joinMenu.hidden = true;
    joinButton.setAttribute('aria-expanded', 'false');
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (!drawer.hidden) setMenu(false);
    joinMenu.hidden = true;
    joinButton.setAttribute('aria-expanded', 'false');
  }
});
function refreshSound() {
  const button = byId('sound-toggle-btn');
  button.setAttribute('aria-label', sound.muted ? 'Suara mati, klik untuk menyalakan' : 'Suara aktif, klik untuk membisukan');
  button.setAttribute('aria-pressed', String(sound.muted));
  button.querySelector('.ico-sound-on').hidden = sound.muted;
  button.querySelector('.ico-sound-off').hidden = !sound.muted;
}
for (const id of ['sound-toggle-btn', 'mobile-nav-sound-btn']) {
  byId(id)?.addEventListener('click', () => { sound.toggleMute(); refreshSound(); });
}
refreshSound();
