export const GAME_CATALOG = [
  {
    id: 'meja-memori',
    name: 'Meja Memori',
    status: 'live',
    modes: ['solo', 'local_multi', 'online'],
    summary: 'Cocokkan 4 hingga 200 kartu simbol klasik dengan fase intip, batas waktu jawab, dan 12 skill acak.'
  },
  {
    id: 'uno-klasik',
    name: 'UNO Klasik',
    status: 'live',
    modes: ['solo', 'online'],
    summary: 'Permainan kartu 108 dek standar resmi vs Bot AI atau Online Room dengan fitur +4 Challenge, UNO!, dan opsional Stacking.'
  },
  {
    id: 'urut-kilat',
    name: 'Urut Kilat',
    status: 'live',
    modes: ['solo', 'local_multi'],
    summary: 'Hafalkan dan ulangi urutan ubin kayu serta nada di atas papan kanvas, hingga 4 pemain bergiliran.'
  },
  {
    // TODO: Implementasi papan permainan Ular Tangga di folder public/games/ular-tangga/ dan server/games/ular-tangga/
    id: 'ular-tangga',
    name: 'Ular Tangga Klasik',
    status: 'soon',
    modes: ['local_multi', 'online'],
    summary: 'Adu langkah dadu 100 petak penuh kejutan tangga naik dan ular turun untuk 2 hingga 4 pemain.'
  },
  {
    // TODO: Implementasi papan permainan Ludo di folder public/games/ludo-kayu/ dan server/games/ludo-kayu/
    id: 'ludo-kayu',
    name: 'Ludo Kayu',
    status: 'soon',
    modes: ['local_multi', 'online'],
    summary: 'Strategi 4 markas warna klasik, kejar dan tangkap bidak lawan menuju garis akhir.'
  }
];
