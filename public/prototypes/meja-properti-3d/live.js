import { mountPropertyModule } from '../../games/meja-properti/controller.js?v=studio3d7';
import { isPropertyAvailable } from '../../js/core/propertyAvailability.js';

setup();

function setup() {
  const files = ['fullbody_paketutuphodie.png', 'fullbody_lepastutuphodie.png', 'woman_fullbody_pakekerudung.png', 'woman_fullbody_gapakekerudung.png'];
  const names = ['Hoodie hijau', 'Tanpa tudung', 'Kerudung', 'Rambut panjang'];
  let choice = 0;
  try { choice = Math.max(0, Math.min(3, Number(localStorage.getItem('property-character')) || 0)); } catch {}
  const url = (index) => `/assets/Bocah%20Chibi/${files[index]}`;
  function portrait(index) {
    const sprite = document.createElement('span'); sprite.className = 'character-portrait';
    sprite.setAttribute('role', 'img'); sprite.setAttribute('aria-label', names[index]);
    sprite.style.backgroundImage = `url("${url(index)}")`;
    return sprite;
  }
  const choices = document.getElementById('character-choices');
  files.forEach((file, index) => {
    const button = document.createElement('button'); button.type = 'button'; button.title = names[index];
    button.setAttribute('aria-label', names[index]); button.setAttribute('aria-pressed', String(choice === index));
    button.append(portrait(index));
    button.onclick = () => { choice = index; try { localStorage.setItem('property-character', index); } catch {} [...choices.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === index))); };
    choices.append(button);
  });
  const main = document.querySelector('main'), shell = document.getElementById('live-shell');
  let module;
  // Explicit text in Indonesian; no silent abandonment of an ongoing seat.
  document.getElementById('back-studio').onclick = () => { if (module?.isGamePlaying() && !confirm('Kembali ke studio? Kursi Anda mengikuti masa tenggang dan aturan pengambilalihan bot.')) return; module?.cleanup(); module = null; shell.hidden = true; main.hidden = false; };
  document.getElementById('open-game').onclick = () => {
    main.hidden = true; shell.hidden = false;
    module = mountPropertyModule({ root: document.getElementById('live-root'), onExit: () => { module?.cleanup(); module = null; shell.hidden = true; main.hidden = false; },
      boardFactory: createBoardFrame,
      presentation: 'studio',
      onPlayStateChange: (playing) => {
        document.body.classList.toggle('studio-playing', playing);
        if (!playing && document.fullscreenElement === shell) document.exitFullscreen().catch(() => {});
      },
      boardCtx: { backToStudio: () => document.getElementById('back-studio').click(),
        toggleFullscreen: async () => {
          if (document.fullscreenElement) { await document.exitFullscreen(); return; }
          await shell.requestFullscreen();
          try { await screen.orientation?.lock?.('landscape'); } catch {}
        }, openRulesModal: () => {
        const dialog = document.createElement('dialog'); dialog.className = 'studio-help';
        const heading = document.createElement('h2'); heading.textContent = 'Panduan Meja Properti';
        const help = document.createElement('p'); help.textContent = 'Klik Lempar Dadu di bawah papan saat giliran aktif. Menu di kanan atas menyimpan Aset, Tukar, Kartu, aturan dan keluar. Putar ponsel ke landscape untuk bermain lebih lega. Mendarat di properti kosong membuka Beli / Lelang. Aset menampilkan bangun rumah/hotel, jual, gadai, dan tebus. Bangun merata dalam satu kawasan. Klik avatar siapa pun untuk memeriksa uang dan sertifikat publiknya. Tukar membuka tawaran privat dengan pemain lain. Tombol keputusan hanya aktif jika diizinkan server. Dadu kembar tiga kali mengirim pemain ke penjara. Saldo nol belum berarti bangkrut: selesaikan utang lewat aset. Menyerah mengakhiri kepemilikan sesuai aturan.';
        const close = document.createElement('button'); close.textContent = 'Tutup panduan'; close.onclick = () => dialog.close();
        dialog.append(heading, help, close); dialog.addEventListener('close', () => dialog.remove(), {once:true}); document.body.append(dialog); dialog.showModal();
      } },
      avatarRenderer: (player, self) => {
        if (!self) return null;
        return portrait(choice);
      }
    });
  };
  fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((health) => {
    const ready = isPropertyAvailable(health);
    document.getElementById('open-game').disabled = !ready;
    document.getElementById('server-status').textContent = ready ? 'Meja siap. Buat room atau gabung, lalu mulai bersama pemain atau bot.' : 'Mode jelajah tersedia. Pertandingan 3D memerlukan server Meja Properti yang aktif; server ini belum mengaktifkannya.';
  }).catch(() => { document.getElementById('server-status').textContent = 'Status server belum dapat dibaca. Muat ulang untuk mencoba lagi.'; });
  window.addEventListener('pagehide', () => module?.cleanup());
}

function createBoardFrame(canvas, onSelect) {
  const surface = document.querySelector('.workspace');
  const placeholder = document.createComment('studio-scene');
  surface.before(placeholder);
  surface.classList.add('live-scene');
  let state, selected = null;
  const send = () => { if (state) document.dispatchEvent(new CustomEvent('property.visual', { detail: { state, selected } })); };
  const receive = (event) => {
    if (Number.isInteger(event.detail?.id) && event.detail.id >= 0 && event.detail.id < 40) onSelect(event.detail.id);
  };
  document.addEventListener('property.pick', receive);
  // The controller appends this canvas immediately after constructing the board.
  const observer = new MutationObserver(() => { if (canvas.isConnected) { canvas.replaceWith(surface); observer.disconnect(); } });
  observer.observe(document.getElementById('live-root'), { childList: true, subtree: true });
  return { update(next) { state = next; send(); }, setSelected(id) { selected = id; send(); }, destroy() { observer.disconnect(); document.removeEventListener('property.pick', receive); surface.classList.remove('live-scene'); placeholder.replaceWith(surface); document.dispatchEvent(new CustomEvent('property.visual', { detail: { state: null } })); } };
}
