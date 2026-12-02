// 12 distinct tactical memory card skills; each player is dealt 3 unique random skills per round
export const SKILLS_PER_PLAYER = 3;
export const SKILL_HINT_DURATION_MS = 2300;

export const SKILL_CATALOG = [
  {
    id: 'radar',
    name: 'Radar Pasang',
    shortDesc: 'Intip 1 pasang cocok',
    desc: 'Mengintip posisi 1 pasang kartu tertutup yang cocok selama 2,3 detik.',
    tag: 'INTIP',
    soloOk: true
  },
  {
    id: 'kilas',
    name: 'Kilas Meja',
    shortDesc: 'Intip 4 kartu acak',
    desc: 'Membuka sekilas hingga 4 kartu tertutup secara acak selama 2,3 detik.',
    tag: 'INTIP',
    soloOk: true
  },
  {
    id: 'baris',
    name: 'Intip Sebaris',
    shortDesc: 'Intip 6 kartu dekat',
    desc: 'Mengintip hingga 6 kartu tertutup yang berdekatan selama 2,3 detik.',
    tag: 'INTIP',
    soloOk: true
  },
  {
    id: 'magnet',
    name: 'Magnet Jodoh',
    shortDesc: 'Cari pasangan kartu',
    desc: 'Jika 1 kartu sudah dibuka, langsung menyorot pasangannya (atau 1 pasang acak).',
    tag: 'CARI',
    soloOk: true
  },
  {
    id: 'buka_pasti',
    name: 'Buka Pasti',
    shortDesc: 'Cocokkan 1 pasang',
    desc: 'Langsung mencocokkan 1 pasang kartu secara otomatis dengan poin & seri penuh.',
    tag: 'INSTAN',
    soloOk: true
  },
  {
    id: 'poin_ganda',
    name: 'Poin Ganda 2x',
    shortDesc: '2x poin tebakan ini',
    desc: 'Pasangan benar berikutnya pada giliran ini mendapat poin 2 kali lipat.',
    tag: 'BUFF',
    soloOk: true
  },
  {
    id: 'tameng',
    name: 'Tameng Giliran',
    shortDesc: '1x salah tetap jalan',
    desc: 'Melindungi dari 1 kali salah tebak: giliran tidak pindah dan seri tetap aman.',
    tag: 'BELA',
    soloOk: true
  },
  {
    id: 'tambah_waktu',
    name: 'Tambah Waktu',
    shortDesc: '+8 detik berpikir',
    desc: 'Menambah +8 detik pada timer giliran ini (atau +5 poin jika waktu Bebas).',
    tag: 'WAKTU',
    soloOk: true
  },
  {
    id: 'seri_instan',
    name: 'Seri Instan',
    shortDesc: '+2 seri combo',
    desc: 'Langsung menaikkan seri aktif +2 sehingga tebakan benar berikutnya berpoin besar.',
    tag: 'COMBO',
    soloOk: true
  },
  {
    id: 'acak_posisi',
    name: 'Acak Posisi',
    shortDesc: 'Acak kartu tertutup',
    desc: 'Mengacak ulang seluruh kartu yang masih tertutup agar hafalan lawan buyar.',
    tag: 'GANGGU',
    soloOk: false
  },
  {
    id: 'curi_poin',
    name: 'Curi Poin',
    shortDesc: 'Curi 10 poin lawan',
    desc: 'Mencuri hingga 10 poin dari lawan dengan skor tertinggi (atau +5 jika semua 0).',
    tag: 'CURI',
    soloOk: false
  },
  {
    id: 'tekanan_waktu',
    name: 'Tekanan Waktu',
    shortDesc: '-3d waktu lawan',
    desc: 'Mengurangi 3 detik batas waktu giliran pemain berikutnya (atau +5 poin jika Bebas).',
    tag: 'GANGGU',
    soloOk: false
  }
];

const SKILL_MAP = new Map(SKILL_CATALOG.map((s) => [s.id, s]));

export function getSkillDef(skillId) {
  return SKILL_MAP.get(skillId) || null;
}

export function dealRandomSkills({ isSolo = false, count = SKILLS_PER_PLAYER, rng = Math.random } = {}) {
  const pool = SKILL_CATALOG.filter((s) => (isSolo ? s.soloOk : true)).slice();
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, Math.min(count, pool.length)).map((s) => ({
    id: s.id,
    used: false
  }));
}
