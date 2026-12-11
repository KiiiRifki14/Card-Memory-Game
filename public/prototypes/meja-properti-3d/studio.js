import * as THREE from './vendor/three.module.min.js';
import { BOARD, tileRect, money } from '../../games/meja-properti/board.js';

const $ = (id) => document.getElementById(id);
const viewport = $('viewport');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = THREE.MathUtils.clamp;
const kinds = { start: 'Titik awal', property: 'Sertifikat properti', station: 'Stasiun kota', utility: 'Utilitas kota', tax: 'Pajak kota', chance: 'Kartu kejutan', chest: 'Dana warga', jail: 'Penjara / berkunjung', parking: 'Parkir bebas', go_jail: 'Masuk penjara' };
const descriptions = { start: 'Perjalanan mengelilingi kota dimulai di sini.', property: 'Bagian dari kawasan kota. Pilih petaknya untuk melihat lokasi di papan.', station: 'Penghubung antarkawasan di empat sisi kota.', utility: 'Layanan yang menghidupkan kota dan seluruh lingkungannya.', tax: 'Petak kewajiban pembayaran kepada bank.', chance: 'Tempat mengambil kartu kejutan dalam pertandingan.', chest: 'Tempat mengambil kartu dana warga dalam pertandingan.', jail: 'Area penjara dan kunjungan pemain.', parking: 'Tempat singgah sejenak di sudut kota.', go_jail: 'Petak yang mengarahkan pemain menuju penjara.' };

for (const tile of BOARD) {
  const option = document.createElement('option');
  option.value = tile.id;
  option.textContent = `${String(tile.id).padStart(2, '0')} · ${tile.name}`;
  $('tile-picker').append(option);
}

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
} catch {
  $('loading').textContent = 'Papan 3D memerlukan WebGL 2. Coba aktifkan akselerasi grafis browser atau gunakan perangkat lain.';
  document.querySelectorAll('button, select, input').forEach((control) => { control.disabled = true; });
}

if (renderer) initialize();

