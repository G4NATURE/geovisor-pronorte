"""
CONVERTIR RÁSTERES (.tif) A COG (Cloud Optimized GeoTIFF) PARA LA WEB
Se ejecuta en la CONSOLA DE PYTHON DE QGIS, igual que exportar_gpkg_a_fgb.py.

Qué hace con cada .tif de la carpeta de entrada:
  - Lo reproyecta a Web Mercator (EPSG:3857) en teselas de 256 px
    (TILING_SCHEME=GoogleMapsCompatible), que es lo que el visor lee más rápido.
  - Comprime sin pérdida (DEFLATE) y crea las «pirámides» (vistas reducidas).
  - Rásteres de CLASES (números enteros, p. ej. 1 = apta, 2 = no apta) se
    remuestrean por vecino más cercano: NUNCA mezcla clases.
  - Rásteres CONTINUOS (decimales, p. ej. mapas de calor) se remuestrean
    en forma bilineal (se ven suaves).
No modifica los archivos originales.
"""
import os
from osgeo import gdal

# ======= CAMBIÁ ESTAS DOS RUTAS =======
CARPETA_ENTRADA = r"C:\PRONORTE\raster"
CARPETA_SALIDA = r"C:\PRONORTE\web\raster"
# ======================================

gdal.UseExceptions()
os.makedirs(CARPETA_SALIDA, exist_ok=True)
ENTEROS = {gdal.GDT_Byte, gdal.GDT_UInt16, gdal.GDT_Int16, gdal.GDT_UInt32, gdal.GDT_Int32}

for nombre in sorted(os.listdir(CARPETA_ENTRADA)):
    if not nombre.lower().endswith((".tif", ".tiff")):
        continue
    entrada = os.path.join(CARPETA_ENTRADA, nombre)
    salida = os.path.join(CARPETA_SALIDA, os.path.splitext(nombre)[0] + "_COG.tif")
    ds = gdal.Open(entrada)
    tipo = ds.GetRasterBand(1).DataType
    ds = None
    remuestreo = "NEAREST" if tipo in ENTEROS else "BILINEAR"
    print(f"Convirtiendo {nombre} (remuestreo {remuestreo})…")
    gdal.Translate(
        salida, entrada, format="COG",
        creationOptions=[
            "TILING_SCHEME=GoogleMapsCompatible",
            "COMPRESS=DEFLATE",
            "PREDICTOR=YES",
            f"RESAMPLING={remuestreo}",
            f"OVERVIEW_RESAMPLING={remuestreo}",
            "BLOCKSIZE=256",
            "BIGTIFF=IF_SAFER",
            "NUM_THREADS=ALL_CPUS",
        ],
    )
    print(f"  OK -> {os.path.basename(salida)}  ({os.path.getsize(salida) / 1024 / 1024:.1f} MB)")
print("\nListo.")
