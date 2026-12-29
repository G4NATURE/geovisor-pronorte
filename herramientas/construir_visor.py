"""Arma el geovisualizador PRONORTE a partir de PRONORTE_v1.1.gpkg, G8_SAF_produccion.gpkg y los QML.

Uso: python construir_visor.py PRONORTE_v1.1.gpkg CARPETA_DE_ESTILOS CARPETA_DEL_VISOR G8_SAF_produccion.gpkg
- Exporta cada capa publicable a CARPETA_VISOR/datos/<id>.fgb (EPSG:4326, índice espacial).
- Traduce los QML a la sección «capas» de config-capas.json (conserva proyecto y mapas base).
"""
import sys, os, json, re, math, warnings, collections
warnings.filterwarnings('ignore')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, pandas as pd, pyogrio
from qml_a_estilo import estilo_desde_qml, filtro_a_python
try:   # enlaces a PDF de metadatos: en suspenso (decisión del usuario, 19/12); solo se usan si existe metadatos_pdf.py
    from metadatos_pdf import POR_ARCHIVO as META_ARCHIVO, POR_ID as META_ID
except ImportError:
    META_ARCHIVO, META_ID = {}, {}

GPKG, ESTILOS, VISOR = sys.argv[1:4]
# v1.4: segundo geopaquete, Entregable G8 (litros de SAF por municipio, 3 escenarios)
GPKG_G8 = sys.argv[4] if len(sys.argv) > 4 else None
FUENTES_GPKG = {'G8': GPKG_G8}
DATOS = os.path.join(VISOR, 'datos')
os.makedirs(DATOS, exist_ok=True)

# ---------------------------------------------------------------------------
# Alias generales (nombre de campo -> texto que ve el usuario)
# ---------------------------------------------------------------------------
ALIAS = {
    'nombre': 'Nombre', 'Nombre': 'Nombre', 'NOMBRE': 'Nombre', 'nam': 'Nombre', 'fna': 'Nombre completo',
    'gna': 'Tipo', 'fdc': 'Fuente', 'fuente': 'Fuente', 'Fuente': 'Fuente', 'provincia': 'Provincia',
    'departamen': 'Departamento', 'Departamen': 'Departamento', 'departamento': 'Departamento', 'depto': 'Departamento',
    'localidad': 'Localidad', 'Localidad': 'Localidad', 'municipio': 'Municipio', 'area_ha': 'Superficie',
    'Area_ha': 'Superficie', 'Sup_ha': 'Superficie', 'tipo': 'Tipo', 'Tipo': 'Tipo', 'estado': 'Estado',
    'empresa': 'Empresa', 'empresa_informante': 'Empresa informante', 'empresa_operadora_area': 'Empresa operadora del área',
    'empresa_operadora': 'Empresa operadora', 'descripcion': 'Descripción', 'direccion': 'Dirección',
    'consorcio': 'Consorcio', 'Consorcio': 'Consorcio', 'tension_kv': 'Tensión', 'material': 'Material',
    'Material': 'Material', 'fecha': 'Fecha', 'categoria': 'Categoría', 'Categoria': 'Categoría',
}
UNIDAD = {'area_ha': 'ha', 'Area_ha': 'ha', 'Sup_ha': 'ha', 'Perm_ha': 'ha', 'Even_ha': 'ha', 'tension_kv': 'kV',
          'cota_metros': 'm', 'profundidad_metros': 'm', 'diametro': 'pulg.', 'espesor': 'mm', 'profundidad': 'cm',
          'Balance_tn_anio': 't/año', 'Poblacion_2022': 'hab.', 'capacidad_tn_produccion_aceite_diaria': 't/día'}
DECIMALES = {'area_ha': 2, 'Area_ha': 0, 'Sup_ha': 0, 'Perm_ha': 1, 'Even_ha': 1, 'Balance_tn_anio': 0,
             'cota_metros': 1, 'profundidad_metros': 1, 'espesor': 2}
# Campos que nunca se publican (coordenadas repetidas, identificadores internos, códigos sin tabla)
SIEMPRE_FUERA = {'fid', 'OBJECTID', 'gid', 'ogc_fid', 'coordenada', 'coord_x', 'coord_y', 'LAT', 'LONG',
                 'lat_gd', 'long_gd', 'lat_gs', 'long_gs', 'entidad', 'objeto', 'sag', 'fun', 'rgc', 'ltn',
                 'loc', 'atv', 'hct', 'typ', 'rst', 'in1', 'Color_cat', 'SitRecID', 'Region', 'Country'}

# ---------------------------------------------------------------------------
# Capas: grupo, QML, campos de la ficha, título, búsqueda y carga
# ---------------------------------------------------------------------------
G_ACT = 'PRONORTE/Potenciales actores SAF'
G_TAB = 'PRONORTE/Consorcios tabacaleros'
G_PH = 'PRONORTE/Plan Hídrico Ruta 40'
G_MIN = 'Industria y energía/Minería'
G_HC = 'Industria y energía/Hidrocarburos'
G_BIO = 'Industria y energía/Biomasa'
G_ELE = 'Industria y energía/Red eléctrica'
G_TRA = 'Transporte'
G_AMB = 'Ambiente y áreas protegidas'
G_DEM = 'Límites y localidades'
G_CAT = 'Catastro'
G_IND = 'Pueblos indígenas (INAI)'
G_SUE = 'Suelos (INTA)'
G_POB = 'Población (Poblaciones · CONICET)'
GRUPOS = [
    # v1.4: SAF organizado por biomasa (decisión del usuario, 15/12/2026)
    'PRONORTE', 'PRONORTE/SAF', 'PRONORTE/SAF/Área potencial neta', 'PRONORTE/SAF/Potenciales actores',
    'PRONORTE/SAF/Maíz', 'PRONORTE/SAF/Caña de azúcar', 'PRONORTE/SAF/Barbecho',
    'PRONORTE/SAF/Residuos forestales con gestión sostenible', 'PRONORTE/SAF/Otras biomasas',
    'PRONORTE/Plan Hídrico Ruta 40', 'PRONORTE/Consorcios tabacaleros',
    'Industria y servicios', 'Industria y servicios/Extracción', 'Industria y servicios/Fabricación y procesamiento',
    'Industria y servicios/Actividad agropecuaria',
    'Industria y servicios/Energía', 'Industria y servicios/Estructura asociada',
    'Infraestructura social', 'Infraestructura social/Cultura', 'Infraestructura social/Derechos humanos',
    'Transporte', 'Transporte/Ferroviario', 'Transporte/Vial', 'Transporte/Aéreo',
    'Geografía física', 'Geografía física/Edafología', 'Geografía física/Áreas de conservación y manejo sustentable',
    'Demarcación', 'Demarcación/Fronteras y límites',
    'Catastro', 'Catastro/Parcelario', 'Catastro/Minero',
    'Unidades geoestadísticas', 'Unidades geoestadísticas/Divisiones censales', 'Unidades geoestadísticas/Áreas urbanas censales']
GRUPO_DE = {
    'actores_forestoindustrial': 'PRONORTE/SAF/Potenciales actores', 'actores_otros': 'PRONORTE/SAF/Potenciales actores',
    'saf_idoneidad_maiz': 'PRONORTE/SAF/Maíz', 'saf_idoneidad_cana': 'PRONORTE/SAF/Caña de azúcar',
    'g8_maiz_conv': 'PRONORTE/SAF/Maíz', 'g8_maiz_pes': 'PRONORTE/SAF/Maíz', 'g8_maiz_opt': 'PRONORTE/SAF/Maíz',
    'g8_cana_conv': 'PRONORTE/SAF/Caña de azúcar', 'g8_cana_pes': 'PRONORTE/SAF/Caña de azúcar', 'g8_cana_opt': 'PRONORTE/SAF/Caña de azúcar',
    'ph40_obras': 'PRONORTE/Plan Hídrico Ruta 40', 'ph40_canales': 'PRONORTE/Plan Hídrico Ruta 40', 'pozos_agua': 'PRONORTE/Plan Hídrico Ruta 40',
    'tabaco_areas_riego': 'PRONORTE/Consorcios tabacaleros', 'tabaco_canales_riego': 'PRONORTE/Consorcios tabacaleros',
    'tabaco_tomas_agua': 'PRONORTE/Consorcios tabacaleros',
    'depositos_minerales': 'Industria y servicios/Extracción', 'fajas_litogeneticas': 'Industria y servicios/Extracción',
    'hc_concesiones': 'Industria y servicios/Extracción', 'hc_pozos': 'Industria y servicios/Extracción',
    'hc_venteos': 'Industria y servicios/Extracción', 'hc_instalaciones': 'Industria y servicios/Extracción',
    'hc_plantas': 'Industria y servicios/Fabricación y procesamiento', 'biomasa_plantas': 'Industria y servicios/Fabricación y procesamiento',
    'electricidad_cammesa': 'Industria y servicios/Energía', 'electricidad_edesa': 'Industria y servicios/Energía',
    'biomasa_wisdom': 'Industria y servicios/Energía',
    'hc_ductos_upstream': 'Industria y servicios/Estructura asociada', 'hc_ductos_midstream': 'Industria y servicios/Estructura asociada',
    'lenguas_indigenas': 'Infraestructura social/Cultura', 'inai_comunidades': 'Infraestructura social/Derechos humanos',
    'red_ferroviaria': 'Transporte/Ferroviario', 'estaciones_ferrocarril': 'Transporte/Ferroviario',
    'red_vial_nacional': 'Transporte/Vial', 'red_vial_provincial': 'Transporte/Vial', 'vialidad_regiones': 'Transporte/Vial',
    'transporte_aereo': 'Transporte/Aéreo',
    'areas_protegidas': 'Geografía física/Áreas de conservación y manejo sustentable',
    'areas_mab': 'Geografía física/Áreas de conservación y manejo sustentable',
    'areas_aicas': 'Geografía física/Áreas de conservación y manejo sustentable',
    'areas_cites': 'Geografía física/Áreas de conservación y manejo sustentable',
    'otbn_2025': 'Geografía física/Áreas de conservación y manejo sustentable',
    'otbn_2009': 'Geografía física/Áreas de conservación y manejo sustentable',
    'departamentos': 'Demarcación/Fronteras y límites', 'municipios': 'Demarcación/Fronteras y límites',
    'parcelario_rural': 'Catastro/Parcelario', 'salta_forestal_parcelas': 'Catastro/Parcelario', 'parcelario_minero': 'Catastro/Minero',
    'localidades': 'Unidades geoestadísticas/Áreas urbanas censales',
}

