<p align="center">
  <img src="assets/logo-pronorte.png" alt="Fundación PRONORTE" height="64">
  &nbsp;&nbsp;&nbsp;
  <img src="assets/logo-impacto-verde.png" alt="Impacto Verde" height="64">
</p>

# Geovisualizador PRONORTE

Un mapa web para consultar la información geográfica de los proyectos de Fundación PRONORTE en la provincia de Salta, sin instalar ningún programa.

Versión 1.9 (diciembre de 2026)

---

## Fundación PRONORTE

Fundación PRONORTE impulsa procesos de desarrollo sostenible en el Norte Grande. Hace más de 15 años que conecta el territorio y genera impacto, articulando al sector público, al sector privado y a la sociedad civil.

Más información en [pronorte.org.ar](https://pronorte.org.ar).

## Para qué sirve el geovisor

El geovisor reúne en un solo mapa las capas que la Fundación usa en su trabajo territorial:

- **Los resultados de sus proyectos**, como los estudios SAF (aptitud de cultivos y residuos como insumo SAF, idoneidad de parcelas, potenciales actores, mapas de concentración y litros de SAF por municipio), el Plan Hídrico Ruta 40 y los consorcios tabacaleros.

  > En este contexto, **SAF** es el **combustible sostenible de aviación** (en inglés, ***Sustainable Aviation Fuel***). Los estudios SAF de la Fundación evalúan qué cultivos y residuos agroindustriales y forestales de Salta podrían servir como materia prima para producirlo.
- **Información pública de organismos oficiales**, como el Mapa Nacional de Cultivos y los suelos del INTA, los bosques nativos (OTBN), la red vial, la energía, los hidrocarburos, las áreas protegidas y los datos censales.

Está pensado para el equipo de la Fundación, sus socios y cualquier persona que necesite mirar el territorio con estos datos: se abre desde el navegador de una computadora, una tablet o un celular.

## Qué hay en el mapa

El visor tiene **48 capas vectoriales** (puntos, líneas y polígonos) y **19 capas ráster** (imágenes de clases o de concentración). En el panel de la izquierda están ordenadas en carpetas: primero las de PRONORTE y después las de información de base, agrupadas según el catálogo de la Infraestructura de Datos Espaciales de la República Argentina (IDERA).

| Carpeta | Qué contiene |
| --- | --- |
| PRONORTE | Proyecto SAF, organizado por biomasa: área potencial neta (con la pérdida de vegetación 1990–2007 y 2008–2025), potenciales actores, maíz, caña de azúcar, barbecho, residuos forestales con gestión sostenible y otras biomasas. Para el maíz y la caña de azúcar incluye los litros de SAF por municipio en tres escenarios (convencional, pesimista y optimista). También, Plan Hídrico Ruta 40 y consorcios tabacaleros |
| Industria y servicios | Minería e hidrocarburos, plantas de biomasa y de hidrocarburos, cultivos de verano e invierno, energía eléctrica y biomasa, ductos |
| Infraestructura social | Comunidades indígenas y lenguas |
| Transporte | Rutas, ferrocarril y aeropuertos |
| Geografía física | Suelos (tipos y textura a distintas profundidades), bosques nativos (OTBN) y áreas protegidas |
| Demarcación | Departamentos y municipios |
| Catastro | Parcelario rural, parcelas de Salta Forestal y parcelario minero |
| Unidades geoestadísticas | Indicadores censales de hogares y de desocupación, y localidades |

## Cómo se usa

| Para… | Hacé esto |
| --- | --- |
| Ver una capa | Abrí su carpeta en el panel y prendé el interruptor. Al lado de cada capa hay un control de **opacidad** para hacerla más o menos transparente. |
| Ver los metadatos | Debajo de la opacidad, el enlace **Abrir metadatos** abre en otra pestaña la ficha (PDF) de la capa: de dónde vienen los datos, cómo se elaboraron, su fecha y qué significa cada campo. |
| Elegir qué capa va arriba | Las capas prendidas aparecen en **Capas encendidas**, arriba del panel. La primera de la lista se dibuja encima de las demás: movelas con las flechas ↑ ↓ o apagalas con la ✕. |
| Consultar un lugar | Tocá o hacé clic sobre un elemento del mapa: se abre una **ficha** con sus datos y su fuente. Si hay capas ráster prendidas, la ficha también dice qué valor tienen en ese punto. |
| Entender los colores | La **leyenda**, abajo a la derecha, muestra la simbología de las capas prendidas. Se pliega con el botón –. |
| Acercar o alejar | Con los botones **+** y **−**, la **barra de zoom** (en computadora), la rueda del mouse, el doble clic o pellizcando la pantalla. El mapa pasa por escalas fijas, de 1.000 km a 50 m, y la escala gráfica de abajo a la izquierda muestra la actual. Arranca en 100 km. |
| Medir | El botón de la **regla** abre el panel de medición: elegí **Distancia** o **Superficie** y tocá el mapa para marcar puntos; con un **doble clic** (o doble toque) en el último punto la figura queda terminada, y un clic nuevo empieza otra medición. Muestra la distancia, o la superficie (ha y km²) y el perímetro. **Deshacer punto** y **Borrar** corrigen; la **×** o la tecla Esc cierran. |
| Imprimir | El botón de la **impresora**, debajo de la regla, pide un título y arma una hoja **A4 horizontal**: logos, título y fecha; el mapa a la misma escala en que se está viendo, con su **escala numérica** (p. ej., «Escala 1 : 3.780.000»); la **leyenda** de las capas encendidas; el mapa base (Argenmap, Instituto Geográfico Nacional) y el banner de colaboradores. Después se abre la ventana de impresión del navegador: elegí la impresora o **Guardar como PDF**, con la escala al 100 %. Al cerrarla, el mapa vuelve a la normalidad (también con **Volver al mapa** o Esc). |
| Nombres de departamentos y municipios | Con las capas **Departamentos** o **Municipios** encendidas, el mapa muestra el nombre de cada uno desde la escala de **100 km** hacia adentro (90 km, 80 km…). Los departamentos van en mayúsculas (los nombres largos, en dos renglones) y los municipios en cursiva, con «Municipio de» arriba y el nombre debajo, partido solo si no entra en el municipio; si dos nombres no entran, se ve el más grande hasta que se acerca el mapa. |
| Foco en un municipio | Solo con la capa **Municipios** encendida: un clic dentro de un municipio (aunque caiga sobre un elemento de otra capa) marca su contorno en **magenta** y deja las demás capas encendidas con su opacidad adentro del municipio y al **40 %** afuera. El foco sigue aunque se cierre la ficha o se haga clic fuera de los municipios; pasa a otro municipio con un clic dentro de él y se quita al apagar la capa Municipios. |
| Volver al inicio | El botón de la **casa** vuelve a la vista inicial (escala de 100 km). |
| Cambiar el fondo | En **Mapa base**, al final del panel: Argenmap, Argenmap gris o Argenmap topográfico, del Instituto Geográfico Nacional. |
| Usarlo en el celular | El panel se abre y se cierra con el botón ☰ de arriba a la izquierda. La leyenda arranca plegada para dejar más lugar al mapa. |

Algunas capas muy detalladas, como el parcelario rural, se muestran recién al acercar el mapa: el panel avisa desde qué escala.

## Sobre los datos

- Cada capa conserva la fuente y las condiciones de uso del organismo que la produjo. La fuente figura en la ficha de cada elemento.
- No se publican datos personales: por ejemplo, el titular de los pozos de agua y los CUIT y CUIL de las plantas quedan fuera.
- Los mapas de calor muestran concentración relativa (de baja a alta), sin unidad de medida.

## Colaboran

Fundación Gran Chaco, Pata Pila, Fundación Avina, ACDI, Fundación ProYungas, Global Gateway, Euroclima, Unión Europea y Redes Chaco.
