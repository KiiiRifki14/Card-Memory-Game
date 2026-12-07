for (const id of ['main-stylesheet', 'gfonts-stylesheet']) {
  const link = document.getElementById(id);
  if (!link) continue;
  const enable = () => {
    if (link.media !== 'all') {
      link.media = 'all';
    }
  };
  if (link.sheet) {
    enable();
  } else {
    link.addEventListener('load', enable, { once: true });
    window.addEventListener('load', enable, { once: true });
  }
}