SUELO = dict(capa='Tipos de suelo', archivo='suelos_inta', grupo=G_SUE,
             campos={'simbc': 'Unidad cartográfica', 'tipo_uc': 'Tipo de unidad', 'orden_sue1': 'Orden del suelo dominante',
                     'sgrup_sue1': 'Subgrupo del suelo dominante', 'porc_sue1': ('Proporción del suelo dominante', '%'),
                     'posi_sue1': 'Posición en el paisaje', 'ind_prod': 'Índice de productividad',
                     'limit_ppal': 'Limitante principal', 'limit_secu': 'Limitante secundaria', 'drenaje_s1': 'Drenaje',
                     'profund_s1': ('Profundidad efectiva', 'cm'), 'text_sups1': 'Textura superficial',
                     'erhidr_s1': 'Erosión hídrica', 'ereoli_s1': 'Erosión eólica', 'alcalin_s1': 'Alcalinidad',
                     'orden_sue2': 'Orden del suelo secundario', 'porc_sue2': ('Proporción del suelo secundario', '%')},
             titulo='Unidad {simbc}', busqueda=['simbc'],
             fuente='INTA, Mapa de suelos de la República Argentina 1:500.000.')
HOG = dict(capa='POBLACIONES - Indicadores de hogares', archivo='poblaciones_hogares', grupo=G_POB,
           fuente='Poblaciones (CONICET), a partir del Censo 2022 (INDEC).')
LAB = dict(capa='POBLACIONES - Indicadores laborales', archivo='poblaciones_laborales', grupo=G_POB,
           fuente='Poblaciones (CONICET), a partir del Censo 2022 (INDEC).')

# Indicadores calculados (mismas fórmulas que los QML de Poblaciones)
INDICADORES = {
    'poblaciones_hogares': {
        'pct_nbi': ('H_NBI', 'H_TOTAL'), 'pct_jefa_mujer': ('H_JEFE_MUJ', 'H_TOTAL'), 'pct_jefe_secundario': ('H_JEFE_SEC', 'H_TOTAL')},
    'poblaciones_laborales': {
        'pct_desocupacion': ('DESOCUPADO', 'ACTIVOS'), 'pct_desocupacion_18_29': ('DESOCUPA_2', 'ACTIVOS_18')},
}
CAMPOS_HOG = {'DPTO': 'Departamento', 'REDCODE': 'Radio censal', 'H_TOTAL': ('Hogares', 'hogares'),
              'pct_nbi': ('Hogares con NBI', '%', 1), 'pct_jefa_mujer': ('Hogares con jefatura femenina', '%', 1),
              'pct_jefe_secundario': ('Jefatura con secundario completo', '%', 1)}
CAMPOS_LAB = {'REDCODE': 'Radio censal', 'ACTIVOS': ('Población activa', 'personas'),
              'DESOCUPADO': ('Población desocupada', 'personas'), 'pct_desocupacion': ('Desocupación total', '%', 1),
              'ACTIVOS_18': ('Población activa de 18 a 29 años', 'personas'),
              'DESOCUPA_2': ('Desocupados de 18 a 29 años', 'personas'),
              'pct_desocupacion_18_29': ('Desocupación de 18 a 29 años', '%', 1)}

