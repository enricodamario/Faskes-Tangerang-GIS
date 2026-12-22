/* Perencana Lokasi Faskes Tangerang Raya — Leaflet + JavaScript murni (tanpa build step)
   Alat: (1) Voronoi/Thiessen  (2) Kernel density  (3) Maximal covering location  (4) Spatial query poligon */
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (n, d = 0) => Number(n).toLocaleString('id-ID', {maximumFractionDigits: d, minimumFractionDigits: d});
const km = r => fmt(r, r % 1 ? 1 : 0);
const rb = n => n >= 1e6 ? fmt(n / 1e6, 2) + ' jt' : n >= 1e4 ? fmt(n / 1e3) + ' rb' : fmt(n);
const TYPES = {rs: {label: 'Rumah sakit', color: '#10223a', col: 4, dot: 'rs'},
               puskesmas: {label: 'Puskesmas', color: '#1c9fd8', col: 5, dot: 'pk'},
               klinik: {label: 'Klinik', color: '#f2b705', col: 6, dot: 'kl'}};
const ORANGE = ['#fff4e6', '#ffd8a8', '#ffa94d', '#f76707', '#c2410c', '#7c2d12'];
const HEAT = [[255, 244, 230, 0], [255, 216, 168, 140], [255, 169, 77, 190], [247, 103, 7, 215], [194, 65, 12, 230], [124, 45, 18, 240]];
const R = 6371008.8, rad = x => x * Math.PI / 180;
const hav = (la1, lo1, la2, lo2) => { const a = Math.sin(rad(la2 - la1) / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(rad(lo2 - lo1) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(a)); };
function inRing(x, y, ring) { let ins = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; }
const inGeom = (x, y, g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some(p => inRing(x, y, p[0]) && !p.slice(1).some(h => inRing(x, y, h)));
// ubah var(--x) (bisa berisi light-dark()) menjadi warna rgb yang bisa dipakai canvas
function cssVar(n) { const e = document.createElement('i'); e.style.color = `var(${n})`; e.style.display = 'none'; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; }
// rapikan bujur yang melompat di garis 180° agar poligon (mis. Rusia, Fiji) tidak membentuk garis melintang
function unwrap(fc) {
  const fix = ring => { for (let i = 1; i < ring.length; i++) { const d = ring[i][0] - ring[i - 1][0]; if (d > 180) ring[i][0] -= 360; else if (d < -180) ring[i][0] += 360; } };
  fc.features.forEach(f => { const g = f.geometry; if (!g) return; (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).forEach(p => p.forEach(fix)); });
  return fc;
}

// ---------- state ----------
let K = [], F = [], G = [], GM = {}, VOR = {}, kstat = [], kecOf = {}, lattice = null;
let tool = 'voronoi', drawing = false, drawPts = [], lastArea = null, lastMclp = null;

// ---------- map & panes ----------
const map = L.map('map', {zoomControl: false, zoomSnap: 0.25, minZoom: 2, worldCopyJump: true}).setView([-6.2, 106.56], 10.5);
L.control.zoom({position: 'bottomright'}).addTo(map);
// peta dasar gratis tanpa API key: Esri Light/Dark Gray Canvas (ikut mode terang/gelap)
const theme = document.documentElement.dataset.theme;
const dark = theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
const tiles = L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${dark ? 'Dark' : 'Light'}_Gray_Base/MapServer/tile/{z}/{y}/{x}`, {
  attribution: 'Peta dasar © Esri, HERE, Garmin, © OpenStreetMap contributors · Natural Earth', maxNativeZoom: 16, maxZoom: 19}).addTo(map);
let tilesOk = null;
tiles.on('tileload', () => { if (tilesOk !== true) { tilesOk = true; styleBase(); } });
tiles.on('tileerror', () => { if (tilesOk === null) { tilesOk = false; styleBase(); } });
[['world', 300], ['prov', 320], ['ctx', 350], ['rast', 388], ['vor', 392], ['kec', 396], ['outl', 405], ['tool', 450]].forEach(([n, z]) => map.createPane(n).style.zIndex = z);
const cv = n => L.canvas({pane: n, padding: .3});
let worldL, provL, ctxL, kecL, outlL, vorL, rastL;
const ptL = L.layerGroup().addTo(map), toolL = L.layerGroup().addTo(map), drawL = L.layerGroup().addTo(map);
const lblKec = L.layerGroup(), lblCtx = L.layerGroup(), lblProv = L.layerGroup(), lblCtry = L.layerGroup();
function styleBase() {
  const land = cssVar('--land') || 'rgb(230,234,238)', solid = !tilesOk;
  worldL?.setStyle({fillColor: land, fillOpacity: solid ? 1 : 0, color: '#fff', weight: .6, opacity: solid ? .9 : 0});
  provL?.setStyle({fill: false, color: solid ? '#fff' : '#8a98a8', weight: 1, opacity: solid ? 1 : .5});
  ctxL?.setStyle({fillColor: land, fillOpacity: solid ? 1 : .45, color: solid ? '#fff' : '#8a98a8', weight: 1, opacity: .8});
}

// ---------- helpers ----------
const visTypes = () => Object.keys(TYPES).filter(t => $('t-' + t).checked);
const panelW = id => { const e = $(id); return e && getComputedStyle(e).position === 'absolute' ? e.offsetWidth + 14 : 0; };
function fitTng(fly = true) {
  const o = {paddingTopLeft: [panelW('panel') + 20, 20], paddingBottomRight: [panelW('detail') + 20, 70]};
  fly ? map.flyToBounds(outlL.getBounds(), {...o, duration: .9}) : map.fitBounds(outlL.getBounds(), o);
}
const fitBoundsSafe = (b, maxZoom = 13) => map.flyToBounds(b, {paddingTopLeft: [panelW('panel') + 30, 30], paddingBottomRight: [panelW('detail') + 30, 80], maxZoom, duration: .7});
function legendRamp(el, cols, lo, hi, smooth) {
  el.innerHTML = `<div class="ramp${smooth ? ' smooth' : ''}" style="--g:${cols.join(',')}">${smooth ? '' : cols.map(c => `<i style="background:${c}"></i>`).join('')}</div><div class="ends"><span>${lo}</span><span>${hi}</span></div>`;
}
function bars(title, sub, rows) {
  $('band-title').textContent = title; $('band-sub').textContent = sub;
  const max = Math.max(...rows.map(r => r.v), 1e-9);
  $('bars').innerHTML = rows.map((r, j) => `<div class="bar${r.flag ? ' flagged' : ''}" data-j="${j}" tabindex="0" role="button"><span>${esc(r.name)}<small>${esc(r.sub || '')}</small></span><span class="t"><i style="width:${(100 * r.v / max).toFixed(1)}%"></i></span><span class="v">${esc(r.label)}</span></div>`).join('');
  $('bars')._rows = rows;
}

// ---------- markers ----------
function drawPoints() {
  ptL.clearLayers();
  const ts = visTypes();
  F.filter(f => ts.includes(f.jenis)).forEach(f => {
    const mk = L.circleMarker([f.lat, f.lon], {radius: f.jenis === 'rs' ? 6 : 5, color: '#fff', weight: 1.5, fillColor: TYPES[f.jenis].color, fillOpacity: 1, pane: 'markerPane'});
    mk.bindTooltip(esc(f.nama));
    mk.on('click', e => { L.DomEvent.stopPropagation(e); popFas(f); });
    ptL.addLayer(mk);
  });
  Object.keys(TYPES).forEach(t => $('c-' + t).textContent = F.filter(f => f.jenis === t).length);
}
function popFas(f) {
  if (drawing) return;
  const v = ['puskesmas', 'rs', 'semua'].map(s => VOR[s].find(x => x.properties.fid === f.id)).find(Boolean);
  L.popup().setLatLng([f.lat, f.lon]).setContent(`<b>${esc(f.nama)}</b><br>${TYPES[f.jenis].label} · Kec. ${esc(f.kecamatan)}<br><small>Sumber titik: ${esc(f.sumber || 'OpenStreetMap')}</small>${v ? `<br>Wilayah layanan: ≈ ${fmt(v.properties.penduduk)} jiwa, ${fmt(v.properties.luas_km2, 1)} km²` : ''}`).openOn(map);
}
function kecStyle(f) {
  const flag = kstat[f.properties._i].flag;
  return {fill: tool !== 'voronoi', fillOpacity: 0, color: '#10223a', weight: flag ? 2 : .8, opacity: flag ? .85 : .35, dashArray: flag ? '6 5' : null};
}

// ---------- 1. Voronoi ----------
const VBR = {puskesmas: [50e3, 100e3, 150e3, 250e3, 400e3], rs: [25e3, 50e3, 100e3, 150e3, 250e3], semua: [10e3, 20e3, 40e3, 60e3, 100e3]};
function vColor(set, v) { const b = VBR[set]; let i = 0; while (i < b.length && v >= b[i]) i++; return ORANGE[i]; }
function runVoronoi() {
  const set = $('v-set').value, feats = VOR[set];
  vorL = L.geoJSON({type: 'FeatureCollection', features: feats}, {pane: 'vor', style: f => ({fillColor: vColor(set, f.properties.penduduk), fillOpacity: .72, color: '#fff', weight: 1.2}),
    onEachFeature: (f, l) => {
      l.bindTooltip(() => `<b>${esc(f.properties.nama)}</b><br>≈ ${fmt(f.properties.penduduk)} jiwa dilayani`, {sticky: true});
      l.on('mouseover', () => l.setStyle({weight: 3, color: '#10223a'})); l.on('mouseout', () => l.setStyle({weight: 1.2, color: '#fff'}));
      l.on('click', () => { if (!drawing) showVor(f); });
    }}).addTo(toolL);
  const b = VBR[set];
  legendRamp($('v-legend'), ORANGE, `< ${rb(b[0])} jiwa`, `≥ ${rb(b[4])} jiwa`);
  const arr = [...feats].sort((a, b) => b.properties.penduduk - a.properties.penduduk);
  const tot = feats.reduce((a, f) => a + f.properties.penduduk, 0), med = [...feats].map(f => f.properties.penduduk).sort((a, b) => a - b)[Math.floor(feats.length / 2)];
  const lab = {puskesmas: 'puskesmas', rs: 'rumah sakit', semua: 'faskes'}[set];
  $('detail').innerHTML = `<h2>Wilayah layanan</h2><p class="sub">${feats.length} poligon Thiessen ${lab}</p>
    <p class="big">${rb(tot / feats.length)} <small>jiwa rata-rata per ${lab}</small></p>
    <p class="muted" style="font-size:14px;margin:4px 0 12px">Median ${rb(med)} jiwa. Klik poligon untuk detail.</p>
    <h3>Beban terbesar</h3><ol class="rank">${arr.slice(0, 6).map((f, j) => `<li data-j="${j}"><b class="n">${j + 1}</b><span>${esc(f.properties.nama)}<small>Kec. ${esc(f.properties.kecamatan)}</small></span><em>${rb(f.properties.penduduk)}</em></li>`).join('')}</ol>`;
  $('detail').querySelectorAll('.rank li').forEach(li => li.onclick = () => showVor(arr[+li.dataset.j]));
  bars(`${lab[0].toUpperCase() + lab.slice(1)} dengan beban penduduk terbesar`, `Jumlah penduduk di dalam poligon Thiessen tiap ${lab} (estimasi dari grid 400 m, SP2020). Klik baris untuk membuka di peta.`,
    arr.slice(0, 16).map(f => ({name: f.properties.nama, sub: 'Kec. ' + f.properties.kecamatan, v: f.properties.penduduk, label: rb(f.properties.penduduk), go: () => showVor(f)})));
  return {set, n: feats.length, avg: tot / feats.length, top: arr[0].properties};
}
function showVor(f) {
  const p = f.properties, set = $('v-set').value;
  vorL?.eachLayer(l => { if (l.feature === f) fitBoundsSafe(l.getBounds(), 13.5); });
  const fas = F.find(x => x.id === p.fid);
  $('detail').innerHTML = `<h2>${esc(p.nama)}</h2><p class="sub">${TYPES[p.jenis].label} · Kec. ${esc(p.kecamatan)}</p>
    <div class="stats"><div><b>${fmt(p.penduduk)}</b><span>penduduk di wilayah layanan</span></div><div><b>${fmt(p.luas_km2, 1)} km²</b><span>luas poligon Thiessen</span></div>
    <div><b>${fmt(p.jarak_maks_km, 1)} km</b><span>jarak warga terjauh</span></div><div><b>${fmt(p.penduduk / Math.max(p.luas_km2, .1))}</b><span>jiwa per km²</span></div></div>
    <p class="muted" style="font-size:13px">Dihitung terhadap himpunan: ${esc($('v-set').selectedOptions[0].textContent)}.</p>
    <button class="btn ghost" id="v-back" type="button">← Kembali ke ringkasan</button>`;
  $('v-back').onclick = () => { setTool('voronoi'); };
  if (fas) L.popup({autoPan: false}).setLatLng([fas.lat, fas.lon]).setContent(`<b>${esc(fas.nama)}</b>`).openOn(map);
}

// ---------- 2. Kernel density ----------
function heatValues(layer, bwKm) {
  const n = G.length, out = new Float32Array(n);
  if (layer === 'pop') { for (let i = 0; i < n; i++) out[i] = G[i][3]; return norm(out); }
  const ts = visTypes().length ? visTypes() : ['rs', 'puskesmas'];
  const pts = F.filter(f => ts.includes(f.jenis)), h2 = 2 * (bwKm * 1000) ** 2, cut = (bwKm * 3000) ** 2;
  const ky = 111320, kx = 111320 * Math.cos(rad(-6.2));
  for (let i = 0; i < n; i++) { const c = G[i]; let s = 0;
    for (const p of pts) { const dx = (p.lon - c[0]) * kx, dy = (p.lat - c[1]) * ky, d2 = dx * dx + dy * dy; if (d2 < cut) s += Math.exp(-d2 / h2); }
    out[i] = s; }
  const kde = norm(out);
  if (layer === 'kde') return kde;
  const pop = new Float32Array(n); for (let i = 0; i < n; i++) pop[i] = G[i][3];
  const pn = norm(pop), gap = new Float32Array(n);
  for (let i = 0; i < n; i++) gap[i] = pn[i] * (1 - kde[i]);
  return norm(gap);
}
function norm(a) { let m = 0; for (const v of a) if (v > m) m = v; if (m > 0) for (let i = 0; i < a.length; i++) a[i] /= m; return a; }
function rasterOverlay(vals, opacity = .85) {
  const cnv = document.createElement('canvas'); cnv.width = GM.nx; cnv.height = GM.ny;
  const ctx = cnv.getContext('2d'), img = ctx.createImageData(GM.nx, GM.ny);
  for (let i = 0; i < G.length; i++) {
    const v = Math.max(0, Math.min(1, vals[i])), t = v * (HEAT.length - 1), k = Math.min(HEAT.length - 2, Math.floor(t)), f = t - k, a = HEAT[k], b = HEAT[k + 1];
    const o = 4 * (G[i][7] + (GM.ny - 1 - G[i][8]) * GM.nx);
    for (let c = 0; c < 4; c++) img.data[o + c] = a[c] + (b[c] - a[c]) * f;
  }
  ctx.putImageData(img, 0, 0);
  return L.imageOverlay(cnv.toDataURL(), GM.bounds, {pane: 'rast', opacity, interactive: false, className: 'rast'});
}
function runHeat() {
  const layer = $('h-layer').value, bw = +$('h-bw').value;
  $('h-bw-o').textContent = km(bw) + ' km';
  $('h-bw').disabled = layer === 'pop';
  const vals = heatValues(layer, bw);
  rastL = rasterOverlay(vals).addTo(toolL);
  legendRamp($('h-legend'), HEAT.map(c => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(c[3], 40) / 255})`), 'rendah', 'tinggi', true);
  const acc = K.map(() => [0, 0]);
  for (let i = 0; i < G.length; i++) { acc[G[i][2]][0] += vals[i]; acc[G[i][2]][1]++; }
  const ks = K.map((k, i) => ({i, p: k.properties, v: acc[i][1] ? acc[i][0] / acc[i][1] : 0, flag: kstat[i].flag})).sort((a, b) => b.v - a.v);
  const name = {gap: 'Indeks kesenjangan', kde: 'Kepadatan faskes', pop: 'Kepadatan penduduk'}[layer];
  const expl = {gap: 'Tinggi = penduduk padat tetapi faskes jarang. Inilah kandidat prioritas.', kde: 'Tinggi = faskes berkumpul rapat. Pusatnya di koridor kota.', pop: 'Dari Sensus 2020, disebar merata per kecamatan lalu dihaluskan.'}[layer];
  $('detail').innerHTML = `<h2>${name}</h2><p class="sub">${layer === 'pop' ? 'Grid 400 m' : `Kernel Gaussian, bandwidth ${km(bw)} km`}</p><p style="font-size:14px;margin:0 0 12px">${expl}</p>
    <h3>Kecamatan dengan nilai rata-rata tertinggi</h3><ol class="rank">${ks.slice(0, 6).map((s, j) => `<li data-i="${s.i}"><b class="n">${j + 1}</b><span>${esc(s.p.nama)}<small>${esc(s.p.wilayah)}</small></span><em>${fmt(s.v * 100)}</em></li>`).join('')}</ol>
    <p class="muted" style="font-size:12px;margin-top:8px">Skala 0–100 relatif terhadap sel tertinggi.</p>`;
  $('detail').querySelectorAll('.rank li').forEach(li => li.onclick = () => zoomKec(+li.dataset.i));
  bars(`Ranking kecamatan: ${name.toLowerCase()}`, 'Rata-rata nilai sel grid di tiap kecamatan (0–100).',
    ks.slice(0, 16).map(s => ({name: s.p.nama, sub: s.p.wilayah.replace('Kabupaten ', 'Kab. '), v: s.v, label: fmt(s.v * 100), flag: s.flag, go: () => zoomKec(s.i)})));
  return {layer, top: ks.slice(0, 3).map(s => s.p.nama)};
}
function zoomKec(i) { kecL.eachLayer(l => { if (l.feature.properties._i === i) { fitBoundsSafe(l.getBounds(), 13); l.setStyle({color: '#ff7a1a', weight: 4, opacity: 1, dashArray: null}); setTimeout(() => l.setStyle(kecStyle(l.feature)), 2200); } }); }

