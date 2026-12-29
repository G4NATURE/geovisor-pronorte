/* ==========================================================================
   GEOVISUALIZADOR PRONORTE · app.js
   --------------------------------------------------------------------------
   Este archivo tiene la LÓGICA del visor. No contiene capas, colores ni
   alias: todo eso vive en config-capas.json. Para agregar o cambiar capas
   NO hace falta tocar este archivo.

   Índice
     1. Ajustes generales
     2. Utilidades (formato de números, colores, avisos)
     3. Arranque: lee config-capas.json y arma el mapa
     4. Mapas base
     5. Controles del mapa (zoom por escalas, casa, medición, escala, leyenda)
     6. Panel de capas (carpetas, interruptores, opacidad)
        6 bis. Orden de dibujo elegido por el usuario («Capas encendidas»)
     7. Capas ráster (COG con georaster-layer-for-leaflet)
     8. Capas vectoriales (FlatGeobuf)
     9. Simbología (único, categorizado, graduado, rampa)
    10. Fichas emergentes (popups) con alias y unidades
    11. Leyenda dinámica
    12. Buscador
   ========================================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------------------- */
  /* 1. AJUSTES GENERALES                                                    */
  /* ---------------------------------------------------------------------- */
  const RUTA_CONFIG = 'config-capas.json';
  const LOCALE = 'es-AR';                       // 1.234,5 (punto de miles y coma decimal)
  const TEXTO_SIN_DATO = 'S/D';
  const COLOR_RESALTADO = '#DD237B';            // Magenta PRONORTE: selección (manual, diap. 12)
  // Buscador de localidades: API Georef del Estado argentino (datos.gob.ar)
  const URL_GEOREF = 'https://apis.datos.gob.ar/georef/api/localidades';

  // Escalas del zoom (v1.6): la escala gráfica mide siempre ANCHO_ESCALA_PX y el zoom salta
  // entre estos valores (en metros). Se pueden cambiar en config-capas.json → proyecto.escalas_m
  const ESCALAS_M = [1000000, 500000, 300000, 100000, 90000, 80000, 70000, 60000, 50000, 40000,
    30000, 20000, 10000, 5000, 3000, 1000, 500, 300, 100, 50];
  const ESCALA_INICIAL_M = 100000;
  const ANCHO_ESCALA_PX = 100;
  const M_POR_PX_Z0 = 156543.03392804097;    // metros por píxel en el ecuador con zoom 0 (Web Mercator)

  const estado = {
    config: null,
    mapa: null,
    capas: new Map(),        // id -> objeto con la configuración y el estado de cada capa
    ordenCapas: [],          // ids en el orden de config-capas.json
    ordenActivo: [],         // ids de las capas encendidas, de ABAJO hacia ARRIBA en el mapa
    hover: null,             // elemento bajo el puntero
    midiendo: false,         // true mientras se usa la herramienta de medición
    escalas: ESCALAS_M,      // escalas disponibles (m), de la más chica a la más grande en detalle
    escalaIdx: 0,            // escala actual (índice en estado.escalas)
    zoomPropio: false,       // true mientras el visor hace un zoom a una escala exacta
    seleccion: null,         // elemento resaltado
    leyenda: null
  };

  /* ---------------------------------------------------------------------- */
  /* 2. UTILIDADES                                                           */
  /* ---------------------------------------------------------------------- */

  /** Escapa texto para insertarlo en HTML de forma segura. */
  function esc(valor) {
    return String(valor).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** Quita tildes y pasa a minúsculas (para buscar sin importar acentos). */
  function normalizar(texto) {
    return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }

  function esVacio(v) {
    return v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));
  }

  /** Da formato a un valor según la definición del campo en config-capas.json. */
  function formatearValor(valor, def = {}) {
    if (esVacio(valor)) return TEXTO_SIN_DATO;
    if (def.valores && Object.prototype.hasOwnProperty.call(def.valores, String(valor))) {
      return def.valores[String(valor)];
    }
    if (def.texto) return String(valor);
    const numero = typeof valor === 'number' ? valor : (def.unidad || def.decimales !== undefined) ? Number(valor) : NaN;
    if (!Number.isNaN(numero) && (typeof valor === 'number' || def.unidad || def.decimales !== undefined)) {
      const dec = def.decimales ?? (Number.isInteger(numero) ? 0 : 2);
      const txt = numero.toLocaleString(LOCALE, { minimumFractionDigits: dec, maximumFractionDigits: dec });
      return def.unidad ? (def.unidad === '%' ? `${txt} %` : `${txt} ${def.unidad}`) : txt;
    }
    return String(valor);
  }

  /** Reemplaza {campo} en una plantilla de texto por el valor formateado. */
  function rellenarPlantilla(plantilla, props, campos = {}) {
    return String(plantilla).replace(/\{([^}]+)\}/g, (_, campo) => formatearValor(props?.[campo], campos[campo]));
  }

  /** Convierte '#RRGGBB' en [r, g, b]. */
  function hexARgb(hex) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /** Muestra un aviso breve abajo de la pantalla. */
  let temporizadorAviso = null;
  function aviso(texto, esError = false, ms = 4500) {
    const el = document.getElementById('aviso');
    el.textContent = texto;
    el.classList.toggle('is-error', esError);
    el.hidden = false;
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(() => { el.hidden = true; }, ms);
  }

  /** Convierte una ruta relativa (datos-demo/...) en una dirección completa. */
  function urlAbsoluta(url) {
    return new URL(url, window.location.href).href;
  }

  function debounce(fn, ms) {
    let t = null;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  /* ---------------------------------------------------------------------- */
  /* 3. ARRANQUE                                                             */
  /* ---------------------------------------------------------------------- */
  async function iniciar() {
    // Verificación de librerías (si falla un CDN, avisamos en castellano)
    const faltan = [];
    if (typeof L === 'undefined') faltan.push('Leaflet');
    if (typeof parseGeoraster === 'undefined') faltan.push('georaster');
    if (typeof GeoRasterLayer === 'undefined') faltan.push('georaster-layer-for-leaflet');
    if (typeof flatgeobuf === 'undefined') faltan.push('flatgeobuf');
    if (faltan.length) {
      aviso(`No se pudieron cargar estas librerías: ${faltan.join(', ')}. Revisá la conexión a Internet.`, true, 15000);
      if (typeof L === 'undefined') return;
    }

    try {
      const resp = await fetch(RUTA_CONFIG, { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      estado.config = await resp.json();
    } catch (err) {
      console.error(err);
      aviso('No se pudo leer config-capas.json. Si abriste index.html con doble clic, usá un servidor local (ver README) o GitHub Pages. Si editaste el archivo, revisá que no falte una coma o una llave.', true, 20000);
      return;
    }

    const p = estado.config.proyecto || {};
    if (p.titulo) { document.getElementById('titulo-proyecto').textContent = p.titulo; document.title = p.titulo; }
    if (p.subtitulo) document.getElementById('subtitulo-proyecto').textContent = p.subtitulo;

    crearMapa(p);
    // Para pruebas: index.html?depurar deja el estado del visor en window.pnEstado
    if (new URLSearchParams(window.location.search).has('depurar')) window.pnEstado = estado;
    crearMapasBase(estado.config.mapas_base || []);
    crearControles(p);
    registrarCapas(estado.config.capas || []);
    construirArbol(estado.config.grupos || []);
    actualizarLeyenda();
    iniciarListaOrden();
    iniciarBuscador();
    iniciarPanelLateral();

    // Enciende las capas marcadas como visible_inicial
    for (const id of estado.ordenCapas) {
      const capa = estado.capas.get(id);
      if (capa.cfg.visible_inicial) encenderCapa(capa, true);
    }
  }

  function crearMapa(p) {
    if (Array.isArray(p.escalas_m) && p.escalas_m.length) estado.escalas = p.escalas_m;
    const E = estado.escalas;
    const vista = L.latLngBounds(p.vista_inicial || [[-28, -69], [-21.8, -53.6]]);
    estado.centroInicial = vista.getCenter();
    estado.escalaInicialIdx = Math.max(0, E.indexOf(p.escala_inicial_m ?? ESCALA_INICIAL_M));
    const lat0 = estado.centroInicial.lat;
    const mapa = L.map('mapa', {
      zoomControl: false,                // control propio con barra de escalas (sección 5)
      preferCanvas: true,                // dibujo más rápido con miles de polígonos
      zoomSnap: 0,                       // zoom libre: el visor lo lleva a la escala exacta
      scrollWheelZoom: false,            // la rueda la maneja el visor (una escala por paso)
      doubleClickZoom: false,            // ídem doble clic
      boxZoom: false,
      minZoom: zoomDeEscala(E[0], lat0) - 0.3,
      maxZoom: zoomDeEscala(E[E.length - 1], lat0) + 0.3,
      attributionControl: true
    });
    mapa.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    estado.mapa = mapa;
    estado.escalaIdx = estado.escalaInicialIdx;
    mapa.setView(estado.centroInicial, zoomDeEscala(E[estado.escalaIdx], lat0));
    iniciarZoomPorEscalas();
    mapa.on('zoomend', () => actualizarEtiquetas());   // nombres de Departamentos y Municipios (sección 6 ter)

    // Clic en el mapa. Cada capa vectorial tiene su propio lienzo y los lienzos
    // no reciben clics (styles.css): acá se busca el elemento tocado en todas las
    // capas encendidas, de la de arriba a la de abajo, y se suman los rásteres.
    mapa.on('click', e => {
      if (estado.midiendo) return;      // la herramienta de medición usa el clic
      const toque = elementoEn(e.layerPoint);
      if (toque) tocarElemento(toque.capa, toque.layer, e.latlng);
      else abrirFicha(e.latlng, null);
    });
    mapa.on('popupclose', () => quitarResaltado());
    // Foco en el municipio tocado (sección 6 quater, v1.9)
    mapa.on('click', e => {
      if (estado.midiendo) return;
      const m = municipioEn(e.latlng);
      if (m && m !== estado.foco) enfocarMunicipio(m);   // un clic fuera de los municipios no cambia nada
    });
    mapa.on('moveend', () => { if (estado.foco) aplicarFoco(); });

    // Resalta el elemento bajo el puntero (solo con mouse) y cambia el cursor
    let pendiente = null;
    mapa.on('mousemove', e => {
      if (pendiente) { pendiente = e; return; }
      pendiente = e;
      requestAnimationFrame(() => { const ev = pendiente; pendiente = null; marcarHover(estado.midiendo ? null : elementoEn(ev.layerPoint)); });
    });
    mapa.on('mouseout', () => marcarHover(null));
  }

  /* ---------------------------------------------------------------------- */
  /* 4. MAPAS BASE                                                           */
  /* ---------------------------------------------------------------------- */
  function crearMapasBase(lista) {
    const cont = document.getElementById('mapas-base');
    let activo = null;
    const capasBase = {};

    lista.forEach((mb, i) => {
      // Leaflet entiende {-y}, que es lo que usan los servicios TMS del IGN
      capasBase[mb.id] = L.tileLayer(mb.url, {
        attribution: mb.atribucion || '',
        maxZoom: estado.mapa.getMaxZoom(),
        maxNativeZoom: mb.zoom_maximo ?? 18,
        crossOrigin: true
      });
      const label = document.createElement('label');
      label.innerHTML = `<input type="radio" name="mapa-base" value="${esc(mb.id)}"> <span>${esc(mb.nombre)}</span>`;
      const radio = label.querySelector('input');
      radio.addEventListener('change', () => {
        if (activo) estado.mapa.removeLayer(activo);
        activo = capasBase[mb.id].addTo(estado.mapa);
        activo.bringToBack();
      });
      cont.appendChild(label);
      if (mb.predeterminado || (i === 0 && !lista.some(x => x.predeterminado))) {
        radio.checked = true;
        activo = capasBase[mb.id].addTo(estado.mapa);
      }
    });
  }

  /* ---------------------------------------------------------------------- */
  /* 5. CONTROLES DEL MAPA                                                   */
  /* ---------------------------------------------------------------------- */
  function crearControles(p) {
    const mapa = estado.mapa;

    // Zoom por escalas: + / barra / −
    const Zoom = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const E = estado.escalas;
        const div = L.DomUtil.create('div', 'leaflet-bar pn-zoom');
        div.innerHTML = `<a href="#" class="pn-zoom__mas" role="button" title="Acercar" aria-label="Acercar">+</a>
          <div class="pn-zoom__barra"><input type="range" min="0" max="${E.length - 1}" step="1" aria-label="Escala del mapa" title="Escala del mapa"></div>
          <a href="#" class="pn-zoom__menos" role="button" title="Alejar" aria-label="Alejar">−</a>`;
        const mas = div.querySelector('.pn-zoom__mas'), menos = div.querySelector('.pn-zoom__menos');
        const barra = div.querySelector('input');
        L.DomEvent.on(mas, 'click', ev => { L.DomEvent.preventDefault(ev); irAEscala(estado.escalaIdx + 1); });
        L.DomEvent.on(menos, 'click', ev => { L.DomEvent.preventDefault(ev); irAEscala(estado.escalaIdx - 1); });
        barra.addEventListener('input', () => irAEscala(Number(barra.value)));
        estado.uiZoom = { mas, menos, barra };
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        return div;
      }
    });
    new Zoom().addTo(mapa);

    // Botón «extensión inicial» (casa)
    const Casa = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const div = L.DomUtil.create('div', 'leaflet-bar');
        const a = L.DomUtil.create('a', 'pn-home', div);
        a.href = '#'; a.title = 'Volver a la extensión inicial'; a.setAttribute('role', 'button');
        a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/></svg><span class="sr-only">Extensión inicial</span>';
        L.DomEvent.on(a, 'click', ev => { L.DomEvent.preventDefault(ev); L.DomEvent.stopPropagation(ev); irAEscala(estado.escalaInicialIdx, null, estado.centroInicial); });
        L.DomEvent.disableClickPropagation(div);
        return div;
      }
    });
    new Casa().addTo(mapa);

    // Medición de distancias y superficies (herramienta propia, v1.6)
    crearMedicion();

    // Impresión en hoja A4 horizontal (v1.8)
    crearImpresion();

    // Escala gráfica: una barra de ANCHO_ESCALA_PX con el valor exacto de la escala actual
    const Escala = L.Control.extend({
      options: { position: 'bottomleft' },
      onAdd() {
        const div = L.DomUtil.create('div', 'pn-escala');
        div.innerHTML = '<span class="pn-escala__texto"></span><span class="pn-escala__barra"></span>';
        estado.uiEscala = { texto: div.firstChild, barra: div.lastChild };
        return div;
      }
    });
    new Escala().addTo(mapa);
    mapa.on('zoomend moveend', actualizarEscala);
    actualizarEscala();

    // Leyenda (abajo a la derecha)
    const Leyenda = L.Control.extend({
      options: { position: 'bottomright' },
      onAdd() {
        const div = L.DomUtil.create('div', 'pn-legend');
        div.innerHTML = `<div class="pn-legend__head"><h3>Leyenda</h3>
          <button class="pn-legend__toggle" type="button" aria-expanded="true" title="Plegar o desplegar la leyenda">–</button></div>
          <div class="pn-legend__body"></div>`;
        const btn = div.querySelector('button');
        btn.addEventListener('click', () => {
          const plegada = div.classList.toggle('is-collapsed');
          btn.textContent = plegada ? '+' : '–';
          btn.setAttribute('aria-expanded', String(!plegada));
        });
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        if (window.matchMedia('(max-width: 560px)').matches) { div.classList.add('is-collapsed'); btn.textContent = '+'; }
        return div;
      }
    });
    estado.leyenda = new Leyenda().addTo(mapa);
  }

  /* ---------------------------------------------------------------------- */
  /* 5 bis. ZOOM POR ESCALAS                                                 */
  /* ---------------------------------------------------------------------- */
  // El mapa no usa niveles de zoom enteros: para cada escala de la lista calcula el
  // zoom exacto con el que ANCHO_ESCALA_PX de pantalla equivalen a esa distancia
  // en el centro del mapa. Botones, barra, rueda, doble clic, teclado y pellizco
  // terminan siempre en una de esas escalas.

  function zoomDeEscala(metros, lat) {
    return Math.log2(M_POR_PX_Z0 * Math.cos(lat * Math.PI / 180) * ANCHO_ESCALA_PX / metros);
  }
  function escalaDeZoom(z, lat) {
    return M_POR_PX_Z0 * Math.cos(lat * Math.PI / 180) * ANCHO_ESCALA_PX / Math.pow(2, z);
  }
  function textoEscala(m) {
    return m >= 1000 ? `${(m / 1000).toLocaleString(LOCALE)} km` : `${m.toLocaleString(LOCALE)} m`;
  }
  /** Escala de la lista más parecida a un zoom cualquiera (en proporción, no en metros). */
  function indiceDeZoom(z) {
    const m = escalaDeZoom(z, estado.mapa.getCenter().lat);
    let mejor = 0;
    estado.escalas.forEach((e, i) => { if (Math.abs(Math.log(e / m)) < Math.abs(Math.log(estado.escalas[mejor] / m))) mejor = i; });
    return mejor;
  }
  /** Lleva el mapa a la escala i (alrededor de un punto o de un centro, si se indican). */
  function irAEscala(i, alrededor, centro) {
    const mapa = estado.mapa, E = estado.escalas;
    i = Math.max(0, Math.min(E.length - 1, i));
    estado.escalaIdx = i;
    const lat = (centro || mapa.getCenter()).lat;
    const z = zoomDeEscala(E[i], lat);
    const cambia = Math.abs(z - mapa.getZoom()) > 1e-6 || centro;
    if (cambia) {
      estado.zoomPropio = true;
      if (centro) mapa.setView(centro, z);
      else if (alrededor) mapa.setZoomAround(alrededor, z);
      else mapa.setZoom(z);
    }
    actualizarEscala();
  }
  function actualizarEscala() {
    const mapa = estado.mapa, E = estado.escalas, i = estado.escalaIdx;
    if (estado.uiEscala) {
      const ancho = E[i] / escalaDeZoom(mapa.getZoom(), mapa.getCenter().lat) * ANCHO_ESCALA_PX;
      estado.uiEscala.barra.style.width = `${Math.round(ancho)}px`;
      estado.uiEscala.texto.textContent = textoEscala(E[i]);
    }
    if (estado.uiZoom) {
      const { mas, menos, barra } = estado.uiZoom;
      barra.value = String(i);
      barra.setAttribute('aria-valuetext', textoEscala(E[i]));
      barra.title = `Escala: ${textoEscala(E[i])}`;
      mas.classList.toggle('leaflet-disabled', i >= E.length - 1);
      menos.classList.toggle('leaflet-disabled', i <= 0);
    }
  }
  function iniciarZoomPorEscalas() {
    const mapa = estado.mapa, cont = mapa.getContainer();
    // Un pellizco (celular) o cualquier otro zoom libre termina en la escala más cercana
    mapa.on('zoomend', () => {
      if (estado.imprimiendo) return;    // la hoja de impresión no cambia la escala
      if (estado.zoomPropio) { estado.zoomPropio = false; actualizarEscala(); return; }
      const i = indiceDeZoom(mapa.getZoom());
      if (Math.abs(zoomDeEscala(estado.escalas[i], mapa.getCenter().lat) - mapa.getZoom()) > 0.01) irAEscala(i);
      else { estado.escalaIdx = i; actualizarEscala(); }
    });
    // Rueda del mouse: una escala por movimiento, alrededor del puntero
    let ultimaRueda = 0;
    cont.addEventListener('wheel', ev => {
      if (ev.target.closest('.leaflet-control, .leaflet-popup')) return;
      ev.preventDefault();
      const ahora = Date.now();
      if (ahora - ultimaRueda < 220 || Math.abs(ev.deltaY) < 1) return;
      ultimaRueda = ahora;
      irAEscala(estado.escalaIdx + (ev.deltaY < 0 ? 1 : -1), mapa.mouseEventToLatLng(ev));
    }, { passive: false });
    // Doble clic: una escala más cerca
    mapa.on('dblclick', e => { if (!estado.midiendo) irAEscala(estado.escalaIdx + 1, e.latlng); });
    // Teclado: + y − también pasan de a una escala (Leaflet no hace su propio zoom)
    if (mapa.keyboard) mapa.keyboard._zoomKeys = {};
    cont.addEventListener('keydown', ev => {
      if (ev.target !== cont) return;
      if (ev.key === '+' || ev.key === '=') { irAEscala(estado.escalaIdx + 1); ev.preventDefault(); }
      else if (ev.key === '-' || ev.key === '_') { irAEscala(estado.escalaIdx - 1); ev.preventDefault(); }
    });
  }
  /** Para las capas que se cargan al acercar: la escala desde la que se ven. */
  function escalaMinimaTexto(zoomMinimo) {
    const m = escalaDeZoom(zoomMinimo, (estado.centroInicial || estado.mapa.getCenter()).lat);
    const e = estado.escalas.filter(x => x <= m);
    return textoEscala(e.length ? Math.max(...e) : estado.escalas[estado.escalas.length - 1]);
  }

  /* ---------------------------------------------------------------------- */
  /* 5 ter. MEDICIÓN DE DISTANCIAS Y SUPERFICIES                             */
  /* ---------------------------------------------------------------------- */
  // Reemplaza a leaflet-measure (en Leaflet 1.9 tomaba mal las coordenadas).
  // Cálculos geodésicos: distancia por tramos (haversine) y superficie sobre la esfera.

  const COLOR_MEDICION = '#DD237B';

  function formatoDistancia(m) {
    if (m < 1000) return `${Math.round(m).toLocaleString(LOCALE)} m`;
    const km = m / 1000;
    return `${km.toLocaleString(LOCALE, { maximumFractionDigits: km < 100 ? 2 : 1 })} km`;
  }
  function formatoSuperficie(m2) {
    if (m2 < 10000) return `${Math.round(m2).toLocaleString(LOCALE)} m²`;
    const ha = m2 / 10000;
    const txtHa = `${ha.toLocaleString(LOCALE, { maximumFractionDigits: ha < 100 ? 2 : 0 })} ha`;
    return ha >= 100 ? `${txtHa} (${(m2 / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 2 })} km²)` : txtHa;
  }
  function superficieGeodesica(lls) {
    const R = 6378137, d = Math.PI / 180;
    let a = 0;
    for (let i = 0; i < lls.length; i++) {
      const p1 = lls[i], p2 = lls[(i + 1) % lls.length];
      a += (p2.lng - p1.lng) * d * (2 + Math.sin(p1.lat * d) + Math.sin(p2.lat * d));
    }
    return Math.abs(a * R * R / 2);
  }
  function largo(lls, cerrar) {
    let m = 0;
    for (let i = 1; i < lls.length; i++) m += lls[i - 1].distanceTo(lls[i]);
    if (cerrar && lls.length > 2) m += lls[lls.length - 1].distanceTo(lls[0]);
    return m;
  }

  function crearMedicion() {
    const mapa = estado.mapa;
    mapa.createPane('medicion').style.zIndex = '640';
    const lienzo = L.svg({ pane: 'medicion' });
    const grupo = L.layerGroup().addTo(mapa);
    const med = { modo: 'linea', puntos: [], cursor: null, terminada: false };   // terminada: se cerró con doble clic

    // Botón (regla), debajo de la casa
    const Boton = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const div = L.DomUtil.create('div', 'leaflet-bar');
        const a = L.DomUtil.create('a', 'pn-medir-btn', div);
        a.href = '#'; a.title = 'Medir distancias y superficies'; a.setAttribute('role', 'button'); a.setAttribute('aria-pressed', 'false');
        a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/></svg><span class="sr-only">Medir</span>';
        L.DomEvent.on(a, 'click', ev => { L.DomEvent.preventDefault(ev); estado.midiendo ? cerrar() : abrir(); });
        L.DomEvent.disableClickPropagation(div);
        med.boton = a;
        return div;
      }
    });
    new Boton().addTo(mapa);

    // Panel de resultados (arriba a la izquierda del mapa)
    const Panel = L.Control.extend({
      options: { position: 'topleft' },
      onAdd() {
        const div = L.DomUtil.create('div', 'pn-medir');
        div.hidden = true;
        div.innerHTML = `<div class="pn-medir__head"><strong>Medir</strong>
            <button type="button" class="pn-medir__cerrar" aria-label="Cerrar la medición" title="Cerrar">×</button></div>
          <div class="pn-medir__modos" role="group" aria-label="Qué medir">
            <button type="button" data-modo="linea" aria-pressed="true">Distancia</button>
            <button type="button" data-modo="area" aria-pressed="false">Superficie</button></div>
          <p class="pn-medir__ayuda"></p>
          <div class="pn-medir__res" aria-live="polite"></div>
          <div class="pn-medir__acciones">
            <button type="button" data-acc="deshacer">Deshacer punto</button>
            <button type="button" data-acc="borrar">Borrar</button></div>`;
        div.querySelector('.pn-medir__cerrar').addEventListener('click', cerrar);
        div.querySelectorAll('[data-modo]').forEach(b => b.addEventListener('click', () => {
          med.modo = b.dataset.modo;
          div.querySelectorAll('[data-modo]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
          dibujar();
        }));
        div.querySelector('[data-acc="deshacer"]').addEventListener('click', () => { med.puntos.pop(); med.terminada = false; dibujar(); });
        div.querySelector('[data-acc="borrar"]').addEventListener('click', () => { med.puntos = []; med.terminada = false; dibujar(); });
        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        med.panel = div;
        return div;
      }
    });
    new Panel().addTo(mapa);

    function abrir() {
      estado.midiendo = true;
      mapa.closePopup();
      quitarResaltado();
      med.panel.hidden = false;
      med.boton.setAttribute('aria-pressed', 'true');
      med.boton.classList.add('is-activo');
      mapa.getContainer().classList.add('pn-midiendo');
      dibujar();
    }
    function cerrar() {
      estado.midiendo = false;
      med.puntos = []; med.cursor = null; med.terminada = false;
      grupo.clearLayers();
      med.panel.hidden = true;
      med.boton.setAttribute('aria-pressed', 'false');
      med.boton.classList.remove('is-activo');
      mapa.getContainer().classList.remove('pn-midiendo');
    }
    function dibujar() {
      grupo.clearLayers();
      const pts = med.puntos, area = med.modo === 'area';
      if (med.terminada) med.cursor = null;
      const conCursor = med.cursor && pts.length ? [...pts, med.cursor] : pts;
      const estilo = { renderer: lienzo, color: COLOR_MEDICION, weight: 3, interactive: false };
      if (area && conCursor.length > 2) L.polygon(conCursor, { ...estilo, fillColor: COLOR_MEDICION, fillOpacity: 0.12 }).addTo(grupo);
      else if (conCursor.length > 1) L.polyline(conCursor, estilo).addTo(grupo);
      if (med.cursor && pts.length) L.polyline([pts[pts.length - 1], med.cursor], { ...estilo, weight: 2, dashArray: '6 6' }).addTo(grupo);
      pts.forEach(ll => L.circleMarker(ll, { renderer: lienzo, radius: 5, color: COLOR_MEDICION, weight: 2, fillColor: '#FFFFFF', fillOpacity: 1, interactive: false }).addTo(grupo));
      // Resultados (solo con los puntos marcados, sin el cursor)
      const ayuda = med.panel.querySelector('.pn-medir__ayuda'), res = med.panel.querySelector('.pn-medir__res');
      const minimo = area ? 3 : 2;
      ayuda.textContent = med.terminada
        ? 'Medición terminada. Tocá el mapa para empezar otra.'
        : pts.length < minimo
          ? `Tocá el mapa para marcar ${area ? 'los vértices de la superficie (al menos 3)' : 'el recorrido (al menos 2 puntos)'}.`
          : 'Seguí marcando puntos, o hacé doble clic para terminar.';
      res.innerHTML = !area
        ? (pts.length > 1 ? `<span>Distancia</span><strong>${formatoDistancia(largo(pts))}</strong>` : '')
        : (pts.length > 2 ? `<span>Superficie</span><strong>${formatoSuperficie(superficieGeodesica(pts))}</strong>
             <span>Perímetro</span><strong>${formatoDistancia(largo(pts, true))}</strong>` : '');
      med.panel.classList.toggle('tiene-resultado', pts.length >= minimo);
      med.panel.classList.toggle('terminada', med.terminada);
      med.panel.querySelector('[data-acc="deshacer"]').disabled = !pts.length;
      med.panel.querySelector('[data-acc="borrar"]').disabled = !pts.length;
    }
    mapa.on('click', e => {
      if (!estado.midiendo) return;
      if (med.terminada) { med.puntos = []; med.terminada = false; }   // un clic después de terminar empieza otra medición
      med.puntos.push(e.latlng); dibujar();
    });
    // Doble clic: termina la figura en el punto del doble clic. Los dos clics que lo forman
    // ya marcaron ese punto dos veces; se quita el repetido (a menos de 8 px del anterior).
    mapa.on('dblclick', e => {
      if (!estado.midiendo || med.terminada) return;
      const pts = med.puntos;
      if (pts.length >= 2 && mapa.latLngToContainerPoint(pts[pts.length - 1]).distanceTo(mapa.latLngToContainerPoint(pts[pts.length - 2])) < 8) pts.pop();
      if (pts.length >= (med.modo === 'area' ? 3 : 2)) med.terminada = true;
      dibujar();
    });
    // Vista previa del próximo tramo: solo con mouse y fuera de los controles (en pantallas táctiles no hay puntero)
    const tactil = window.matchMedia('(pointer: coarse)').matches;
    mapa.on('mousemove', e => {
      if (!estado.midiendo || !med.puntos.length || med.terminada || tactil) return;
      const sobreControl = e.originalEvent?.target?.closest?.('.leaflet-control');
      med.cursor = sobreControl ? null : e.latlng;
      dibujar();
    });
    mapa.on('mouseout', () => { if (estado.midiendo && med.cursor) { med.cursor = null; dibujar(); } });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && estado.midiendo) cerrar(); });
  }

  /* ---------------------------------------------------------------------- */
  /* 5 ter. IMPRESIÓN (v1.8)                                                 */
  /* ---------------------------------------------------------------------- */
  // Botón con una impresora debajo de la regla. Pide un título y arma una hoja
  // A4 horizontal: logos, título y fecha; el mapa a la misma escala que en
  // pantalla, con su escala numérica (1 : X); la leyenda de las capas
  // encendidas; el mapa base (Argenmap, IGN) y el banner de colaboradores.
  // Después abre la ventana de impresión del navegador; al cerrarla, el mapa
  // vuelve a su lugar.
  const TITULO_IMPRESION = 'Geovisualizador PRONORTE';
  const M_POR_PX_CSS = 0.0254 / 96;           // un píxel CSS mide 1/96 de pulgada en el papel
  const TEXTO_MAPA_BASE = 'Mapa base: Argenmap, Instituto Geográfico Nacional';

  /** Escala numérica de la vista actual, redondeada a 3 cifras (1 : 3.779.528 → 1 : 3.780.000). */
  function escalaNumerica() {
    const mapa = estado.mapa;
    const mPorPx = M_POR_PX_Z0 * Math.cos(mapa.getCenter().lat * Math.PI / 180) / Math.pow(2, mapa.getZoom());
    const x = mPorPx / M_POR_PX_CSS;
    const paso = Math.pow(10, Math.max(0, Math.floor(Math.log10(x)) - 2));
    return Math.round(x / paso) * paso;
  }

  function crearImpresion() {
    const mapa = estado.mapa;
    const imp = { activo: false, listo: false };

    // Botón (impresora), debajo de la regla
    const Boton = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const div = L.DomUtil.create('div', 'leaflet-bar');
        const a = L.DomUtil.create('a', 'pn-imprimir-btn', div);
        a.href = '#'; a.title = 'Imprimir el mapa'; a.setAttribute('role', 'button');
        a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/></svg><span class="sr-only">Imprimir</span>';
        L.DomEvent.on(a, 'click', ev => { L.DomEvent.preventDefault(ev); L.DomEvent.stopPropagation(ev); abrirDialogo(); });
        L.DomEvent.disableClickPropagation(div);
        return div;
      }
    });
    new Boton().addTo(mapa);

    // Ventana para escribir el título
    const dlg = document.createElement('dialog');
    dlg.className = 'pn-dialogo';
    dlg.innerHTML = `<form>
        <h2>Imprimir el mapa</h2>
        <p>Se arma una hoja A4 horizontal con el mapa a la escala en que lo estás viendo, la escala numérica y la leyenda de las capas encendidas.</p>
        <label for="imp-titulo">Título del mapa</label>
        <input id="imp-titulo" type="text" maxlength="90" autocomplete="off" placeholder="${TITULO_IMPRESION}">
        <p class="pn-dialogo__nota">Si lo dejás vacío, dice «${TITULO_IMPRESION}». En la ventana de impresión elegí tu impresora o «Guardar como PDF», con la escala al 100 % (predeterminada) para que la escala 1 : X sea la real.</p>
        <div class="pn-dialogo__acciones">
          <button type="button" class="pn-dialogo__sec" data-acc="cancelar">Cancelar</button>
          <button type="submit" class="pn-dialogo__pri">Imprimir</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    const campo = dlg.querySelector('input');
    dlg.querySelector('[data-acc="cancelar"]').addEventListener('click', () => dlg.close());
    dlg.querySelector('form').addEventListener('submit', ev => {
      ev.preventDefault();
      dlg.close();
      prepararHoja(campo.value.trim() || TITULO_IMPRESION);
    });
    function abrirDialogo() {
      if (imp.activo) return;
      if (typeof dlg.showModal === 'function') { dlg.showModal(); campo.select(); }
      else prepararHoja(TITULO_IMPRESION);               // navegadores muy viejos: sin ventana
    }

    // Hoja de impresión (se arma una sola vez y se reutiliza)
    const cont = document.createElement('div');
    cont.id = 'pn-impresion'; cont.className = 'pn-impresion'; cont.hidden = true;
    cont.innerHTML = `
      <div class="pn-impresion__barra"><span class="pn-impresion__estado">Preparando la hoja…</span>
        <button type="button" class="pn-impresion__volver">Volver al mapa</button></div>
      <div class="pn-hoja">
        <header class="pn-hoja__cab">
          <div class="pn-hoja__logos"><img src="assets/logo-pronorte.png" alt="Fundación PRONORTE"><img src="assets/logo-impacto-verde.png" alt="Impacto Verde"></div>
          <h1 class="pn-hoja__titulo"></h1>
          <div class="pn-hoja__fecha"></div>
        </header>
        <div class="pn-hoja__cuerpo">
          <div class="pn-hoja__columna-mapa">
            <div class="pn-hoja__ventana"></div>
            <div class="pn-hoja__datos"><span class="pn-hoja__escala"></span><span>${TEXTO_MAPA_BASE}</span></div>
          </div>
          <aside class="pn-hoja__ley"><h2>Leyenda</h2><div class="pn-hoja__leyenda"><div class="pn-hoja__leyenda-in"></div></div></aside>
        </div>
        <footer class="pn-hoja__pie"><span class="pn-hoja__colab">Colaboran:</span>
          <img src="assets/banner-colaboradores.png" alt="Fundación Gran Chaco, Pata Pila, Fundación Avina, PRONORTE, ACDI, Fundación ProYungas, Global Gateway, Euroclima, Unión Europea y Redes Chaco"></footer>
      </div>`;
    document.body.appendChild(cont);
    const hoja = cont.querySelector('.pn-hoja');
    const ventana = hoja.querySelector('.pn-hoja__ventana');
    const textoEstado = cont.querySelector('.pn-impresion__estado');
    cont.querySelector('.pn-impresion__volver').addEventListener('click', restaurar);
    window.addEventListener('afterprint', () => { if (imp.listo) restaurar(); });
    window.addEventListener('resize', () => { if (imp.activo) vistaPrevia(); });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && imp.activo) restaurar(); });

    /** En pantalla, la hoja se muestra achicada y centrada mientras se prepara. */
    function vistaPrevia() {
      const w = hoja.offsetWidth, h = hoja.offsetHeight;
      const s = Math.min((window.innerWidth - 32) / w, (window.innerHeight - 72) / h, 1);
      hoja.style.transform = `scale(${s})`;
      hoja.style.left = `${(window.innerWidth - w * s) / 2}px`;
      hoja.style.top = `${56 + (window.innerHeight - 56 - h * s) / 2}px`;
    }

    async function prepararHoja(titulo) {
      if (imp.activo) return;
      imp.activo = true; imp.listo = false;
      const mc = mapa.getContainer();
      imp.lugar = { padre: mc.parentNode, sig: mc.nextSibling, estilo: mc.getAttribute('style') || '' };
      imp.centro = mapa.getCenter(); imp.zoom = mapa.getZoom();
      mapa.closePopup(); quitarResaltado();
      estado.imprimiendo = true;

      hoja.querySelector('.pn-hoja__titulo').textContent = titulo;
      hoja.querySelector('.pn-hoja__fecha').textContent = new Date().toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' });
      textoEstado.textContent = 'Preparando la hoja…';
      cont.hidden = false;
      document.body.classList.add('pn-modo-impresion');
      vistaPrevia();

      // El mapa pasa a la hoja con el mismo zoom y el mismo centro: en el papel queda a la
      // misma escala que en pantalla (un píxel de pantalla = 1/96 de pulgada impresa).
      ventana.appendChild(mc);
      mc.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;';
      mapa.invalidateSize({ pan: false });
      mapa.setView(imp.centro, imp.zoom, { animate: false });

      hoja.querySelector('.pn-hoja__escala').textContent = `Escala 1 : ${escalaNumerica().toLocaleString(LOCALE)}`;
      dibujarLeyenda();

      textoEstado.textContent = 'Cargando el mapa…';
      await esperarCarga();
      if (!imp.activo) return;                 // se canceló mientras cargaba
      dibujarLeyenda();                        // por si la leyenda cambió al terminar de cargar
      textoEstado.textContent = 'Listo. Si no se abrió la ventana de impresión, usá «Imprimir» del navegador.';
      imp.listo = true;
      window.print();
    }

    function restaurar() {
      if (!imp.activo) return;
      imp.activo = false; imp.listo = false;
      const mc = mapa.getContainer();
      imp.lugar.padre.insertBefore(mc, imp.lugar.sig);
      mc.setAttribute('style', imp.lugar.estilo);
      cont.hidden = true;
      document.body.classList.remove('pn-modo-impresion');
      estado.imprimiendo = false;
      mapa.invalidateSize({ pan: false });
      mapa.setView(imp.centro, imp.zoom, { animate: false });
    }

    /** Espera a que terminen de bajar los mosaicos, rásteres y vectores (máximo 20 s). */
    async function esperarCarga() {
      const fin = Date.now() + 20000;
      let quietos = 0;
      await new Promise(r => setTimeout(r, 400));
      while (Date.now() < fin && imp.activo) {
        const ocupado = Object.values(mapa._layers).some(l => l instanceof L.GridLayer && l.isLoading())
          || [...estado.capas.values()].some(c => c.visible && c.cargando)
          || [...hoja.querySelectorAll('img')].some(i => !i.complete);
        quietos = ocupado ? 0 : quietos + 1;
        if (quietos >= 3) break;
        await new Promise(r => setTimeout(r, 250));
      }
      if (document.fonts?.ready) await document.fonts.ready;
    }

    /** Copia la leyenda del visor (capas encendidas) y achica la letra hasta que entre. */
    function dibujarLeyenda() {
      const caja = hoja.querySelector('.pn-hoja__leyenda'), dentro = caja.firstElementChild;
      const origen = estado.leyenda?.getContainer().querySelector('.pn-legend__body');
      const hayCapas = [...estado.capas.values()].some(c => c.visible);
      dentro.innerHTML = hayCapas && origen ? origen.innerHTML : '<p class="pn-legend__empty">Sin capas encendidas.</p>';
      for (const columnas of [1, 2]) {
        dentro.style.columnCount = String(columnas);
        for (let pt = 9; pt >= 5.5; pt -= 0.5) {
          dentro.style.fontSize = `${pt}pt`;
          if (dentro.offsetHeight <= caja.clientHeight) return;
        }
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /* 6. PANEL DE CAPAS                                                       */
  /* ---------------------------------------------------------------------- */
  function registrarCapas(lista) {
    lista.forEach((cfg, i) => {
      if (!cfg.id || !cfg.url) { console.warn('Capa sin id o url, se omite:', cfg); return; }
      // Cada capa tiene su propio «pane» (nivel del mapa). Su altura la decide el
      // orden de «Capas encendidas» (sección 6 bis), que el usuario puede cambiar.
      const pane = `capa-${i}`;
      const el = estado.mapa.createPane(pane);
      el.style.zIndex = '300';
      if (cfg.tipo !== 'raster') el.classList.add('pn-pane-vector');
      estado.capas.set(cfg.id, {
        cfg, pane,
        // Orden con que entra al encenderse: rásteres debajo de los vectores y,
        // entre capas del mismo tipo, el orden de config-capas.json (la última, arriba)
        rango: (cfg.tipo === 'raster' ? 0 : 10000) + i,
        capaLeaflet: null,      // la capa de Leaflet ya creada
        georaster: null,        // solo rásteres
        cargando: false, cargada: false, error: null,
        visible: false,
        opacidad: cfg.opacidad_inicial ?? 1,
        geometria: cfg.geometria || null,   // 'poligono' | 'linea' | 'punto' (se detecta sola)
        ui: {}
      });
      estado.ordenCapas.push(cfg.id);
    });
  }

  function construirArbol(grupos) {
    const raiz = document.getElementById('arbol-capas');
    const carpetas = new Map();   // ruta -> contenedor

    function carpeta(ruta) {
      if (!ruta) return raiz;
      if (carpetas.has(ruta)) return carpetas.get(ruta);
      const partes = ruta.split('/');
      const padre = carpeta(partes.slice(0, -1).join('/'));
      const def = grupos.find(g => g.ruta === ruta) || {};
      const det = document.createElement('details');
      det.className = 'pn-folder';
      det.open = def.abierto !== false;
      det.innerHTML = `<summary>${esc(partes[partes.length - 1].trim())}</summary><div class="pn-folder__body"></div>`;
      padre.appendChild(det);
      const cuerpo = det.querySelector('.pn-folder__body');
      carpetas.set(ruta, cuerpo);
      return cuerpo;
    }
    grupos.forEach(g => carpeta(g.ruta));   // respeta el orden de 'grupos'

    // En el panel, la capa de ARRIBA del mapa se lista primero (como en QGIS).
    // Si las capas de una carpeta traen «orden_panel» (1, 2, 3…), se listan en ese orden;
    // el orden de dibujo al encenderlas no cambia.
    const porCarpeta = new Map();
    [...estado.ordenCapas].reverse().forEach(id => {
      const g = estado.capas.get(id).cfg.grupo || '';
      if (!porCarpeta.has(g)) porCarpeta.set(g, []);
      porCarpeta.get(g).push(id);
    });
    const enPanel = [];
    porCarpeta.forEach(ids => {
      if (ids.every(id => estado.capas.get(id).cfg.orden_panel != null)) {
        ids.sort((a, b) => estado.capas.get(a).cfg.orden_panel - estado.capas.get(b).cfg.orden_panel);
      }
      enPanel.push(...ids);
    });
    enPanel.forEach(id => {
      const capa = estado.capas.get(id);
      const c = capa.cfg;
      const item = document.createElement('div');
      item.className = 'pn-layer is-off';
      const idInput = `sw-${c.id}`;
      const pct = Math.round(capa.opacidad * 100);
      item.innerHTML = `
        <div class="pn-layer__row">
          <span class="pn-switch"><input type="checkbox" id="${esc(idInput)}" role="switch" aria-label="Encender ${esc(c.nombre_visible)}"><span></span></span>
          <label class="pn-layer__name" for="${esc(idInput)}" title="${esc(c.descripcion || '')}">
            ${esc(c.nombre_visible || c.id)}
            <span class="pn-layer__status" aria-live="polite"></span>
          </label>
        </div>
        <div class="pn-layer__opacity">
          <label for="op-${esc(c.id)}">Opacidad</label>
          <input type="range" id="op-${esc(c.id)}" min="0" max="100" step="5" value="${pct}">
          <output>${pct} %</output>
        </div>
        ${(c.metadatos_url || c.descarga_url) ? `<div class="pn-layer__links">
          ${c.descarga_url ? `<a class="pn-btn pn-btn--primario" href="${esc(c.descarga_url)}" target="_blank" rel="noopener">Descargar datos</a>` : ''}
          ${c.metadatos_url ? `<a class="pn-link-meta" href="${esc(c.metadatos_url)}" target="_blank" rel="noopener" title="Abre la ficha de metadatos (PDF) en una pestaña nueva">Abrir metadatos</a>` : ''}
        </div>` : ''}`;

      const sw = item.querySelector('input[type="checkbox"]');
      const rango = item.querySelector('input[type="range"]');
      const salida = item.querySelector('output');
      capa.ui = { item, sw, estado: item.querySelector('.pn-layer__status') };

      sw.addEventListener('change', () => (sw.checked ? encenderCapa(capa) : apagarCapa(capa)));
      rango.addEventListener('input', () => {
        capa.opacidad = Number(rango.value) / 100;
        salida.textContent = `${rango.value} %`;
        aplicarOpacidad(capa);
      });
      carpeta(c.grupo).appendChild(item);
    });
  }

  function ponerEstado(capa, texto, esError = false) {
    if (!capa.ui.estado) return;
    capa.ui.estado.textContent = texto || '';
    capa.ui.estado.classList.toggle('is-error', esError);
  }

  async function encenderCapa(capa, desdeInicio = false) {
    capa.visible = true;
    if (capa.ui.sw) capa.ui.sw.checked = true;
    capa.ui.item?.classList.remove('is-off');
    sumarAlOrden(capa);
    try {
      if (capa.cfg.tipo === 'raster') await encenderRaster(capa);
      else await encenderVector(capa);
    } catch (err) {
      console.error(`Error en la capa ${capa.cfg.id}:`, err);
      capa.error = err;
      ponerEstado(capa, 'No se pudo cargar (revisá la URL o el CORS)', true);
      if (!desdeInicio) aviso(`No se pudo cargar «${capa.cfg.nombre_visible}».`, true);
    }
    actualizarLeyenda();
    actualizarEtiquetas();
    aplicarFoco();
  }

  function apagarCapa(capa) {
    capa.visible = false;
    if (capa.ui.sw) capa.ui.sw.checked = false;
    capa.ui.item?.classList.add('is-off');
    if (capa.capaLeaflet) estado.mapa.removeLayer(capa.capaLeaflet);
    capa.abortar?.abort();
    if (capa.cfg.carga === 'por_vista') ponerEstado(capa, '');
    quitarDelOrden(capa);
    actualizarLeyenda();
    actualizarEtiquetas();
    aplicarFoco();
  }

  function aplicarOpacidad(capa) {
    if (!capa.capaLeaflet) return;
    if (capa.cfg.tipo === 'raster') capa.capaLeaflet.setOpacity(capa.opacidad);
    else capa.capaLeaflet.eachLayer(l => aplicarEstiloElemento(capa, l));
  }

  /* ---------------------------------------------------------------------- */
  /* 6 ter. ETIQUETAS CON EL NOMBRE DE CADA POLÍGONO (v1.8)                  */
  /* ---------------------------------------------------------------------- */
  // Las capas con "etiqueta": { "campo": …, "escala_maxima_m": …, "prefijo": … } en config-capas.json
  // (Departamentos y Municipios) muestran el nombre de cada polígono (con el prefijo, si lo
  // tiene: «Municipio de …») desde esa escala
  // hacia adentro (100 km, 90 km, 80 km…). El nombre va en el «polo de inaccesibilidad»
  // del polígono más grande de cada elemento: el punto interior más alejado del borde,
  // que siempre cae adentro (el centroide puede caer afuera en polígonos con entrantes).
  // Si dos nombres se pisan, se oculta el del polígono más chico; Departamentos tiene
  // prioridad sobre Municipios.

  /** Polo de inaccesibilidad (algoritmo «polylabel» de Mapbox, licencia ISC). anillos: [[[x, y], …], …] */
  function poloInaccesibilidad(anillos, precision) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of anillos[0]) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    const ancho = maxX - minX, alto = maxY - minY, lado = Math.min(ancho, alto);
    if (lado === 0) return [minX, minY];
    const distancia = (x, y) => {                      // positiva adentro, negativa afuera
      let adentro = false, min = Infinity;
      for (const anillo of anillos) {
        for (let i = 0, n = anillo.length, j = n - 1; i < n; j = i++) {
          const a = anillo[i], b = anillo[j];
          if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) adentro = !adentro;
          let px = b[0], py = b[1], dx = a[0] - px, dy = a[1] - py;
          if (dx || dy) {
            const t = ((x - px) * dx + (y - py) * dy) / (dx * dx + dy * dy);
            if (t > 1) { px = a[0]; py = a[1]; } else if (t > 0) { px += dx * t; py += dy * t; }
          }
          dx = x - px; dy = y - py; min = Math.min(min, dx * dx + dy * dy);
        }
      }
      return (adentro ? 1 : -1) * Math.sqrt(min);
    };
    const celda = (x, y, h) => { const d = distancia(x, y); return { x, y, h, d, max: d + h * Math.SQRT2 }; };
    const cola = [];
    let h = lado / 2;
    for (let x = minX; x < maxX; x += lado) for (let y = minY; y < maxY; y += lado) cola.push(celda(x + h, y + h, h));
    let mejor = celda(minX + ancho / 2, minY + alto / 2, 0);
    for (let i = 0; cola.length && i < 5000; i++) {
      cola.sort((a, b) => a.max - b.max);
      const c = cola.pop();
      if (c.d > mejor.d) mejor = c;
      if (c.max - mejor.d <= precision) continue;
      h = c.h / 2;
      cola.push(celda(c.x - h, c.y - h, h), celda(c.x + h, c.y - h, h), celda(c.x - h, c.y + h, h), celda(c.x + h, c.y + h, h));
    }
    return [mejor.x, mejor.y];
  }

  /** Superficie aproximada de un anillo (en grados², solo para comparar). */
  function areaAnillo(anillo) {
    let a = 0;
    for (let i = 0, n = anillo.length, j = n - 1; i < n; j = i++) a += (anillo[j][0] + anillo[i][0]) * (anillo[j][1] - anillo[i][1]);
    return Math.abs(a / 2);
  }

  const ARTICULOS = new Set(['el', 'la', 'las', 'los']);

  /** Parte un nombre en renglones parejos, siempre entre palabras y nunca después de un artículo
      (el artículo queda con la palabra que sigue: «El Quebrachal», «La Candelaria»).
      maximo: hasta ese largo no se parte. maxRenglones: 2 o 3 (3 solo si en 2 algún renglón pasa de 14).
      «Rosario de la Frontera» → «Rosario de» / «la Frontera». */
  function renglonesEtiqueta(nombre, maximo = 10, maxRenglones = 3) {
    const palabras = nombre.trim().split(/\s+/);
    if (nombre.length <= maximo || palabras.length < 2) return [nombre];
    const corte = i => !ARTICULOS.has(palabras[i - 1].toLowerCase());   // ¿se puede cortar antes de la palabra i?
    const largo = arr => arr.join(' ').length;
    let mejor = null;
    for (let i = 1; i < palabras.length; i++) {
      if (!corte(i)) continue;
      const r = [palabras.slice(0, i), palabras.slice(i)];
      const peor = Math.max(...r.map(largo));
      if (!mejor || peor < mejor.peor) mejor = { r, peor };
    }
    if (!mejor) return [nombre];                       // solo se podría cortar después de un artículo
    if (maxRenglones >= 3 && mejor.peor > 14 && palabras.length >= 3) {
      for (let i = 1; i < palabras.length - 1; i++) for (let j = i + 1; j < palabras.length; j++) {
        if (!corte(i) || !corte(j)) continue;
        const r = [palabras.slice(0, i), palabras.slice(i, j), palabras.slice(j)];
        const peor = Math.max(...r.map(largo));
        if (peor < mejor.peor) mejor = { r, peor };
      }
    }
    return mejor.r.map(x => x.join(' '));
  }

  /** ¿Entra un renglón de «ancho» píxeles, centrado en (x, y), dentro del polígono? */
  const medidor = document.createElement('canvas').getContext('2d');
  function entraEnPoligono(poligono, x, y, ancho) {
    const mapa = estado.mapa;
    const ll = mapa.containerPointToLatLng([x, y]);
    const cortes = [];
    for (const anillo of poligono) {
      for (let i = 0, n = anillo.length, j = n - 1; i < n; j = i++) {
        const [x1, y1] = anillo[j], [x2, y2] = anillo[i];
        if ((y1 > ll.lat) !== (y2 > ll.lat)) cortes.push(x1 + (ll.lat - y1) * (x2 - x1) / (y2 - y1));
      }
    }
    cortes.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cortes.length; k += 2) {
      if (ll.lng < cortes[k] || ll.lng > cortes[k + 1]) continue;
      const izq = mapa.latLngToContainerPoint([ll.lat, cortes[k]]).x, der = mapa.latLngToContainerPoint([ll.lat, cortes[k + 1]]).x;
      return Math.min(x - izq, der - x) * 2 >= ancho + 6;   // 3 px de aire a cada lado
    }
    return false;
  }

  /** Municipios: «Municipio de» en el primer renglón y el nombre entero en el segundo si entra
      en el polígono a la escala actual; si no, el nombre se corta y sigue en un tercer renglón. */
  function renglonesConPrefijo(m) {
    const el = m.getElement()?.firstElementChild;
    const nombre = m._pnNombre;
    if (!el) return [m._pnPrefijo, nombre];
    const cs = getComputedStyle(el);
    medidor.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const ancho = medidor.measureText(nombre).width;
    const alto = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.1;
    const p = estado.mapa.latLngToContainerPoint(m.getLatLng());
    // El segundo renglón queda medio renglón debajo del punto de la etiqueta (dos renglones centrados)
    const y2 = p.y + alto / 2;
    const entra = [y2 - alto * 0.4, y2, y2 + alto * 0.4].every(y => entraEnPoligono(m._pnPoligono, p.x, y, ancho));
    return entra ? [m._pnPrefijo, nombre] : [m._pnPrefijo, ...renglonesEtiqueta(nombre, 0, 2)];
  }

  /** Arma las etiquetas de una capa (una vez, cuando terminó de cargarse). */
  function crearEtiquetas(capa) {
    const conf = capa.cfg.etiqueta;
    if (!conf || capa.etiquetas || !capa.capaLeaflet) return;
    const mapa = estado.mapa;
    if (!mapa.getPane('etiquetas')) {
      const p = mapa.createPane('etiquetas');
      p.style.zIndex = '630';                          // arriba de las capas, abajo de la medición
      p.style.pointerEvents = 'none';
    }
    capa.etiquetas = L.layerGroup();
    capa.capaLeaflet.eachLayer(l => {
      const f = l._pnFeature, g = f?.geometry;
      const nombre = f?.properties?.[conf.campo];
      if (!g || esVacio(nombre)) return;
      const poligonos = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      if (!poligonos.length) return;
      const mayor = poligonos.reduce((a, b) => (areaAnillo(b[0]) > areaAnillo(a[0]) ? b : a));
      const [lng, lat] = poloInaccesibilidad(mayor, 0.002);
      const prefijo = (conf.prefijo || '').trim();
      const renglones = prefijo ? [prefijo, String(nombre)] : renglonesEtiqueta(String(nombre));
      const m = L.marker([lat, lng], {
        pane: 'etiquetas', interactive: false, keyboard: false,
        icon: L.divIcon({ className: `pn-etiqueta pn-etiqueta--${capa.cfg.id}`, html: `<span>${renglones.map(esc).join('<br>')}</span>`, iconSize: null })
      });
      m._pnArea = areaAnillo(mayor[0]);
      m._pnPoligono = mayor;
      m._pnNombre = String(nombre);
      m._pnPrefijo = prefijo;
      capa.etiquetas.addLayer(m);
    });
  }

  /** Muestra u oculta las etiquetas según las capas encendidas y la escala, y evita que se pisen. */
  function actualizarEtiquetas() {
    const mapa = estado.mapa, escala = estado.escalas[estado.escalaIdx];
    const prioridad = ['departamentos', 'municipios'];
    const capas = [...estado.capas.values()].filter(c => c.etiquetas)
      .sort((a, b) => (prioridad.indexOf(a.cfg.id) + 1 || 99) - (prioridad.indexOf(b.cfg.id) + 1 || 99));
    const visibles = [];
    for (const capa of capas) {
      const mostrar = capa.visible && escala <= (capa.cfg.etiqueta.escala_maxima_m ?? 100000);
      if (!mostrar) { if (mapa.hasLayer(capa.etiquetas)) mapa.removeLayer(capa.etiquetas); continue; }
      if (!mapa.hasLayer(capa.etiquetas)) capa.etiquetas.addTo(mapa);
      visibles.push(...capa.etiquetas.getLayers().sort((a, b) => b._pnArea - a._pnArea));
    }
    // Nombres que se pisan: queda el primero (capa con prioridad y polígono más grande)
    const ocupados = [];
    for (const m of visibles) {
      const el = m.getElement()?.firstElementChild;
      if (!el) continue;
      if (m._pnPrefijo) {                     // Municipios: 2 o 3 renglones según entre el nombre
        const html = renglonesConPrefijo(m).map(esc).join('<br>');
        if (el.innerHTML !== html) el.innerHTML = html;
      }
      el.style.visibility = '';
      const r = el.getBoundingClientRect();
      const pisa = ocupados.some(o => r.left < o.right + 4 && r.right > o.left - 4 && r.top < o.bottom + 3 && r.bottom > o.top - 3);
      if (pisa) el.style.visibility = 'hidden'; else ocupados.push(r);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* 6 quater. FOCO EN UN MUNICIPIO (v1.9)                                    */
  /* ---------------------------------------------------------------------- */
  // Solo con la capa Municipios encendida: un clic dentro de un municipio (aunque caiga
  // sobre un elemento de otra capa) deja las demás capas encendidas con su opacidad
  // adentro del municipio y al 40 % afuera, y marca su contorno en magenta. El foco se
  // quita solo de dos maneras: con un clic dentro de otro municipio (el foco pasa a ese)
  // o apagando la capa Municipios. Cerrar la ficha no lo quita (decisiones del 28/12/2026).
  // Se hace con un filtro SVG en el «pane» de cada capa: una imagen con el contorno
  // del municipio opaco y el resto al 40 %. Así el corte es exacto (un
  // polígono o un ráster que cruza el límite queda opaco solo de este lado) y vale
  // igual para vectores, rásteres y rombos.
  const OPACIDAD_FUERA_MUNICIPIO = 0.4;

  function puntoEnPoligono(lng, lat, poligono) {
    let adentro = false;
    for (const anillo of poligono) {
      for (let i = 0, n = anillo.length, j = n - 1; i < n; j = i++) {
        const [x1, y1] = anillo[j], [x2, y2] = anillo[i];
        if ((y1 > lat) !== (y2 > lat) && lng < (x2 - x1) * (lat - y1) / (y2 - y1) + x1) adentro = !adentro;
      }
    }
    return adentro;
  }

  /** El municipio (elemento de la capa Municipios) que contiene el punto, o null. */
  function municipioEn(latlng) {
    const capa = estado.capas.get('municipios');
    if (!capa?.visible || !capa.capaLeaflet) return null;
    let hallado = null;
    capa.capaLeaflet.eachLayer(l => {
      if (hallado) return;
      const g = l._pnFeature?.geometry;
      const partes = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
      if (partes.some(p => puntoEnPoligono(latlng.lng, latlng.lat, p))) hallado = l;
    });
    return hallado;
  }

  function enfocarMunicipio(layer) {
    estado.foco = layer;
    aplicarFoco();
  }
  function quitarFoco() {
    if (!estado.foco) return;
    estado.foco = null;
    aplicarFoco();
  }

  /** Pone (o saca) el filtro de foco en el pane de cada capa, salvo Municipios.
      Es un filtro SVG (filter: url(#pn-foco)) con una imagen del municipio: opaca adentro y al
      40 % afuera. Se usa un filtro y no mask-image porque los panes de Leaflet miden 0 × 0 y
      la máscara CSS recorta todo lo que queda fuera de esa caja; el filtro admite una región
      en coordenadas absolutas (filterUnits="userSpaceOnUse"). */
  function aplicarFoco() {
    const mapa = estado.mapa;
    const capaMun = estado.capas.get('municipios');
    if (estado.foco && !capaMun?.visible) estado.foco = null;
    let filtro = '';
    if (estado.foco) {
      if (!estado.filtroFoco) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
        svg.style.position = 'absolute';
        svg.innerHTML = `<defs><filter id="pn-foco" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
          <feImage preserveAspectRatio="none" result="mascara"/><feComposite in="SourceGraphic" in2="mascara" operator="in"/></filter></defs>`;
        document.body.appendChild(svg);
        estado.filtroFoco = { filtro: svg.querySelector('filter'), imagen: svg.querySelector('feImage') };
      }
      // La región cubre la vista con un margen de una pantalla para cada lado (se rehace al mover)
      const pb = mapa.getPixelBounds(), origen = mapa.getPixelOrigin();
      const t = pb.getSize();
      const x0 = Math.round(pb.min.x - origen.x - t.x), y0 = Math.round(pb.min.y - origen.y - t.y), w = t.x * 3, h = t.y * 3;
      const g = estado.foco._pnFeature.geometry;
      const partes = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      const d = partes.map(p => p.map(anillo => anillo.map(([lng, lat], i) => {
        const q = mapa.latLngToLayerPoint([lat, lng]);
        return `${i ? 'L' : 'M'}${(q.x - x0).toFixed(1)} ${(q.y - y0).toFixed(1)}`;
      }).join('') + 'Z').join('')).join('');
      const img = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="black" fill-opacity="${OPACIDAD_FUERA_MUNICIPIO}"/><path d="${d}" fill="black" fill-rule="evenodd"/></svg>`;
      const { filtro: f, imagen } = estado.filtroFoco;
      for (const el of [f, imagen]) { el.setAttribute('x', x0); el.setAttribute('y', y0); el.setAttribute('width', w); el.setAttribute('height', h); }
      imagen.setAttribute('href', 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(img));
      filtro = 'url(#pn-foco)';
    }
    for (const capa of estado.capas.values()) {
      if (!capa.pane || capa.cfg.id === 'municipios') continue;
      const el = mapa.getPane(capa.pane);
      if (el) el.style.filter = capa.visible ? filtro : '';   // solo las capas encendidas
    }
    // Contorno magenta del municipio enfocado (arriba de las capas, debajo de los nombres)
    const enfocado = estado.foco?._pnFeature || null;
    if (estado.contornoFoco && estado.contornoFoco._pnDe !== enfocado) { mapa.removeLayer(estado.contornoFoco); estado.contornoFoco = null; }
    if (enfocado && !estado.contornoFoco) {
      if (!mapa.getPane('foco')) mapa.createPane('foco').style.zIndex = '625';
      estado.contornoFoco = L.geoJSON(enfocado, {
        pane: 'foco', interactive: false, renderer: L.svg({ pane: 'foco' }),
        style: { color: COLOR_RESALTADO, weight: 3, opacity: 1, fill: false }
      }).addTo(mapa);
      estado.contornoFoco._pnDe = enfocado;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* 6 bis. ORDEN DE DIBUJO ELEGIDO POR EL USUARIO                           */
  /* ---------------------------------------------------------------------- */
  // estado.ordenActivo guarda las capas encendidas de abajo hacia arriba.
  // El bloque «Capas encendidas» del panel las muestra al revés (la de arriba
  // del mapa, primero) con flechas para subirlas o bajarlas. El orden elegido
  // dura mientras la página está abierta: al recargar vuelve al de config-capas.json.

  /** Suma una capa recién encendida en su lugar por defecto. */
  function sumarAlOrden(capa) {
    const id = capa.cfg.id;
    if (estado.ordenActivo.includes(id)) return;
    const j = estado.ordenActivo.findIndex(o => estado.capas.get(o).rango > capa.rango);
    if (j === -1) estado.ordenActivo.push(id); else estado.ordenActivo.splice(j, 0, id);
    aplicarOrden();
  }

  function quitarDelOrden(capa) {
    estado.ordenActivo = estado.ordenActivo.filter(id => id !== capa.cfg.id);
    aplicarOrden();
  }

  /** Mueve una capa: +1 = un lugar más arriba en el mapa, −1 = más abajo. */
  function moverCapa(id, paso) {
    const lista = estado.ordenActivo;
    const i = lista.indexOf(id), j = i + paso;
    if (i === -1 || j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    aplicarOrden();
    actualizarLeyenda();
  }

  /** Pone cada «pane» a la altura que le toca y redibuja la lista del panel. */
  function aplicarOrden() {
    estado.ordenActivo.forEach((id, i) => {
      estado.mapa.getPane(estado.capas.get(id).pane).style.zIndex = String(301 + i);
    });
    pintarListaOrden();
  }

  function pintarListaOrden(enfocar) {
    const caja = document.getElementById('orden-capas');
    const lista = document.getElementById('orden-lista');
    if (!caja || !lista) return;
    const ids = [...estado.ordenActivo].reverse();   // arriba del mapa = arriba de la lista
    caja.hidden = ids.length === 0;
    caja.querySelector('.pn-order__count').textContent = ids.length ? `(${ids.length})` : '';
    caja.querySelector('.pn-order__hint').hidden = ids.length < 2;
    lista.innerHTML = ids.map((id, k) => {
      const c = estado.capas.get(id).cfg;
      const n = esc(c.nombre_visible || c.id);
      return `<li class="pn-order__item" data-id="${esc(id)}">
        <span class="pn-order__name" title="${n}">${n}</span>
        <button type="button" class="pn-order__btn" data-paso="1" ${k === 0 ? 'disabled' : ''} aria-label="Subir «${n}»" title="Subir">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg></button>
        <button type="button" class="pn-order__btn" data-paso="-1" ${k === ids.length - 1 ? 'disabled' : ''} aria-label="Bajar «${n}»" title="Bajar">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
        <button type="button" class="pn-order__btn pn-order__btn--off" data-apagar aria-label="Apagar «${n}»" title="Apagar">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      </li>`;
    }).join('');
    if (enfocar) {
      // Después de mover, el foco queda en la misma capa (útil con teclado)
      const li = lista.querySelector(`li[data-id="${CSS.escape(enfocar.id)}"]`);
      const b = li?.querySelector(`button[data-paso="${enfocar.paso}"]:not([disabled])`) || li?.querySelector('button:not([disabled])');
      b?.focus();
    }
  }

  function iniciarListaOrden() {
    const lista = document.getElementById('orden-lista');
    if (!lista) return;
    lista.addEventListener('click', ev => {
      const b = ev.target.closest('button');
      const li = ev.target.closest('li[data-id]');
      if (!b || !li) return;
      const capa = estado.capas.get(li.dataset.id);
      if (b.hasAttribute('data-apagar')) { apagarCapa(capa); return; }
      const paso = Number(b.dataset.paso);
      moverCapa(li.dataset.id, paso);
      pintarListaOrden({ id: li.dataset.id, paso });
    });
  }

  /* ---------------------------------------------------------------------- */
  /* 7. CAPAS RÁSTER (COG)                                                   */
  /* ---------------------------------------------------------------------- */
  async function encenderRaster(capa) {
    if (capa.capaLeaflet) { capa.capaLeaflet.addTo(estado.mapa); return; }
    if (capa.cargando) return;
    capa.cargando = true;
    ponerEstado(capa, 'Cargando…');
    try {
      // parseGeoraster con una URL lee solo el encabezado del COG; los píxeles
      // se piden de a pedazos (HTTP Range) a medida que se recorre el mapa.
      const georaster = await parseGeoraster(urlAbsoluta(capa.cfg.url));
      capa.georaster = georaster;
      const colorDe = funcionColorRaster(capa.cfg.estilo || {}, georaster);
      capa.capaLeaflet = new GeoRasterLayer({
        georaster,
        pane: capa.pane,
        opacity: capa.opacidad,
        resolution: 256,                 // calidad de dibujo (128 = más rápido, 512 = más fino)
        pixelValuesToColorFn: valores => colorDe(valores[0]),
        caching: true
      });
      // georaster-layer-for-leaflet 4.1.2 guarda las teselas ya dibujadas en un «cache» que
      // COMPARTEN todas las capas: sin esto, al encender un ráster se ven teselas de otro.
      capa.capaLeaflet.cache = {};
      capa.cargada = true;
      ponerEstado(capa, '');
      if (capa.visible) capa.capaLeaflet.addTo(estado.mapa);
    } finally {
      capa.cargando = false;
    }
  }

  /** Lee el valor del píxel de un ráster en un punto (para la ficha). */
  async function valorRasterEn(capa, latlng) {
    const g = capa.georaster;
    if (!g) return undefined;
    let x, y;
    if (String(g.projection) === '4326') { x = latlng.lng; y = latlng.lat; }
    else { const p = L.CRS.EPSG3857.project(latlng); x = p.x; y = p.y; }
    if (x < g.xmin || x > g.xmax || y < g.ymin || y > g.ymax) return undefined;
    const col = Math.floor((x - g.xmin) / g.pixelWidth);
    const fila = Math.floor((g.ymax - y) / g.pixelHeight);
    let v;
    if (g.values) {
      v = g.values[0]?.[fila]?.[col];
    } else if (g._geotiff) {
      // Lectura exacta de UN píxel del COG (pide solo el bloque que lo contiene).
      // Se usa geotiff.js directamente porque georaster.getValues() devuelve 0
      // en algunos COG (comprobado con georaster 1.6.0).
      capa.imagenCOG = capa.imagenCOG || g._geotiff.getImage(0);
      const img = await capa.imagenCOG;
      const res = await img.readRasters({ window: [col, fila, col + 1, fila + 1] });
      v = res?.[0]?.[0];
    } else {
      const left = g.xmin + col * g.pixelWidth;
      const top = g.ymax - fila * g.pixelHeight;
      const res = await g.getValues({ left, top, right: left + g.pixelWidth, bottom: top - g.pixelHeight, width: 1, height: 1 });
      v = res?.[0]?.[0]?.[0];
    }
    if (v === undefined || v === g.noDataValue || (capa.cfg.estilo?.sin_dato || []).includes(v)) return null;
    return v;
  }

  /* ---------------------------------------------------------------------- */
  /* 8. CAPAS VECTORIALES (FlatGeobuf)                                       */
  /* ---------------------------------------------------------------------- */
  async function encenderVector(capa) {
    const mapa = estado.mapa;
    if (!capa.capaLeaflet) {
      // Un lienzo propio por capa, dentro de su «pane»: así puede ir arriba o
      // abajo de cualquier otra capa, ráster o vectorial
      capa.renderer = L.canvas({ pane: capa.pane, tolerance: 4 });
      capa.capaLeaflet = L.geoJSON(null, {
        pane: capa.pane,
        renderer: capa.renderer,
        filter: f => simboloDe(capa.cfg.estilo || {}, f.properties) !== null,
        style: f => estiloVector(capa, f.properties, f.geometry?.type),
        pointToLayer: (f, latlng) => crearPunto(capa, f, latlng),
        onEachFeature: (f, l) => prepararElemento(capa, f, l)
      });
    }
    capa.capaLeaflet.addTo(mapa);

    if (capa.cfg.carga === 'por_vista') {
      if (!capa.escuchaVista) {
        capa.escuchaVista = debounce(() => capa.visible && cargarVistaVector(capa), 350);
        mapa.on('moveend', capa.escuchaVista);
      }
      await cargarVistaVector(capa);
      return;
    }
    if (capa.cargada || capa.cargando) return;
    await descargarFGB(capa, null);
    capa.cargada = true;
    crearEtiquetas(capa);
  }

  /** Descarga elementos de un FlatGeobuf. rect = null: todo el archivo. */
  async function descargarFGB(capa, rect) {
    capa.abortar?.abort();
    const ctrl = new AbortController();
    capa.abortar = ctrl;
    capa.cargando = true;
    ponerEstado(capa, 'Cargando…');
    const lote = [];
    let total = 0;
    try {
      const url = urlAbsoluta(capa.cfg.url);
      let origen;
      const opciones = { signal: ctrl.signal };
      if (rect) {
        // Solo lo que se ve: flatgeobuf usa el índice espacial y pide por rangos (HTTP Range)
        origen = url;
        opciones.rect = rect;
      } else {
        // Archivo completo: se descarga como flujo y se va dibujando a medida que llega
        const resp = await fetch(url, { signal: ctrl.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status} al pedir ${url}`);
        origen = resp.body;
      }
      for await (const f of flatgeobuf.deserialize(origen, opciones)) {
        if (ctrl.signal.aborted) return;
        lote.push(f);
        if (lote.length >= 2000) { capa.capaLeaflet.addData(lote.splice(0)); total += 2000; ponerEstado(capa, `Cargando… ${total.toLocaleString(LOCALE)}`); }
      }
      if (lote.length) { total += lote.length; capa.capaLeaflet.addData(lote); }
      ponerEstado(capa, total ? '' : 'Sin elementos en esta zona');
      actualizarLeyenda();
    } catch (err) {
      if (err?.name === 'AbortError' || ctrl.signal.aborted) return;
      throw err;
    } finally {
      if (capa.abortar === ctrl) capa.cargando = false;
    }
  }

  async function cargarVistaVector(capa) {
    const mapa = estado.mapa;
    const zmin = capa.cfg.zoom_minimo ?? 0;
    if (mapa.getZoom() < zmin) {
      capa.abortar?.abort();
      capa.capaLeaflet.clearLayers();
      ponerEstado(capa, `Acercate para ver esta capa (escala de ${escalaMinimaTexto(zmin)} o menos)`);
      return;
    }
    const b = mapa.getBounds().pad(0.15);
    capa.capaLeaflet.clearLayers();
    try {
      await descargarFGB(capa, { minX: b.getWest(), minY: b.getSouth(), maxX: b.getEast(), maxY: b.getNorth() });
    } catch (err) {
      console.error(err);
      ponerEstado(capa, 'No se pudo cargar (revisá la URL o el CORS)', true);
    }
  }

  function prepararElemento(capa, feature, layer) {
    layer._pnFeature = feature;
    if (!capa.geometria) capa.geometria = tipoGeometria(feature.geometry?.type);
    // Los elementos dibujados en lienzo se tocan desde el clic del mapa (elementoEn).
    // Los rombos son marcadores HTML: reciben el clic directamente.
    if (layer instanceof L.Marker) {
      layer.options.bubblingMouseEvents = false;   // el clic no sigue de largo hacia el mapa
      layer.on('click', e => {
        if (estado.midiendo) return;
        L.DomEvent.stopPropagation(e);
        tocarElemento(capa, layer, e.latlng);
      });
    }
  }

  /** Abre la ficha de un elemento tocado y lo resalta. */
  function tocarElemento(capa, layer, latlng) {
    resaltar(layer);
    // Si hay varios puntos en el mismo lugar (p. ej. varias instituciones en
    // una misma sede), la ficha los muestra a todos
    const features = capa.geometria === 'punto' ? puntosCoincidentes(capa, layer) : [layer._pnFeature];
    abrirFicha(latlng, { capa, feature: layer._pnFeature, features });
  }

  /**
   * Busca el elemento vectorial que está en un punto de la pantalla, empezando
   * por la capa de ARRIBA. Usa la misma prueba que Leaflet usa en sus lienzos.
   */
  function elementoEn(punto) {
    for (const id of [...estado.ordenActivo].reverse()) {
      const capa = estado.capas.get(id);
      if (capa.cfg.tipo === 'raster' || !capa.renderer || !capa.capaLeaflet || !estado.mapa.hasLayer(capa.capaLeaflet)) continue;
      let tocado = null;
      // Recorre de lo dibujado primero a lo último: gana lo que quedó encima
      for (let o = capa.renderer._drawFirst; o; o = o.next) {
        const l = o.layer;
        if (l._pnFeature && l.options.interactive !== false && l._containsPoint?.(punto)) tocado = l;
      }
      if (tocado) return { capa, layer: tocado };
    }
    return null;
  }

  /** Engrosa el borde del elemento bajo el puntero y pone el cursor de «mano». */
  function marcarHover(toque) {
    const nuevo = toque?.layer || null;
    const viejo = estado.hover;
    if (nuevo === viejo) return;
    if (viejo && viejo !== estado.seleccion) {
      const c = estado.capas.get(estado.hoverCapa);
      if (c) aplicarEstiloElemento(c, viejo);
    }
    estado.hover = nuevo;
    estado.hoverCapa = toque?.capa.cfg.id || null;
    if (nuevo && nuevo !== estado.seleccion && nuevo.setStyle) nuevo.setStyle({ stroke: true, weight: (nuevo.options.weight || 1) + 1.5 });
    estado.mapa.getContainer().classList.toggle('pn-sobre-elemento', !!nuevo);
  }

  /** Devuelve todos los elementos de la capa ubicados exactamente en el mismo punto. */
  function puntosCoincidentes(capa, layer) {
    const ll = layer.getLatLng?.();
    if (!ll) return [layer._pnFeature];
    const lista = [];
    capa.capaLeaflet.eachLayer(l => {
      const o = l.getLatLng?.();
      if (o && Math.abs(o.lat - ll.lat) < 1e-7 && Math.abs(o.lng - ll.lng) < 1e-7) lista.push(l._pnFeature);
    });
    return lista.length ? lista : [layer._pnFeature];
  }

  function tipoGeometria(t = '') {
    if (/Point/i.test(t)) return 'punto';
    if (/LineString/i.test(t)) return 'linea';
    return 'poligono';
  }

  function resaltar(layer) {
    quitarResaltado();
    estado.seleccion = layer;
    if (layer.setStyle) { layer.setStyle({ stroke: true, color: COLOR_RESALTADO, weight: 3, opacity: 1 }); layer.bringToFront?.(); }
    else if (layer.getElement?.()) layer.getElement().style.filter = `drop-shadow(0 0 3px ${COLOR_RESALTADO})`;
  }

  function quitarResaltado() {
    const l = estado.seleccion;
    if (!l) return;
    estado.seleccion = null;
    const capa = [...estado.capas.values()].find(c => c.capaLeaflet?.hasLayer?.(l));
    if (capa) aplicarEstiloElemento(capa, l);
    if (l.getElement?.()) l.getElement().style.filter = '';
  }

  /* ---------------------------------------------------------------------- */
  /* 9. SIMBOLOGÍA                                                           */
  /* ---------------------------------------------------------------------- */

  // Claves de símbolo que se pueden poner en el estilo (valen para toda la capa)
  // o en cada categoría / rango (valen solo para esa clase).
  const CLAVES_SIMBOLO = ['color', 'color_borde', 'ancho_borde', 'opacidad_relleno', 'opacidad', 'tamano', 'forma',
    'simbolo', 'discontinua', 'sin_relleno', 'trama', 'trama_angulo'];

  function simboloBase(e) {
    const o = {};
    for (const k of CLAVES_SIMBOLO) if (e[k] !== undefined) o[k] = e[k];
    return o;
  }

  /** Compara un dato con el valor de una categoría (ignora espacios y 132 = "132" = 132.0). */
  function mismoValor(a, b) {
    if (esVacio(a)) return esVacio(b);
    const sa = String(a).trim(), sb = String(b ?? '').trim();
    if (sa === sb) return true;
    const na = Number(sa), nb = Number(sb);
    return sa !== '' && sb !== '' && !Number.isNaN(na) && na === nb;
  }

  /**
   * Devuelve la clase (categoría, rango o símbolo único) de un elemento, o null
   * si el estilo dice que ese elemento no se dibuja (como hace QGIS).
   */
  function claseDe(estilo, props) {
    const tipo = estilo.tipo || 'unico';
    const gris = { color: '#BDBDBD', etiqueta: 'Otros valores' };
    if (tipo === 'categorizado') {
      const v = props?.[estilo.campo];
      const cat = (estilo.categorias || []).find(c => Array.isArray(c.valores)
        ? c.valores.some(x => mismoValor(v, x)) : mismoValor(v, c.valor));
      if (cat) return cat;
      if (estilo.otros) return estilo.otros;
      return estilo.ocultar_sin_clase ? null : gris;
    }
    if (tipo === 'graduado') {
      const crudo = props?.[estilo.campo];
      const v = Number(crudo);
      const rangos = estilo.rangos || [];
      if (!esVacio(crudo) && !Number.isNaN(v)) {
        // QGIS: mínimo y máximo incluidos (gana el primer rango). '[min,max)': el máximo va al rango siguiente.
        const abierto = estilo.intervalos === '[min,max)';
        const r = rangos.find((r, i) => v >= r.min && (abierto ? (v < r.max || (i === rangos.length - 1 && v <= r.max)) : v <= r.max));
        if (r) return r;
      }
      return estilo.otros || { color: '#BDBDBD', etiqueta: 'Sin dato' };
    }
    return { etiqueta: estilo.etiqueta };
  }

  /** Símbolo completo de un elemento: lo de la capa + lo de su clase. null = no se dibuja. */
  function simboloDe(estilo, props) {
    const c = claseDe(estilo, props);
    return c ? { ...simboloBase(estilo), ...c } : null;
  }

  // Tramas (rayado) para polígonos: un patrón de 8 × 8 px que el lienzo repite
  const patrones = new Map();
  function patron(color, angulo = 45, tipo = 'lineas') {
    const clave = `${color}|${angulo}|${tipo}`;
    if (patrones.has(clave)) return patrones.get(clave);
    const t = 8;
    const lienzo = document.createElement('canvas');
    lienzo.width = lienzo.height = t;
    const x = lienzo.getContext('2d');
    x.strokeStyle = color; x.fillStyle = color; x.lineWidth = 1.2;
    x.beginPath();
    const a = ((Number(angulo) % 180) + 180) % 180;
    if (tipo === 'puntos') x.arc(t / 2, t / 2, 1.3, 0, 2 * Math.PI);
    else if (a === 0) { x.moveTo(0, t / 2); x.lineTo(t, t / 2); }
    else if (a === 90) { x.moveTo(t / 2, 0); x.lineTo(t / 2, t); }
    else if (a < 90) { x.moveTo(-1, t + 1); x.lineTo(t + 1, -1); x.moveTo(-t / 2, t / 2); x.lineTo(t / 2, -t / 2); x.moveTo(t / 2, t * 1.5); x.lineTo(t * 1.5, t / 2); }
    else { x.moveTo(-1, -1); x.lineTo(t + 1, t + 1); x.moveTo(t / 2, -t / 2); x.lineTo(t * 1.5, t / 2); x.moveTo(-t / 2, t / 2); x.lineTo(t / 2, t * 1.5); }
    if (tipo === 'puntos') x.fill(); else x.stroke();
    const p = x.createPattern(lienzo, 'repeat');
    patrones.set(clave, p);
    return p;
  }

  function estiloVector(capa, props, tipoGeom) {
    const s = simboloDe(capa.cfg.estilo || {}, props) || {};
    const op = capa.opacidad;
    const esLinea = /LineString/i.test(tipoGeom || '') || capa.geometria === 'linea';
    const color = s.color || s.color_borde || '#00A1A1';
    const comun = { dashArray: s.discontinua ? '6 4' : null, lineCap: 'round', lineJoin: 'round' };
    if (esLinea) {
      return { ...comun, stroke: true, fill: false, color, weight: s.ancho_borde || 2, opacity: Math.min(1, op * (s.opacidad ?? 1)) };
    }
    const sinRelleno = s.sin_relleno || (!s.color && !s.trama);
    return {
      ...comun,
      stroke: s.ancho_borde !== 0,              // ancho_borde 0 = sin borde (como «Sin pluma» en QGIS)
      color: s.color_borde || color,
      weight: s.ancho_borde || 1,
      opacity: op,
      fill: !sinRelleno,
      fillColor: s.trama ? patron(color, s.trama_angulo, s.trama) : color,
      fillOpacity: (s.opacidad_relleno ?? 0.6) * op
    };
  }

  /** Estilo de un punto dibujado en el lienzo (círculo, cuadrado, rombo, triángulo, estrella…). */
  function estiloPunto(capa, s) {
    return {
      stroke: s.ancho_borde !== 0,
      color: s.color_borde || '#282B59',
      weight: s.ancho_borde ?? 1,
      opacity: capa.opacidad,
      fill: true,
      fillColor: s.color || '#00A1A1',
      fillOpacity: (s.opacidad_relleno ?? 0.9) * capa.opacidad
    };
  }

  /** Dibuja la forma de un marcador en el lienzo, centrada en (x, y) y con «radio» r. */
  function trazarForma(ctx, forma, x, y, r) {
    const poligono = pts => { ctx.moveTo(x + pts[0][0], y + pts[0][1]); pts.slice(1).forEach(p => ctx.lineTo(x + p[0], y + p[1])); ctx.closePath(); };
    const regular = (n, rot = -Math.PI / 2, rr = r) => poligono([...Array(n)].map((_, i) => [rr * Math.cos(rot + i * 2 * Math.PI / n), rr * Math.sin(rot + i * 2 * Math.PI / n)]));
    switch (forma) {
      case 'square': ctx.rect(x - r, y - r, 2 * r, 2 * r); break;
      case 'diamond': poligono([[0, -r], [r, 0], [0, r], [-r, 0]]); break;
      case 'triangle': case 'equilateral_triangle': poligono([[0, -r], [r, r * 0.8], [-r, r * 0.8]]); break;
      case 'pentagon': regular(5); break;
      case 'hexagon': regular(6, 0); break;
      case 'star': poligono([...Array(10)].map((_, i) => { const rr = i % 2 ? r * 0.45 : r; const a = -Math.PI / 2 + i * Math.PI / 5; return [rr * Math.cos(a), rr * Math.sin(a)]; })); break;
      case 'cross': case 'cross_fill': { const w = r * 0.35; poligono([[-w, -r], [w, -r], [w, -w], [r, -w], [r, w], [w, w], [w, r], [-w, r], [-w, w], [-r, w], [-r, -w], [-w, -w]]); break; }
      default: ctx.arc(x, y, r, 0, Math.PI * 2);
    }
  }

  // Marcador de lienzo con forma: hereda los clics y el estilo de L.CircleMarker
  const MarcadorForma = L.CircleMarker.extend({
    _updatePath() {
      const rd = this._renderer;
      if (!(rd instanceof L.Canvas)) return L.CircleMarker.prototype._updatePath.call(this);
      if (!rd._drawing || this._empty()) return;
      const ctx = rd._ctx;
      ctx.beginPath();
      trazarForma(ctx, this.options.forma, this._point.x, this._point.y, Math.max(this._radius, 1));
      rd._fillStroke(ctx, this);
    }
  });

  function crearPunto(capa, feature, latlng) {
    const s = simboloDe(capa.cfg.estilo || {}, feature.properties) || {};
    const tam = s.tamano ?? 12;
    if (s.simbolo === 'rombo') {
      // Rombo: motivo gráfico del logo PRONORTE (manual, diap. 12)
      return L.marker(latlng, {
        pane: capa.pane,
        opacity: capa.opacidad,
        icon: L.divIcon({ className: 'pn-rombo', iconSize: [tam, tam],
          html: `<i style="background:${s.color};border-color:${s.color_borde || '#282B59'}"></i>` })
      });
    }
    const opciones = { pane: capa.pane, renderer: capa.renderer, radius: tam / 2, ...estiloPunto(capa, s) };
    return s.forma && s.forma !== 'circle' ? new MarcadorForma(latlng, { ...opciones, forma: s.forma }) : L.circleMarker(latlng, opciones);
  }

  function aplicarEstiloElemento(capa, layer) {
    const f = layer._pnFeature;
    if (!f) return;
    if (layer instanceof L.Marker) { layer.setOpacity(capa.opacidad); return; }
    if (layer instanceof L.CircleMarker) { layer.setStyle(estiloPunto(capa, simboloDe(capa.cfg.estilo || {}, f.properties) || {})); return; }
    layer.setStyle(estiloVector(capa, f.properties, f.geometry?.type));
  }

  /** Arma la función valor de píxel -> color para un ráster. */
  function funcionColorRaster(estilo, georaster) {
    const sinDato = new Set([...(estilo.sin_dato || []), georaster.noDataValue].filter(v => v !== undefined && v !== null));
    if (estilo.tipo === 'categorizado') {
      const tabla = new Map((estilo.clases || []).map(c => [Number(c.valor), c.color]));
      return v => (sinDato.has(v) || !tabla.has(v)) ? null : tabla.get(v);
    }
    if (estilo.tipo === 'rampa') {
      const paradas = [...(estilo.paradas || [])].sort((a, b) => a.valor - b.valor).map(p => ({ v: p.valor, rgb: hexARgb(p.color) }));
      return v => {
        if (v === undefined || v === null || Number.isNaN(v) || sinDato.has(v) || !paradas.length) return null;
        if (v <= paradas[0].v) return `rgb(${paradas[0].rgb})`;
        const ult = paradas[paradas.length - 1];
        if (v >= ult.v) return `rgb(${ult.rgb})`;
        const i = paradas.findIndex(p => p.v > v);
        const a = paradas[i - 1], b = paradas[i];
        const t = (v - a.v) / (b.v - a.v);
        return `rgb(${a.rgb.map((c, k) => Math.round(c + (b.rgb[k] - c) * t)).join(',')})`;
      };
    }
    // Estilo único: todo píxel con dato en un mismo color
    return v => (v === undefined || sinDato.has(v)) ? null : (estilo.color || '#00A1A1');
  }

  /* ---------------------------------------------------------------------- */
  /* 10. FICHAS EMERGENTES                                                   */
  /* ---------------------------------------------------------------------- */

  /** Tabla de atributos usando SOLO los campos listados en config (los demás se ocultan). */
  function tablaAtributos(capa, props) {
    const campos = capa.cfg.campos || {};
    const e = capa.cfg.estilo || {};
    const filas = Object.entries(campos)
      .sort(([, a], [, b]) => (a.orden ?? 999) - (b.orden ?? 999))
      .map(([campo, def]) => {
        let valor = esc(formatearValor(props?.[campo], def));
        // Si el campo es el que define el color, mostramos la muestra de color
        if (e.campo === campo && (e.tipo === 'categorizado' || e.tipo === 'graduado')) {
          const c = simboloDe(e, props);
          if (c?.color) valor = `<span class="pn-popup__swatch" style="background:${c.color}"></span>${valor}`;
        }
        return `<tr><th scope="row">${esc(def.alias || campo)}</th><td>${valor}</td></tr>`;
      });
    return filas.length ? `<table>${filas.join('')}</table>` : '';
  }

  /** Busca qué clase/etiqueta corresponde a un valor de píxel. */
  function descripcionPixel(capa, v) {
    const e = capa.cfg.estilo || {};
    if (e.tipo === 'categorizado') {
      const c = (e.clases || []).find(x => Number(x.valor) === Number(v));
      return c ? { color: c.color, texto: c.etiqueta } : null;   // valor sin clase: no se dibuja ni se informa
    }
    return { color: null, texto: formatearValor(v, { unidad: e.unidad, decimales: e.decimales }) };
  }

  /**
   * Abre la ficha en un punto. Si se tocó un vector, muestra sus atributos;
   * además agrega el valor de los rásteres consultables encendidos en ese punto.
   */
  async function abrirFicha(latlng, toque) {
    const mapa = estado.mapa;
    // Rásteres consultables encendidos, de arriba hacia abajo (como en el mapa)
    const rasteres = [...estado.ordenActivo].reverse().map(id => estado.capas.get(id))
      .filter(c => c.cfg.tipo === 'raster' && c.visible && c.georaster && c.cfg.consultable !== false);

    let html = '';
    if (toque) {
      const { capa } = toque;
      const lista = toque.features || [toque.feature];
      const tituloDe = f => capa.cfg.popup?.titulo
        ? rellenarPlantilla(capa.cfg.popup.titulo, f.properties, capa.cfg.campos)
        : capa.cfg.nombre_visible;
      if (lista.length === 1) {
        html += `<h4 class="pn-popup__title">${esc(tituloDe(lista[0]))}</h4>
                 <p class="pn-popup__layer">${esc(capa.cfg.nombre_visible)}</p>
                 ${tablaAtributos(capa, lista[0].properties)}`;
        if (capa.cfg.fuente) html += `<p class="pn-popup__fuente">Fuente: ${esc(capa.cfg.fuente)}</p>`;
      } else {
        html += `<p class="pn-popup__layer">${esc(capa.cfg.nombre_visible)} · <strong>${lista.length} elementos en este punto</strong></p>`
          + lista.map((f, i) => `<div class="pn-popup__item${i ? ' pn-popup__item--sep' : ''}">
              <h4 class="pn-popup__title">${esc(tituloDe(f))}</h4>${tablaAtributos(capa, f.properties)}</div>`).join('');
      }
    }

    const filasRaster = [];
    for (const capa of rasteres) {
      try {
        const v = await valorRasterEn(capa, latlng);
        if (v === undefined || v === null) continue;
        const d = descripcionPixel(capa, v);
        if (!d) continue;
        filasRaster.push(`<tr><th scope="row">${esc(capa.cfg.nombre_visible)}</th><td>${d.color ? `<span class="pn-popup__swatch" style="background:${d.color}"></span>` : ''}${esc(d.texto)}</td></tr>`);
      } catch (err) { console.warn('No se pudo consultar el ráster', capa.cfg.id, err); }
    }
    if (filasRaster.length) {
      html += toque
        ? `<div class="pn-popup__more"><h5>En este punto</h5><table>${filasRaster.join('')}</table></div>`
        : `<h4 class="pn-popup__title">En este punto</h4><p class="pn-popup__layer">${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}</p><table>${filasRaster.join('')}</table>`;
    }
    if (!html) return;   // clic en un lugar sin datos: no abrimos nada

    L.popup({ maxWidth: 360, minWidth: 240, autoPanPaddingTopLeft: [20, 20], autoPanPaddingBottomRight: [20, 60], className: 'pn-popup-wrap' })
      .setLatLng(latlng)
      .setContent(`<div class="pn-popup">${html}</div>`)
      .openOn(mapa);
  }

  /* ---------------------------------------------------------------------- */
  /* 11. LEYENDA DINÁMICA                                                    */
  /* ---------------------------------------------------------------------- */
  /** Dibuja la muestra de la leyenda para un símbolo (s = símbolo completo de la clase). */
  function muestraLeyenda(capa, s) {
    const g = capa.cfg.tipo === 'raster' ? 'poligono' : (capa.geometria || capa.cfg.geometria || 'poligono');
    const color = s.color || s.color_borde || '#00A1A1';
    if (g === 'linea') {
      const ancho = Math.min(Math.max(s.ancho_borde || 2, 1.5), 6);
      return `<span class="pn-legend__sym pn-legend__sym--line${s.discontinua ? ' pn-legend__sym--dashed' : ''}" style="border-top-color:${color};border-top-width:${ancho}px"></span>`;
    }
    if (g === 'punto' && s.simbolo === 'rombo') return `<span class="pn-legend__sym pn-legend__sym--rombo" style="background:${color};border-color:${s.color_borde || '#282B59'}"></span>`;
    if (g === 'punto') {
      // La muestra se dibuja como SVG con la misma forma que en el mapa
      const tam = Math.min(Math.max(s.tamano ?? 10, 7), 18), r = tam / 2, c = 9;
      const borde = s.ancho_borde === 0 ? 'none' : (s.color_borde || '#282B59');
      const ab = s.ancho_borde === 0 ? 0 : Math.min(s.ancho_borde ?? 1, 2.5);
      const pts = arr => arr.map(p => `${c + p[0]},${c + p[1]}`).join(' ');
      let figura;
      switch (s.forma) {
        case 'square': figura = `<rect x="${c - r}" y="${c - r}" width="${2 * r}" height="${2 * r}"/>`; break;
        case 'diamond': figura = `<polygon points="${pts([[0, -r], [r, 0], [0, r], [-r, 0]])}"/>`; break;
        case 'triangle': case 'equilateral_triangle': figura = `<polygon points="${pts([[0, -r], [r, r * 0.8], [-r, r * 0.8]])}"/>`; break;
        case 'star': figura = `<polygon points="${pts([...Array(10)].map((_, i) => { const rr = i % 2 ? r * 0.45 : r, a = -Math.PI / 2 + i * Math.PI / 5; return [rr * Math.cos(a), rr * Math.sin(a)]; }))}"/>`; break;
        default: figura = `<circle cx="${c}" cy="${c}" r="${r}"/>`;
      }
      return `<svg class="pn-legend__pt" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><g fill="${color}" fill-opacity="${s.opacidad_relleno ?? 0.9}" stroke="${borde}" stroke-width="${ab}">${figura}</g></svg>`;
    }
    const sinRelleno = s.sin_relleno || (!s.color && !s.trama);
    const fondo = s.trama
      ? `background:repeating-linear-gradient(${(90 - (s.trama_angulo ?? 45))}deg, ${color} 0 1.2px, transparent 1.2px 5px);`
      : `background:${sinRelleno ? 'transparent' : color};opacity:${sinRelleno ? 1 : Math.max(s.opacidad_relleno ?? 0.6, 0.35)};`;
    const borde = s.ancho_borde === 0 ? 'border-color:transparent;' : (s.color_borde ? `border-color:${s.color_borde};` : '');
    return `<span class="pn-legend__sym" style="${fondo}${borde}${s.discontinua ? 'border-style:dashed;' : ''}"></span>`;
  }

  function actualizarLeyenda() {
    const cuerpo = estado.leyenda?.getContainer().querySelector('.pn-legend__body');
    if (!cuerpo) return;
    // Mismo orden que el mapa: la capa de arriba, primero
    const visibles = [...estado.ordenActivo].reverse().map(id => estado.capas.get(id)).filter(c => c.visible);
    if (!visibles.length) { cuerpo.innerHTML = '<p class="pn-legend__empty">Encendé una capa para ver su simbología.</p>'; return; }

    cuerpo.innerHTML = visibles.map(capa => {
      const e = capa.cfg.estilo || {};
      const base = simboloBase(e);
      let items = '';
      if (e.tipo === 'rampa') {
        const p = [...(e.paradas || [])].sort((a, b) => a.valor - b.valor);
        items = `<div class="pn-legend__sym pn-legend__sym--ramp" style="background:linear-gradient(to right, ${p.map(x => x.color).join(',')})"></div>
                 <div class="pn-legend__ramp-labels"><span>${esc(p[0]?.etiqueta ?? p[0]?.valor ?? '')}</span><span>${esc(p[p.length - 1]?.etiqueta ?? p[p.length - 1]?.valor ?? '')}</span></div>`;
      } else if (capa.cfg.tipo === 'raster') {
        const lista = e.tipo === 'categorizado' ? e.clases : [{ color: e.color, etiqueta: e.etiqueta || capa.cfg.nombre_visible }];
        items = (lista || []).map(c => `<div class="pn-legend__item"><span class="pn-legend__sym" style="background:${c.color}"></span><span>${esc(c.etiqueta ?? c.valor)}</span></div>`).join('');
      } else {
        let lista = e.tipo === 'categorizado' ? [...(e.categorias || [])]
                  : e.tipo === 'graduado' ? [...(e.rangos || [])]
                  : [{ etiqueta: e.etiqueta || capa.cfg.nombre_visible }];
        if ((e.tipo === 'categorizado' || e.tipo === 'graduado') && e.otros) lista.push(e.otros);
        items = lista.map(c => `<div class="pn-legend__item">${muestraLeyenda(capa, { ...base, ...c })}<span>${esc(c.etiqueta ?? c.valor)}</span></div>`).join('');
      }
      const nota = capa.cfg.carga === 'por_vista' && capa.cfg.zoom_minimo ? `<p class="pn-legend__nota">Visible desde la escala de ${escalaMinimaTexto(capa.cfg.zoom_minimo)}</p>` : '';
      return `<div class="pn-legend__layer"><h4>${esc(capa.cfg.nombre_visible)}</h4>${items}${nota}</div>`;
    }).join('');
  }

  /* ---------------------------------------------------------------------- */
  /* 12. BUSCADOR                                                            */
  /* ---------------------------------------------------------------------- */
  function iniciarBuscador() {
    const form = document.getElementById('buscador');
    if (!form) return;   // v1.6: buscador quitado de index.html (se optimizará más adelante)
    const input = document.getElementById('buscador-input');
    const lista = document.getElementById('buscador-resultados');
    let resultados = [];
    let marcado = -1;
    let marcadorLugar = null;
    let consultaActual = 0;

    function cerrar() { lista.hidden = true; marcado = -1; }

    function pintar() {
      if (!resultados.length) {
        lista.innerHTML = '<li class="pn-search__empty">Sin resultados</li>';
      } else {
        lista.innerHTML = resultados.map((r, i) => `<li role="option" data-i="${i}" aria-selected="${i === marcado}">${esc(r.titulo)}<small>${esc(r.detalle)}</small></li>`).join('');
      }
      lista.hidden = false;
    }

    function elegir(r) {
      cerrar();
      input.value = r.titulo;
      if (r.capa) {
        const b = r.layer.getBounds ? r.layer.getBounds() : L.latLngBounds([r.layer.getLatLng()]);
        // Primero escuchamos el fin del movimiento y después movemos el mapa
        // (si el salto es grande, Leaflet termina el movimiento al instante)
        estado.mapa.once('moveend', () => {
          resaltar(r.layer);
          const features = r.capa.geometria === 'punto' ? puntosCoincidentes(r.capa, r.layer) : [r.layer._pnFeature];
          abrirFicha(b.getCenter(), { capa: r.capa, feature: r.layer._pnFeature, features });
        });
        estado.mapa.fitBounds(b, { maxZoom: 14, padding: [40, 40] });
      } else {
        estado.mapa.setView(r.latlng, 13);
        if (marcadorLugar) estado.mapa.removeLayer(marcadorLugar);
        marcadorLugar = L.circleMarker(r.latlng, { radius: 8, color: '#282B59', weight: 2, fillColor: '#FE9700', fillOpacity: 1 })
          .addTo(estado.mapa).bindTooltip(r.titulo, { direction: 'top', offset: [0, -8] }).openTooltip();
      }
    }

    /** Busca en los elementos ya cargados de las capas vectoriales encendidas. */
    function buscarEnCapas(q) {
      const nq = normalizar(q);
      const salida = [];
      for (const id of [...estado.ordenActivo].reverse()) {
        const capa = estado.capas.get(id);
        const conf = capa.cfg.busqueda;
        if (!conf || !capa.visible || !capa.capaLeaflet || capa.cfg.tipo === 'raster') continue;
        capa.capaLeaflet.eachLayer(layer => {
          if (salida.length >= 8) return;
          const p = layer._pnFeature?.properties || {};
          const campos = capa.cfg.campos || {};
          if ((conf.campos || []).some(c => normalizar(p[c]).includes(nq) || normalizar(formatearValor(p[c], campos[c])).includes(nq))) {
            salida.push({
              capa, layer,
              titulo: conf.etiqueta ? rellenarPlantilla(conf.etiqueta, p, capa.cfg.campos) : String(p[conf.campos[0]]),
              detalle: capa.cfg.nombre_visible
            });
          }
        });
      }
      return salida;
    }

    /** Busca localidades en la API Georef (Estado argentino). */
    async function buscarLocalidades(q) {
      const url = `${URL_GEOREF}?nombre=${encodeURIComponent(q)}&max=6&aplanar=true&campos=nombre,departamento.nombre,provincia.nombre,centroide`;
      const resp = await fetch(url);
      if (!resp.ok) return [];
      const datos = await resp.json();
      return (datos.localidades || []).map(l => ({
        latlng: L.latLng(l.centroide_lat, l.centroide_lon),
        titulo: l.nombre,
        detalle: `Localidad · ${[l.departamento_nombre, l.provincia_nombre].filter(Boolean).join(', ')}`
      }));
    }

    const buscar = debounce(async () => {
      const q = input.value.trim();
      if (q.length < 3) { cerrar(); return; }
      const n = ++consultaActual;
      resultados = buscarEnCapas(q);
      marcado = -1;
      pintar();
      try {
        const lugares = await buscarLocalidades(q);
        if (n !== consultaActual) return;          // llegó tarde: ya se escribió otra cosa
        resultados = resultados.concat(lugares);
        pintar();
      } catch (err) { console.warn('Georef no respondió', err); }
    }, 300);

    input.addEventListener('input', buscar);
    input.addEventListener('keydown', ev => {
      if (lista.hidden || !resultados.length) return;
      if (ev.key === 'ArrowDown') { marcado = Math.min(marcado + 1, resultados.length - 1); pintar(); ev.preventDefault(); }
      else if (ev.key === 'ArrowUp') { marcado = Math.max(marcado - 1, 0); pintar(); ev.preventDefault(); }
      else if (ev.key === 'Escape') cerrar();
    });
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      if (resultados.length) elegir(resultados[Math.max(marcado, 0)]);
    });
    lista.addEventListener('mousedown', ev => {
      const li = ev.target.closest('li[data-i]');
      if (li) { ev.preventDefault(); elegir(resultados[Number(li.dataset.i)]); }
    });
    input.addEventListener('blur', () => setTimeout(cerrar, 150));
  }

  /* ---------------------------------------------------------------------- */
  /* Panel lateral plegable (y cajón en celulares)                           */
  /* ---------------------------------------------------------------------- */
  function iniciarPanelLateral() {
    const btn = document.getElementById('btn-panel');
    const velo = document.getElementById('velo');
    const movil = window.matchMedia('(max-width: 900px)');

    function poner(abierto) {
      document.body.classList.toggle('panel-cerrado', !abierto);
      btn.setAttribute('aria-expanded', String(abierto));
      velo.hidden = !(abierto && movil.matches);
      setTimeout(() => estado.mapa.invalidateSize(), 280);   // el mapa recalcula su tamaño
    }
    btn.addEventListener('click', () => poner(document.body.classList.contains('panel-cerrado')));
    velo.addEventListener('click', () => poner(false));
    movil.addEventListener('change', () => poner(!movil.matches));
    poner(!movil.matches);   // en celulares arranca cerrado
  }

  // ¡Arrancar!
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