CAPAS = [
    # --- PRONORTE --------------------------------------------------------------
    dict(id='actores_forestoindustrial', capa='Potenciales actores SAF - Sector forestal y forestoindustrial', grupo=G_ACT,
         nombre='Sector forestal y forestoindustrial', qml='PRONORTE/SAF/pot_actores_SAF_forestal_industrial.qml',
         campos={'capa_ori': 'Tipo de actor'}, titulo=None, fuente='Fundación PRONORTE, relevamiento forestoindustrial.'),
    dict(id='actores_otros', capa='Potenciales actores SAF - Otros', grupo=G_ACT, nombre='Otros actores',
         qml='PRONORTE/SAF/pot_actores_SAF_otros.qml',
         campos={'nombre_org': 'Organización', 'sigla': 'Sigla', 'tipo_actor': 'Tipo de actor', 'grupo_acto': 'Grupo',
                 'sede': 'Sede', 'domicilio': 'Domicilio', 'observacio': 'Observaciones', 'fuente': 'Fuente'},
         titulo='{nombre_org}', busqueda=['nombre_org', 'sigla'], fuente='Fundación PRONORTE.'),
    dict(id='tabaco_areas_riego', capa='Consorcios tabacaleros - Áreas de riego', grupo=G_TAB, nombre='Áreas de riego',
         qml='PRONORTE/consorcios_tabaco/area_riego.qml',
         campos={'Consorcio': 'Consorcio', 'Perm_ha': 'Superficie con riego permanente', 'Even_ha': 'Superficie con riego eventual',
                 'Usuarios': 'Usuarios', 'Recorrido': 'Recorrido'}, titulo='{Consorcio}', busqueda=['Consorcio']),
    dict(id='tabaco_canales_riego', capa='Consorcios tabacaleros - Canales de riego', grupo=G_TAB, nombre='Canales de riego',
         qml='PRONORTE/consorcios_tabaco/canales_riego.qml',
         campos={'Nombre': 'Nombre', 'Consorcio': 'Consorcio', 'Orden': 'Orden', 'Orden_1': 'Tipo de conducción',
                 'Material': 'Material', 'forma': 'Forma', 'finalidad': 'Finalidad', 'operacion': 'Operación',
                 'estado': 'Estado', 'observa': 'Observaciones'}, titulo='{Nombre}'),
    dict(id='tabaco_tomas_agua', capa='Consorcios tabacaleros - Tomas de agua', grupo=G_TAB, nombre='Tomas de agua',
         qml='PRONORTE/consorcios_tabaco/tomas_agua.qml',
         campos={'Toma': 'Toma', 'Consorcio': 'Consorcio', 'Tipo': 'Tipo', 'Rio': 'Río'}, titulo='{Consorcio}'),
    dict(id='ph40_obras', capa='Plan Hídrico Ruta 40 - Obras', grupo=G_PH, nombre='Obras',
         qml='PRONORTE/plan_hidrico_ruta40/obras.qml',
         campos={'Nombre': 'Nombre de la obra', 'tipo_obra': 'Tipo de obra', 'localidad': 'Localidad', 'consorcio': 'Consorcio'},
         titulo='{Nombre}', busqueda=['Nombre'], fuente='Fundación PRONORTE.'),
    dict(id='ph40_canales', capa='Plan Hídrico Ruta 40 - Canales', grupo=G_PH, nombre='Canales',
         qml='PRONORTE/plan_hidrico_ruta40/canales.qml',
         campos={'nombre': 'Nombre', 'localidad': 'Localidad', 'consorcio': 'Consorcio'}, titulo='{nombre}',
         busqueda=['nombre'], fuente='Fundación PRONORTE.'),
    dict(id='pozos_agua', capa='Pozos de agua', grupo=G_PH, nombre='Pozos de agua',
         qml='PRONORTE/plan_hidrico_ruta40/pozos_agua.qml',
         campos={'Uso': 'Uso', 'Departamen': 'Departamento', 'Localidad': 'Localidad', 'Año': 'Año',
                 'Expte': 'Expediente', 'SRH': 'SRH'}, titulo='Pozo · {Uso}', busqueda=['Localidad', 'Expte']),
    # --- Industria y energía ---------------------------------------------------------
    dict(id='parcelario_minero', capa='Parcelario minero', grupo=G_MIN, nombre='Parcelario minero',
         qml='IDERA/11_catastro/parcelario_minero.qml',
         campos={'nombre': 'Nombre', 'tipo': 'Tipo', 'expediente': 'Expediente', 'mineral': 'Mineral', 'estado': 'Estado',
                 'concesiona': 'Concesionario', 'resolucion': 'Resolución', 'fecha_inic': 'Fecha de inicio', 'departamen': 'Departamento',
                 'municipio': 'Municipio', 'lugar': 'Lugar', 'area_ha': 'Superficie'},
         titulo='{tipo} {nombre}', busqueda=['nombre', 'expediente']),
    dict(id='depositos_minerales', capa='Depósitos minerales industriales', grupo=G_MIN, nombre='Depósitos minerales industriales',
         qml='IDERA/01_industria/0101_extraccion/depositos_min_indus.qml',
         campos={'nombre': 'Nombre', 'commodity': 'Mineral', 'modelo': 'Modelo de depósito', 'tamaño': 'Tamaño',
                 'distrito_minero': 'Distrito minero', 'estilo_min': 'Estilo de mineralización', 'asoc_min': 'Asociación mineral',
                 'lito_caja': 'Roca de caja', 'unid_estrati_caja': 'Unidad estratigráfica', 'recursos_min': 'Recursos',
                 'ficha': 'Ficha SEGEMAR'}, titulo='{nombre}', busqueda=['nombre'], fuente='SEGEMAR.'),
    dict(id='fajas_litogeneticas', capa='Fajas litogenéticas', grupo=G_MIN, nombre='Fajas litogenéticas',
         qml='IDERA/01_industria/0101_extraccion/fajas_lito_industriales.qml',
         campos={'faja': 'Faja', 'mineral_roca': 'Mineral o roca', 'potencial': 'Potencial', 'descripcion': 'Descripción',
                 'modelos_asociados': 'Modelos asociados', 'unidades_geologicas': 'Unidades geológicas',
                 'provincias_geologicas': 'Provincias geológicas', 'sigla': 'Sigla'}, titulo='{mineral_roca}', fuente='SEGEMAR.'),
    dict(id='hc_concesiones', capa='Upstream - Concesiones de explotación de hidrocarburos (SE)', grupo=G_HC,
         nombre='Concesiones de explotación', qml='IDERA/01_industria/0104_energia/hidrocarburos/upstream_concesiones_explotacion.qml',
         campos={'areapermisoconcesion': 'Área', 'id_concesion': 'Código', 'empresa_operadora': 'Empresa operadora',
                 'empresa_informante': 'Empresa informante', 'participacion': 'Participación', 'estadodearea': 'Estado'},
         titulo='{areapermisoconcesion}', busqueda=['areapermisoconcesion'], fuente='Secretaría de Energía de la Nación.'),
    dict(id='hc_ductos_upstream', capa='Upstream - Ductos (SE)', grupo=G_HC, nombre='Ductos (upstream)',
         qml='IDERA/01_industria/0104_energia/hidrocarburos/upstream_ductos.qml',
         campos={'ducto': 'Ducto', 'tipo': 'Tipo', 'nombre_tramo': 'Tramo', 'tipo_tramo': 'Tendido', 'diametro': 'Diámetro',
                 'espesor': 'Espesor', 'profundidad': 'Profundidad', 'material': 'Material', 'revestim': 'Revestimiento',
                 'empresa_informante': 'Empresa informante'}, titulo='{ducto}', fuente='Secretaría de Energía de la Nación.'),
    dict(id='hc_ductos_midstream', capa='Midstream y downstream - Ductos (SE)', grupo=G_HC, nombre='Ductos (midstream y downstream)',
         qml='IDERA/01_industria/0104_energia/hidrocarburos/mid_downstream_ductos.qml',
         campos={'Ducto_tramo': 'Tipo de ducto', 'nombregaso': 'Gasoducto', 'nombretram': 'Tramo', 'tipotramo': 'Tipo de tramo',
                 'subtipotra': 'Subtipo', 'licenciata': 'Licenciataria'}, titulo='{Ducto_tramo} {nombregaso}',
         fuente='Secretaría de Energía de la Nación.'),
    dict(id='hc_plantas', capa='Plantas de hidrocarburos', grupo=G_HC, nombre='Plantas de hidrocarburos',
         qml='IDERA/01_industria/0104_energia/hidrocarburos/plantas_hidrocarburos.qml', excluir=['cuit'],
         campos={'tipo_planta': 'Tipo de planta', 'nombre': 'Nombre', 'planta': 'Planta', 'empresa': 'Empresa',
                 'licenciataria': 'Licenciataria', 'gasoducto': 'Gasoducto', 'tramo': 'Tramo', 'aglomeracion': 'Aglomeración',
                 'departamento': 'Departamento', 'direccion': 'Dirección', 'tipo_planta_res_1102': 'Tipo (Res. 1102)',
                 'tipo_empresa_res_419': 'Tipo de empresa (Res. 419)'}, titulo='{tipo_planta}',
         fuente='Secretaría de Energía de la Nación.'),
    dict(id='hc_instalaciones', capa='Upstream - Instalaciones hidrocarburíferas (SE)', grupo=G_HC, nombre='Instalaciones',
         qml='IDERA/01_industria/0104_energia/hidrocarburos/upstream_inst_HC.qml',
         campos={'nombre': 'Nombre', 'tipo': 'Tipo', 'descripcion': 'Descripción', 'empresa_operadora_area': 'Empresa operadora del área',
                 'empresa_informante': 'Empresa informante'}, titulo='{nombre}', busqueda=['nombre'],
         fuente='Secretaría de Energía de la Nación.'),
    dict(id='hc_pozos', capa='Upstream - Pozos de petróleo y gas (SE)', grupo=G_HC, nombre='Pozos de petróleo y gas',
         qml='IDERA/01_industria/0104_energia/hidrocarburos/upstream_pozos_HC.qml',
         campos={'sigla': 'Sigla', 'empresa': 'Empresa', 'area': 'Área', 'yacimiento': 'Yacimiento', 'formacion': 'Formación',
                 'clasificacion': 'Clasificación', 'subclasificacion': 'Subclasificación', 'tipopozo': 'Tipo de pozo',
                 'tipoestado': 'Estado', 'tipoextraccion': 'Extracción', 'tipo_recurso': 'Tipo de recurso',
                 'sub_tipo_recurso': 'Subtipo de recurso', 'gasplus': 'Gas Plus', 'cota_metros': 'Cota',
                 'profundidad_metros': 'Profundidad', 'adjiv_fecha_inicio_perf': 'Inicio de perforación',
                 'adjiv_fecha_fin_perf': 'Fin de perforación', 'adjiv_fecha_fin_term': 'Fin de terminación'},
         titulo='Pozo {sigla}', busqueda=['sigla', 'yacimiento'], fuente='Secretaría de Energía de la Nación.'),
    dict(id='hc_venteos', capa='Upstream - Venteos de gases (SE)', grupo=G_HC, nombre='Venteos de gases',
         qml='IDERA/01_industria/0104_energia/hidrocarburos/upstream_venteos_gas.qml',
         campos={'estado_decla': 'Estado de declaración', 'nombre': 'Nombre', 'tipo': 'Tipo', 'procedencia': 'Procedencia',
                 'nombre_procedencia': 'Instalación de procedencia', 'empresa_operadora_area': 'Empresa operadora del área',
                 'fecha': 'Fecha de detección', 'satelite': 'Satélite'}, titulo='Venteo · {estado_decla}',
         fuente='Secretaría de Energía de la Nación.'),
    dict(id='biomasa_wisdom', capa='Balance de biomasa WISDOM 2016', grupo=G_BIO, nombre='Balance de biomasa WISDOM 2016',
         qml='IDERA/01_industria/0104_energia/biomasa/biomasa_WISDOM.qml',
         campos={'Balance_tn_anio': 'Balance de biomasa', 'radio_censal': 'Radio censal'}, titulo='Radio censal {radio_censal}',
         fuente='FAO e INTA, WISDOM Argentina 2016.'),
    dict(id='biomasa_plantas', capa='Plantas - Refinerías y biodigestoras de biomasa', grupo=G_BIO,
         nombre='Refinerías y biodigestoras de biomasa', qml='IDERA/01_industria/0104_energia/biomasa/plantas_refinerias_biomasa.qml',
         excluir=['cuil'],
         campos={'tipo_planta': 'Tipo de planta', 'planta': 'Planta', 'establecimiento': 'Establecimiento', 'descripcion': 'Descripción',
                 'tipo_empresa': 'Tipo de empresa', 'tipo_sustrato': 'Sustrato', 'grano': 'Materia prima',
                 'capacidad_tn_produccion_aceite_diaria': 'Capacidad de producción de aceite', 'localidad': 'Localidad',
                 'departamento': 'Departamento', 'direccion': 'Dirección', 'georeferenciado': 'Precisión de la ubicación'},
         titulo='{tipo_planta}', busqueda=['planta', 'establecimiento']),
    dict(id='electricidad_cammesa', capa='Líneas de distribución de electricidad (CAMMESA)', grupo=G_ELE,
         nombre='Líneas de alta tensión (CAMMESA)', qml='IDERA/01_industria/0104_energia/red el#U00e9ctrica/red_CAMMESA.qml',
         campos={'nombre': 'Nombre', 'tension_kv': 'Tensión', 'propiedad': 'Propiedad', 'concesion': 'Concesión',
                 'seccion': 'Sección', 'material': 'Material', 'fases': 'Fases', 'fecha_puesta_servicio': 'Puesta en servicio'},
         titulo='{nombre}', busqueda=['nombre'], fuente='CAMMESA.'),
    dict(id='electricidad_edesa', capa='Líneas de distribución de electricidad (EDESA)', grupo=G_ELE,
         nombre='Líneas de distribución (EDESA)', qml='IDERA/01_industria/0104_energia/red el#U00e9ctrica/red_EDESA.qml',
         campos={'tension_kv': 'Tensión'}, titulo='Línea de {tension_kv}', carga='por_vista', zoom_minimo=9, fuente='EDESA.'),
    # --- Transporte -----------------------------------------------------------------
    dict(id='red_vial_nacional', capa='Red vial nacional', grupo=G_TRA, nombre='Red vial nacional',
         qml='IDERA/03_transporte/redvial_nacional.qml',
         campos={'rtn': 'Ruta nacional', 'calzadaDVS': 'Calzada (DVS)', 'categoriaDVS': 'Categoría (DVS)', 'fdc': 'Fuente'},
         titulo='Ruta Nacional {rtn}', busqueda=['rtn']),
    dict(id='red_vial_provincial', capa='Red vial provincial', grupo=G_TRA, nombre='Red vial provincial',
         qml='IDERA/03_transporte/redvial_provincial.qml',
         campos={'Name': 'Ruta', 'FNA': 'Nombre completo', 'RTN': 'Tipo de ruta', 'CALZADA': 'Calzada',
                 **{f'TMDA_{a}': (f'TMDA {a}', 'veh./día') for a in (2014, 2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025)}},
         titulo='{Name}', busqueda=['Name', 'FNA'], fuente='Dirección de Vialidad de Salta e IGN.'),
    dict(id='vialidad_regiones', capa='Dirección de Vialidad de Salta - Regiones', grupo=G_TRA,
         nombre='Regiones de Vialidad de Salta', qml='IDERA/03_transporte/regiones_DVS.qml',
         campos={'nam': 'Región', 'fdc': 'Fuente'}, titulo='{nam}'),
    dict(id='red_ferroviaria', capa='Red ferroviaria', grupo=G_TRA, nombre='Red ferroviaria',
         qml='IDERA/03_transporte/red_ferroviaria.qml',
         campos={'fna': 'Nombre', 'nam': 'Ramal', 'gna': 'Tipo', 'fdc': 'Fuente'}, titulo='{nam}'),
    dict(id='estaciones_ferrocarril', capa='Estaciones de ferrocarril', grupo=G_TRA, nombre='Estaciones de ferrocarril',
         qml='IDERA/03_transporte/estacion_ferrocarril.qml',
         campos={'fna': 'Nombre', 'gna': 'Tipo', 'fdc': 'Fuente'}, titulo='{fna}', busqueda=['fna']),
    dict(id='transporte_aereo', capa='Transporte aéreo', grupo=G_TRA, nombre='Aeropuertos y aeródromos',
         qml='IDERA/03_transporte/transporte_aereo.qml',
         campos={'fna': 'Nombre', 'gna': 'Tipo', 'fdc': 'Fuente'}, titulo='{fna}', busqueda=['fna']),
    # --- Ambiente ---------------------------------------------------------------------
    dict(id='areas_protegidas', capa='Áreas Naturales Protegidas', grupo=G_AMB, nombre='Áreas naturales protegidas',
         qml='IDERA/05_geografia_fisica/areas_nat_prot.qml',
         campos={'nombre': 'Nombre', 'cat_gral': 'Categoría', 'tipo_AP': 'Tipo de área', 'juris': 'Jurisdicción',
                 'adm': 'Administración', 'org_adm': 'Organismo administrador', 'creacion': 'Año de creación',
                 'ins_legal': 'Instrumento legal', 'dom_tierra': 'Dominio de la tierra', 'cat_IUCN': 'Categoría UICN',
                 'ecorregion': 'Ecorregión', 'depto': 'Departamento', 'area_ha': 'Superficie', 'fuente': 'Fuente'},
         titulo='{nombre}', busqueda=['nombre'], fuente='Fundación PRONORTE (APN, ProYungas, SINIA, SIB).'),
    dict(id='areas_mab', capa='Áreas UNESCO Reservas de la Biósfera (MaB)', grupo=G_AMB,
         nombre='Reservas de la Biósfera y sitios Ramsar', qml='IDERA/05_geografia_fisica/areasMAB.qml',
         campos={'Nombre': 'Nombre', 'Categoria': 'Categoría', 'Año': 'Año', 'Jurisdicci': 'Jurisdicción',
                 'MarcoLegal': 'Marco legal', 'IUCN': 'Categoría UICN', 'Provinc': 'Provincias',
                 'PATROCINAN': 'Programa', 'Sup_ha': 'Superficie'}, titulo='{Nombre}', busqueda=['Nombre']),
    dict(id='areas_aicas', capa='Áreas AICAS', grupo=G_AMB, nombre='Áreas importantes para la conservación de las aves (AICA)',
         qml='IDERA/05_geografia_fisica/areasAICAS.qml',
         campos={'NATNAME': 'Nombre', 'IBACODE': 'Código AICA', 'PROTECCION': 'Protección'}, titulo='{NATNAME}',
         busqueda=['NATNAME']),
    dict(id='areas_cites', capa='Áreas CITES', grupo=G_AMB, nombre='Áreas de especies CITES',
         qml='IDERA/05_geografia_fisica/areasCITES.qml',
         campos={'n_comun': 'Nombre común', 'n_spp': 'Especie', 'Apendice': 'Apéndice CITES', 'Fecha': 'Año', 'Fuente': 'Fuente'},
         titulo='{n_comun}'),
    dict(id='otbn_2025', capa='Ordenamiento Territorial de Bosque Nativos (Gobierno Provincial, 2025)', grupo=G_AMB,
         nombre='OTBN provincial (2025)', qml='IDERA/05_geografia_fisica/OTBN_2024.qml',
         campos={'Cat_cons': 'Categoría', 'Clase': 'Clase', 'Area_ha': 'Superficie'}, titulo='Categoría {Cat_cons}',
         fuente='Gobierno de la Provincia de Salta (Ley 8.483). Simplificado a 50 m para la web.'),
    dict(id='otbn_2009', capa='Ordenamiento Territorial de Bosque Nativos (SINIA, 2009)', grupo=G_AMB,
         nombre='OTBN (SINIA, 2009)', qml='IDERA/05_geografia_fisica/OTBN_2009.qml',
         campos={'cat_cons': 'Categoría', 'clase': 'Clase', 'area_ha': 'Superficie'}, titulo='Categoría {cat_cons}',
         fuente='SINIA, Ministerio de Ambiente de la Nación.'),
    # --- Límites y localidades -----------------------------------------------------------
    dict(id='departamentos', capa='Departamentos de Salta', grupo=G_DEM, nombre='Departamentos',
         qml='IDERA/07_demarcaci#U00f3n/departamentos_Salta.qml',
         campos={'nam': 'Departamento', 'fdc': 'Fuente'}, titulo='{nam}', busqueda=['nam'], fuente='IGN.',
         etiqueta='nam'),
    dict(id='municipios', capa='Municipios de Salta', grupo=G_DEM, nombre='Municipios',
         qml='IDERA/07_demarcaci#U00f3n/municipios_Salta.qml',
         campos={'nombre': 'Municipio', 'departamen': 'Departamento', 'ley': 'Ley'}, titulo='{nombre}',
         busqueda=['nombre'], fuente='IDESA.', etiqueta='nombre',
         etiqueta_prefijo='Municipio de '),
    dict(id='localidades', capa='Localidades', grupo=G_DEM, nombre='Localidades',
         qml='IDERA/02_infra_social/localidades.qml',
         campos={'fna': 'Localidad', 'Clasificacion': 'Clasificación', 'Poblacion_2022': 'Población (2022)',
                 'nom_depto': 'Departamento', 'tipo_asent': 'Tipo de asentamiento', 'nom_aglo': 'Aglomerado',
                 'cod_ase': 'Código INDEC', 'fdc': 'Fuente'}, titulo='{fna}', busqueda=['fna'], fuente='INDEC.'),
    # --- Catastro --------------------------------------------------------------------
    dict(id='parcelario_rural', capa='Parcelario rural', grupo=G_CAT, nombre='Parcelario rural', qml=None,
         excluir=['catastro', 'cod_eje_ca'],
         campos={'finca': 'Finca', 'vinculacio': 'Vinculación catastral', 'plano': 'Plano', 'departa': 'Código de departamento',
                 'categoria': 'Categoría', 'localid': 'Localidad (código)', 'seccion': 'Sección', 'area_ha': 'Superficie'},
         titulo='Parcela {vinculacio}', busqueda=['finca', 'vinculacio'],
         estilo_forzado={'tipo': 'unico', 'sin_relleno': True, 'color_borde': '#8D6E63', 'ancho_borde': 0.8},
         carga='por_vista', zoom_minimo=11, fuente='Dirección General de Inmuebles de Salta.'),
    dict(id='salta_forestal_parcelas', capa='Salta Forestal - Parcelas de influencia', grupo=G_CAT,
         nombre='Salta Forestal · Parcelas de influencia', qml=None, excluir=['catastro', 'finca', 'vinculacio', 'plano'],
         campos={'categoria': 'Categoría', 'departa': 'Código de departamento'}, titulo='Parcela {categoria}',
         estilo_forzado={'tipo': 'unico', 'color': '#2E7D32', 'opacidad_relleno': 0.35, 'color_borde': '#1B5E20', 'ancho_borde': 1.2},
         fuente='Fundación PRONORTE.'),
    # --- Pueblos indígenas ------------------------------------------------------------
    dict(id='inai_comunidades', capa='INAI - Comunidades indígenas (2021)', grupo=G_IND, nombre='Comunidades indígenas (2021)',
         qml='INAI/com_originarias.qml',
         campos={'COMUNIDA_1': 'Comunidad', 'COMUNIDA_2': 'Pueblo', 'COMUNIDA_4': 'Departamento', 'COMUNIDA_5': 'Localidad',
                 'COMUNIDA_6': 'Paraje', 'COMUNIDA_7': 'Ámbito', 'PERSONERIA': 'Personería jurídica',
                 'PERSONER_1': 'Jurisdicción de la personería', 'PERSONER_2': 'Instrumento', 'PERSONER_3': 'Fecha de la personería',
                 'PERSONER_4': 'Registro', 'RELEVAMIEN': 'Relevamiento territorial (Ley 26.160)', 'RELEVAMI_2': 'Resolución del relevamiento',
                 'RELEVAMI_3': 'Fecha de la resolución'}, titulo='{COMUNIDA_1}', busqueda=['COMUNIDA_1', 'COMUNIDA_2'],
         fuente='INAI, Registro Nacional de Comunidades Indígenas (2021).'),
    dict(id='lenguas_indigenas', capa='Lenguas indígenas por región', grupo=G_IND, nombre='Lenguas indígenas por región',
         qml='INAI/areas_lenguas.qml',
         campos={'LENGUA': 'Lengua', 'OTROS_NOMB': 'Otros nombres', 'CODIGO_I_1': 'Código ISO 639-3', 'ZONA': 'Zona',
                 'LOCALIZACI': 'Localización', 'VARIEDADES': 'Variedades', 'POBLACION': 'Población hablante',
                 'SITUACION': 'Situación', 'COMO_SUENA': 'Cómo suena', 'REFERENCIA': 'Referencias'}, titulo='{LENGUA}'),
    # --- Suelos: una capa del archivo, cinco miradas (una por QML) ---------------------
    dict(SUELO, id='suelos_orden', nombre='Orden de suelo', qml='INTA/tipos_suelos.qml'),
    dict(SUELO, id='suelos_productividad', nombre='Índice de productividad', qml='INTA/indice_prod_suelos.qml'),
    dict(SUELO, id='suelos_profundidad', nombre='Profundidad efectiva', qml='INTA/prof_suelos.qml'),
    dict(SUELO, id='suelos_drenaje', nombre='Drenaje', qml='INTA/drenaje_suelos.qml'),
    dict(SUELO, id='suelos_erosion', nombre='Riesgo de erosión hídrica', qml='INTA/riesgo_erosion_suelos.qml'),
    # --- Población: indicadores por radio censal ---------------------------------------
    dict(HOG, id='hogares_nbi', nombre='Hogares con NBI (%)', qml='Poblaciones (CONICET)/hogares_con_NBI.qml',
         indicador='pct_nbi', campos=CAMPOS_HOG, titulo='Radio censal {REDCODE}'),
    dict(HOG, id='hogares_jefa_mujer', nombre='Hogares con jefatura femenina (%)', qml='Poblaciones (CONICET)/jefe_hogar_fem.qml',
         indicador='pct_jefa_mujer', campos=CAMPOS_HOG, titulo='Radio censal {REDCODE}'),
    dict(HOG, id='hogares_jefe_secundario', nombre='Jefatura con secundario completo (%)',
         qml='Poblaciones (CONICET)/jefe_hogar_estudios.qml', indicador='pct_jefe_secundario', campos=CAMPOS_HOG,
         titulo='Radio censal {REDCODE}'),
    dict(LAB, id='desocupacion_total', nombre='Desocupación total (%)', qml='Poblaciones (CONICET)/desocupacion_total.qml',
         indicador='pct_desocupacion', campos=CAMPOS_LAB, titulo='Radio censal {REDCODE}'),
    dict(id='saf_idoneidad_maiz', capa='SAF - Idoneidad de parcelas para maíz', grupo='',
         nombre='Idoneidad de parcelas para maíz', qml='PRONORTE/SAF/idoneidad_maiz_SAF.qml',
         campos={'clase_g7': 'Clase', 'depto_nom': 'Departamento', 'nivel_pol': 'Prioridad',
                 'pct_maiz_a': ('Cumplimiento (maíz apto SAF)', '%', 1), 'ha_maiz': ('Superficie de maíz 2024/25', 'ha', 1),
                 'ha_maiz_ap': ('Maíz apto SAF', 'ha', 1), 'ha_maiz_no': ('Maíz no apto SAF', 'ha', 1),
                 'ha_parcela': ('Superficie de la parcela', 'ha', 1), 'pct_dispon': ('Margen (superficie disponible)', '%', 1),
                 'categoria': 'Categoría catastral'},
         titulo='{cat_g7} · {cumplim}', usar=['cat_g7', 'cumplim'],
         fuente='Fundación PRONORTE, Entregable G7 (2025/26).'),
    dict(id='saf_idoneidad_cana', capa='SAF - Idoneidad de parcelas para caña de azúcar', grupo='',
         nombre='Idoneidad de parcelas para caña de azúcar', qml='PRONORTE/SAF/idoneidad_cana_SAF.qml',
         campos={'cumplim': 'Clase', 'depto_nom': 'Departamento', 'nivel_pol': 'Prioridad',
                 'pct_cana_a': ('Cumplimiento (caña apta SAF)', '%', 1), 'ha_cana': ('Superficie de caña 2024/25', 'ha', 1),
                 'ha_cana_ap': ('Caña apta SAF', 'ha', 1), 'ha_cana_no': ('Caña no apta SAF', 'ha', 1),
                 'ha_cana_pr': ('Caña probablemente no apta SAF', 'ha', 1),
                 'ha_parcela': ('Superficie de la parcela', 'ha', 1), 'pct_dispon': ('Margen (superficie disponible)', '%', 1)},
         titulo='{cat_g7} · {cumplim}', usar=['cat_g7'],
         fuente='Fundación PRONORTE, Entregable G7 (2025/26).'),
    dict(LAB, id='desocupacion_18_29', nombre='Desocupación de 18 a 29 años (%)', qml='Poblaciones (CONICET)/desocupacion_18_29.qml',
         indicador='pct_desocupacion_18_29', campos=CAMPOS_LAB, titulo='Radio censal {REDCODE}'),
]

