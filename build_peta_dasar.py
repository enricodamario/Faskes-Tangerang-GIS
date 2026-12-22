"""Peta dasar dunia: provinsi Indonesia (dari shapefile kecamatan Kemendagri) + negara dunia (world-atlas, Natural Earth)."""
import os, sys, shutil, geopandas as gpd
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '..', 'data')
shp = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'input', 'Batas Kecamatan.shp')
world = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'input', 'countries-50m.json')
g = gpd.read_file(shp); g = g[g.Provinsi.notna()]
p = g.dissolve(by='Provinsi', as_index=False)
p['geometry'] = p.geometry.buffer(0).simplify(0.012)
p = p[~p.is_empty]
lp = p.representative_point()
p['nama'] = p.Provinsi.str.title().str.replace('Dki', 'DKI').str.replace('Di ', 'DI ')
p['lx'] = lp.x.round(3); p['ly'] = lp.y.round(3)
p[['nama', 'lx', 'ly', 'geometry']].to_file(os.path.join(OUT, 'provinsi.geojson'), driver='GeoJSON', COORDINATE_PRECISION=3)
shutil.copy(world, os.path.join(OUT, 'dunia.topojson'))
print(len(p), 'provinsi')