// ---------- 3. Maximal covering location (greedy) ----------
function buildLattice() { lattice = new Int32Array(GM.nx * GM.ny).fill(-1); G.forEach((c, i) => lattice[c[7] + c[8] * GM.nx] = i); }
function runMclp() {
  const N = +$('m-n').value, Rk = +$('m-r').value, useRs = $('m-rs').checked, Rm = Rk * 1000, cell = GM.cell_m;
  $('m-n-o').textContent = N; $('m-r-o').textContent = km(Rk) + ' km';
  const n = G.length, u = new Float64Array(n); let tot = 0, cov0 = 0;
  for (let i = 0; i < n; i++) { const c = G[i], d = Math.min(c[5] * 10, useRs ? c[4] * 10 : Infinity); tot += c[3]; if (d <= Rm) cov0 += c[3]; else u[i] = c[3]; }
  const rr = Math.floor(Rm / cell), offs = [];
  for (let dx = -rr; dx <= rr; dx++) for (let dy = -rr; dy <= rr; dy++) if ((dx * dx + dy * dy) * cell * cell <= Rm * Rm) offs.push([dx, dy]);
  const sites = []; let cov = cov0;
  for (let k = 0; k < N; k++) {
    let best = -1, bg = 0;
    for (let i = 0; i < n; i++) { const x = G[i][7], y = G[i][8]; let g = 0;
      for (const [dx, dy] of offs) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= GM.nx || Y >= GM.ny) continue; const j = lattice[X + Y * GM.nx]; if (j >= 0) g += u[j]; }
      if (g > bg) { bg = g; best = i; } }
    if (best < 0) break;
    const x = G[best][7], y = G[best][8];
    for (const [dx, dy] of offs) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= GM.nx || Y >= GM.ny) continue; const j = lattice[X + Y * GM.nx]; if (j >= 0) u[j] = 0; }
    cov += bg; sites.push({i: best, gain: bg, lat: G[best][1], lon: G[best][0], kec: K[G[best][2]].properties.nama});
  }
  // sisa sel belum terlayani sebagai raster samar
  const rest = new Float32Array(n); for (let i = 0; i < n; i++) rest[i] = u[i] > 0 ? .55 : 0;
  rasterOverlay(rest, .55).addTo(toolL);
  sites.forEach((s, j) => {
    L.circle([s.lat, s.lon], {pane: 'tool', radius: Rm, color: '#ff7a1a', weight: 2, dashArray: '6 5', fillColor: '#ff7a1a', fillOpacity: .12, interactive: false}).addTo(toolL);
    L.marker([s.lat, s.lon], {pane: 'tool', icon: L.divIcon({className: 'pinnum', html: String(j + 1), iconSize: [26, 26]})})
      .bindTooltip(`Usulan #${j + 1} · Kec. ${esc(s.kec)} · +${fmt(s.gain)} jiwa`).addTo(toolL);
  });
  const p0 = 100 * cov0 / tot, p1 = 100 * cov / tot;
  $('detail').innerHTML = `<h2>${sites.length} usulan puskesmas baru</h2><p class="sub">Radius ${km(Rk)} km · layanan yang ada: puskesmas${useRs ? ' + RS' : ''}</p>
    <p class="big">${fmt(p0)}% → <span style="color:var(--claret)">${fmt(p1)}%</span> <small>penduduk terjangkau</small></p>
    <p class="muted" style="font-size:14px;margin:4px 0 12px">+${fmt(Math.round((cov - cov0) / 100) * 100)} jiwa terjangkau. Area oranye = masih belum terjangkau.</p>
    <ol class="rank">${sites.map((s, j) => `<li data-j="${j}"><b class="n">${j + 1}</b><span>Kec. ${esc(s.kec)}<small>${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}</small></span><em>+${rb(s.gain)}</em></li>`).join('')}</ol>`;
  $('detail').querySelectorAll('.rank li').forEach(li => li.onclick = () => { const s = sites[+li.dataset.j]; map.flyTo([s.lat, s.lon], 13, {duration: .6}); });
  bars('Tambahan penduduk terjangkau per usulan lokasi', `Urutan pilihan algoritma greedy. Usulan pertama memberi tambahan terbesar, berikutnya makin kecil (diminishing returns).`,
    sites.map((s, j) => ({name: `Usulan #${j + 1}`, sub: 'Kec. ' + s.kec, v: s.gain, label: rb(s.gain), go: () => map.flyTo([s.lat, s.lon], 13, {duration: .6})})));
  lastMclp = {N: sites.length, Rk, p0, p1, add: cov - cov0, kec: [...new Set(sites.map(s => s.kec))]};
  return lastMclp;
}

