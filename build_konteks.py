"""Membuat data/konteks.geojson: kabupaten/kota di sekitar Tangerang Raya (untuk peta dasar).
Input: shapefile 'Batas Kecamatan' dari repo Alf-Anas/batas-administrasi-indonesia (folder 2020)."""
import os, sys, geopandas as gpd
from shapely.geometry import box
HERE = os.path.dirname(os.path.abspath(__file__))
shp = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'input', 'Batas Kecamatan.shp')
NAMA = {'3101':'Kep. Seribu','3171':'Jakarta Pusat','3172':'Jakarta Utara','3173':'Jakarta Barat','3174':'Jakarta Selatan',
        '3175':'Jakarta Timur','3201':'Kab. Bogor','3202':'Kab. Sukabumi','3203':'Kab. Cianjur','3215':'Kab. Karawang',
        '3216':'Kab. Bekasi','3271':'Kota Bogor','3275':'Kota Bekasi','3276':'Kota Depok','3601':'Kab. Pandeglang',
        '3602':'Kab. Lebak','3604':'Kab. Serang','3672':'Kota Cilegon','3673':'Kota Serang'}
B = box(106.05, -6.75, 107.15, -5.80)
g = gpd.read_file(shp)
g = g[g.Kode_Kab.isin(NAMA)].dissolve(by='Kode_Kab', as_index=False)
g['geometry'] = g.geometry.buffer(0).intersection(B)
g = g[~g.is_empty]
g['nama'] = g.Kode_Kab.map(NAMA)
u = g.to_crs(32748)
g['geometry'] = u.simplify(120).to_crs(4326)
lp = u.representative_point().to_crs(4326)
g['lx'] = lp.x.round(4); g['ly'] = lp.y.round(4)
g[['nama', 'lx', 'ly', 'geometry']].to_file(os.path.join(HERE, '..', 'data', 'konteks.geojson'), driver='GeoJSON', COORDINATE_PRECISION=4)
print(len(g), 'wilayah konteks')