# --- v1.4: Entregable G8, litros de SAF por municipio (3 escenarios por cultivo) -------------
# Una sola capa por cultivo (g8_maiz_municipio, g8_cana_municipio) y tres vistas, una por escenario:
# el mapa colorea los litros totales y la ficha muestra los litros por ruta del escenario.
ESCENARIOS = [('conv', 'convencional'), ('pes', 'pesimista'), ('opt', 'optimista')]
F_G8_MAIZ = ('Fundación PRONORTE, Entregable G8 (2026, preliminar): litros de SAF por año sobre el maíz apto SAF 2024/25. '
             'Convencional = rendimiento 2024/25; pesimista y optimista = mínimo y máximo 2020/21–2024/25 (SAGyP). '
             'Techo referencial con rendimientos de la OACI.')
F_G8_CANA = ('Fundación PRONORTE, Entregable G8 (2026, preliminar): litros de SAF por año sobre la caña apta SAF 2024/25. '
             'Convencional = zafra 2025; pesimista y optimista = mínimo y máximo 2021–2025 (Centro Azucarero Argentino). '
             'Techo referencial con rendimientos de la OACI.')
for _k, _esc in ESCENARIOS:
    CAPAS.append(dict(id=f'g8_maiz_{_k}', gpkg='G8', capa='maiz_municipio', archivo='g8_maiz_municipio',
                      nombre=f'Litros de SAF de maíz por municipio: escenario {_esc}', qml=f'PRONORTE/SAF/G8/maiz_municipio_{_k}_lsaf_total_l.qml',
                      campos={'departamento': 'Departamento', 'sup_apta_ha': ('Maíz apto SAF 2024/25', 'ha', 0),
                              f'{_k}_lsaf_grano_l': ('SAF a partir del grano (ATJ)', 'L/año', 0),
                              f'{_k}_lsaf_rastrojo_l': ('SAF a partir del rastrojo (FT)', 'L/año', 0),
                              f'{_k}_lsaf_total_l': ('SAF total', 'L/año', 0)},
                      titulo='{municipio}', usar=['municipio'], fuente=F_G8_MAIZ))
