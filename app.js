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
     5. Controles del mapa (zoom, casa, medición, escala, leyenda)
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

  const estado = {
    config: null,
    mapa: null,
    capas: new Map(),        // id -> objeto con la configuración y el estado de cada capa
    ordenCapas: [],          // ids en el orden de config-capas.json
    ordenActivo: [],         // ids de las capas encendidas, de ABAJO hacia ARRIBA en el mapa
    hover: null,             // elemento bajo el puntero
    midiendo: false,         // true mientras se usa la regla de medición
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
    const mapa = L.map('mapa', {
      zoomControl: false,                // lo ponemos arriba a la derecha (manual, diap. 17)
      preferCanvas: true,                // dibujo más rápido con miles de polígonos
      minZoom: p.zoom_minimo ?? 3,
      maxZoom: p.zoom_maximo ?? 18,
      attributionControl: true
    });
    mapa.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    mapa.fitBounds(p.vista_inicial || [[-28, -69], [-21.8, -53.6]]);
    estado.mapa = mapa;

    // Clic en el mapa. Cada capa vectorial tiene su propio lienzo y los lienzos
    // no reciben clics (styles.css): acá se busca el elemento tocado en todas las
    // capas encendidas, de la de arriba a la de abajo, y se suman los rásteres.
    mapa.on('click', e => {
      if (estado.midiendo) return;
      const toque = elementoEn(e.layerPoint);
      if (toque) tocarElemento(toque.capa, toque.layer, e.latlng);
      else abrirFicha(e.latlng, null);
    });
    mapa.on('popupclose', () => quitarResaltado());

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

    // Zoom
    L.control.zoom({ position: 'topright', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(mapa);

    // Botón «extensión inicial» (casa)
    const Casa = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const div = L.DomUtil.create('div', 'leaflet-bar');
        const a = L.DomUtil.create('a', 'pn-home', div);
        a.href = '#'; a.title = 'Volver a la extensión inicial'; a.setAttribute('role', 'button');
        a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/></svg><span class="sr-only">Extensión inicial</span>';
        L.DomEvent.on(a, 'click', ev => { L.DomEvent.preventDefault(ev); L.DomEvent.stopPropagation(ev); mapa.fitBounds(p.vista_inicial); });
        L.DomEvent.disableClickPropagation(div);
        return div;
      }
    });
    new Casa().addTo(mapa);

    // Medición de distancias y áreas (leaflet-measure, versión en castellano)
    if (L.control.measure) {
      L.control.measure({
        position: 'topright',
        primaryLengthUnit: 'kilometers', secondaryLengthUnit: 'meters',
        primaryAreaUnit: 'hectares', secondaryAreaUnit: 'sqkilometers',
        units: { sqkilometers: { factor: 1e-6, display: 'km²', decimals: 2 } },
        activeColor: COLOR_RESALTADO, completedColor: '#282B59',
        decPoint: ',', thousandsSep: '.',
        popupOptions: { className: 'leaflet-measure-resultpopup', autoPanPadding: [10, 10] }
      }).addTo(mapa);
      mapa.on('measurestart', () => { estado.midiendo = true; mapa.closePopup(); });
      mapa.on('measurefinish', () => { setTimeout(() => { estado.midiendo = false; }, 0); });
    }

    // Escala gráfica (solo métrica)
    L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 160 }).addTo(mapa);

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
          ${c.metadatos_url ? `<a class="pn-btn pn-btn--secundario" href="${esc(c.metadatos_url)}" target="_blank" rel="noopener">Ver metadatos</a>` : ''}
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
  }

  function aplicarOpacidad(capa) {
    if (!capa.capaLeaflet) return;
    if (capa.cfg.tipo === 'raster') capa.capaLeaflet.setOpacity(capa.opacidad);
    else capa.capaLeaflet.eachLayer(l => aplicarEstiloElemento(capa, l));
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
      ponerEstado(capa, `Acercate para ver esta capa (zoom ${zmin} o más)`);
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
      const nota = capa.cfg.carga === 'por_vista' && capa.cfg.zoom_minimo ? `<p class="pn-legend__nota">Visible desde el zoom ${capa.cfg.zoom_minimo}</p>` : '';
      return `<div class="pn-legend__layer"><h4>${esc(capa.cfg.nombre_visible)}</h4>${items}${nota}</div>`;
    }).join('');
  }

  /* ---------------------------------------------------------------------- */
  /* 12. BUSCADOR                                                            */
  /* ---------------------------------------------------------------------- */
  function iniciarBuscador() {
    const form = document.getElementById('buscador');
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
