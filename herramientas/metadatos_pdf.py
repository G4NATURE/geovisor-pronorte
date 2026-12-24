# Relación capa del visor (archivo .fgb / id) -> PDF de metadatos (procesado/metadatos_<x>_v1.0.pdf)
# La clave es el archivo de datos (sin extensión): todas las vistas de un mismo archivo comparten el PDF,
# salvo Tipos de suelo, que tiene una ficha por vista.
POR_ARCHIVO = {
    'actores_forestoindustrial': 'potenciales_actores_saf_sector_forestal_y_forestoindustrial',
    'actores_otros': 'potenciales_actores_saf_otros',
    'ph40_canales': 'plan_hidrico_ruta_40_canales', 'ph40_obras': 'plan_hidrico_ruta_40_obras',
    'tabaco_areas_riego': 'consorcios_tabacaleros_areas_de_riego', 'tabaco_canales_riego': 'consorcios_tabacaleros_canales_de_riego',
    'tabaco_tomas_agua': 'consorcios_tabacaleros_tomas_de_agua',
    'hc_concesiones': 'upstream_concesiones_de_explotacion_de_hidrocarburos', 'hc_pozos': 'upstream_pozos_de_petroleo_y_gas',
    'hc_venteos': 'upstream_venteos_de_gases', 'hc_instalaciones': 'upstream_instalaciones_hidrocarburiferas',
    'hc_ductos_upstream': 'upstream_ductos', 'hc_ductos_midstream': 'midstream_y_downstream_ductos',
    'depositos_minerales': 'depositos_minerales_industriales', 'fajas_litogeneticas': 'fajas_litogeneticas',
    'hc_plantas': 'plantas_de_hidrocarburos', 'biomasa_plantas': 'plantas_refinerias_y_biodigestoras_de_biomasa',
    'electricidad_cammesa': 'lineas_de_distribucion_de_electricidad_cammesa', 'electricidad_edesa': 'lineas_de_distribucion_de_electricidad_edesa',
    'biomasa_wisdom': 'balance_de_biomasa_wisdom_2016', 'inai_comunidades': 'comunidades_indigenas_inai_2021',
    'red_ferroviaria': 'red_ferroviaria', 'estaciones_ferrocarril': 'estaciones_de_ferrocarril',
    'red_vial_nacional': 'red_vial_nacional', 'red_vial_provincial': 'red_vial_provincial',
    'vialidad_regiones': 'direccion_de_vialidad_de_salta_regiones', 'transporte_aereo': 'transporte_aereo',
    'areas_protegidas': 'areas_naturales_protegidas', 'areas_mab': 'reservas_de_biosfera_mab', 'areas_aicas': 'areas_aicas',
    'areas_cites': 'areas_cites', 'otbn_2025': 'otbn_gobierno_provincial_2024', 'otbn_2009': 'otbn_sinia_2009',
    'departamentos': 'departamentos_de_salta', 'municipios': 'municipios_de_salta',
    'parcelario_rural': 'parcelario_rural', 'salta_forestal_parcelas': 'salta_forestal_parcelas_de_influencia',
    'parcelario_minero': 'parcelario_minero', 'localidades': 'localidades',
    'poblaciones_hogares': 'indicadores_de_hogares', 'poblaciones_laborales': 'indicadores_laborales',
}
POR_ID = {  # Tipos de suelo: una ficha por vista
    'suelos_orden': 'tipos_de_suelo', 'suelos_drenaje': 'drenaje_del_suelo', 'suelos_productividad': 'indice_de_productividad',
    'suelos_profundidad': 'profundidad_del_suelo', 'suelos_erosion': 'riesgo_de_erosion',
}

# NUEVAS_2026_12_23: fichas de las capas SAF, G3, G8, pérdida de vegetación y lenguas (una ficha por capa)
POR_ID.update({
    'area_potencial_neta': 'area_potencial_neta', 'aptitud_maiz_2425': 'maiz_2024_25_apto_y_no_apto_saf',
    'aptitud_cana_2425': 'cana_de_azucar_2024_25_apta_y_no_apta_saf',
    'aptitud_barbecho_inv24': 'barbecho_de_invierno_2024_en_el_area_potencial_neta',
    'aptitud_residuos_forestales': 'residuos_forestales_con_gestion_sostenible_aptitud_saf',
    'saf_idoneidad_maiz': 'idoneidad_de_parcelas_para_maiz', 'saf_idoneidad_cana': 'idoneidad_de_parcelas_para_cana_de_azucar',
    'calor_maiz_2425': 'concentracion_relativa_de_maiz_2024_25', 'calor_cana_2425': 'concentracion_relativa_de_cana_de_azucar_2024_25',
    'calor_barbecho_2425': 'concentracion_relativa_de_barbecho_2024_25', 'calor_rabd_2425': 'concentracion_relativa_de_rabd_2024_25',
    'calor_rabe_2425': 'concentracion_relativa_de_rabe_2024_25', 'calor_raleg_2425': 'concentracion_relativa_de_raleg_2024_25',
    'perdida_veg_1990_2007': 'perdida_de_vegetacion_1990_2007', 'perdida_veg_2008_2025': 'perdida_de_vegetacion_2008_2025',
    'lenguas_indigenas': 'lenguas_indigenas_por_region',
    'g8_maiz_conv': 'litros_de_saf_de_maiz_por_municipio_escenario_convencional',
    'g8_maiz_pes': 'litros_de_saf_de_maiz_por_municipio_escenario_pesimista',
    'g8_maiz_opt': 'litros_de_saf_de_maiz_por_municipio_escenario_optimista',
    'g8_cana_conv': 'litros_de_saf_de_cana_de_azucar_por_municipio_escenario_convencional',
    'g8_cana_pes': 'litros_de_saf_de_cana_de_azucar_por_municipio_escenario_pesimista',
    'g8_cana_opt': 'litros_de_saf_de_cana_de_azucar_por_municipio_escenario_optimista',
})

# NUEVAS_INTA (23/12): Mapa Nacional de Cultivos y textura del suelo
POR_ID.update({
    'inta_cultivos_verano_2425': 'cultivos_de_verano_2024_25_mapa_nacional_de_cultivos',
    'inta_cultivos_invierno_2024': 'cultivos_de_invierno_2024_mapa_nacional_de_cultivos',
    'inta_textura_suelo_0_15': 'textura_del_suelo_de_0_a_15_cm', 'inta_textura_suelo_15_30': 'textura_del_suelo_de_15_a_30_cm',
    'inta_textura_suelo_30_60': 'textura_del_suelo_de_30_a_60_cm', 'inta_textura_suelo_60_100': 'textura_del_suelo_de_60_a_100_cm',
})

POR_ID.update({'pozos_agua': 'pozos_de_agua'})