// ---------- 4. Spatial query (gambar poligon) ----------
function startDraw() {
  drawL.clearLayers(); drawPts = []; drawing = true; map.doubleClickZoom.disable(); map.closePopup();
  map.getContainer().style.cursor = 'crosshair'; $('a-done').disabled = true; $('a-draw').textContent = 'Menggambar…';
  $('detail').innerHTML = '<h2>Gambar area</h2><p class="muted">Klik minimal 3 titik di peta. Klik dua kali atau tekan <b>Selesai</b> untuk menutup poligon.</p>';
}
function addVertex(ll) {
  drawPts.push([ll.lat, ll.lng]); drawL.clearLayers();
  L.polyline(drawPts, {pane: 'tool', color: '#ff7a1a', weight: 3, dashArray: '6 5'}).addTo(drawL);
  drawPts.forEach(p => L.circleMarker(p, {pane: 'tool', radius: 5, color: '#10223a', weight: 2, fillColor: '#ff7a1a', fillOpacity: 1}).addTo(drawL));
  $('a-done').disabled = drawPts.length < 3;
}
function finishDraw() {
  if (drawPts.length < 3) return;
  drawing = false; map.doubleClickZoom.enable(); map.getContainer().style.cursor = ''; $('a-draw').textContent = 'Gambar ulang'; $('a-done').disabled = true;
  analyseArea(drawPts.map(p => [p[0], p[1]]));
}
function analyseArea(pts, fly = false) {
  drawL.clearLayers();
  const poly = L.polygon(pts, {pane: 'tool', color: '#ff7a1a', weight: 3, fillColor: '#ff7a1a', fillOpacity: .15}).addTo(drawL);
  if (fly) fitBoundsSafe(poly.getBounds(), 13);
  const ring = pts.map(p => [p[1], p[0]]);
  const lat0 = pts.reduce((a, p) => a + p[0], 0) / pts.length, kx = 111320 * Math.cos(rad(lat0)), ky = 110540;
  let area = 0, per = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += (a[1] * kx) * (b[0] * ky) - (b[1] * kx) * (a[0] * ky); per += hav(a[0], a[1], b[0], b[1]); }
  area = Math.abs(area) / 2 / 1e6;
  let pop = 0, nc = 0, near = 0; const kecPop = {};
  G.forEach(c => { if (inRing(c[0], c[1], ring)) { pop += c[3]; nc++; if (c[5] * 10 <= 2000) near += c[3]; const nm = K[c[2]].properties.nama; kecPop[nm] = (kecPop[nm] || 0) + c[3]; } });
  const inside = F.filter(f => inRing(f.lon, f.lat, ring));
  const cnt = t => inside.filter(f => f.jenis === t).length;
  const kecs = Object.entries(kecPop).sort((a, b) => b[1] - a[1]);
  $('detail').innerHTML = `<h2>Hasil analisis area</h2><p class="sub">Poligon ${pts.length} titik · ${nc} sel grid</p>
    <div class="stats"><div><b>${fmt(area, 1)} km²</b><span>luas</span></div><div><b>${fmt(per / 1000, 1)} km</b><span>keliling</span></div>
    <div><b>${fmt(pop)}</b><span>estimasi penduduk</span></div><div><b>${pop ? fmt(100 * near / pop) : 0}%</b><span>≤ 2 km dari puskesmas</span></div></div>
    <p style="font-size:14px;margin:0 0 6px"><b>Faskes di dalam area:</b> ${cnt('rs')} RS · ${cnt('puskesmas')} puskesmas · ${cnt('klinik')} klinik</p>
    <ul class="flist">${inside.slice(0, 8).map(f => `<li><i class="dot ${TYPES[f.jenis].dot}"></i>${esc(f.nama)}</li>`).join('') || '<li class="muted">Tidak ada faskes terpetakan di area ini.</li>'}</ul>
    ${pop === 0 ? '<p class="warn">Area ini di luar Tangerang Raya, jadi tidak ada data penduduk.</p>' : ''}`;
  bars('Penduduk di dalam area per kecamatan', 'Estimasi dari sel grid 400 m yang titik tengahnya berada di dalam poligon.',
    kecs.slice(0, 16).map(([nm, v]) => ({name: nm, sub: '', v, label: rb(v), go: () => zoomKec(K.findIndex(k => k.properties.nama === nm))})));
  lastArea = {area, per, pop, near, rs: cnt('rs'), pk: cnt('puskesmas'), kl: cnt('klinik'), kecs: kecs.slice(0, 3).map(k => k[0])};
  return lastArea;
}
function areaIntro() {
  $('detail').innerHTML = `<h2>Analisis area</h2><p class="muted">Tekan <b>Mulai gambar</b>, lalu klik titik-titik di peta untuk membuat poligon, misalnya satu kawasan perumahan atau rencana wilayah kerja puskesmas.</p>`;
  bars('Analisis area', 'Gambar poligon untuk melihat komposisi penduduk per kecamatan di dalamnya.', []);
}