for _k, _esc in ESCENARIOS:
    CAPAS.append(dict(id=f'g8_cana_{_k}', gpkg='G8', capa='cana_municipio', archivo='g8_cana_municipio',
                      nombre=f'Litros de SAF de caña de azúcar por municipio: escenario {_esc}', qml=f'PRONORTE/SAF/G8/cana_municipio_{_k}_lsaf_total_l.qml',
                      campos={'departamento': 'Departamento', 'sup_apta_ha': ('Caña apta SAF 2024/25', 'ha', 0),
                              f'{_k}_lsaf_alcohol_l': ('SAF a partir del alcohol de caña (ATJ)', 'L/año', 0),
                              f'{_k}_lsaf_rac_l': ('SAF a partir de los residuos agrícolas de cosecha (RAC, FT)', 'L/año', 0),
                              f'{_k}_lsaf_total_l': ('SAF total', 'L/año', 0)},
                      titulo='{municipio}', usar=['municipio'], fuente=F_G8_CANA))

# Orden dentro de cada carpeta de SAF (el panel lo respeta; no cambia el orden de dibujo)
ORDEN_PANEL = {
    'area_potencial_neta': 1, 'perdida_veg_1990_2007': 2, 'perdida_veg_2008_2025': 3,
    'actores_forestoindustrial': 1, 'actores_otros': 2,
    'aptitud_maiz_2425': 1, 'saf_idoneidad_maiz': 2, 'calor_maiz_2425': 3, 'g8_maiz_conv': 4, 'g8_maiz_pes': 5, 'g8_maiz_opt': 6,
    'aptitud_cana_2425': 1, 'saf_idoneidad_cana': 2, 'calor_cana_2425': 3, 'g8_cana_conv': 4, 'g8_cana_pes': 5, 'g8_cana_opt': 6,
    'calor_barbecho_2425': 1, 'aptitud_barbecho_inv24': 2,
    'aptitud_residuos_forestales': 1,
    'calor_rabd_2425': 1, 'calor_rabe_2425': 2, 'calor_raleg_2425': 3,
}

