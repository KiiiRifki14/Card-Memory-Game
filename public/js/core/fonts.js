const gfonts = document.getElementById('gfonts-stylesheet');
if (gfonts) {
  const enable = () => {
    gfonts.media = 'all';
  };
  if (gfonts.sheet) {
    enable();
  } else {
    gfonts.addEventListener('load', enable, { once: true });
    window.addEventListener('load', enable, { once: true });
  }
}