// ---------- tools ----------
function setTool(t, run = true) {
  tool = t; toolL.clearLayers(); vorL = null; rastL = null; map.closePopup();
  if (t !== 'area') { drawing = false; drawL.clearLayers(); map.doubleClickZoom.enable(); map.getContainer().style.cursor = ''; $('a-draw').textContent = 'Mulai gambar'; $('a-done').disabled = true; }
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tool === t));
  ['voronoi', 'heat', 'mclp', 'area'].forEach(x => $('tool-' + x).hidden = x !== t);
  kecL.setStyle(kecStyle);
  if (!run) return;
  if (t === 'voronoi') return runVoronoi();
  if (t === 'heat') return runHeat();
  if (t === 'mclp') return runMclp();
  if (t === 'area') { if (lastArea && drawL.getLayers().length) return; areaIntro(); }
}
const rerun = () => setTool(tool);

// ---------- search ----------
function search() {
  const q = $('q').value.trim().toLowerCase();
  if (q.length < 2) { $('hits').innerHTML = ''; return; }
  const kh = K.filter(k => k.properties.nama.toLowerCase().includes(q)).slice(0, 4).map(k => ({k}));
  const fh = F.filter(f => f.nama.toLowerCase().includes(q)).slice(0, 10).map(f => ({f}));
  const hits = kh.concat(fh);
  $('hits').innerHTML = hits.map((h, j) => h.k ? `<li data-j="${j}">Kec. ${esc(h.k.properties.nama)}<small>${esc(h.k.properties.wilayah)}</small></li>` : `<li data-j="${j}">${esc(h.f.nama)}<small>${TYPES[h.f.jenis].label} · ${esc(h.f.kecamatan)}</small></li>`).join('') || '<li class="muted">Tidak ditemukan.</li>';
  $('hits').querySelectorAll('li[data-j]').forEach(li => li.onclick = () => { const h = hits[+li.dataset.j]; if (h.k) zoomKec(h.k.properties._i); else { map.flyTo([h.f.lat, h.f.lon], 15, {duration: .5}); setTimeout(() => popFas(h.f), 550); } });
}

