# Geovisualizador PRONORTE · Manual técnico

Guía de mantenimiento del visor: cómo está armado, cómo se agregan, editan y borran capas, y qué se decidió en cada versión. La presentación para quienes usan el visor está en [README.md](README.md).

La página, las capas vectoriales y los rásteres (COG) se publican en **GitHub Pages**, desde la carpeta `datos/`. Un ráster de 25 MB o más tendría que ir a **Cloudflare R2** (secciones 4 y 5).

> **Estado: versión 1.9 (28/12/2026): v1.8 con el foco en un municipio (con Municipios encendida, un clic en un municipio deja las demás capas al 40 % fuera de él y marca su contorno en magenta).**
>
> Antes: versión 1.8 (28/12/2026): v1.7 con el botón «Imprimir» (hoja A4 horizontal con escala numérica y leyenda) y los nombres de Departamentos y Municipios sobre el mapa desde 100 km.**
>
> Antes: versión 1.7 (23/12/2026): v1.6 con el enlace «Abrir metadatos» en cada capa.**
>
> Antes: versión 1.6 (23/12/2026): v1.5 sin buscador, con zoom por escalas fijas y una herramienta de medición propia.**
>
> Antes: versión 1.5 (19/12/2026): v1.4 + pérdida de vegetación 1990–2007 y 2008–2025 en PRONORTE → SAF → Área potencial neta.**
>
> Antes: versión 1.4 (16/12/2026), con capas vectoriales, rásteres SAF, rásteres del INTA, orden de capas elegido por el usuario y litros de SAF por municipio (Entregable G8).**
> - v1.4: carpeta PRONORTE → SAF organizada por biomasa y 6 capas nuevas de litros de SAF por municipio (maíz y caña de azúcar, 3 escenarios cada uno), a partir de `G8_SAF_produccion.gpkg`.
> - v1.3: bloque «Capas encendidas» arriba del panel, con flechas para subir o bajar cada capa encendida (también rásteres sobre vectores) y una cruz para apagarla.
> - v1.2: 6 rásteres del INTA en `datos/` (17,8 MB): cultivos de verano 2024/25 e invierno 2024 (Mapa Nacional de Cultivos) en Industria y servicios → Actividad agropecuaria, y textura del suelo a 0–15, 15–30, 30–60 y 60–100 cm en Geografía física → Edafología.
> - 11 rásteres COG en `datos/` (102 MB; el mayor, 17,4 MB): 6 mapas de calor (maíz, caña, barbecho, RABD, RABE, RALEG) y 5 de aptitud (área potencial neta, maíz, caña, barbecho y residuos forestales), en PRONORTE → SAF. Todos van en GitHub: ninguno llega a 25 MB, así que por ahora no hace falta R2.
> - 46 capas de `PRONORTE_v1.1.gpkg` en 53 entradas del panel: Tipos de suelo tiene 5 vistas, una por `.qml`; Hogares, 3; Laborales, 2.
> - Las capas están en la carpeta `datos/` (66 MB en total; la más pesada, OTBN 2025, pesa 10,8 MB).
> - Panel: primero la carpeta PRONORTE (SAF, Plan Hídrico Ruta 40, Consorcios tabacaleros) y debajo las clases y subclases del Catálogo de Objetos Geográficos de IDERA v2.2 (septiembre de 2025).
> - Simbología tomada de los `.qml`: colores, bordes, formas de los puntos, rayados y reglas.
> - Todas arrancan apagadas y las carpetas, plegadas.
> - Los archivos publicados llevan solo los campos que muestra cada ficha.
> - No se publican las 5 capas de referencia (Países, Provincias, Límites interprovinciales, Límite internacional y Parcelario urbano). Tampoco Salta Forestal – Área de influencia ni la capa de 58 plantas.

---

## Índice