for _s in CAPAS:
    _s['grupo'] = GRUPO_DE.get(_s['id']) or ('Geografía física/Edafología' if _s['id'].startswith('suelos_')
                                             else 'Unidades geoestadísticas/Divisiones censales' if _s['archivo' if 'archivo' in _s else 'id'].startswith('poblaciones') else None)
    assert _s['grupo'] in GRUPOS, _s['id']

# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------
def ruta_qml(rel):
    return os.path.join(ESTILOS, rel)

def tipo_geom(gdf):
    t = gdf.geom_type.dropna()
    t = t.iloc[0] if len(t) else 'Polygon'
    return 'Point' if 'Point' in t else 'Line' if 'Line' in t else 'Polygon'

def limpiar(df):
    """Fechas a dd/mm/aaaa, decimales enteros a enteros, <br> a «; »."""
    for c in df.columns:
        if c == 'geometry': continue
        s = df[c]
        if pd.api.types.is_datetime64_any_dtype(s):
            df[c] = s.dt.strftime('%d/%m/%Y').where(s.notna(), None)
        elif s.dtype == object or pd.api.types.is_string_dtype(s):
            # fechas ISO guardadas como texto (aaaa-mm-dd)
            nn = s.dropna().astype(str)
            if len(nn) and nn.str.fullmatch(r'\d{4}-\d{2}-\d{2}( 00:00:00)?').all():
                df[c] = s.map(lambda v: None if v is None or (isinstance(v, float) and math.isnan(v)) else
                              '{2}/{1}/{0}'.format(*str(v)[:10].split('-')))
            else:
                df[c] = s.map(lambda v: re.sub(r'\s*<br\s*/?>\s*', '; ', v).strip('; ').strip() if isinstance(v, str) else v)
        elif pd.api.types.is_float_dtype(s):
            nn = s.dropna()
            if len(nn) and np.all(np.mod(nn, 1) == 0) and nn.abs().max() < 2**53:
                df[c] = s.astype('Int64')
    return df

def iguales(a, b):
    if a is None or (isinstance(a, float) and math.isnan(a)): return b in (None, '', 'NULL')
    if str(a).strip() == str(b).strip(): return True
    try: return float(a) == float(b)
    except (TypeError, ValueError): return False

def clase_simbolo(s, geom):
    """Pasa el símbolo traducido del QML a claves del visor."""
    out = {}
    for k in ('color', 'color_borde', 'ancho_borde', 'opacidad_relleno', 'tamano', 'forma', 'discontinua',
              'sin_relleno', 'trama', 'trama_angulo', 'opacidad'):
        if k in s and s[k] is not None: out[k] = s[k]
    if geom == 'Point' and out.get('forma') == 'circle': out.pop('forma')
    if geom != 'Point': out.pop('tamano', None); out.pop('forma', None)
    if geom == 'Line' and out.get('ancho_borde', 1) < 1: out['ancho_borde'] = 1
    if geom != 'Polygon': out.pop('sin_relleno', None); out.pop('trama', None); out.pop('trama_angulo', None)
    return out

def campos_cfg(spec, df):
    out = {}
    for i, (campo, d) in enumerate(spec['campos'].items()):
        if campo not in df.columns: print('   ! falta el campo', campo, 'en', spec['capa']); continue
        if isinstance(d, tuple):
            alias = d[0]; unidad = d[1] if len(d) > 1 else None; dec = d[2] if len(d) > 2 else None
        else:
            alias, unidad, dec = d, UNIDAD.get(campo), DECIMALES.get(campo)
        e = {'alias': alias, 'orden': i + 1}
        if unidad: e['unidad'] = unidad
        if dec is not None: e['decimales'] = dec
        if campo in ('Año', 'creacion', 'Fecha', 'radio_censal', 'REDCODE', 'cod_ase', 'expediente', 'Expte', 'idpozo',
                     'ID', 'id_concesion', 'departa', 'localid', 'rtn', 'plano', 'vinculacio'):
            e['texto'] = True        # números que no llevan separador de miles
        out[campo] = e
    return out