function initialize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.24;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  viewport.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#b99b73');
  scene.fog = new THREE.Fog('#b99b73', 30, 65);
  const camera = new THREE.PerspectiveCamera(39, 1, 0.1, 100);
  const target = new THREE.Vector3(0, .2, 0);
  const fitDistance = () => Math.min(46, Math.max(22.5, 18 / (2 * Math.tan(THREE.MathUtils.degToRad(39 / 2)) * (viewport.clientWidth / Math.max(1, viewport.clientHeight)))));
  let yaw = Math.PI / 4, pitch = .91, distance = fitDistance();
  let frame = 0, journey = null, selectedId = 0, pawnId = 0;
  let contextLost = false;

  const hemi = new THREE.HemisphereLight('#fff5dc', '#7a8064', 2.4);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff0ce', 3.4);
  sun.position.set(-7, 15, 6);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 40 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -.0007;
  sun.shadow.normalBias = .04;
  scene.add(sun);

  const materialCache = new Map();
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const cylinder = new THREE.CylinderGeometry(1, 1, 1, 12);
  const foliage = new THREE.SphereGeometry(1, 12, 9);
  function mat(color, extra = {}) {
    const key = color + JSON.stringify(extra);
    if (!materialCache.has(key)) materialCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: .77, ...extra }));
    return materialCache.get(key);
  }
  function mesh(geometry, material, x, y, z, sx = 1, sy = 1, sz = 1, parent = scene) {
    const object = new THREE.Mesh(geometry, material);
    object.position.set(x, y, z);
    object.scale.set(sx, sy, sz);
    object.castShadow = true;
    object.receiveShadow = true;
    parent.add(object);
    return object;
  }
  const box = (color, x, y, z, sx, sy, sz, parent = scene) => mesh(cube, mat(color), x, y, z, sx, sy, sz, parent);
  function canvasTexture(draw, width = 1024, height = width) {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    draw(canvas.getContext('2d'), width, height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
    return texture;
  }
  // Procedural wood and original city geometry: no model or image downloads.
  const wood = canvasTexture((ctx, w, h) => {
    ctx.fillStyle = '#986c45'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) {
      const y = i * h / 700;
      ctx.strokeStyle = `rgba(${i % 3 ? '52,28,13' : '239,193,132'},${.04 + (i % 7) * .014})`;
      ctx.lineWidth = i % 7 === 0 ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(0, y);
      for (let x = 0; x <= w; x += 16) ctx.lineTo(x, y + Math.sin(x * .012 + i) * 3 + Math.sin(x * .004) * 7);
      ctx.stroke();
    }
    for (let j = 1; j < 7; j++) { ctx.fillStyle = '#56371d66'; ctx.fillRect(0, j * h / 7, w, 2); }
  });
  const table = mesh(new THREE.CylinderGeometry(15.5, 15.5, .5, 96), new THREE.MeshStandardMaterial({ map: wood, roughness: .73 }), 0, -.35, 0);
  table.receiveShadow = true;
  // Original table dressing: felt, city-card decks, bank notes and brass coins.
  const felt = canvasTexture((ctx,w,h) => {
    ctx.fillStyle='#254a37'; ctx.fillRect(0,0,w,h);
    for(let i=0;i<8000;i++){ctx.fillStyle=i%2?'#ffffff08':'#0000000b';ctx.fillRect((i*173)%w,(i*337)%h,2,2);}
    ctx.strokeStyle='#c9ad71';ctx.lineWidth=5;ctx.strokeRect(22,22,w-44,h-44);
  });
  mesh(cube,new THREE.MeshStandardMaterial({map:felt,roughness:1}),0,-.06,0,14.8,.06,14.8);
  for(const [x,z,label,color] of [[-6.4,0,'KEJUTAN','#9a4e32'],[6.4,0,'DANA KOTA','#285d49']]) {
    const face=canvasTexture((ctx,w,h)=>{ctx.fillStyle=color;ctx.fillRect(0,0,w,h);ctx.strokeStyle='#e8cd91';ctx.lineWidth=14;ctx.strokeRect(30,30,w-60,h-60);ctx.fillStyle='#fff1ce';ctx.textAlign='center';ctx.font='bold 65px sans-serif';ctx.fillText(label,w/2,h*.54);},512,320);
    for(let i=0;i<5;i++) box('#e9dabc',x,.03+i*.035,z,1.05,.03,1.6);
    const card=mesh(cube,[mat(color),mat(color),new THREE.MeshStandardMaterial({map:face}),mat(color),mat(color),mat(color)],x,.22,z,1.05,.04,1.6);card.rotation.y=Math.PI/2;
  }
  for(let i=0;i<4;i++) {
    const note=box(i%2?'#72976c':'#c5ae76',-6.3+i*.16,.04+i*.025,3.5,1.3,.018,.6);note.rotation.y=-.2+i*.13;
    for(let j=0;j<3+i;j++) mesh(cylinder,mat('#d2a24d',{metalness:.75,roughness:.3}),6.2+i*.29,.04+j*.065,3.1,.18,.06,.18);
  }
  const diceGroup=new THREE.Group();scene.add(diceGroup);diceGroup.visible=false;
  const pipCells={1:[5],2:[1,9],3:[1,5,9],4:[1,3,7,9],5:[1,3,5,7,9],6:[1,3,4,6,7,9]};
  const diceFaces=[1,6,2,5,3,4].map(value=>new THREE.MeshStandardMaterial({map:canvasTexture((ctx,w)=>{
    ctx.fillStyle='#fff3d9';ctx.fillRect(0,0,w,w);ctx.strokeStyle='#d6c8a8';ctx.lineWidth=10;ctx.strokeRect(5,5,w-10,w-10);
    ctx.fillStyle='#35271b';for(const cell of pipCells[value]){ctx.beginPath();ctx.arc((.23+((cell-1)%3)*.27)*w,(.23+Math.floor((cell-1)/3)*.27)*w,w*.075,0,Math.PI*2);ctx.fill();}
  },256),roughness:.32}));
  const thrownDice=[0,1].map(()=>mesh(cube,diceFaces,0,0,0,.85,.85,.85,diceGroup));
  const faceRotations={1:[0,0,Math.PI/2],6:[0,0,-Math.PI/2],2:[0,0,0],5:[Math.PI,0,0],3:[-Math.PI/2,0,0],4:[Math.PI/2,0,0]};
  let diceThrow=null,lastRollKey=null;
  function startThrow(pair=null){
    diceGroup.visible=true;diceGroup.position.set(Math.sin(yaw+.65)*7.8,0,Math.cos(yaw+.65)*7.8);diceGroup.rotation.y=yaw;
    diceThrow={start:performance.now(),pair};invalidate();
  }
  document.addEventListener('property.roll',()=>startThrow());
  box('#392b21', 0, .04, 0, 11.4, .28, 11.4);
  box('#c69b55', 0, .21, 0, 11.24, .08, 11.24);
  box('#3d4d3b', 0, .28, 0, 11.08, .10, 11.08);

  const boardTexture = canvasTexture((ctx, w) => {
    const unit = w / 11;
    ctx.fillStyle = '#bdd0a2'; ctx.fillRect(0, 0, w, w);
    for (const tile of BOARD) {
      const rect = tileRect(tile.id, w);
      ctx.save(); ctx.translate(rect.x + unit / 2, rect.y + unit / 2);
      const angle = tile.id <= 10 ? 0 : tile.id <= 20 ? Math.PI / 2 : tile.id <= 30 ? Math.PI : -Math.PI / 2;
      ctx.rotate(angle);
      ctx.fillStyle = tile.id % 10 === 0 ? '#e5d9ae' : '#f3ecd1';
      ctx.fillRect(-unit / 2, -unit / 2, unit, unit);
      ctx.strokeStyle = '#4c573d'; ctx.lineWidth = 2;
      ctx.strokeRect(-unit / 2, -unit / 2, unit, unit);
      if (tile.group >= 0) { ctx.fillStyle = tile.color; ctx.fillRect(-unit / 2 + 2, -unit / 2 + 2, unit - 4, unit * .19); }
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#25352a';
      ctx.font = `800 ${unit * .105}px sans-serif`;
      const words = tile.name.split(' '), lines = []; let line = '';
      for (const word of words) { if ((line + word).length > 13 && line) { lines.push(line.trim()); line = ''; } line += `${word} `; }
      if (line) lines.push(line.trim());
      const startY = tile.group >= 0 ? -.03 * unit : -.10 * unit;
      lines.slice(0, 3).forEach((text, i) => ctx.fillText(text, 0, startY + (i - (lines.length - 1) / 2) * unit * .14, unit * .88));
      if (tile.price) { ctx.font = `700 ${unit * .095}px sans-serif`; ctx.fillText(`M ${tile.price}`, 0, unit * .31); }
      else { ctx.font = `800 ${unit * .24}px sans-serif`; const symbol = { start: '➜', chance: '?', chest: '✦', parking: 'P', jail: '▥', go_jail: '→' }[tile.kind] || '◇'; ctx.fillText(symbol, 0, unit * .25); }
      ctx.restore();
    }
  }, 2048);
  const board = mesh(new THREE.PlaneGeometry(11, 11), new THREE.MeshStandardMaterial({ map: boardTexture, roughness: .85 }), 0, .34, 0);
  board.rotation.x = -Math.PI / 2; board.castShadow = false;
  box('#e1c891', 0, .37, 0, 9.04, .06, 9.04);
  mesh(cube, mat('#3d8f91', { roughness: .22, metalness: .35 }), 0, .405, 0, 8.85, .05, 8.85);

  const riverX = (z) => Math.sin(z * .92) * .65;
  function terrain(points, color, height = .46) {
    const shape = new THREE.Shape();
    points.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
    shape.closePath();
    const land = mesh(new THREE.ShapeGeometry(shape), mat(color), 0, height, 0);
    land.rotation.x = -Math.PI / 2; land.castShadow = false;
  }
  const bankLeft = [], bankRight = [];
  for (let i = 0; i <= 60; i++) { const z = -4.4 + i * 8.8 / 60; bankLeft.push([riverX(z) - .62, z]); bankRight.push([riverX(z) + .62, z]); }
  terrain([[-4.4, -4.4], ...bankLeft, [-4.4, 4.4]], '#c6c797');
  terrain([[4.4, 4.4], ...bankRight.slice().reverse(), [4.4, -4.4]], '#c6c797');
  // Short pale streaks make the river readable without a continuous animation loop.
  for (let i = 0; i < 28; i++) { const z = -4.2 + i * .31; const streak = box('#9dd6bd', riverX(z) + Math.sin(i * 4) * .3, .44, z, .035, .008, .13); streak.castShadow = false; }
  for (const x of [-2.8, 2.8]) {
    box('#ded4b4', x, .475, 0, .68, .035, 8.65);
    box('#777b6e', x, .497, 0, .40, .018, 8.65);
    for (let z = -4; z < 4; z += .5) box('#ddd9ad', x, .51, z, .025, .009, .20);
  }
  for (const z of [-2.65, 2.55]) {
    box('#ded4b4', 0, .49, z, 8.7, .07, .60);
    box('#777b6e', 0, .535, z, 8.7, .025, .35);
    for (let x = -4; x < 4; x += .5) box('#ddd9ad', x, .553, z, .20, .008, .025);
    for (const dz of [-.29, .29]) box('#eadab0', riverX(z), .67, z + dz, 2.35, .10, .045);
  }
  // Deterministic decoration, independent from game dice and server state.
  let seed = 127;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const windows = [];
  const buildings = ['#71928b', '#dfd3b1', '#86a0a1', '#5c7d85', '#b5ad91'];
  function building(x, z, w, d, h, color) {
    box('#e5dfc2', x, .53, z, w + .13, .10, d + .13);
    box(color, x, .57 + h / 2, z, w, h, d);
    box('#d8d6bb', x, .59 + h, z, w + .045, .07, d + .045);
    box('#526d6c', x, .66 + h, z, w * .69, .1, d * .69);
    // Roof equipment, parapets and horizontal stone bands add architectural scale.
    box('#9aaca8', x + w * .17, .78 + h, z, w * .24, .12, d * .35);
    for (const side of [-1, 1]) box('#ece3ce', x + side * w * .46, .69 + h, z, .035, .13, d);
    for (let floor = .96; floor < h; floor += .69) box('#c4c6b5', x, floor, z, w + .015, .035, d + .015);
    for (let y = .78; y < h + .44; y += .23) {
      for (let v = -w / 2 + .12; v < w / 2 - .06; v += .20) {
        windows.push([x + v, y, z + d / 2 + .004, .085, .105, .012]);
        windows.push([x + v, y, z - d / 2 - .004, .085, .105, .012]);
      }
      for (let v = -d / 2 + .12; v < d / 2 - .06; v += .20) {
        windows.push([x + w / 2 + .004, y, z + v, .012, .105, .085]);
        windows.push([x - w / 2 - .004, y, z + v, .012, .105, .085]);
      }
    }
  }
  for (const x of [-3.7, -1.75, 1.7, 3.65]) {
    for (const z of [-3.65, -1.55, -.35, .95, 3.65]) {
      if ((x === -1.75 && z === 3.65) || (x === 1.7 && z === -.35)) continue;
      const w = .58 + random() * .22, d = .55 + random() * .22;
      const h = (Math.abs(x) < 2 ? .9 : .35) + random() * (Math.abs(x) < 2 ? 1.7 : .65);
      building(x, z, w, d, h, buildings[Math.floor(random() * buildings.length)]);
    }
  }
  // A tiered observation tower is the city's main landmark.
  building(1.7, -.35, .92, .85, 2.65, '#769997');
  box('#e4d4af', 1.7, 3.32, -.35, .66, .25, .61);
  mesh(cylinder, mat('#d5b16a', { metalness: .35 }), 1.7, 3.63, -.35, .39, .15, .39);
  mesh(cylinder, mat('#6d8d89'), 1.7, 3.94, -.35, .13, .50, .13);
  mesh(cylinder, mat('#e5d8b5'), 1.7, 4.34, -.35, .025, .45, .025);
  const glass = mat('#426472', { roughness: .17, metalness: .48, emissive: '#c68c43', emissiveIntensity: .08 });
  const windowInstances = new THREE.InstancedMesh(cube, glass, windows.length);
  const dummy = new THREE.Object3D();
  windows.forEach(([x, y, z, w, h, d], i) => { dummy.position.set(x, y, z); dummy.scale.set(w, h, d); dummy.updateMatrix(); windowInstances.setMatrixAt(i, dummy.matrix); });
  scene.add(windowInstances);
  // Faceted trees and paths around the riverbanks.
  const crowns = [], trunks = [];
  for (let i = 0; i < 85; i++) {
    const z = -4.12 + random() * 8.24;
    const side = i % 2 ? -1 : 1;
    const x = riverX(z) + side * (.86 + random() * .33);
    if (Math.abs(z + 2.65) < .50 || Math.abs(z - 2.55) < .5) continue;
    const size = .11 + random() * .10;
    trunks.push([x, .62, z, .033, .28, .033]);
    crowns.push([x, .79 + size * .25, z, size, size * 1.2, size]);
  }
  function instances(geometry, material, positions) {
    const batch = new THREE.InstancedMesh(geometry, material, positions.length);
    positions.forEach(([x, y, z, a, b, c], i) => { dummy.position.set(x, y, z); dummy.scale.set(a, b, c); dummy.updateMatrix(); batch.setMatrixAt(i, dummy.matrix); });
    batch.castShadow = true; batch.receiveShadow = true; scene.add(batch);
  }
  instances(cylinder, mat('#765233'), trunks);
  instances(foliage, mat('#598259'), crowns);
  // Street furniture, cars and landscaped corners; all geometry remains original.
  for (const x of [-2.48, 3.12]) for (const z of [-3.8, -1.9, .2, 1.8, 3.6]) {
    mesh(cylinder, mat('#525e56', {metalness:.4}), x, .77, z, .014, .5, .014);
    mesh(new THREE.SphereGeometry(.055, 8, 6), mat('#f5e2b5'), x, 1.03, z);
    box('#a1784e', x + .15, .60, z, .20, .035, .09);
  }
  for (const [i, z] of [-3.5, -1.1, 1.4, 3.6].entries()) {
    const x = i % 2 ? 2.8 : -2.8;
    box(['#be644e','#456a7e','#dbc492','#71876b'][i], x, .62, z, .15, .12, .31);
    box('#aac3c0', x, .71, z, .13, .08, .15);
    for (const dx of [-.08,.08]) for (const dz of [-.09,.09]) box('#313c38', x+dx, .58, z+dz, .035,.06,.07);
  }
  // Riverside wheel: original miniature geometry.
  const wheel = new THREE.Group(); wheel.position.set(-1.9, 1.25, 3.63); scene.add(wheel);
  mesh(new THREE.TorusGeometry(.57, .022, 6, 36), mat('#d6ad64'), 0, 0, 0, 1, 1, 1, wheel);
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI * 2 / 10;
    const spoke = box('#e9d7ad', 0, 0, 0, .018, 1.1, .018, wheel); spoke.rotation.z = a;
    box(i % 2 ? '#c97652' : '#487d77', Math.cos(a) * .57, Math.sin(a) * .57 - .05, 0, .12, .13, .12, wheel);
  }
  for (const angle of [-.3, .3]) { const support = box('#eddfb8', -1.9 + Math.sin(angle) * .35, .83, 3.66, .05, .8, .06); support.rotation.z = angle; }
  // A tiny boat moored in the river.
  const boat = mesh(new THREE.CylinderGeometry(.14, .10, .48, 4), mat('#f3dfb8'), riverX(1.1), .51, 1.1, 1, 1, 1);
  boat.rotation.x = Math.PI / 2;
  box('#b96b4c', riverX(1.1), .64, 1.1, .14, .10, .20);

  const tilePoint = (id) => { const r = tileRect(id, 11); return new THREE.Vector3(r.x + .5 - 5.5, .37, r.y + .5 - 5.5); };
  const highlight = mesh(new THREE.PlaneGeometry(.96, .96), new THREE.MeshBasicMaterial({ color: '#f7c652', transparent: true, opacity: .40, depthWrite: false }), 5, .355, 5);
  highlight.rotation.x = -Math.PI / 2; highlight.castShadow = false; highlight.receiveShadow = false;
  const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-.46,0,-.46),new THREE.Vector3(.46,0,-.46),new THREE.Vector3(.46,0,.46),new THREE.Vector3(-.46,0,.46)]),new THREE.LineBasicMaterial({color:'#684a20'}));
  scene.add(outline);
  const pawn = new THREE.Group(); scene.add(pawn);
  const pawnMaterial = mat('#d46b4f', { roughness: .37, metalness: .10 });
  mesh(cylinder, mat('#c7a254', { metalness: .6 }), 0, .035, 0, .19, .07, .19, pawn);
  mesh(new THREE.CylinderGeometry(.09, .145, .27, 16), pawnMaterial, 0, .20, 0, 1, 1, 1, pawn);
  mesh(new THREE.SphereGeometry(.115, 16, 10), pawnMaterial, 0, .41, 0, 1, 1, 1, pawn);
  pawn.position.copy(tilePoint(0));

  function selectTile(id) {
    selectedId = id;
    const tile = BOARD[id];
    $('tile-picker').value = id;
    $('tile-kind').textContent = kinds[tile.kind] || 'Petak kota';
    $('tile-name').textContent = tile.name;
    $('tile-description').textContent = descriptions[tile.kind];
    $('tile-price').textContent = tile.price ? `M ${money(tile.price)}` : '—';
    $('price-label').textContent = tile.price ? 'Nilai pembelian' : 'Petak khusus';
    $('deed-color').style.backgroundColor = tile.group >= 0 ? tile.color : '#d9aa4c';
    const p = tilePoint(id); highlight.position.set(p.x, .356, p.z); outline.position.set(p.x, .363, p.z);
    if (!applyingSelection) document.dispatchEvent(new CustomEvent('property.pick', { detail: { id } }));
    invalidate();
  }

  function updateCamera() {
    camera.position.set(target.x + distance * Math.sin(pitch) * Math.sin(yaw), target.y + distance * Math.cos(pitch), target.z + distance * Math.sin(pitch) * Math.cos(yaw));
    camera.lookAt(target);
    invalidate();
  }
  function render(now) {
    frame = 0;
    if (contextLost || document.hidden) return;
    if (journey) {
      const progress = Math.min((now - journey.start) / 210, journey.route.length - 1);
      const step = Math.floor(progress), t = progress - step;
      const p = tilePoint(journey.route[step]);
      const q = tilePoint(journey.route[Math.min(step + 1, journey.route.length - 1)]);
      pawn.position.lerpVectors(p, q, t); pawn.position.y += Math.sin(t * Math.PI) * .13;
      if (progress >= journey.route.length - 1) { pawnId = journey.destination; journey = null; $('move-pawn').disabled = false; $('pawn-status').textContent = `Pion berada di ${BOARD[pawnId].name}.`; }
    }
    let moving = false;
    if(diceThrow){
      const elapsed=now-diceThrow.start, t=Math.min(1,elapsed/(reducedMotion.matches ? 1 : 1100));
      thrownDice.forEach((die,i)=>{
        const side=i===0?-1:1;
        die.position.set(side*(.65+(1-t)*1.7),.47+Math.abs(Math.sin(t*Math.PI*3))*(1-t)*2.4,(1-t)*-1.5);
        const rotation=diceThrow.pair?faceRotations[diceThrow.pair[i]]:[0,0,0];
        die.rotation.set(rotation[0]+(1-t)*Math.PI*6,rotation[1]+(1-t)*Math.PI*4,rotation[2]+(1-t)*Math.PI*2*side);
      });
      if(t===1 && diceThrow.pair) diceThrow=null;
      else if(elapsed>4000){diceGroup.visible=false;diceThrow=null;}
      else moving=true;
    }
    for (const token of playerTokens.values()) {
      if (!token.motion) continue;
      const progress = Math.min(1, (now - token.motion.start) / token.motion.duration);
      const n = progress * (token.motion.route.length - 1), i = Math.floor(n);
      token.object.position.lerpVectors(tilePoint(token.motion.route[i]), tilePoint(token.motion.route[Math.min(i + 1, token.motion.route.length - 1)]), n - i);
      token.object.position.y += Math.sin((n - i) * Math.PI) * .12;
      if (progress === 1) token.motion = null; else moving = true;
    }
    renderer.render(scene, camera);
    if (journey || moving) invalidate();
  }
  function invalidate() { if (!frame && !contextLost && !document.hidden) frame = requestAnimationFrame(render); }
  const resize = new ResizeObserver(() => {
    const w = viewport.clientWidth, h = viewport.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    // Keep the entire board available in portrait at the initial zoom.
    distance = fitDistance();
    updateCamera();
  });
  resize.observe(viewport);

  // Pointer capture keeps dragging stable; touch pairs use distance for pinch zoom.
  const pointers = new Map();
  let tap = null, multiTouch = false;
  const separation = () => { const p = [...pointers.values()]; return p.length === 2 ? Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y) : 0; };
  viewport.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    viewport.focus({ preventScroll: true }); viewport.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) { tap = { x: event.clientX, y: event.clientY, dragged: false }; multiTouch = false; }
    else { multiTouch = true; tap = null; }
  });
  viewport.addEventListener('pointermove', (event) => {
    const previous = pointers.get(event.pointerId); if (!previous) return;
    const before = separation();
    const dx = event.clientX - previous.x, dy = event.clientY - previous.y;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 7) tap.dragged = true;
    if (pointers.size === 2) { const after = separation(); if (before > 5 && after > 5) distance = clamp(distance * before / after, 9, 46); }
    else { yaw -= dx * .006; pitch = clamp(pitch - dy * .004, .12, 1.21); }
    updateCamera();
  });
  const raycaster = new THREE.Raycaster();
  function pick(event) {
    const rect = viewport.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1), camera);
    const hit = raycaster.intersectObject(board)[0];
    if (!hit) return;
    const x = hit.point.x + 5.5, y = hit.point.z + 5.5;
    const tile = BOARD.find((t) => { const r = tileRect(t.id, 11); return x >= r.x && x < r.x + 1 && y >= r.y && y < r.y + 1; });
    if (tile) selectTile(tile.id);
  }
  viewport.addEventListener('pointerup', (event) => { if (tap && !tap.dragged && !multiTouch) pick(event); pointers.delete(event.pointerId); tap = null; });
  const cancelPointer = (event) => { pointers.delete(event.pointerId); tap = null; };
  viewport.addEventListener('pointercancel', cancelPointer);
  viewport.addEventListener('lostpointercapture', cancelPointer);
  viewport.addEventListener('wheel', (event) => { event.preventDefault(); distance = clamp(distance * Math.exp(clamp(event.deltaY, -150, 150) * .0015), 9, 46); updateCamera(); }, { passive: false });
  viewport.addEventListener('keydown', (event) => {
    const key = event.key;
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','Home'].includes(key)) return;
    event.preventDefault();
    if (key === 'ArrowLeft') yaw -= .14;
    if (key === 'ArrowRight') yaw += .14;
    if (key === 'ArrowUp') pitch = clamp(pitch - .1, .12, 1.21);
    if (key === 'ArrowDown') pitch = clamp(pitch + .1, .12, 1.21);
    if (key === '+' || key === '=') distance = clamp(distance - 1.5, 9, 46);
    if (key === '-') distance = clamp(distance + 1.5, 9, 46);
    if (key === 'Home') resetCamera();
    updateCamera();
  });
  function resetCamera() { yaw = Math.PI / 4; pitch = .91; distance = fitDistance(); updateCamera(); }
  $('zoom-in').onclick = () => { distance = clamp(distance - 2, 9, 46); updateCamera(); };
  $('zoom-out').onclick = () => { distance = clamp(distance + 2, 9, 46); updateCamera(); };
  $('reset').onclick = resetCamera;
  $('top').onclick = () => { pitch = .12; yaw = 0; distance = fitDistance(); updateCamera(); };
  $('tile-picker').onchange = (event) => selectTile(Number(event.target.value));
  $('move-pawn').onclick = () => {
    if (journey) return;
    if (reducedMotion.matches || selectedId === pawnId) { pawnId = selectedId; pawn.position.copy(tilePoint(pawnId)); $('pawn-status').textContent = `Pion berada di ${BOARD[pawnId].name}.`; invalidate(); return; }
    const route = [pawnId]; while (route.at(-1) !== selectedId) route.push((route.at(-1) + 1) % 40);
    journey = { route, destination: selectedId, start: performance.now() };
    $('move-pawn').disabled = true; $('pawn-status').textContent = `Menjelajah menuju ${BOARD[selectedId].name}…`; invalidate();
  };
  document.querySelectorAll('[data-pawn]').forEach((button) => { button.onclick = () => { pawnMaterial.color.set(button.dataset.pawn); document.querySelectorAll('[data-pawn]').forEach((b) => b.setAttribute('aria-pressed', String(b === button))); invalidate(); }; });
  function atmosphere(sunset) {
    sun.color.set(sunset ? '#ffc082' : '#fff0ce'); sun.intensity = sunset ? 2.7 : 3.4;
    sun.position.set(sunset ? -12 : -7, sunset ? 7 : 15, 6);
    hemi.intensity = sunset ? 1.6 : 2.4; renderer.toneMappingExposure = sunset ? 1.1 : 1.24;
    glass.emissiveIntensity = sunset ? .85 : .08;
    scene.background.set(sunset ? '#ad8768' : '#b99b73'); scene.fog.color.copy(scene.background);
    $('day').setAttribute('aria-pressed', String(!sunset)); $('sunset').setAttribute('aria-pressed', String(sunset)); invalidate();
  }
  $('day').onclick = () => atmosphere(false); $('sunset').onclick = () => atmosphere(true);
  $('light-mode').onchange = (event) => {
    renderer.shadowMap.enabled = !event.target.checked;
    renderer.setPixelRatio(Math.min(devicePixelRatio, event.target.checked ? 1 : 2));
    scene.traverse((object) => { if (object.material) { const materials = Array.isArray(object.material) ? object.material : [object.material]; materials.forEach((m) => { m.needsUpdate = true; }); } });
    $('quality-label').textContent = event.target.checked ? 'Mode ringan' : 'Bayangan lembut'; invalidate();
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) invalidate(); });
  renderer.domElement.addEventListener('webglcontextlost', (event) => { event.preventDefault(); contextLost = true; journey = null; $('move-pawn').disabled = false; $('loading').hidden = false; $('loading').textContent = 'Grafis terhenti. Menunggu browser memulihkan papan…'; });
  renderer.domElement.addEventListener('webglcontextrestored', () => { contextLost = false; $('loading').hidden = true; pawn.position.copy(tilePoint(pawnId)); invalidate(); });
  window.addEventListener('pagehide', (event) => { if (event.persisted) return; cancelAnimationFrame(frame); resize.disconnect(); renderer.dispose(); }, { once: true });
  const playerTokens = new Map();
  const ownership = new THREE.Group(); scene.add(ownership);
  const seatColors = ['#c14d38','#2b75a0','#c29625','#6d5291','#2e805d','#a85d81'];
  let applyingSelection = false;
  document.addEventListener('property.visual', (event) => {
    const state = event.detail?.state;
    if(!state){diceGroup.visible=false;diceThrow=null;lastRollKey=null;}
    else if(state.dice?.length===2){
      const key=`${state.matchId}:${state.turnId}:${state.doubles}:${state.dice.join(',')}`;
      if(lastRollKey!==null && key!==lastRollKey){
        if(diceThrow) {diceThrow.pair=state.dice;diceThrow.start=performance.now();}
        else startThrow(state.dice);
      } else if(diceThrow) diceThrow.pair=state.dice;
      lastRollKey=key;
    } else if(lastRollKey===null) lastRollKey='ready';
    if (!state) { pawn.visible = true; for (const token of playerTokens.values()) scene.remove(token.object); playerTokens.clear(); ownership.clear(); invalidate(); return; }
    if (!Array.isArray(state?.players) || !Array.isArray(state?.titles)) return;
    pawn.visible = false;
    while (ownership.children.length) ownership.remove(ownership.children[0]);
    for (const title of state.titles) {
      if (title.ownerSeat == null || !BOARD[title.tileId]) continue;
      const point = tilePoint(title.tileId), color = seatColors[title.ownerSeat] || '#888888';
      box(title.mortgaged ? '#706c62' : color, point.x, .37, point.z, .82, .025, .08, ownership);
      for (let i = 0; i < (title.level === 5 ? 1 : title.level || 0); i++) {
        box(title.level === 5 ? '#b5503d' : '#3d7953', point.x + (i - ((title.level === 5 ? 1 : title.level) - 1) / 2) * .16, .45, point.z - .28, title.level === 5 ? .28 : .12, title.level === 5 ? .18 : .10, .14, ownership);
      }
    }
    const seats = new Set();
    for (const player of state.players) {
      if (!Number.isInteger(player.position) || player.position < 0 || player.position > 39) continue;
      seats.add(player.seat);
      let token = playerTokens.get(player.seat);
      if (!token) {
        const object = pawn.clone(true); object.visible = true;
        object.children.forEach((child, i) => { if (i > 0) child.material = mat(seatColors[player.seat] || '#888888', {roughness:.35,metalness:.2}); });
        object.position.copy(tilePoint(player.position)); scene.add(object);
        token = { object, position: player.position, motion: null }; playerTokens.set(player.seat, token);
      }
      token.object.visible = player.status !== 'BANKRUPT';
      if (token.position !== player.position) {
        const route = [token.position], steps = (player.position - token.position + 40) % 40;
        if (steps <= 12) while (route.at(-1) !== player.position) route.push((route.at(-1) + 1) % 40);
        else route.push(player.position);
        token.motion = reducedMotion.matches ? null : {route,start:performance.now(),duration:Math.max(350,route.length*150)};
        token.position = player.position;
      }
      if (!token.motion) {
        token.object.position.copy(tilePoint(player.position));
        const cluster = state.players.filter((p) => p.position === player.position && p.status !== 'BANKRUPT').sort((a,b)=>a.seat-b.seat);
        const index = cluster.findIndex((p)=>p.seat===player.seat);
        if (cluster.length > 1) { token.object.position.x += (index % 3 - Math.min(2,cluster.length-1)/2) * .25; token.object.position.z += Math.floor(index/3)*.27; }
      }
    }
    for (const [seat,token] of playerTokens) if (!seats.has(seat)) { scene.remove(token.object); playerTokens.delete(seat); }
    if (Number.isInteger(event.detail.selected) && event.detail.selected !== selectedId && !applyingSelection) { applyingSelection = true; selectTile(event.detail.selected); applyingSelection = false; }
    invalidate();
  });
  selectTile(0); updateCamera(); $('loading').hidden = true;
  if (window.parent !== window) window.parent.postMessage({kind:'property.ready'}, location.origin);
}