// ---------- presentasi ----------
const NAMA_NEGARA = {Indonesia: 'Indonesia', Malaysia: 'Malaysia', Australia: 'Australia', Philippines: 'Filipina', Thailand: 'Thailand', Vietnam: 'Vietnam', 'Papua New Guinea': 'Papua Nugini', China: 'Tiongkok', India: 'India', Japan: 'Jepang', Myanmar: 'Myanmar', Cambodia: 'Kamboja', Laos: 'Laos', 'Timor-Leste': 'Timor Leste', Brunei: 'Brunei', 'United States of America': 'Amerika Serikat', Russia: 'Rusia', Brazil: 'Brasil', Canada: 'Kanada', 'South Africa': 'Afrika Selatan', Egypt: 'Mesir', 'Saudi Arabia': 'Arab Saudi', France: 'Prancis', Germany: 'Jerman', Mexico: 'Meksiko', Argentina: 'Argentina', 'New Zealand': 'Selandia Baru', 'Sri Lanka': 'Sri Lanka', Bangladesh: 'Bangladesh', Pakistan: 'Pakistan', Iran: 'Iran', Turkey: 'Turki', Nigeria: 'Nigeria', Kenya: 'Kenya', 'South Korea': 'Korea Selatan', Mongolia: 'Mongolia', Kazakhstan: 'Kazakhstan', Algeria: 'Aljazair', Peru: 'Peru', Colombia: 'Kolombia', 'United Kingdom': 'Britania Raya', Spain: 'Spanyol', Italy: 'Italia'};
// jumlah puskesmas resmi per daerah (Metro TV 2025: Kota Tangerang 39; Antara: Tangsel 35; detik/RRI: Kab. Tangerang 44)
const RESMI = [['Kota Tangerang', 'Kota Tangerang', 39], ['Kota Tangerang Selatan', 'Tangsel', 35], ['Kabupaten Tangerang', 'Kab. Tangerang', 44]];
const lengkap = () => RESMI.map(([w, short, resmi]) => ({w, short, resmi, n: F.filter(f => f.jenis === 'puskesmas' && f.wilayah === w).length}));
function renderLengkap() {
  $('lengkap').innerHTML = '<b>Kelengkapan data puskesmas</b>' + lengkap().map(x => { const p = Math.min(100, 100 * x.n / x.resmi);
    return `<div class="lk"><span>${esc(x.short)}</span><span class="t"><i style="width:${p.toFixed(0)}%"></i></span><span class="v">${x.n}/${x.resmi}</span></div>`; }).join('') +
    '<small>Terpetakan / jumlah resmi. Titik dari OSM + geokode nama resmi.</small>';
}
const STEPS = [
  {t: 'Dari peta dunia ke Tangerang Raya', go() { setTool('voronoi', false); toolL.clearLayers(); setDetail('<h2>Tangerang Raya</h2><p class="sub">Provinsi Banten, Indonesia</p><p style="font-size:14px">Kota Tangerang, Kabupaten Tangerang dan Kota Tangerang Selatan: wilayah penyangga di sisi barat Jakarta.</p>'); map.flyTo([-3, 112], 4.5, {duration: 1.4}); },
   p() { return `Peta ini bisa di-zoom keluar sampai skala dunia. Tangerang Raya berada di Provinsi Banten, di sisi barat Jakarta: <b>3 daerah, 49 kecamatan, ${fmt(totalPop() / 1e6, 2)} juta jiwa</b> (Sensus 2020). Pertanyaannya: apakah fasilitas kesehatannya tersebar sesuai sebaran penduduk?`; }},
  {t: 'Sebaran fasilitas kesehatan', go() { setTool('voronoi', false); toolL.clearLayers(); ['rs', 'puskesmas', 'klinik'].forEach(t => $('t-' + t).checked = true); drawPoints(); fitTng();
     setDetail(`<h2>${F.length} faskes terpetakan</h2><p class="sub">OpenStreetMap + geokode nama resmi puskesmas, Des 2026</p><div class="stats">${Object.keys(TYPES).map(t => `<div><b>${F.filter(f => f.jenis === t).length}</b><span>${TYPES[t].label.toLowerCase()}</span></div>`).join('')}</div>`); },
   p() { const kota = F.filter(f => f.wilayah !== 'Kabupaten Tangerang').length, lk = K.filter(k => k.properties.wilayah !== 'Kabupaten Tangerang').reduce((a, k) => a + k.properties.luas_km2, 0), la = K.reduce((a, k) => a + k.properties.luas_km2, 0);
     return `Terpetakan ${F.length} faskes: ${F.filter(f => f.jenis === 'rs').length} RS, ${F.filter(f => f.jenis === 'puskesmas').length} puskesmas, ${F.filter(f => f.jenis === 'klinik').length} klinik. <b>${fmt(100 * kota / F.length)}%</b> menumpuk di Kota Tangerang dan Tangsel, padahal luasnya hanya <b>${fmt(100 * lk / la)}%</b> dari wilayah.`; }},
  {t: 'Alat 1 · Wilayah layanan (Voronoi)', go() { $('t-klinik').checked = false; drawPoints(); $('v-set').value = 'puskesmas'; this._r = setTool('voronoi'); fitTng(); },
   p() { const r = this._r; return `Poligon Thiessen membagi wilayah ke puskesmas terdekat. Rata-rata satu puskesmas terpetakan menanggung <b>${rb(r.avg)} jiwa</b>. Beban terberat ada di <b>${esc(r.top.nama)}</b>: ≈ ${rb(r.top.penduduk)} jiwa di area ${fmt(r.top.luas_km2)} km².`; }},
  {t: 'Alat 2 · Peta kesenjangan (kernel density)', go() { $('h-layer').value = 'gap'; $('h-bw').value = 2; this._r = setTool('heat'); fitTng(); },
   p() { const r = this._r; return `Kepadatan penduduk dikalikan dengan kebalikan kepadatan faskes (kernel Gaussian 2 km). Warna gelap = banyak warga, sedikit layanan. Titik panas utama: <b>${r.top.map(esc).join(', ')}</b>.`; }},
  {t: 'Alat 3 · Rekomendasi lokasi baru', go() { $('m-n').value = 5; $('m-r').value = 2; $('m-rs').checked = true; this._r = setTool('mclp'); fitTng(); },
   p() { const r = this._r; return `Algoritma maximal covering memilih ${r.N} lokasi puskesmas baru (radius ${km(r.Rk)} km). Cakupan penduduk naik dari <b>${fmt(r.p0)}%</b> menjadi <b>${fmt(r.p1)}%</b> (+${rb(r.add)} jiwa). Usulan jatuh di ${r.kec.map(esc).join(', ')}.`; }},
  {t: 'Alat 4 · Analisis area', go() { setTool('area'); $('a-draw').textContent = 'Gambar ulang'; this._r = analyseArea([[-6.03, 106.50], [-6.03, 106.66], [-6.11, 106.66], [-6.11, 106.50]], true); },
   p() { const r = this._r; return `Contoh poligon di pesisir utara: luas <b>${fmt(r.area)} km²</b>, ≈ <b>${rb(r.pop)} jiwa</b>, tetapi yang terpetakan di dalamnya hanya ${r.pk} puskesmas dan ${r.rs} rumah sakit. Audiens bisa menggambar area apa pun dan langsung melihat angkanya.`; }},
  {t: 'Kesimpulan & catatan data', go() { $('h-layer').value = 'gap'; setTool('heat'); fitTng(); },
   p() { const h = STEPS[3]._r, m = STEPS[4]._r, L = lengkap(), tm = L.reduce((a, x) => a + x.n, 0), tr = L.reduce((a, x) => a + x.resmi, 0);
     return `Dua sudut pandang prioritas: kesenjangan tertinggi di kecamatan padat (<b>${(h?.top || []).map(esc).join(', ')}</b>), sedangkan optimasi cakupan memilih <b>${(m?.kec || []).map(esc).join(', ')}</b>. Data puskesmas sudah dilengkapi dari daftar resmi: <b>${tm} dari ${tr}</b> puskesmas terpetakan (${L.map(x => `${esc(x.short)} ${x.n}/${x.resmi}`).join(', ')}), dan setiap kecamatan kini punya minimal satu puskesmas. Langkah lanjut: tambahkan kapasitas layanan (jumlah dokter, jam buka) dari Dinas Kesehatan.`; }}];