1. [Qué hay en esta carpeta](#1-qué-hay-en-esta-carpeta)
2. [Probarlo en tu computadora](#2-probarlo-en-tu-computadora)
3. [Preparar los datos: por qué FlatGeobuf y COG](#3-preparar-los-datos)
4. [Subir los datos a Cloudflare R2](#4-subir-los-datos-a-cloudflare-r2)
5. [Configurar CORS en R2](#5-configurar-cors-en-r2)
6. [Agregar capas reales en config-capas.json](#6-agregar-capas-reales-en-config-capasjson)
7. [Publicar en GitHub Pages y obtener la URL](#7-publicar-en-github-pages)
8. [Actualizar el visor más adelante](#8-actualizar-el-visor)
9. [Problemas frecuentes](#9-problemas-frecuentes)
10. [Decisiones tomadas y pendientes](#10-decisiones-tomadas-y-pendientes)

---

## 1. Qué hay en esta carpeta

### Repositorio de GitHub (lo que se publica en GitHub Pages)

```
geovisor-pronorte/
├── index.html              ← estructura de la página (barra, panel, mapa, pie)
├── styles.css              ← colores, tipografías y medidas del manual de identidad
├── app.js                  ← lógica del visor (no hace falta tocarlo)
├── config-capas.json       ← CATÁLOGO DE CAPAS: lo único que vas a editar seguido
├── .nojekyll               ← le indica a GitHub Pages que publique los archivos tal cual
├── README.md               ← esta guía
├── assets/
│   ├── logo-pronorte.png
│   ├── logo-impacto-verde.png
│   └── banner-colaboradores.png
├── datos/                  ← 44 capas en FlatGeobuf (.fgb), una por capa del geopaquete
│   ├── areas_protegidas.fgb
│   ├── …
│   └── suelos_inta.fgb      (la usan las 5 vistas de Tipos de suelo)
└── herramientas/           ← scripts de ayuda (no los usa la página)
    ├── servidor_local.py
    ├── construir_visor.py     ← regenera datos/ y config-capas.json desde el geopaquete y los .qml
    ├── qml_a_estilo.py        ← lo usa construir_visor.py para leer los .qml
    ├── exportar_gpkg_a_fgb.py
    └── convertir_raster_a_cog.py
```

**Logos:** los archivos son PNG extraídos del manual de identidad. Si la Fundación entrega versiones SVG, copialas en `assets/` y cambiá la extensión en `index.html` (está comentado dónde).

### Bucket de Cloudflare R2 (los datos pesados)

```
pronorte-geodatos/          ← nombre sugerido del bucket
├── raster/                 ← COG: *_COG.tif  (~3,5 GB en total)
└── vector/                 ← FlatGeobuf: *.fgb (~450 MB en total)
```

Así, cada archivo queda con una dirección pública como:
`https://pub-XXXXXXXX.r2.dev/vector/maiz_idoneidad_parcelas_SAF_G7.fgb`

---

## 2. Probarlo en tu computadora

Si abrís `index.html` con doble clic, **no funciona**: el navegador bloquea la lectura de `config-capas.json`. Hace falta un servidor local. Ya viene uno en la carpeta `herramientas`.

1. Abrí la carpeta del geovisualizador en el Explorador de archivos de Windows.
2. Hacé clic en la barra de dirección, escribí `cmd` y apretá **Enter**. Se abre una ventana negra en esa carpeta.
3. Escribí lo siguiente y apretá **Enter**:
   ```
   python herramientas\servidor_local.py
   ```
   *Si Windows dice que no encuentra `python`, abrí **OSGeo4W Shell** (viene con QGIS; buscalo en el menú Inicio), andá a la carpeta con `cd "C:\ruta\a\geovisor-pronorte"` y repetí el comando.*
4. Abrí el navegador en **http://localhost:8000**.
5. Para apagarlo: en la ventana negra, **Ctrl + C**.

> Usá este servidor y no `python -m http.server`: el servidor común de Python no acepta pedidos por rangos de bytes, y sin ellos los rásteres COG no se dibujan.

---

## 3. Preparar los datos

### ¿Por qué FlatGeobuf (.fgb) y no el GeoPackage directamente?

El **GeoPackage** es una base de datos SQLite: es excelente en QGIS, pero un navegador no puede leer una sola capa ni una sola zona sin bajar el archivo entero (≈ 450 MB). Recomiendo **FlatGeobuf** por estas razones:

| | FlatGeobuf (.fgb) ✔ recomendado | PMTiles (teselas vectoriales) |
|---|---|---|
| Conversión | Desde QGIS, con un script incluido (o «Guardar como…») | Requiere *tippecanoe* (Linux/WSL), por línea de comandos |
| Atributos | **Todos**, tal cual el geopaquete: las fichas muestran cualquier campo con su alias | Se suelen recortar o simplificar para que las teselas pesen poco |
| Geometría | **Exacta** (sin simplificar) | Simplificada según el zoom |
| Carga parcial | Sí: índice espacial + pedidos por rangos, baja solo lo que se ve | Sí, por teselas |
| Actualizar una capa | Se reexporta y se reemplaza **un** archivo | Hay que regenerar todas las teselas |
| Se puede abrir en QGIS | Sí, arrastrando el archivo | Sí, en versiones recientes |
| Punto débil | Capas enormes vistas a escala provincial (p. ej. parcelario rural completo): se resuelve con `"carga": "por_vista"` y un zoom mínimo | Más pasos técnicos y popups más limitados |

En resumen, FlatGeobuf conserva la fidelidad del dato (geometría y atributos exactos), que es lo central en un visor técnico con fichas. Además se mantiene con QGIS, sin programas extra. Si más adelante alguna capa nacional resulta demasiado pesada, se puede pasar **solo esa** a PMTiles.

### 3.1 Exportar el geopaquete PRONORTE a FlatGeobuf (todas las capas de una vez)

1. Abrí QGIS → menú **Complementos → Consola de Python**.
2. En la consola, botón **Mostrar editor** (hoja con lápiz) → **Abrir script…** → elegí `herramientas/exportar_gpkg_a_fgb.py`.
3. Cambiá las rutas `GEOPAQUETE` y `CARPETA_SALIDA` (líneas marcadas con `CAMBIÁ ESTAS DOS RUTAS`).
4. Botón **Ejecutar script** (triángulo verde).

El script reproyecta cada capa a **WGS 84 (EPSG:4326)**, que es lo que lee el visor, y le agrega índice espacial. También les pone nombres sin espacios ni tildes (aptos para URL). Al final deja `capas_exportadas.csv` con la equivalencia *nombre en QGIS → archivo* y el tamaño de cada uno. **No modifica el geopaquete.**

*Alternativa manual, para una sola capa:* clic derecho en la capa → **Exportar → Guardar objetos como…** → Formato **FlatGeobuf** → SRC **EPSG:4326 – WGS 84** → Aceptar.

### 3.2 Convertir los rásteres a COG

Mismo procedimiento, con `herramientas/convertir_raster_a_cog.py`. Convierte todos los `.tif` de una carpeta a COG en Web Mercator (EPSG:3857), con compresión sin pérdida y pirámides. El script distingue dos casos:

- **Rásteres de clases** (enteros, como `forestal_aptitud_SAF_v2.tif`): vecino más cercano, nunca mezcla clases.
- **Rásteres continuos** (decimales, como los mapas de calor G3): bilineal.

---

## 4. Subir los datos a Cloudflare R2

### 4.1 Crear el bucket y activar la URL pública

1. Entrá a **dash.cloudflare.com** → menú **R2 Object Storage** → **Create bucket**. Nombre: `pronorte-geodatos`.
2. Abrí el bucket → pestaña **Settings** → sección **Public Development URL** → **Enable** → escribí `allow` → **Allow**.
3. Copiá la **Public Bucket URL** (algo como `https://pub-1a2b3c….r2.dev`). La vas a usar en `config-capas.json`.

> **Importante:** Cloudflare indica que la URL `r2.dev` es para desarrollo: tiene límite de pedidos y no usa caché. Para el visor en producción conviene conectar un **dominio propio** (p. ej. `datos.pronorte.org.ar`) en **Settings → Custom Domains → Add**. Requiere que el dominio esté administrado en Cloudflare. Si cambiás de URL, solo hay que actualizar las direcciones en `config-capas.json`.

### 4.2 Subir archivos

- **Archivos chicos (menos de ~100 MB), pocos:** desde el panel del bucket → **Upload** → arrastrar. Creá primero las carpetas `raster` y `vector`.
- **Archivos grandes o muchos (recomendado para los 3,5 GB de rásteres):** usá **rclone** (gratuito):
  1. Descargá rclone para Windows desde **rclone.org/downloads** y descomprimilo en `C:\rclone`.
  2. En Cloudflare: **R2 → Manage R2 API Tokens → Create API token** → permiso **Object Read & Write**, solo para el bucket `pronorte-geodatos`. Copiá el **Access Key ID**, el **Secret Access Key** y el endpoint (`https://<ID_DE_CUENTA>.r2.cloudflarestorage.com`). *El secreto se muestra una sola vez.*
  3. En una ventana `cmd`, configurá rclone una sola vez (reemplazá los tres valores):
     ```
     C:\rclone\rclone.exe config create r2 s3 provider=Cloudflare access_key_id=TU_ACCESS_KEY secret_access_key=TU_SECRET endpoint=https://TU_ID_DE_CUENTA.r2.cloudflarestorage.com acl=private no_check_bucket=true
     ```
  4. Subí las carpetas (`-P` muestra el avance; si se corta, al repetir el comando sigue donde quedó):
     ```
     C:\rclone\rclone.exe copy "C:\PRONORTE\web\raster" r2:pronorte-geodatos/raster -P --s3-upload-cutoff=100M --s3-chunk-size=100M
     C:\rclone\rclone.exe copy "C:\PRONORTE\web\vector" r2:pronorte-geodatos/vector -P
     ```

---

## 5. Configurar CORS en R2

Sin este paso, el navegador **bloquea** la lectura de los datos desde la página de GitHub. El mensaje en el panel de capas es «No se pudo cargar (revisá la URL o el CORS)».

1. Bucket `pronorte-geodatos` → **Settings** → **CORS Policy** → **Add CORS policy**.
2. Abrí la pestaña **JSON**, borrá lo que haya y pegá esto, cambiando **`TU-USUARIO`** por tu usuario de GitHub (en minúsculas):

```json
[
  {
    "AllowedOrigins": [
      "https://TU-USUARIO.github.io",
      "http://localhost:8000",
      "http://127.0.0.1:8000"
    ],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range", "If-None-Match", "If-Modified-Since"],
    "ExposeHeaders": ["Content-Range", "Content-Length", "Accept-Ranges", "ETag"],
    "MaxAgeSeconds": 86400
  }
]
```

3. **Save**. Puede tardar hasta 30 segundos en aplicarse.

**Qué significa cada parte:**

- `AllowedOrigins`: qué páginas pueden leer los datos. Va solo `https://usuario.github.io`, **sin** el nombre del repositorio ni barra final.
- `localhost:8000`: permite probar con el servidor local.
- `Range` y `Content-Range`: permiten leer los archivos de a pedazos, la clave para mover 3,5 GB sin descargarlos enteros.
- Si después agregás un dominio propio para el visor, sumalo a `AllowedOrigins`.

---

## 6. Agregar capas reales en `config-capas.json`

Se edita con cualquier editor de texto. Se recomienda **Notepad++** o **Visual Studio Code**, porque marcan los errores; el Bloc de notas también sirve. También se puede editar directo en GitHub (lápiz ✏️ arriba a la derecha del archivo).

### 6.1 Dónde viven los datos: GitHub o R2

Los 44 archivos de `datos/` (63 MB) entran en GitHub: ninguno llega a 25 MB, el límite para subir por la página web. GitHub Pages también acepta pedidos por rangos de bytes, así que las capas con `"carga": "por_vista"` funcionan igual.

Los rásteres de los entregables (unos 3,5 GB) van a R2. Si algún día también querés pasar los vectores:

1. Subí los archivos a R2 (`raster/` y `vector/`, sección 4).
2. En `config-capas.json`, cambiá cada `url` por la dirección de R2, por ejemplo:
   ```json
   "url": "https://pub-1a2b3c.r2.dev/vector/areas_protegidas.fgb",
   ```
3. Borrá la carpeta `datos/` del repositorio.

### 6.1 bis Regenerar el visor cuando cambia el geopaquete o un estilo

`config-capas.json` y la carpeta `datos/` salen del geopaquete y de los `.qml` con `herramientas/construir_visor.py`. Si cambiás una capa o un estilo en QGIS, pasame el geopaquete y los `.qml` y lo regenero. El script necesita Python con *geopandas* y *pyogrio*, que la consola de QGIS no siempre trae. Para un ajuste chico (un alias, un color) alcanza con editar `config-capas.json` a mano.

### 6.2 Estructura de una capa

```json
{
  "id": "areas_protegidas",                       ← único, sin espacios
  "nombre_visible": "Áreas naturales protegidas",
  "grupo": "Ambiente/Conservación",               ← carpeta/subcarpeta del panel
  "tipo": "vector",                               ← "vector" o "raster"
  "url": "https://pub-XXXX.r2.dev/vector/ap_salta_v2.fgb",
  "visible_inicial": false,
  "opacidad_inicial": 0.8,                        ← de 0 a 1
  "carga": "completa",                            ← o "por_vista" (capas grandes)
  "zoom_minimo": 0,                               ← con "por_vista", p. ej. 11
  "descripcion": "Texto que aparece al pasar el mouse por el nombre.",
  "metadatos_url": "",                            ← enlace a la ficha PDF (opcional)
  "descarga_url": "",                             ← enlace de descarga (opcional)
  "estilo": { … },
  "popup": { "titulo": "{nombre}" },
  "campos": { … },
  "busqueda": { "campos": ["nombre"], "etiqueta": "{nombre}" }
}
```

**Orden inicial:** cuando alguien enciende una capa, entra en el mapa según esta lista: la **primera** se dibuja **abajo** y la **última, arriba**, con los **rásteres debajo de los vectores**. Entre vectores, conviene poner polígonos, después líneas y al final puntos. Después, cada persona puede cambiar el orden con las flechas del bloque «Capas encendidas» del panel (v1.3); ese cambio dura mientras la página está abierta y no modifica este archivo. La ficha informa siempre el elemento vectorial tocado y los rásteres del punto, aunque haya otra capa encima.

**Carpetas:** se declaran en `"grupos"` con barras para las subcarpetas (`"Infraestructura/Energía/Hidrocarburos"`), igual que el árbol de capas de QGIS. `"abierto": false` las muestra plegadas.

### 6.3 Campos, alias y unidades (fichas)

```json
"campos": {
  "ha_apta":  { "alias": "Superficie de bosque apto", "unidad": "ha", "decimales": 1, "orden": 1 },
  "exc_t_ha": { "alias": "Excedente de biomasa", "unidad": "t/ha·año", "decimales": 2, "orden": 2 },
  "cat_otbn": { "alias": "Categoría OTBN", "orden": 3, "valores": { "II": "Categoría II", "APC": "Área de producción y conservación" } }
}
```

- **Solo se muestran los campos listados.** Cualquier otro (por ejemplo `fid`, `catastro` o `finca`) queda oculto automáticamente.
- `unidad`: se agrega al número (`%` se escribe con espacio: «45,3 %»).
- `decimales`: los números salen con formato argentino (1.234,5).
- `valores`: traduce códigos a texto legible.
- Un dato vacío se muestra como **S/D**, como en las fichas de metadatos.
- `popup.titulo`: lo que va entre llaves se reemplaza por el valor del campo.

### 6.4 Tipos de estilo

El final de `config-capas.json` trae modelos para copiar en `_ejemplos_de_estilo`.

| Tipo | Para qué | Claves |
|---|---|---|
| `unico` | Un solo símbolo | las claves de símbolo (abajo) y `etiqueta` |
| `categorizado` (vector) | Un símbolo por valor de un campo | `campo`, `categorias: [{valor, etiqueta, …símbolo}]` (o `valores: [..]` para agrupar varios valores en una clase), `otros`, `ocultar_sin_clase` |
| `graduado` | Rangos numéricos | `campo`, `rangos: [{min, max, etiqueta, …símbolo}]`, `otros` (sin dato). Como en QGIS, se incluyen `min` y `max`; con `"intervalos": "[min,max)"`, `max` pasa al rango siguiente |
| `categorizado` (ráster) | Rásteres de clases | `clases: [{valor, color, etiqueta}]`, `sin_dato: [0]` |
| `rampa` (ráster) | Rásteres continuos | `paradas: [{valor, color, etiqueta}]`, `sin_dato` |

**Claves de símbolo.** Se pueden poner en el estilo (valen para toda la capa) o dentro de cada categoría o rango (valen solo para esa clase): `color`, `color_borde`, `ancho_borde` (0 = sin borde), `opacidad_relleno`, `sin_relleno`, `discontinua`, `trama` (`"lineas"` o `"puntos"`, rayado como en QGIS) con `trama_angulo`, y para puntos `tamano` (px) y `forma` (`square`, `diamond`, `triangle`, `star`, `pentagon`, `hexagon`, `cross`; sin `forma` = círculo).

**Elementos sin clase.** En QGIS, un valor que no figura en las categorías del `.qml` no se dibuja. En el visor, esos elementos se muestran en gris como «Otros valores», para que no desaparezcan sin aviso. Con `"ocultar_sin_clase": true` se comportan como en QGIS.

Los colores de capas siguen la propuesta del manual (diap. 12): Turquesa para áreas protegidas, Azul noche para hidrografía, Violeta discontinuo para límites, rombo Naranja para proyectos y Magenta solo para resaltar la selección.

**¿De dónde saco los colores de mis estilos de QGIS?** Propiedades de la capa → Simbología: cada clase muestra su color. Al hacer doble clic en el color aparece el código HTML (`#1e7d4a`). También están dentro de los `.qml` (se abren con un editor de texto). Pasame los `.qml` y armo los bloques de `config-capas.json` con sus colores y etiquetas exactos.

### 6.5 Revisar que el archivo sea válido

Una coma de más o de menos rompe el visor («No se pudo leer config-capas.json»). Antes de publicar, pegá el contenido en **jsonlint.com** y tocá *Validate JSON*. Las claves que empiezan con `_` son comentarios.

---

## 7. Publicar en GitHub Pages

Con una cuenta gratuita, el repositorio tiene que ser **público**: cualquiera puede ver y descargar el código y las capas de `datos/`. Por eso los archivos publicados llevan solo los campos de las fichas.

> **¿Solo para quien tenga el enlace?** GitHub Pages gratuito no tiene contraseña ni lista de invitados: el visor no aparece en Google (lleva la etiqueta *noindex*), pero cualquiera que tenga el enlace, o que encuentre el repositorio público en GitHub, puede abrirlo. Con **GitHub Pro** (pago) el repositorio puede ser privado, pero la página sigue abierta a quien tenga el enlace. El acceso restringido con inicio de sesión solo existe en **GitHub Enterprise Cloud**. Para un acceso «estilo Drive», con invitados por correo, la alternativa gratuita es **Cloudflare Pages + Cloudflare Access**: hasta 50 personas, que entran con un código que les llega por correo.

1. Creá una cuenta en **github.com** (si no tenés) e iniciá sesión.
2. Arriba a la derecha: **+ → New repository**.
   - *Repository name:* `geovisor-pronorte`
   - *Public*
   - Sin tildar nada más → **Create repository**.
3. En la página del repositorio vacío, tocá el enlace **uploading an existing file**.
4. Arrastrá **todo el contenido** de la carpeta del geovisualizador (no la carpeta en sí): `index.html`, `styles.css`, `app.js`, `config-capas.json`, `README.md`, `.nojekyll` y las carpetas `assets`, `datos` y `herramientas`.
   *GitHub acepta hasta 100 archivos por subida; son unos 60, así que entran de una vez. Si la subida se corta, subí primero todo menos `datos` y después la carpeta `datos` sola.*
   *Si Windows oculta `.nojekyll`, no pasa nada: es opcional.*
5. Abajo, en *Commit changes*, escribí «Primera versión del geovisualizador» → **Commit changes**.
6. Andá a **Settings** (pestaña del repositorio) → en el menú izquierdo **Pages**.
7. En **Build and deployment → Source** elegí **Deploy from a branch**. En **Branch** elegí **main** y carpeta **/ (root)** → **Save**.
8. Esperá 1 o 2 minutos y recargá la página de **Settings → Pages**. Arriba aparece:
   **«Your site is live at https://TU-USUARIO.github.io/geovisor-pronorte/»**
   Esa es la **URL final** del geovisualizador. También la ves en la pestaña **Actions** (cuando el punto se pone verde, está publicado).
9. Volvé a R2 y verificá que `https://TU-USUARIO.github.io` esté en la política CORS (sección 5).

Esa URL es la que corresponde al campo «Enlace» reservado en las fichas de metadatos.

---

## 8. Actualizar el visor

- **Cambiar una capa, un color o un alias:** en GitHub, abrí `config-capas.json` → lápiz ✏️ → editá → **Commit changes**. En 1 o 2 minutos se ve en la web (si no, recargá con **Ctrl + F5**).
- **Reemplazar un dato:** volvé a subir el `.fgb` o `.tif` a R2 con **el mismo nombre**. No hay que tocar GitHub.
- **Agregar una capa nueva:** subí el archivo a R2 y agregá su bloque en `config-capas.json`.

---

## 9. Problemas frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| Pantalla sin capas y aviso «No se pudo leer config-capas.json» | Abriste `index.html` con doble clic, o el JSON tiene un error | Usá el servidor local (sección 2) o validá el JSON (6.5) |
| Una capa dice «No se pudo cargar (revisá la URL o el CORS)» | URL mal escrita, archivo no subido o CORS sin tu dominio | Pegá la URL del archivo en el navegador: si descarga, el problema es CORS (sección 5) |
| El ráster no aparece en local | Se usó `python -m http.server` | Usá `herramientas\servidor_local.py` |
| Polígonos corridos o en el océano | El `.fgb` no está en EPSG:4326 | Reexportá con el script (3.1) |
| Ráster con bordes de clases mezclados | Se convirtió con remuestreo bilineal | Usá el script (3.2): los enteros van con vecino más cercano |
| Una capa grande tarda mucho | Se carga completa | Poné `"carga": "por_vista"` y `"zoom_minimo": 11` |
| Una capa dice «Acercate para ver esta capa» | Tiene carga por vista y zoom mínimo (EDESA desde el zoom 9; Parcelario rural desde el 11) | Acercá el mapa con la rueda o el botón + |
| En la leyenda aparece «Otros valores» en gris | El dato tiene valores que no están en las categorías del `.qml` | Agregá esas categorías en QGIS y pasame el `.qml` actualizado |
| Los cambios no se ven | Caché del navegador | **Ctrl + F5** |
| La exportación a `.fgb` falla con «NULL geometry not supported with spatial index» | Hay elementos sin ubicación (p. ej. el actor forestoindustrial `id` 111) | El script los saltea; revisalos en el geopaquete |
| En la consola aparece un error 404 de un archivo `.ovr` | El lector de rásteres busca pirámides externas | Es normal: los COG ya las traen adentro |

---

## 10. Decisiones tomadas y pendientes

**Versión 1.9 (28/12/2026):**

- Foco en un municipio (sección 6 quater de `app.js`). Rige solo con la capa Municipios encendida. Un clic dentro de un municipio, aunque caiga sobre un elemento de otra capa (se abre la ficha de ese elemento, como siempre), lo enfoca: contorno en magenta (#DD237B, 3 px) y las demás capas encendidas con su opacidad adentro del municipio y al 40 % afuera (`OPACIDAD_FUERA_MUNICIPIO`). El corte es exacto en el límite y vale para vectores, rásteres y rombos; respeta la opacidad propia de cada capa (afuera queda el 40 % de esa opacidad). La capa Municipios y los nombres no se aclaran. Sale también en la hoja impresa.
- El foco se quita solo de dos maneras: con un clic dentro de otro municipio (el foco pasa a ese) o apagando la capa Municipios. Cerrar la ficha, un clic fuera de los municipios o Esc no lo quitan (decisiones del usuario, 28/12/2026).
- Técnica: filtro SVG `filter: url(#pn-foco)` en el pane de cada capa encendida, con `filterUnits="userSpaceOnUse"`: un `feImage` con el municipio opaco y el resto al 40 %, combinado con `feComposite operator="in"`. La región cubre la vista con una pantalla de margen por lado y se rehace en cada `moveend`. No se usa `mask-image` porque los panes de Leaflet miden 0 × 0 y la máscara CSS recorta todo lo que queda fuera de esa caja.
- Caché: `index.html` llama a `styles.css?v=1.9` y `app.js?v=1.9`.
- Archivos cambiados: `index.html`, `app.js`, `config-capas.json` (título), `README.md`, este manual y `herramientas/construir_visor.py` (título).

**Versión 1.8 (28/12/2026):**

- Botón «Imprimir» (impresora) debajo de la regla (sección 5 ter de `app.js`). Pide un título (si queda vacío: «Geovisualizador PRONORTE») y arma una hoja A4 horizontal: logos PRONORTE e Impacto Verde, título y fecha; el mapa; debajo, «Escala 1 : X» y «Mapa base: Argenmap, Instituto Geográfico Nacional»; a la derecha, la leyenda de las capas encendidas (la letra baja de 9 a 5,5 pt, y pasa a dos columnas, hasta que entre); abajo, el banner de colaboradores. Sin mapa de ubicación, flecha norte, escala gráfica ni coordenadas (decisión del 28/12/2026).
- Escala: el mapa pasa a la hoja con el mismo zoom y el mismo centro, así que en el papel queda a la misma escala que en pantalla (un píxel CSS = 1/96 de pulgada impresa). X = metros por píxel en el centro del mapa ÷ 0,0254/96, redondeado a 3 cifras: la escala de 100 km del visor es 1 : 3.780.000. Vale si se imprime al 100 % (lo predeterminado con la hoja A4). Como la hoja es fija, puede mostrar un poco menos (pantallas grandes) o un poco más (celulares) que la pantalla, siempre con el mismo centro.
- Después llama a la impresión del navegador y, al cerrarla, el mapa vuelve a su lugar (también con «Volver al mapa» o Esc). Espera hasta 20 s a que carguen mosaicos, rásteres y vectores.
- CSS de impresión: `@page { size: A4 landscape; margin: 0 }` (Chrome no agrega fecha ni dirección en los bordes) y colores exactos. Con Ctrl+P sin el botón, al menos se ocultan los botones del mapa.
- Nombres sobre el mapa (sección 6 ter de `app.js`, 28/12/2026): con Departamentos o Municipios encendidos se ve el nombre de cada polígono desde la escala de 100 km hacia adentro (100, 90, 80 km…); a 300 km o más, no. Se configura en `config-capas.json` con `"etiqueta": { "campo": "nam" | "nombre", "escala_maxima_m": 100000 }` (lo escribe `construir_visor.py`, parámetro `etiqueta=` de cada capa). Municipios lleva además `"prefijo": "Municipio de "` (parámetro `etiqueta_prefijo=`), a pedido del usuario: «Municipio de San Carlos». El nombre va en el polo de inaccesibilidad (algoritmo polylabel) del polígono más grande de cada elemento, que siempre cae adentro. Departamentos: mayúsculas, negrita, Azul noche, 8 pt; Municipios: cursiva gris, 7,6 pt (un punto menos que la primera prueba, a pedido del usuario). Departamentos: los nombres de más de 10 caracteres van en 2 renglones parejos, cortados entre palabras (3 si en 2 algún renglón pasa de 14 caracteres): «Rosario de / la Frontera». Nunca se corta después de un artículo (El, La, Las, Los): «La Candelaria» queda en un renglón. Municipios: «Municipio de» en el primer renglón y el nombre entero en el segundo si, a la escala actual, entra en el ancho del polígono en ese lugar (se mide el texto y el corte horizontal del polígono, con 3 px de aire por lado); si no entra, el nombre se parte en el segundo y el tercer renglón con las mismas reglas («Municipio de / San / Lorenzo»). Se recalcula en cada cambio de escala. Si dos nombres se pisan, se oculta el del polígono más chico, con prioridad para Departamentos; al acercar aparecen todos. Salen también en la hoja impresa.
- Caché: `index.html` llama a `styles.css?v=1.8.4` y `app.js?v=1.8.4` (versiones anteriores de la 1.8 ya podían estar publicadas).
- Archivos cambiados: `index.html`, `app.js`, `styles.css`, `config-capas.json` (título y `etiqueta` en Departamentos y Municipios), `README.md`, este manual y `herramientas/construir_visor.py` (título y etiquetas).

**Versión 1.7 (23/12/2026):**

- Enlace «Abrir metadatos» debajo de la opacidad de cada capa (azul #1A5AA6, subrayado; abre el PDF en una pestaña nueva). Reemplaza al botón «Ver metadatos», que no se usaba. Las 78 capas tienen ficha.
- Carpeta `metadatos/` con 75 fichas PDF (`metadatos_<ficha>_v1.0.pdf`): 46 anteriores y 29 nuevas (capas SAF de los entregables G3, G7 y G8, pérdida de vegetación, INTA, lenguas indígenas y pozos de agua). Algunas fichas sirven a más de una capa (p. ej., Reservas de la Biósfera y sitios Ramsar). La relación capa → ficha está en `herramientas/metadatos_pdf.py`; `construir_visor.py` agrega `metadatos_url` solo si el PDF existe en `metadatos/`.
- Para actualizar una ficha: subir el PDF nuevo a `metadatos/` con el mismo nombre; no hace falta tocar el visor.
- Correcciones de datos: en Pozos de agua, el año 200 de un registro (error de carga) pasa a sin dato; en la fuente de los mapas de calor, «Entregable G3 (2026)».
- Caché: `index.html` llama a `styles.css?v=1.7` y `app.js?v=1.7`.
- Archivos cambiados: `index.html`, `app.js`, `styles.css`, `config-capas.json`, `datos/pozos_agua.fgb`, `README.md`, este manual, `herramientas/construir_visor.py` y `herramientas/metadatos_pdf.py` (nuevo); carpeta `metadatos/` (nueva).

**Versión 1.6 (23/12/2026):**

- Buscador quitado de `index.html` (se optimizará más adelante). El código sigue en `app.js` (sección 12) y no se ejecuta si no existe el formulario `id="buscador"`.
- Zoom por escalas (sección 5 bis de `app.js`): la escala gráfica mide siempre 100 px y el mapa solo se detiene en 1.000, 500, 300, 100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 5, 3 y 1 km, y 500, 300, 100 y 50 m. Para cada escala se calcula el zoom exacto (`zoomSnap: 0`) según la latitud del centro. Arranca en 100 km en el centro de `vista_inicial`; la casa vuelve ahí. Botones + y −, barra vertical (solo con mouse; en pantallas táctiles se oculta), rueda (una escala por movimiento), doble clic, teclas + y −, y pellizco (termina en la escala más cercana). Las escalas se pueden cambiar con `proyecto.escalas_m` y `proyecto.escala_inicial_m` en `config-capas.json`.
- Las capas que se cargan al acercar indican la escala desde la que se ven («escala de 5 km o menos»), en lugar del número de zoom.
- Medición: se quitó leaflet-measure 3.1.0, que en Leaflet 1.9 tomaba mal las coordenadas (marcaba puntos a cientos de kilómetros del clic) y se abría solo al pasar el mouse. Nueva herramienta propia (sección 5 ter): modos Distancia y Superficie, deshacer, borrar, cerrar con × o Esc; distancia por tramos (haversine) y superficie geodésica sobre la esfera. Control: diferencia con el elipsoide WGS 84 (pyproj) de 0,1 % en distancia y 0,4 % en superficie.
- Doble clic para terminar la medición (23/12): el doble clic marca el último punto y cierra la figura (se descarta el punto repetido por el segundo clic, a menos de 8 px); sin vista previa del tramo; un clic nuevo borra y empieza otra medición; «Deshacer punto» reabre la figura. Con menos de 2 puntos (distancia) o 3 (superficie) el doble clic no termina.
- Caché: `index.html` llama a `styles.css?v=1.6.1` y `app.js?v=1.6.1` (antes `?v=1.6`). GitHub Pages deja que el navegador guarde esos archivos unos 10 minutos; sin el `?v=` el navegador podía combinar el `index.html` nuevo con el `app.js` viejo (sin regla de medición ni barra de zoom). **En cada versión nueva hay que cambiar ese número en `index.html`.**
- Archivos cambiados: `index.html`, `app.js`, `styles.css`, `config-capas.json` (título), `README.md`, este manual y `herramientas/construir_visor.py` (título).

**Versión 1.5 (19/12/2026):**

- Dos rásteres nuevos en `datos/`, en PRONORTE → SAF → Área potencial neta: `perdida_veg_1990_2007.tif` (3,6 MB, marrón #8B3D15) y `perdida_veg_2008_2025.tif` (4,0 MB, negro #000000), colores elegidos por el usuario. Originales `0_perdida_veg_19902007.tif` y `0_perdida_veg_20082025.tif` (30 m, EPSG:4326, valor 1 = pérdida); COG en EPSG:3857 con vecino más cercano. Superficies verificadas: 1.248.640 ha (1990–2007) y 1.063.628 ha (2008–2025); diferencia con el COG ≤ 0,03 %.
- Estilo fijo en `construir_visor.py` (clave `estilo` en la entrada del ráster, sin `.qml`), leyenda «Área con pérdida de vegetación». Al encender ambas, 2008–2025 queda encima.
- Fuente: Fundación PRONORTE, a partir de MapBiomas Argentina – Colección 3 (licencia Creative Commons; citar la colección).
- Archivos cambiados: `config-capas.json`, `index.html` (título), `README.md`, este manual, `herramientas/construir_visor.py` y los dos `.tif` nuevos.

**Versión 1.4 (16/12/2026):**

- PRONORTE → SAF reorganizado por biomasa (decisión del usuario, 15/12): Área potencial neta; Potenciales actores; Maíz; Caña de azúcar; Barbecho; Residuos forestales con gestión sostenible; Otras biomasas (mapas de calor de RABD, RABE y RALEG). Se eliminaron las carpetas «Idoneidad de parcelas», «Mapas de calor» y «Aptitud SAF».
- Entregable G8 (`G8_SAF_produccion.gpkg`, preliminar): solo las capas por municipio con escenarios. Dos archivos nuevos en `datos/`: `g8_maiz_municipio.fgb` y `g8_cana_municipio.fgb` (60 municipios, 1,2 MB cada uno). Cada uno se muestra en tres entradas, una por escenario (convencional, pesimista y optimista), coloreadas por los litros de SAF totales con los `.qml` de G8 (rampas turquesa, magenta y naranja; cortes comunes a los tres escenarios). La ficha muestra departamento, superficie apta y los litros por ruta (grano o alcohol por ATJ; rastrojo o RAC por FT) y el total del escenario.
- `orden_panel` (nuevo, opcional) en `config-capas.json`: número que fija el orden de las capas dentro de su carpeta del panel cuando todas las de la carpeta lo tienen. No cambia el orden de dibujo. Se usa en las carpetas de SAF.
- `construir_visor.py` lee un segundo geopaquete: `python construir_visor.py PRONORTE_v1.1.gpkg CARPETA_DE_ESTILOS CARPETA_DEL_VISOR G8_SAF_produccion.gpkg`. Los `.qml` de G8 van en `PRONORTE/SAF/G8/` dentro de la carpeta de estilos.
- Archivos cambiados: `app.js` (orden_panel), `config-capas.json`, `index.html` (título), `README.md`, este manual, `herramientas/construir_visor.py` y los dos `.fgb` nuevos.

**Versión 1.3 (11/12/2026):**

- Orden de dibujo elegido por el usuario. Arriba del panel, «Capas encendidas» lista solo las capas prendidas: la primera es la que queda arriba en el mapa. Flechas ↑ ↓ para mover cada capa y ✕ para apagarla. En pantallas táctiles los botones miden 42 px.
- Cada capa tiene su propio nivel en el mapa (`pane` `capa-N`, z-index 301 en adelante según el orden) y cada capa vectorial su propio lienzo. Los lienzos no reciben clics (`styles.css`): `app.js` busca el elemento tocado en todas las capas encendidas, de arriba hacia abajo, así una capa de encima no tapa la ficha de las de abajo.
- La leyenda, la ficha y el buscador siguen el mismo orden.
- Archivos cambiados: `app.js`, `styles.css`, `index.html`, `config-capas.json` (solo el título) y `herramientas/construir_visor.py` (solo el título).
- Mapa base de imágenes satelitales de Esri quitado (licencia comercial; requiere clave API o cuenta de ArcGIS). Quedan Argenmap, Argenmap gris y Argenmap topográfico (IGN). Cambian `config-capas.json`, `README.md` y este manual.

**Versión 1.2 (11/12/2026):**

- Rásteres del INTA convertidos a COG (vecino más cercano). Mapa Nacional de Cultivos: 30 m, EPSG:4326; superficies por clase verificadas (diferencias de 0,2 % a 0,4 %). Textura del suelo: clases guardadas como decimales en el original; se pasaron a enteros sin pérdida (0 = sin dato). 0–15 y 15–30 cm a 0,002° (~200 m); 30–60 y 60–100 cm a 0,0083° (~900 m).
- Estilos: `MNC_ver25.qml`, `MNC_inv24.qml` (pseudocolor usado como tabla de clases: los valores que no figuran en el `.qml` no se dibujan) y `textura_suelos.qml` (las cuatro profundidades).
- Cultivos de verano: valores 20 (610 píxeles) y 30 (6.039 píxeles, ~5 km²) no figuran en el `.qml` y no se dibujan.
- Nueva subcarpeta IDERA: Industria y servicios → Actividad agropecuaria (subclase 0103).
- Título: «Geovisualizador PRONORTE v1.2».

**Versión 1.1 (11/12/2026):**

- Se suman las capas «SAF - Idoneidad de parcelas para maíz» (estilo `idoneidad_maiz_SAF.qml`) y «SAF - Idoneidad de parcelas para caña de azúcar» (estilo `idoneidad_cana_SAF.qml`), en PRONORTE → SAF → Idoneidad de parcelas.
- Título: «Geovisualizador PRONORTE v1.1».
- Rásteres SAF (11/12, 05:40): convertidos a COG (Web Mercator, DEFLATE; vecino más cercano en los de clases y bilineal en los mapas de calor). Superficies por clase verificadas: diferencias menores a 0,7 %. Colores de los `.qml`; etiquetas corregidas: «probablemente» (maíz) y «Área natural protegida (ANP)» (residuos forestales).
- Mapas de calor (11/12, 06:02): nombres completos (RABD = Residuos agroindustriales para biodiésel; RABE = para bioetanol; RALEG = asociados a legumbres) y sin dato al hacer clic (`"consultable": false`).
- Mapas de calor (11/12, 06:17): son concentración relativa, sin unidad. Se llaman «Concentración relativa de …» y la leyenda dice solo «Baja» y «Alta».
- Mapa de calor de maíz: el primer `2024_2025_maiz.tif` era una copia del de caña. El archivo correcto llegó el 11/12 a las 06:21 (máximo 552.355, coincide con su `.qml`) y ya está publicado.
- Total de rásteres: 11 (6 mapas de calor y 5 de aptitud), 102 MB en `datos/`.
- `app.js`: cada ráster tiene su propia memoria de teselas (en georaster-layer-for-leaflet 4.1.2 la compartían y una capa podía mostrar teselas de otra). Los valores de píxel sin clase no se informan en la ficha.
- Pozos de agua queda en PRONORTE → Plan Hídrico Ruta 40 y Consorcios tabacaleros en PRONORTE (decisión del usuario, 11/12). Las carpetas IDERA van sin código.
- Panel reorganizado: PRONORTE primero; el resto según las clases y subclases de IDERA v2.2 (Industria y servicios, Infraestructura social, Transporte, Geografía física, Demarcación, Catastro y Unidades geoestadísticas).
- Base: `PRONORTE_v1.1.gpkg` = `PRONORTE_v1.0.gpkg` + las dos capas nuevas de `PRONORTE_4` (la capa vieja de maíz se reemplaza por la nueva).

**Versión 1.0 (09/12/2026, noche):**

- Solo capas vectoriales del `PRONORTE_v1.0.gpkg`, en `datos/` dentro del mismo repositorio (sin R2 por ahora). Sin rásteres ni parcelas de maíz o caña.
- Carpetas del panel según la organización de los `.qml`: PRONORTE, Industria y energía (Minería, Hidrocarburos, Biomasa, Red eléctrica), Transporte, Ambiente y áreas protegidas, Límites y localidades, Catastro, Pueblos indígenas (INAI), Suelos (INTA) y Población (Poblaciones · CONICET).
- Tipos de suelo, Hogares y Laborales: una entrada del panel por cada `.qml`, todas sobre el mismo archivo.
- Poblaciones: los porcentajes de los `.qml` (por ejemplo `H_NBI * 100 / H_TOTAL`) se calculan al exportar y aparecen en la ficha. Así la ficha muestra el valor que define el color.
- Carga por vista: EDESA (48.693 tramos) desde el zoom 9 y Parcelario rural (17.493 parcelas) desde el zoom 11. El resto se carga completo.
- Campos que no se publican, por privacidad: CUIT y CUIL de plantas y Titular en Pozos de agua (decisión del usuario, 19:56). Parcelario rural publica finca, plano y vinculación, y Parcelario minero publica el concesionario: IDESA ya los tiene públicos (decisión del usuario, 19:56). Siguen fuera, a confirmar, el número de catastro y el código de eje en Parcelario rural, y catastro, finca, vinculación y plano en Salta Forestal – Parcelas.
- `index.html` pide a los buscadores que no indexen el visor (`<meta name="robots" content="noindex, nofollow">`).
- Campos que no se publican porque se repiten o son códigos sin tabla: coordenadas copiadas en columnas, identificadores internos y códigos del IGN (`fun`, `rgc`, `typ`, `rst`, etc.).
- CAMMESA: como en el `.qml`, solo se dibujan las líneas de 66 kV o más (queda fuera 1 línea de 33 kV).

**Tomadas en la demo (09/12/2026):**

- Demo con cuatro capas reales: ráster de maíz 2024/25 apto y no apto SAF (reemplaza al ráster forestal), parcelas de maíz con idoneidad SAF, sector forestal y forestoindustrial, y otros actores. Simbología tomada de sus `.qml`. En la leyenda del ráster de maíz se corrigió «probablamente» por «probablemente».
- Para cuando se sume el ráster forestal: valor 4 con la sigla **ANP** («No apta · Área natural protegida (ANP) con bosque nativo»).
- Privacidad: los archivos publicados llevan solo los campos de la ficha (catastro, finca y vinculación catastral no se publican).
- Fichas acordadas:
  - Maíz: clase G7, departamento, prioridad, cumplimiento, superficies de maíz, superficie de la parcela, margen y categoría catastral.
  - Otros actores: nombre, sigla, grupo, tipo, sede y domicilio.
  - Sector forestoindustrial: solo el tipo.
- Cuando varios actores comparten ubicación (p. ej. los 6 de Av. Bolivia 5150), la ficha los lista a todos.
- Vectores en FlatGeobuf.
- Barra superior blanca. Título: «Geovisualizador PRONORTE v1.0», sin subtítulo.
- Todas las capas arrancan apagadas.
- Mapas base del IGN: Argenmap, Argenmap gris y Argenmap topográfico, con las URL oficiales del servicio TMS. La URL del pedido original estaba incompleta; ver `mapas_base` en `config-capas.json`.
- Hasta la v1.3 inclusive hubo una cuarta opción, Esri World Imagery. Se quitó el 11/12/2026 (decisión del usuario): es un producto con licencia comercial de Esri y, fuera del software de Esri, exige una clave API o una cuenta de ArcGIS. Quedan solo los mapas base del IGN.
- El buscador consulta las capas encendidas y las localidades de la **API Georef** (datos.gob.ar).
- Por seguridad no se usa el plugin `leaflet-control-geocoder`: en noviembre de 2026 apareció una versión «42.0.0» de origen dudoso.


**Pendientes:**

0. Versión 1.0, a confirmar con la Fundación: número de catastro (Parcelario rural) y campos de Salta Forestal – Parcelas, los `.qml` que faltan (Parcelario rural, Salta Forestal – Parcelas) y los valores sin categoría en los `.qml` (Tipos de suelo: Aridisoles, Roca, Salinas, Dique y drenaje «Excesivo»; OTBN 2025: Agua y Urbano; plantas de biomasa: «Refinería de biocombustibles»; actores: «aserraderos_2018_c»).
1. Corregir en QGIS: «probablamente» en `maiz_2425_SAF.qml` y la etiqueta del valor 4 en `forestal_aptitud_SAF_v2.qml` (todavía dice APN).
2. Ráster forestal real, si se suma al visor (va a R2: supera el límite de GitHub).
3. Observaciones de datos en `SAF.gpkg`:
   - Sector forestoindustrial: sigue el `id` 111 sin ubicación (se iba a borrar) y faltan los `id` 107 a 110.
   - Otros actores: INENCO figura dos veces en Av. Bolivia 5150 (como CONICET y como UNSa-CONICET).
4. Las dos capas de actores repiten tres colores (violeta, azul y verde) para categorías distintas; con ambas encendidas pueden confundirse.
5. Estilos `.qml` del resto de las capas, para completar el catálogo.
6. Dominio propio para R2 en producción.
7. Versiones SVG de los logos y versión en blanco de Impacto Verde (manual, diap. 21).
