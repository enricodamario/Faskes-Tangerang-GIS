# Perencana Lokasi Faskes Tangerang Raya

Web GIS untuk menganalisis dan merencanakan lokasi fasilitas kesehatan (RS, puskesmas, klinik) di 49 kecamatan Kota Tangerang, Kabupaten Tangerang dan Kota Tangerang Selatan, di atas peta dunia yang bisa di-zoom out.

## Empat alat analisis spasial

| Alat | Teknik GIS | Pertanyaan yang dijawab |
|---|---|---|
| 1. Wilayah layanan | Poligon Voronoi / Thiessen + agregasi penduduk grid | Berapa warga yang dilayani tiap faskes? Faskes mana yang paling terbebani? |
| 2. Kepadatan | Kernel Density Estimation (Gaussian, bandwidth bisa diatur), raster | Di mana faskes berkumpul? Di mana penduduk padat tapi faskes jarang (indeks kesenjangan)? |
| 3. Lokasi baru | Maximal Covering Location Problem (algoritma greedy) | Di mana N puskesmas baru sebaiknya dibangun agar cakupan penduduk naik paling banyak? |
| 4. Analisis area | Spatial query: point-in-polygon, luas, keliling | Berapa penduduk dan faskes di dalam area yang digambar pengguna? |

Fitur lain: peta dunia → Indonesia (34 provinsi) → Jabodetabek → Tangerang Raya (tombol lompat skala), mode presentasi 7 langkah (panah ←/→, Esc), layar penuh, pencarian, penanda kecamatan tanpa data puskesmas.

## Struktur

```
index.html, style.css, app.js     aplikasi (Leaflet + JavaScript murni, tanpa build step)
data/
  dunia.topojson      negara dunia (Natural Earth via world-atlas, skala 1:50 jt)
  provinsi.geojson    34 provinsi Indonesia (dari batas kecamatan Kemendagri)
  konteks.geojson     19 kab/kota di sekitar Tangerang Raya
  batas_luar.geojson  batas luar Tangerang Raya (sorotan)
  kecamatan.geojson   49 kecamatan + penduduk SP2020, luas, kepadatan
  faskes.geojson      262 titik faskes (80 RS, 115 puskesmas, 67 klinik); kolom `sumber` = OSM atau geokode
  layanan.geojson     poligon Thiessen untuk 3 himpunan (puskesmas, rs, semua) + penduduk dilayani
  grid.json           8.598 sel 400 m: [lon, lat, kecamatan, penduduk, jarak RS/puskesmas/klinik (x10 m), ix, iy]
scripts/
  build_data.py       kecamatan, faskes, grid, batas luar, Voronoi (GeoPandas, Shapely, SciPy)
  build_konteks.py    kab/kota sekitar
  build_peta_dasar.py provinsi + salin peta dunia
```

## Menjalankan & deploy

Buka lewat server (data dimuat dengan `fetch()`):

```bash
python -m http.server 8000   # lalu buka http://localhost:8000
```

Deploy: upload folder ke GitHub → vercel.com → Add New → Project → Framework Preset **Other** → Deploy.

## Tips presentasi

1. Buka hasil deploy Vercel (peta dasar Esri tampil di sana), klik **Layar penuh**, lalu **Mulai presentasi**.
2. Tur dimulai dari skala Asia Tenggara lalu masuk ke Tangerang, lalu demo keempat alat satu per satu.
3. Setelah tur, demo langsung: ganti himpunan Voronoi ke RS, geser bandwidth kernel, ubah jumlah puskesmas baru, dan gambar area di lokasi yang dikenal audiens.
4. Sampaikan keterbatasan data (langkah 7) sebagai temuan.

## Keterbatasan

- Puskesmas sudah dilengkapi: 115 dari 118 puskesmas resmi terpetakan (Kota Tangerang 39/39, Tangsel 33/35, Kab. Tangerang 43/44). 76 di antaranya digeokode dari nama resmi lewat Google Maps (`scripts/input/puskesmas_geocode.tsv`), sisanya dari OSM. Lokasi hasil geokode akurat sampai tingkat gedung, tetapi tetap layak dicek ulang.
- RS dan klinik masih dari OSM saja, jadi jumlah klinik kemungkinan lebih sedikit dari kenyataan.
- Penduduk diasumsikan merata dalam kecamatan (SP2020).
- Semua jarak garis lurus, bukan rute jalan.

## Sumber data

Batas wilayah: Kemendagri (repo Alf-Anas/batas-administrasi-indonesia). Negara dunia: Natural Earth (npm world-atlas). Penduduk: BPS, Sensus Penduduk 2020. Faskes: OpenStreetMap (ODbL), Overpass API, 20–22 Des 2026; koordinat puskesmas tambahan dari Google Maps (Des 2026).