# ---------------------------------------------------------------------------
# Exportación y traducción de estilos
# ---------------------------------------------------------------------------
cfg_capas, resumen = [], []
exportados = {}
for orden_spec, spec in enumerate(CAPAS):
    archivo = spec.get('archivo') or spec['id']
    url = f'datos/{archivo}.fgb'
    if archivo not in exportados:
        origen = FUENTES_GPKG[spec['gpkg']] if spec.get('gpkg') else GPKG
        gdf = pyogrio.read_dataframe(origen, layer=spec['capa'])
        gdf = gdf[gdf.geometry.notna() & ~gdf.geometry.is_empty]
        if gdf.crs is None or gdf.crs.to_epsg() != 4326: gdf = gdf.to_crs(4326)
        if (gdf.geom_type == 'MultiPoint').any():
            # Multipunto de un solo punto → punto (el visor los dibuja y resalta uno por uno)
            gdf = gdf.explode(index_parts=False).reset_index(drop=True)
        if spec['id'] == 'saf_idoneidad_cana':
            m = pyogrio.read_dataframe(GPKG, layer='SAF - Idoneidad de parcelas para maíz', read_geometry=False)
            gdf['depto_nom'] = gdf['departa'].map(dict(zip(m['departa'], m['depto_nom'])))
        if spec['id'] == 'pozos_agua':
            # v1.7: el año «200» de un registro es un error de carga → sin dato (decisión de noviembre de 2026)
            gdf.loc[pd.to_numeric(gdf['Año'], errors='coerce') < 1900, 'Año'] = None
        if archivo in INDICADORES:
            for nuevo, (num, den) in INDICADORES[archivo].items():
                n = pd.to_numeric(gdf[num], errors='coerce'); d = pd.to_numeric(gdf[den], errors='coerce')
                gdf[nuevo] = (n * 100 / d.where(d != 0)).round(1)
        # Solo se publican los campos que se muestran en alguna ficha o que usa algún estilo
        hermanas = [s for s in CAPAS if (s.get('archivo') or s['id']) == archivo]
        usados = set()
        for s in hermanas:
            usados |= set(s['campos'])
            if s.get('qml'):
                e = estilo_desde_qml(ruta_qml(s['qml']))
                if e.get('campo') and re.fullmatch(r'\w+', e['campo']): usados.add(e['campo'])
                for r in e.get('reglas', []):
                    usados |= set(re.findall(r'"([^"]+)"', r['filtro'] or ''))
            if s.get('indicador'): usados.add(s['indicador'])
            usados |= set(s.get('usar', []))
            if s.get('estilo_forzado', {}).get('campo'): usados.add(s['estilo_forzado']['campo'])
        quitar = [c for c in gdf.columns if c != 'geometry' and (c in spec.get('excluir', []) or c not in usados)]
        privados = [c for c in spec.get('excluir', []) if c in gdf.columns]
        gdf = gdf.drop(columns=quitar)
        gdf = limpiar(gdf)
        geom = tipo_geom(gdf)
        destino = os.path.join(DATOS, f'{archivo}.fgb')
        if os.path.exists(destino): os.remove(destino)
        pyogrio.write_dataframe(gdf, destino, driver='FlatGeobuf', promote_to_multi=(geom != 'Point'),
                                layer_options={'SPATIAL_INDEX': 'YES'})
        exportados[archivo] = (gdf, geom, os.path.getsize(destino), quitar, privados)
    gdf, geom, peso, quitados, privados = exportados[archivo]

    # --- Estilo -----------------------------------------------------------------
    geometria = {'Point': 'punto', 'Line': 'linea', 'Polygon': 'poligono'}[geom]
    props = gdf.drop(columns='geometry').to_dict('records')
    oculto = 0
    if spec.get('estilo_forzado'):
        estilo = dict(spec['estilo_forzado'])
        if spec.get('qml') and estilo['tipo'] == 'unico':
            q = estilo_desde_qml(ruta_qml(spec['qml']), geom)
            sim = (q.get('categorias') or [{}])[0].get('simbolo') or q.get('simbolo') or {}
            estilo = {'tipo': 'unico', **clase_simbolo(sim, geom), **{k: v for k, v in estilo.items() if k != 'tipo'}}
    else:
        q = estilo_desde_qml(ruta_qml(spec['qml']), geom)
        if q['tipo'] == 'unico':
            estilo = {'tipo': 'unico', **clase_simbolo(q['simbolo'], geom)}
        elif q['tipo'] == 'categorizado':
            cats, otros = [], None
            for c in q['categorias']:
                if not c['visible']: continue
                item = {'valor': c['valor'], 'etiqueta': c['etiqueta'] or c['valor'], **clase_simbolo(c['simbolo'], geom)}
                if c['valor'] in ('', None):
                    otros = item; otros.pop('valor'); continue
                cats.append(item)
            # Valores con espacios sobrantes en el QML, o categorías cuyo valor cambió pero cuya etiqueta
            # coincide con el dato nuevo (p. ej. Regiones DVS: «Anta» → «Región Este»)
            datos = {str(p.get(q['campo'])).strip() for p in props if p.get(q['campo']) is not None}
            for c in cats:
                if isinstance(c['valor'], str): c['valor'] = c['valor'].strip()
            for v in datos:
                if not any(iguales(v, c['valor']) for c in cats):
                    for c in cats:
                        if str(c['etiqueta']).strip().lower() == v.lower() and str(c['valor']) not in datos:
                            resumen.append(f"   · {spec['id']}: categoría QML «{c['valor']}» aplicada al valor «{v}» (misma etiqueta)")
                            c['valor'] = v; break
            estilo = {'tipo': 'categorizado', 'campo': q['campo'], 'categorias': cats}
            if otros: estilo['otros'] = otros
            else: estilo['ocultar_sin_clase'] = True
            sin = [p.get(q['campo']) for p in props if not any(iguales(p.get(q['campo']), c['valor']) for c in cats)]
            if sin and not otros:
                oculto = len(sin)
                # Si quedan elementos sin clase, se muestran en gris (en QGIS no se dibujarían)
                estilo.pop('ocultar_sin_clase')
                solo_nulos = all(x is None or (isinstance(x, float) and math.isnan(x)) or str(x).strip() == '' for x in sin)
                estilo['otros'] = {'etiqueta': 'Sin dato' if solo_nulos else 'Otros valores', 'color': '#9E9E9E',
                                   **({'ancho_borde': 1.5} if geom == 'Line' else {})}
                resumen.append(f"   · {spec['id']}: {len(sin)} elementos sin categoría en el QML → gris «Otros valores» "
                               f"(valores: {sorted({str(x) for x in sin})[:6]})")
        elif q['tipo'] == 'graduado':
            rangos = [{'min': r['min'], 'max': r['max'], 'etiqueta': r['etiqueta'], **clase_simbolo(r['simbolo'], geom)}
                      for r in q['rangos'] if r['visible']]
            estilo = {'tipo': 'graduado', 'campo': q['campo'], 'rangos': rangos,
                      'otros': {'etiqueta': 'Sin dato', 'color': '#BDBDBD'}}
            # G8: todos los municipios tienen valor (0 = sin producción) → la leyenda no muestra «Sin dato»
            if spec['id'].startswith('g8_') and all(p.get(q['campo']) is not None for p in props):
                estilo.pop('otros')
        elif q['tipo'] == 'reglas' and spec.get('indicador'):
            # Reglas de Poblaciones: «indicador < 20», «>= 20 AND < 30»… → rangos sobre el campo calculado
            rangos, sinval = [], None
            for r in q['reglas']:
                f = r['filtro']
                nums = [float(x) for x in re.findall(r'(?:<|>=)\s*(\d+(?:\.\d+)?)', f)]
                sim = clase_simbolo(r['simbolo'], geom)
                if re.search(r'IS NULL\s*$', f): sinval = {'etiqueta': r['etiqueta'], **sim}; continue
                if '>=' in f and '<' in f.replace('<=', ''): mn, mx = nums[0], nums[1]
                elif '>=' in f: mn, mx = nums[0], 1e9
                else: mn, mx = -1e9, nums[0]
                rangos.append({'min': mn, 'max': mx, 'etiqueta': r['etiqueta'], **sim})
            estilo = {'tipo': 'graduado', 'campo': spec['indicador'], 'rangos': rangos, 'intervalos': '[min,max)',
                      'otros': sinval or {'etiqueta': 'Sin valores', 'color': '#B7B7B7'}}
        elif q['tipo'] == 'reglas':
            # Reglas sencillas (Áreas protegidas, CAMMESA): se evalúan acá y se guardan como categorías por valor
            reglas = [(filtro_a_python(r['filtro']), r) for r in q['reglas']]
            campos_regla = sorted({c for r in q['reglas'] for c in re.findall(r'"([^"]+)"', r['filtro'] or '')})
            campo = campos_regla[0] if len(campos_regla) == 1 else None
            cats, valores_vistos = [], collections.OrderedDict()
            for p in props:
                for i, (f, r) in enumerate(reglas):
                    if f and f(p):
                        valores_vistos.setdefault(i, set()).add(p.get(campo)); break
                else:
                    oculto += 1
            estilo = {'tipo': 'categorizado', 'campo': campo, 'categorias': [], 'ocultar_sin_clase': True}
            for i, (f, r) in enumerate(reglas):
                vals = sorted(valores_vistos.get(i, []), key=str)
                if not vals: continue
                estilo['categorias'].append({'valores': vals, 'etiqueta': r['etiqueta'], **clase_simbolo(r['simbolo'], geom)})
            if oculto: resumen.append(f"   · {spec['id']}: {oculto} elementos no cumplen ninguna regla del QML → no se dibujan (igual que en QGIS)")
        if q['tipo'] in ('categorizado',) and estilo.get('ocultar_sin_clase') is None and 'otros' not in estilo:
            pass

    capa_cfg = {
        'id': spec['id'], 'nombre_visible': spec['nombre'], 'grupo': spec['grupo'], 'tipo': 'vector',
        'geometria': geometria, 'url': url, 'visible_inicial': False, 'opacidad_inicial': 1,
        'carga': spec.get('carga', 'completa'),
    }
    if spec.get('zoom_minimo'): capa_cfg['zoom_minimo'] = spec['zoom_minimo']
    # v1.8: nombre de cada polígono sobre el mapa, desde la escala de 100 km hacia adentro
    if spec.get('etiqueta'):
        capa_cfg['etiqueta'] = {'campo': spec['etiqueta'], 'escala_maxima_m': spec.get('etiqueta_escala_m', 100000)}
        if spec.get('etiqueta_prefijo'): capa_cfg['etiqueta']['prefijo'] = spec['etiqueta_prefijo']
    if spec.get('fuente'): capa_cfg['fuente'] = spec['fuente']
    capa_cfg['estilo'] = estilo
    campos = campos_cfg(spec, gdf)
    # Etiquetas del QML como texto de la ficha (p. ej. Lenguas: 4 → Tapiete)
    if estilo.get('tipo') == 'categorizado' and estilo.get('campo') in campos:
        mapa = {str(c['valor']): c['etiqueta'] for c in estilo['categorias'] if 'valor' in c and str(c['valor']) != str(c['etiqueta'])}
        if mapa and spec['id'] in ('lenguas_indigenas',): campos[estilo['campo']]['valores'] = mapa
    capa_cfg['campos'] = campos
    if spec.get('titulo'): capa_cfg['popup'] = {'titulo': spec['titulo']}
    if spec.get('busqueda'):
        capa_cfg['busqueda'] = {'campos': spec['busqueda'], 'etiqueta': spec.get('titulo') or '{%s}' % spec['busqueda'][0]}
    if spec['id'] in ORDEN_PANEL: capa_cfg['orden_panel'] = ORDEN_PANEL[spec['id']]
    capa_cfg['_orden'] = ({'poligono': 0, 'linea': 1, 'punto': 2}[geometria], -orden_spec)
    cfg_capas.append(capa_cfg)
    resumen.append(f"{spec['id']:28s} {geometria:8s} {len(gdf):6d} elem. {peso/1e6:6.2f} MB  estilo={estilo['tipo']}"
                   + (f"  privados fuera: {privados}" if privados else ''))

# ---------------------------------------------------------------------------
# Rásteres (COG en datos/, generados aparte con convertir_raster_a_cog.py)
# Orden del panel = orden de esta lista. Se dibujan siempre debajo de los vectores.
# ---------------------------------------------------------------------------
import xml.etree.ElementTree as _ET
G_MAI, G_CAN, G_BAR = 'PRONORTE/SAF/Maíz', 'PRONORTE/SAF/Caña de azúcar', 'PRONORTE/SAF/Barbecho'
F_PERDIDA = ('Fundación PRONORTE, a partir de MapBiomas Argentina – Colección 3 de los Mapas Anuales de Cobertura '
             'y Uso del Suelo de Argentina (licencia Creative Commons). Ráster de 30 m.')
