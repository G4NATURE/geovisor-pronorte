"""
EXPORTAR CAPAS DE UN GEOPAQUETE A FLATGEOBUF (.fgb) PARA LA WEB
Se ejecuta en la CONSOLA DE PYTHON DE QGIS (no hace falta instalar nada).

Pasos:
  1. QGIS > menú Complementos > Consola de Python.
  2. En la consola, botón «Mostrar editor» (ícono de hoja con lápiz).
  3. Botón «Abrir script…» y elegí este archivo.
  4. Cambiá las dos rutas de abajo (GEOPAQUETE y CARPETA_SALIDA).
  5. Botón «Ejecutar script» (triángulo verde).

Qué hace con cada capa del geopaquete:
  - La reproyecta a WGS 84 (EPSG:4326), que es lo que lee el visor.
  - Le agrega índice espacial (el visor puede pedir solo lo que se ve).
  - Le pone un nombre de archivo sin espacios ni tildes, apto para URL.
  - Si la capa figura en CAMPOS_A_PUBLICAR, copia solo esos campos
    (el resto, p. ej. catastro, finca o contactos, no sale del geopaquete).
  - Escribe una tabla «capas_exportadas.csv» con nombre original -> archivo.
No modifica el geopaquete original.
"""
import csv, os, re, unicodedata
from osgeo import gdal, ogr

# ======= CAMBIÁ ESTAS DOS RUTAS =======
GEOPAQUETE = r"C:\PRONORTE\PRONORTE.gpkg"
CARPETA_SALIDA = r"C:\PRONORTE\web\vector"
# Si querés exportar solo algunas capas, escribí sus nombres exactos acá
# (como aparecen en QGIS). Lista vacía = todas las capas.
SOLO_ESTAS_CAPAS = []
# PRIVACIDAD: los .fgb publicados en R2 se pueden descargar completos.
# Para cada capa, listá SOLO los campos que se van a publicar (los mismos que
# muestra la ficha en config-capas.json). Los demás no se copian al .fgb.
# Una capa que no figure acá se exporta con todos sus campos.
CAMPOS_A_PUBLICAR = {
    # Fichas acordadas el 09/12/2026 (SAF.gpkg)
    "Maíz - Idoneidad de parcelas": [
        "depto_nom", "cat_g7", "clase_g7", "nivel_pol", "pct_maiz_a", "ha_maiz",
        "ha_maiz_ap", "ha_maiz_no", "ha_parcela", "pct_dispon", "categoria"],
    "Potenciales actores SAF - Sector forestoindustrial": ["capa_ori"],
    "Potenciales actores SAF - Otros": [
        "nombre_org", "sigla", "grupo_acto", "sede", "domicilio", "tipo_actor"],
}
# ======================================

gdal.UseExceptions()


def nombre_archivo(nombre):
    """'Plantas - Refinerías y biodigestoras' -> 'plantas_refinerias_y_biodigestoras'"""
    s = unicodedata.normalize("NFKD", nombre).encode("ascii", "ignore").decode()
    s = re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_").lower()
    return s or "capa"


os.makedirs(CARPETA_SALIDA, exist_ok=True)
fuente = ogr.Open(GEOPAQUETE)
capas = [fuente.GetLayer(i).GetName() for i in range(fuente.GetLayerCount())]
fuente = None

registro = []
for capa in capas:
    if SOLO_ESTAS_CAPAS and capa not in SOLO_ESTAS_CAPAS:
        continue
    salida = os.path.join(CARPETA_SALIDA, nombre_archivo(capa) + ".fgb")
    if os.path.exists(salida):
        os.remove(salida)
    extra = {}
    if capa in CAMPOS_A_PUBLICAR:
        extra["selectFields"] = CAMPOS_A_PUBLICAR[capa]
    try:
        gdal.VectorTranslate(
            salida, GEOPAQUETE,
            format="FlatGeobuf",
            layers=[capa],
            **extra,
            layerName=nombre_archivo(capa),
            dstSRS="EPSG:4326",
            reproject=True,
            layerCreationOptions=["SPATIAL_INDEX=YES"],
            skipFailures=True,   # saltea elementos sin geometría (FlatGeobuf no los admite)
        )
        mb = os.path.getsize(salida) / 1024 / 1024
        registro.append((capa, os.path.basename(salida), f"{mb:.1f}"))
        print(f"OK   {capa}  ->  {os.path.basename(salida)}  ({mb:.1f} MB)")
    except Exception as err:  # una capa con problemas no frena a las demás
        registro.append((capa, "ERROR", str(err)))
        print(f"ERROR en {capa}: {err}")

with open(os.path.join(CARPETA_SALIDA, "capas_exportadas.csv"), "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["capa_en_geopaquete", "archivo_fgb", "tamano_MB_o_error"])
    w.writerows(registro)
print("\nListo. Revisá capas_exportadas.csv en", CARPETA_SALIDA)
print("Consejo: capas de más de ~20 MB -> en config-capas.json usá \"carga\": \"por_vista\".")
