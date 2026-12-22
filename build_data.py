import re, json, math, os
HERE=os.path.dirname(os.path.abspath(__file__))
import geopandas as gpd, pandas as pd, numpy as np
from shapely.geometry import Point, box
from shapely.ops import unary_union

OUT=os.path.join(HERE,'..','data')+os.sep
# ---- kecamatan + penduduk (Sensus Penduduk 2020, BPS via Wikipedia) ----
pop2020={ # Kota Tangerang
'TANGERANG':153859,'JATIUWUNG':102053,'BATUCEPER':92044,'BENDA':83526,'CIPONDOH':248212,'CILEDUG':164151,
'KARAWACI':184388,'PERIUK':141003,'CIBODAS':147279,'NEGLASARI':115520,'PINANG':180131,'KARANGTENGAH':117721,'LARANGAN':165599,
# Tangsel
'SERPONG':154744,'SERPONGUTARA':134008,'PONDOKAREN':294996,'CIPUTAT':202722,'CIPUTATTIMUR':172139,'PAMULANG':305563,'SETU':84178,
# Kab Tangerang
'CISOKA':96433,'SOLEAR':95521,'TIGARAKSA':155557,'JAMBE':51136,'CIKUPA':208302,'PANONGAN':130489,'CURUG':174867,'KELAPADUA':169340,
'LEGOK':118391,'PAGEDANGAN':107897,'CISAUK':90846,'BALARAJA':119409,'JAYANTI':65545,'SUKAMULYA':69275,'KRESEK':68039,'GUNUNGKALER':51102,
'KRONJO':61719,'MEKARBARU':41329,'PASARKEMIS':273659,'SINDANGJAYA':91170,'MAUK':85573,'KEMIRI':48061,'SUKADIRI':63489,'RAJEG':190946,
'SEPATAN':116690,'SEPATANTIMUR':105578,'PAKUHAJI':119050,'TELUKNAGA':160946,'KOSAMBI':115260}
kabname={'3603':'Kabupaten Tangerang','3671':'Kota Tangerang','3674':'Kota Tangerang Selatan'}
k=gpd.read_file(os.path.join(HERE,'input','tng_kec_raw.geojson'))
k=k.dissolve(by='Kode_Kec',as_index=False,aggfunc='first')
k['key']=k.Kecamatan.str.upper().str.replace(' ','')
assert set(k.key)==set(pop2020), set(k.key)^set(pop2020)
k['nama']=k.Kecamatan.str.title()
k['wilayah']=k.Kode_Kab.map(kabname)
k['penduduk']=k.key.map(pop2020)
utm=k.to_crs(32748)
k['luas_km2']=(utm.area/1e6).round(2)
k['kepadatan']=(k.penduduk/k.luas_km2).round(0)

# ---- faskes ----
rows=[l.rstrip('\n').split('|') for l in open(os.path.join(HERE,'input','faskes_osm.txt'),encoding='utf8') if l.strip()]
f=pd.DataFrame(rows,columns=['lon','lat','amenity','nama'])
f[['lon','lat']]=f[['lon','lat']].astype(float)
f['sumber']='OpenStreetMap'
# titik OSM yang keliru: Puskesmas Panongan ganda (~1,3 km dari lokasi sebenarnya di dekat kantor kecamatan)
f=f[~((f.nama=='Puskesmas Panongan')&((f.lon-106.52216).abs()<1e-4))]
# puskesmas hasil geokode nama resmi (Perwal/Dinkes) lewat Google Maps -> diletakkan di depan agar menang saat dedupe
gc=pd.read_csv(os.path.join(HERE,'input','puskesmas_geocode.tsv'),sep='\t')
gc=pd.DataFrame({'lon':gc.lon,'lat':gc.lat,'amenity':'clinic','nama':gc.nama,'sumber':'Geokode nama resmi (Google Maps)'})
f=pd.concat([gc,f],ignore_index=True)
drop=re.compile(r'universitas|totok|akupunktur|^uks|posbindu|polindes|^smiling$|^igd ',re.I)
f=f[~f.nama.str.contains(drop)]
def cls(r):
    n=r.nama.lower()
    if re.search(r'pembantu|pustu',n): return 'klinik'   # puskesmas pembantu bukan puskesmas induk
    if re.search(r'puske?s?mas|pusk?emas',n): return 'puskesmas'
    if re.search(r'\b(rs|rsu|rsia|rsud|rsb|rsi|rsup)\b|rumah sakit|hospital|rumah bersalin',n) and 'clinic' not in n and 'klinik' not in n: return 'rs'
    return 'klinik'