G_APN, G_FOR, G_OTR = 'PRONORTE/SAF/Área potencial neta', 'PRONORTE/SAF/Residuos forestales con gestión sostenible', 'PRONORTE/SAF/Otras biomasas'
F_G3 = 'Fundación PRONORTE, Entregable G3 (2026): mapa de calor (densidad kernel). Concentración relativa, sin unidad.'
F_G7 = 'Fundación PRONORTE, Entregable G7 (2025/26).'
RASTERES = [
    # Maíz: archivo correcto recibido el 11/12 a las 06:21 (máx. 552.355, coincide con su .qml: 552.171)
    dict(id='calor_maiz_2425', nombre='Concentración relativa de maíz 2024/25', grupo=G_MAI, qml='PRONORTE/SAF/2024_2025_maiz.qml', fuente=F_G3),
    dict(id='calor_cana_2425', nombre='Concentración relativa de caña de azúcar 2024/25', grupo=G_CAN, qml='PRONORTE/SAF/2024_2025_ca#U00f1a.qml', fuente=F_G3),
    dict(id='calor_barbecho_2425', nombre='Concentración relativa de barbecho 2024/25', grupo=G_BAR, qml='PRONORTE/SAF/2024_2025_barbecho.qml', fuente=F_G3),
    dict(id='calor_rabd_2425', nombre='Concentración relativa de residuos agroindustriales para biodiésel (RABD) 2024/25', grupo=G_OTR, qml='PRONORTE/SAF/2024_2025_RABD.qml', fuente=F_G3),
    dict(id='calor_rabe_2425', nombre='Concentración relativa de residuos agroindustriales para bioetanol (RABE) 2024/25', grupo=G_OTR, qml='PRONORTE/SAF/2024_2025_RABE.qml', fuente=F_G3),
    dict(id='calor_raleg_2425', nombre='Concentración relativa de residuos agroindustriales asociados a legumbres (RALEG) 2024/25', grupo=G_OTR, qml='PRONORTE/SAF/2024_2025_RALEG.qml', fuente=F_G3),
    dict(id='area_potencial_neta', nombre='Área potencial neta', grupo=G_APN, qml='PRONORTE/SAF/area_potencial_SAF.qml', fuente=F_G7),
    # v1.5 (19/12): pérdida de vegetación, colores elegidos por el usuario (1990–2007 marrón; 2008–2025 negro)
    dict(id='perdida_veg_2008_2025', nombre='Pérdida de vegetación 2008–2025', grupo=G_APN, fuente=F_PERDIDA,
         estilo={'tipo': 'categorizado', 'clases': [{'valor': 1, 'color': '#000000', 'etiqueta': 'Área con pérdida de vegetación'}]}),
    dict(id='perdida_veg_1990_2007', nombre='Pérdida de vegetación 1990–2007', grupo=G_APN, fuente=F_PERDIDA,
         estilo={'tipo': 'categorizado', 'clases': [{'valor': 1, 'color': '#8B3D15', 'etiqueta': 'Área con pérdida de vegetación'}]}),
    dict(id='aptitud_maiz_2425', nombre='Maíz 2024/25 apto y no apto SAF', grupo=G_MAI, qml='PRONORTE/SAF/aptitud_maiz_20242025.qml', fuente=F_G7,
         etiquetas={3: 'Maíz probablemente no apto SAF'}),
    dict(id='aptitud_cana_2425', nombre='Caña de azúcar 2024/25 apta y no apta SAF', grupo=G_CAN, qml='PRONORTE/SAF/aptitud_cana_2425.qml', fuente=F_G7),
    dict(id='aptitud_barbecho_inv24', nombre='Barbecho de invierno 2024 en el área potencial neta', grupo=G_BAR,
         qml='PRONORTE/SAF/aptitud_barbecho_inv24.qml', fuente=F_G7),
    dict(id='aptitud_residuos_forestales', nombre='Residuos forestales con gestión sostenible: aptitud SAF', grupo=G_FOR,
         qml='PRONORTE/SAF/aptitud_residuos_bosque.qml', fuente=F_G7,
         etiquetas={4: 'No apta · Área natural protegida (ANP) con bosque nativo'}),
    # --- v1.2: INTA (IDERA: 0103 Actividad agropecuaria y 0504 Edafología) ---
    dict(id='inta_cultivos_verano_2425', nombre='Cultivos de verano 2024/25 (Mapa Nacional de Cultivos)',
         grupo='Industria y servicios/Actividad agropecuaria', qml='INTA/MNC_ver25.qml', clases_exactas=True,
         fuente='INTA, Mapa Nacional de Cultivos, campaña 2024/25 (verano).'),
    dict(id='inta_cultivos_invierno_2024', nombre='Cultivos de invierno 2024 (Mapa Nacional de Cultivos)',
         grupo='Industria y servicios/Actividad agropecuaria', qml='INTA/MNC_inv24.qml', clases_exactas=True,
         fuente='INTA, Mapa Nacional de Cultivos, campaña 2024/25 (invierno 2024).'),
    dict(id='inta_textura_suelo_0_15', nombre='Textura del suelo de 0 a 15 cm', grupo='Geografía física/Edafología',
         qml='INTA/textura_suelos.qml', fuente='INTA.'),
    dict(id='inta_textura_suelo_15_30', nombre='Textura del suelo de 15 a 30 cm', grupo='Geografía física/Edafología',
         qml='INTA/textura_suelos.qml', fuente='INTA.'),
    dict(id='inta_textura_suelo_30_60', nombre='Textura del suelo de 30 a 60 cm', grupo='Geografía física/Edafología',
         qml='INTA/textura_suelos.qml', fuente='INTA.'),
    dict(id='inta_textura_suelo_60_100', nombre='Textura del suelo de 60 a 100 cm', grupo='Geografía física/Edafología',
         qml='INTA/textura_suelos.qml', fuente='INTA.'),
]

def _num(x):
    return int(x) if float(x).is_integer() else float(x)

def estilo_raster(ruta, etiquetas=None, clases_exactas=False):
    r = _ET.parse(ruta).getroot().find('.//rasterrenderer')
    if clases_exactas:
        # Pseudocolor de QGIS usado como tabla de clases (Mapa Nacional de Cultivos): cada valor con su color;
        # los valores transparentes (0, 255) y los que no figuran no se dibujan.
        clases = [{'valor': _num(i.get('value')), 'color': i.get('color').upper(),
                   'etiqueta': (etiquetas or {}).get(int(float(i.get('value'))), i.get('label'))}
                  for i in r.find('.//colorrampshader').findall('item') if i.get('alpha') != '0']
        return {'tipo': 'categorizado', 'clases': clases}
    if r.get('type') == 'paletted':
        clases = [{'valor': _num(e.get('value')), 'color': e.get('color').upper(),
                   'etiqueta': (etiquetas or {}).get(int(float(e.get('value'))), e.get('label'))}
                  for e in r.iter('paletteEntry') if e.get('alpha') != '0']
        return {'tipo': 'categorizado', 'clases': clases}
    items = r.find('.//colorrampshader').findall('item')
    fmt = lambda v: f"{round(float(v)):,}".replace(',', '.')
    paradas = [{'valor': round(float(i.get('value')), 3), 'color': i.get('color').upper()} for i in items]
    # Mapas de calor: concentración relativa, sin valores en la leyenda (decisión del usuario, 11/12)
    paradas[0]['etiqueta'] = 'Baja'
    paradas[-1]['etiqueta'] = 'Alta'
    return {'tipo': 'rampa', 'paradas': paradas, 'decimales': 0}

cfg_rasteres = []
for r in RASTERES:
    url = f"datos/{r['id']}.tif"
    assert os.path.exists(os.path.join(VISOR, url)), url
    assert r['grupo'] in GRUPOS
    c = {'id': r['id'], 'nombre_visible': r['nombre'], 'grupo': r['grupo'], 'tipo': 'raster', 'url': url,
         'visible_inicial': False, 'opacidad_inicial': 0.85, 'fuente': r['fuente'],
         'estilo': r.get('estilo') or estilo_raster(ruta_qml(r['qml']), r.get('etiquetas'), r.get('clases_exactas', False))}
    if r['id'] in ORDEN_PANEL: c['orden_panel'] = ORDEN_PANEL[r['id']]
    if r['id'].startswith('calor_'):
        c['consultable'] = False   # mapas de calor: sin dato al hacer clic (decisión del usuario, 11/12)
    cfg_rasteres.append(c)
    resumen.append(f"{r['id']:28s} ráster   {os.path.getsize(os.path.join(VISOR, url))/1e6:6.2f} MB  estilo={c['estilo']['tipo']}")

# Enlace a metadatos/metadatos_<ficha>_v1.0.pdf (solo si el PDF está en el visor; hoy no hay carpeta metadatos/)
sin_meta = []
for c in (cfg_capas + cfg_rasteres) if META_ARCHIVO else []:
    ficha = META_ID.get(c['id']) or META_ARCHIVO.get(c['url'].split('/')[-1].rsplit('.', 1)[0])
    ruta = f'metadatos/metadatos_{ficha}_v1.0.pdf' if ficha else None
    if ruta and os.path.exists(os.path.join(VISOR, ruta)): c['metadatos_url'] = ruta
    else: sin_meta.append(c['nombre_visible'])
if META_ARCHIVO: resumen.append(f'\nSin PDF de metadatos ({len(sin_meta)} entradas): ' + '; '.join(sin_meta))

# Orden de dibujo: polígonos abajo, líneas en el medio, puntos arriba
cfg_capas.sort(key=lambda c: c['_orden'])
for c in cfg_capas: c.pop('_orden')
# Rásteres primero (el panel los muestra en el orden de RASTERES; siempre quedan debajo de los vectores)
cfg_capas = list(reversed(cfg_rasteres)) + cfg_capas

ruta_cfg = os.path.join(VISOR, 'config-capas.json')
cfg = json.load(open(ruta_cfg, encoding='utf-8'))
nuevo = {
    '_LEEME': cfg.get('_LEEME'),
    'proyecto': {**cfg['proyecto'], 'titulo': 'Geovisualizador PRONORTE v1.8'},
    'mapas_base': cfg['mapas_base'],
    '_grupos': 'Carpetas del panel, en este orden. Una «/» arma subcarpetas. abierto: false = carpeta plegada al abrir el visor.',
    'grupos': [{'ruta': g, 'abierto': False} for g in GRUPOS],
    '_grupos_fuente': 'PRONORTE primero; después, clases y subclases del Catálogo de Objetos Geográficos de IDERA v2.2 (septiembre de 2025).',
    '_capas': ('Orden de dibujo: la ÚLTIMA capa de la lista queda ARRIBA en el mapa. Este archivo lo genera '
               'herramientas/construir_visor.py a partir del geopaquete y los QML; si lo editás a mano, '
               'guardá una copia antes de volver a generarlo.'),
    'capas': cfg_capas,
    '_ejemplos_de_estilo': cfg.get('_ejemplos_de_estilo'),
}
json.dump(nuevo, open(ruta_cfg, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('\n'.join(resumen))
tot = sum(v[2] for v in exportados.values())
print(f'\n{len(cfg_capas)} entradas de capa, {len(exportados)} archivos FGB, {tot/1e6:.1f} MB en total; mayor: '
      f'{max((v[2], k) for k, v in exportados.items())}')