let step = -1;
const totalPop = () => K.reduce((a, k) => a + k.properties.penduduk, 0);
function setDetail(h) { $('detail').innerHTML = h; }
function tourGo(i) {
  step = Math.max(0, Math.min(STEPS.length - 1, i)); const s = STEPS[step];
  s.go(); $('tour').hidden = false;
  $('tour-n').textContent = `Presentasi · ${step + 1} dari ${STEPS.length}`; $('tour-t').textContent = s.t; $('tour-p').innerHTML = s.p();
  $('tour-pips').innerHTML = STEPS.map((_, j) => `<i class="${j === step ? 'on' : ''}"></i>`).join('');
  $('tour-prev').disabled = step === 0; $('tour-next').textContent = step === STEPS.length - 1 ? 'Selesai' : 'Berikutnya →';
}
function tourEnd() { $('tour').hidden = true; step = -1; }

// ---------- boot ----------
async function load(u) { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); }
Promise.all(['kecamatan.geojson', 'faskes.geojson', 'grid.json', 'konteks.geojson', 'batas_luar.geojson', 'layanan.geojson', 'provinsi.geojson', 'dunia.topojson'].map(f => load(f)))
.then(([kj, fj, gj, cj, oj, vj, pj, wj]) => {
  K = kj.features; G = gj.cells; GM = gj;
  K.forEach((k, i) => { k.properties._i = i; kecOf[k.properties.nama] = k.properties.kode; });
  F = fj.features.map(f => ({...f.properties, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], kode: kecOf[f.properties.kecamatan]}));
  kstat = K.map(k => ({flag: !F.some(f => f.jenis === 'puskesmas' && f.kode === k.properties.kode)}));
  vj.features.forEach(f => (VOR[f.properties.set] ||= []).push(f));
  buildLattice(); renderLengkap();

  // peta dasar: dunia → provinsi → kab/kota sekitar
  const world = unwrap(topojson.feature(wj, wj.objects.countries));
  worldL = L.geoJSON(world, {pane: 'world', renderer: cv('world'), interactive: false}).addTo(map);
  world.features.forEach(f => { const nm = NAMA_NEGARA[f.properties.name]; if (!nm || !f.geometry) return;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    let best = null, ba = 0;
    polys.forEach(p => { const xs = p[0].map(c => c[0]), ys = p[0].map(c => c[1]); const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], a = (b[2] - b[0]) * (b[3] - b[1]); if (a > ba) { ba = a; best = b; } });
    if (best) L.tooltip({permanent: true, direction: 'center', className: 'lbl ctry', interactive: false}).setLatLng(nm === 'Indonesia' ? [-1.5, 117] : [(best[1] + best[3]) / 2, (best[0] + best[2]) / 2]).setContent(nm).addTo(lblCtry); });
  provL = L.geoJSON(pj, {pane: 'prov', renderer: cv('prov'), interactive: false}).addTo(map);
  pj.features.forEach(f => L.tooltip({permanent: true, direction: 'center', className: 'lbl prov', interactive: false}).setLatLng([f.properties.ly, f.properties.lx]).setContent(esc(f.properties.nama)).addTo(lblProv));
  ctxL = L.geoJSON(cj, {pane: 'ctx', interactive: false}).addTo(map);
  cj.features.forEach(f => L.tooltip({permanent: true, direction: 'center', className: 'lbl ctx', interactive: false}).setLatLng([f.properties.ly, f.properties.lx]).setContent(esc(f.properties.nama)).addTo(lblCtx));
  styleBase();

  kecL = L.geoJSON(kj, {pane: 'kec', style: kecStyle, onEachFeature: (f, l) => {
    l.bindTooltip(() => `<b>${esc(f.properties.nama)}</b> · ${esc(f.properties.wilayah.replace('Kabupaten ', 'Kab. '))}<br>${fmt(f.properties.penduduk)} jiwa${kstat[f.properties._i].flag ? '<br><i>belum ada data puskesmas</i>' : ''}`, {sticky: true});
  }}).addTo(map);
  L.geoJSON(oj, {pane: 'outl', interactive: false, style: {color: '#fff', weight: 7, opacity: .9, fill: false}}).addTo(map);
  outlL = L.geoJSON(oj, {pane: 'outl', interactive: false, style: {color: '#ff7a1a', weight: 3.5, fill: false}}).addTo(map);

  const sum = K.map(() => [0, 0, 0]);
  G.forEach(c => { sum[c[2]][0] += c[0]; sum[c[2]][1] += c[1]; sum[c[2]][2]++; });
  K.forEach((k, i) => { const s = sum[i]; if (s[2]) L.tooltip({permanent: true, direction: 'center', className: 'lbl', interactive: false}).setLatLng([s[1] / s[2], s[0] / s[2]]).setContent(esc(k.properties.nama)).addTo(lblKec); });
  const lbl = () => { const z = map.getZoom();
    [[lblKec, z >= 11.5], [lblCtx, z >= 9.5 && z < 13], [lblProv, z >= 5.5 && z < 9.5], [lblCtry, z >= 2.5 && z < 6]].forEach(([l, on]) => on ? map.addLayer(l) : map.removeLayer(l)); };
  map.on('zoomend', lbl);

  $('k-pop').textContent = fmt(totalPop() / 1e6, 2) + ' jt';
  $('k-fas').textContent = fmt(F.length);
  $('k-load').textContent = rb(totalPop() / F.filter(f => f.jenis === 'puskesmas').length);

  drawPoints(); fitTng(false); lbl();
  setTool('voronoi');

  // events
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => setTool(b.dataset.tool));
  $('v-set').onchange = rerun;
  $('h-layer').onchange = rerun;
  let tid; const deb = f => () => { clearTimeout(tid); tid = setTimeout(f, 150); };
  $('h-bw').addEventListener('input', () => { $('h-bw-o').textContent = km(+$('h-bw').value) + ' km'; deb(rerun)(); });
  ['m-n', 'm-r'].forEach(id => $(id).addEventListener('input', () => { $('m-n-o').textContent = $('m-n').value; $('m-r-o').textContent = km(+$('m-r').value) + ' km'; deb(rerun)(); }));
  $('m-rs').onchange = rerun; $('m-run').onclick = rerun;
  ['t-rs', 't-puskesmas', 't-klinik'].forEach(id => $(id).addEventListener('change', () => { drawPoints(); if (tool === 'heat') rerun(); }));
  $('a-draw').onclick = () => { if (tool !== 'area') setTool('area'); startDraw(); };
  $('a-done').onclick = finishDraw;
  $('a-clear').onclick = () => { drawing = false; drawL.clearLayers(); lastArea = null; map.doubleClickZoom.enable(); map.getContainer().style.cursor = ''; $('a-draw').textContent = 'Mulai gambar'; $('a-done').disabled = true; areaIntro(); };
  map.on('click', e => { if (drawing) addVertex(e.latlng); });
  map.on('dblclick', () => { if (drawing) finishDraw(); });
  $('q').addEventListener('input', search);
  $('bars').addEventListener('click', e => { const b = e.target.closest('.bar'); const r = b && $('bars')._rows?.[+b.dataset.j]; if (r?.go) { r.go(); $('stage').scrollIntoView({behavior: 'smooth', block: 'start'}); } });
  $('bars').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.closest('.bar')?.click(); });
  $('z-world').onclick = () => map.flyTo([5, 110], 2.5, {duration: 1.2});
  $('z-id').onclick = () => map.flyToBounds([[-11, 95], [6, 141]], {duration: 1.2});
  $('z-tng').onclick = () => fitTng();
  $('collapse').onclick = () => { const c = $('panel').classList.toggle('closed'); $('collapse').setAttribute('aria-expanded', !c); };
  $('fs').onclick = async () => { try { document.fullscreenElement ? await document.exitFullscreen() : await $('stage').requestFullscreen(); } catch (e) { $('stage').scrollIntoView({behavior: 'smooth'}); } };
  document.addEventListener('fullscreenchange', () => { $('fs').textContent = document.fullscreenElement ? 'Keluar layar penuh' : 'Layar penuh'; setTimeout(() => map.invalidateSize(), 120); });
  $('tour-start').onclick = () => { $('stage').scrollIntoView({behavior: 'smooth', block: 'start'}); tourGo(0); };
  $('tour-next').onclick = () => step === STEPS.length - 1 ? tourEnd() : tourGo(step + 1);
  $('tour-prev').onclick = () => tourGo(step - 1);
  $('tour-x').onclick = tourEnd;
  document.addEventListener('keydown', e => {
    if (step < 0 || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); $('tour-next').click(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); if (step > 0) tourGo(step - 1); }
    else if (e.key === 'Escape') tourEnd();
  });
  new ResizeObserver(() => map.invalidateSize()).observe($('stage'));
}).catch(err => { console.error(err); $('map').innerHTML = `<p style="padding:20px">Gagal memuat data (${esc(err.message)}). Jalankan lewat server lokal atau Vercel, bukan dengan membuka file langsung.</p>`; });
}