f['jenis']=f.apply(cls,axis=1)
g=gpd.GeoDataFrame(f,geometry=gpd.points_from_xy(f.lon,f.lat),crs=4326)
g=gpd.sjoin(g,k[['Kode_Kec','nama','wilayah','geometry']].rename(columns={'nama':'kecamatan'}),predicate='within',how='inner').drop(columns='index_right')
gu=g.to_crs(32748)
# dedupe: same jenis within 80 m (rs/puskesmas) or same name within 150 m
keep=[];pts=gu.geometry.values;J=gu.jenis.values;N=gu.nama.str.lower().str.replace(r'[^a-z]','',regex=True).values
for i in range(len(gu)):
    dup=False
    for j in keep:
        d=pts[i].distance(pts[j])
        lim=250 if J[i]=='puskesmas' else 80   # titik geokode vs OSM untuk puskesmas yang sama bisa selisih ratusan meter
        if (J[i]==J[j] and J[i]!='klinik' and d<lim) or (N[i]==N[j] and d<150): dup=True;break
    if not dup: keep.append(i)
g=g.iloc[keep].reset_index(drop=True)
g['id']=range(1,len(g)+1)
print(g.jenis.value_counts().to_dict(), len(g))

# ---- per-kecamatan counts ----
for t in ['rs','puskesmas','klinik']:
    c=g[g.jenis==t].groupby('Kode_Kec').size()
    k['n_'+t]=k.Kode_Kec.map(c).fillna(0).astype(int)
k['n_total']=k.n_rs+k.n_puskesmas+k.n_klinik

# ---- grid analysis (400 m cells), population spread uniformly within kecamatan ----
ku=k.to_crs(32748)
minx,miny,maxx,maxy=ku.total_bounds; S=400
xs=np.arange(minx+S/2,maxx,S); ys=np.arange(miny+S/2,maxy,S)
X,Y=np.meshgrid(xs,ys)
cp=gpd.GeoDataFrame(geometry=gpd.points_from_xy(X.ravel(),Y.ravel()),crs=32748)
cp=gpd.sjoin(cp,ku[['Kode_Kec','geometry']],predicate='within').drop(columns='index_right')
cnt=cp.groupby('Kode_Kec').size()
fu=g.to_crs(32748)
from scipy.spatial import cKDTree
for t in ['rs','puskesmas','klinik']:
    sub=fu[fu.jenis==t]
    tree=cKDTree(np.c_[sub.geometry.x,sub.geometry.y])
    d,_=tree.query(np.c_[cp.geometry.x,cp.geometry.y])
    cp['d_'+t]=d
allt=cKDTree(np.c_[fu.geometry.x,fu.geometry.y]); cp['d_all'],_=allt.query(np.c_[cp.geometry.x,cp.geometry.y])
kec_idx={c:i for i,c in enumerate(k.Kode_Kec)}
cp['ki']=cp.Kode_Kec.map(kec_idx)
cp['w']=cp.Kode_Kec.map(lambda c: pop2020[k.set_index('Kode_Kec').loc[c,'key']]/cnt[c])
ll=cp.to_crs(4326)
cp['ix']=np.round((cp.geometry.x-xs[0])/S).astype(int); cp['iy']=np.round((cp.geometry.y-ys[0])/S).astype(int)
# sudut grid (lat/lon) untuk overlay raster: pusat sel pojok kiri-bawah & kanan-atas
from pyproj import Transformer
tr=Transformer.from_crs(32748,4326,always_xy=True)
sw=tr.transform(xs[0]-S/2,ys[0]-S/2); ne=tr.transform(xs[-1]+S/2,ys[-1]+S/2)
grid={'cell_m':S,'nx':len(xs),'ny':len(ys),'bounds':[[round(sw[1],6),round(sw[0],6)],[round(ne[1],6),round(ne[0],6)]],
      'cells':[[round(p.x,5),round(p.y,5),int(r.ki),int(round(r.w)),int(r.d_rs//10),int(r.d_puskesmas//10),int(r.d_klinik//10),int(r.ix),int(r.iy)] for p,(_,r) in zip(ll.geometry,cp.iterrows())],
      'fields':['lon','lat','kec_index','penduduk_est','jarak_rs_10m','jarak_puskesmas_10m','jarak_klinik_10m','ix','iy']}
# avg distance to nearest puskesmas weighted by pop
k['rata_jarak_puskesmas_km']=k.Kode_Kec.map(cp.groupby('Kode_Kec').apply(lambda d: np.average(d.d_puskesmas,weights=d.w)/1000)).round(2)
k['rata_jarak_rs_km']=k.Kode_Kec.map(cp.groupby('Kode_Kec').apply(lambda d: np.average(d.d_rs,weights=d.w)/1000)).round(2)
print('cells',len(cp))

# ---- write ----
kk=k[['Kode_Kec','nama','wilayah','penduduk','luas_km2','kepadatan','n_rs','n_puskesmas','n_klinik','n_total','rata_jarak_puskesmas_km','rata_jarak_rs_km','geometry']].rename(columns={'Kode_Kec':'kode'})
kk=kk.reset_index(drop=True)
kk['geometry']=kk.to_crs(32748).simplify(40).to_crs(4326)
kk.to_file(OUT+'kecamatan.geojson',driver='GeoJSON',COORDINATE_PRECISION=5)
outline=gpd.GeoDataFrame({'nama':['Tangerang Raya']},geometry=[__import__('shapely').geometry.Polygon(max((lambda u: list(u.geoms) if u.geom_type=='MultiPolygon' else [u])(kk.to_crs(32748).buffer(60).union_all().buffer(-60)),key=lambda q:q.area).exterior).simplify(40)],crs=32748).to_crs(4326)
outline.to_file(OUT+'batas_luar.geojson',driver='GeoJSON',COORDINATE_PRECISION=5)
ff=g[['id','nama','jenis','kecamatan','wilayah','sumber','geometry']]
ff.to_file(OUT+'faskes.geojson',driver='GeoJSON',COORDINATE_PRECISION=5)
json.dump(grid,open(OUT+'grid.json','w'),separators=(',',':'))
print(kk.drop(columns='geometry').sort_values('rata_jarak_puskesmas_km').to_string())

# ---- wilayah layanan (Voronoi / Thiessen) per himpunan faskes ----
from shapely.ops import voronoi_diagram
from shapely.geometry import MultiPoint
region=outline.to_crs(32748).geometry.iloc[0]
fu=g.to_crs(32748).reset_index(drop=True)
SETS={'puskesmas':['puskesmas'],'rs':['rs'],'semua':['rs','puskesmas','klinik']}
cxy=np.c_[cp.geometry.x,cp.geometry.y]; cw=cp.w.values
feats=[]
for name,types in SETS.items():
    sub=fu[fu.jenis.isin(types)].copy()
    sub['key']=sub.geometry.x.round(0).astype(str)+','+sub.geometry.y.round(0).astype(str)
    sub=sub.drop_duplicates('key').reset_index(drop=True)
    tree=cKDTree(np.c_[sub.geometry.x,sub.geometry.y]); dd,ii=tree.query(cxy)
    popserv=np.bincount(ii,weights=cw,minlength=len(sub)); ncell=np.bincount(ii,minlength=len(sub))
    far=np.array([dd[ii==j].max() if (ii==j).any() else 0 for j in range(len(sub))])
    vd=voronoi_diagram(MultiPoint(list(sub.geometry)),envelope=region.buffer(5000))
    for poly in vd.geoms:
        j=[k for k,pt in enumerate(sub.geometry) if poly.contains(pt)]
        if not j: continue
        j=j[0]; cl=poly.intersection(region)
        if cl.is_empty: continue
        r=sub.iloc[j]
        feats.append({'set':name,'fid':int(r.id),'nama':r.nama,'jenis':r.jenis,'kecamatan':r.kecamatan,
                      'penduduk':int(round(popserv[j])),'luas_km2':round(cl.area/1e6,1),'jarak_maks_km':round(far[j]/1000,1),'geometry':cl.simplify(60)})
vg=gpd.GeoDataFrame(feats,crs=32748).to_crs(4326)
vg.to_file(OUT+'layanan.geojson',driver='GeoJSON',COORDINATE_PRECISION=5)
print('voronoi',vg.groupby('set').size().to_dict(), 'max beban', vg.groupby('set').penduduk.max().to_dict())
