# Convierte la simbología de un .qml (QGIS 3.x) al formato «estilo» de config-capas.json
import xml.etree.ElementTree as ET, re

MM = 3.78  # píxeles por milímetro (pantalla de 96 ppp)
DASH = {'dash', 'dot', 'dash dot', 'dash dot dot'}


def rgba(s):
    if not s: return None, 1
    s = s.strip()
    if s.startswith('#'): return s.upper()[:7], 1
    p = [int(float(x)) for x in s.split(',')[:4]]
    a = p[3] / 255 if len(p) > 3 else 1
    return '#{:02X}{:02X}{:02X}'.format(*p[:3]), round(a, 3)


def opts(layer):
    d = {o.get('name'): o.get('value') for o in layer.findall('./Option/Option')}
    if not d: d = {p.get('k'): p.get('v') for p in layer.findall('prop')}
    return d


def ancho(v, defecto=0.26):
    try: return round(float(v if v not in (None, '') else defecto) * MM, 1)
    except ValueError: return round(defecto * MM, 1)


def simbolo(sym, geom='Polygon'):
    """Resume un <symbol> de QGIS en las claves que entiende el visor."""
    out = {}
    alfa_sym = float(sym.get('alpha') or 1)
    for lay in sym.findall('layer'):
        if lay.get('enabled') == '0': continue
        cls = lay.get('class'); o = opts(lay)
        if cls == 'SimpleFill':
            col, a = rgba(o.get('color'))
            if o.get('style') == 'no': out.setdefault('sin_relleno', True)
            elif 'color' not in out: out['color'] = col; out['opacidad_relleno'] = round(a * alfa_sym, 3)
            bc, ba = rgba(o.get('outline_color'))
            if o.get('outline_style') == 'no' or ba == 0: out.setdefault('ancho_borde', 0)
            elif 'color_borde' not in out:
                out['color_borde'] = bc; out['ancho_borde'] = max(ancho(o.get('outline_width')), 0.5)
                if o.get('outline_style') in DASH: out['discontinua'] = True
        elif cls == 'SimpleLine':
            col, a = rgba(o.get('line_color'))
            if o.get('line_style') == 'no' or a == 0: continue
            w = max(ancho(o.get('line_width')), 0.5)
            disc = o.get('line_style') in DASH or o.get('use_custom_dash') == '1'
            if geom == 'Polygon':
                # En polígonos, una capa de línea es el contorno
                if out.get('ancho_borde', None) in (None, 0):
                    out['color_borde'] = col; out['ancho_borde'] = w
                    if disc: out['discontinua'] = True
            elif 'color' not in out:
                out['color'] = col; out['ancho_borde'] = w; out['opacidad'] = round(a * alfa_sym, 3)
                if disc: out['discontinua'] = True
        elif cls in ('SimpleMarker', 'FontMarker', 'SvgMarker', 'EllipseMarker'):
            if geom == 'Line': continue      # marcadores sobre líneas (p. ej. durmientes): se omiten
            if 'color' in out: continue
            col, a = rgba(o.get('color'))
            out['color'] = col; out['opacidad_relleno'] = round(a * alfa_sym, 3)
            bc, ba = rgba(o.get('outline_color'))
            if o.get('outline_style') == 'no' or ba == 0: out['ancho_borde'] = 0
            else: out['color_borde'] = bc; out['ancho_borde'] = max(ancho(o.get('outline_width'), 0), 0.8)
            out['tamano'] = max(ancho(o.get('size'), 2), 4)
            forma = o.get('name', 'circle') if cls == 'SimpleMarker' else 'circle'
            out['forma'] = forma
            if cls == 'SvgMarker': out['_svg'] = o.get('name')
        elif cls in ('LinePatternFill', 'PointPatternFill'):
            sub = lay.find('symbol')
            col = None
            if sub is not None:
                for sl in sub.findall('layer'):
                    so = opts(sl); col = rgba(so.get('line_color') or so.get('color'))[0]
                    if col: break
            col = col or rgba(o.get('color'))[0] or '#555555'
            out.setdefault('color', col); out['trama'] = 'puntos' if cls == 'PointPatternFill' else 'lineas'
            try: out['trama_angulo'] = float(o.get('lineangle', 45))
            except ValueError: out['trama_angulo'] = 45
            out.setdefault('opacidad_relleno', 1)
        elif cls in ('GradientFill', 'ShapeburstFill'):
            col, a = rgba(o.get('color') or o.get('color1'))
            out.setdefault('color', col); out.setdefault('opacidad_relleno', round(a * alfa_sym, 3))
        elif cls in ('MarkerLine', 'HashedLine', 'ArrowLine'):
            if geom == 'Line' and 'color' not in out:
                sub = lay.find('symbol')
                if sub is not None:
                    s2 = simbolo(sub, 'Point')
                    if s2.get('color'): out['color'] = s2['color']; out['ancho_borde'] = 1
    if geom == 'Polygon' and 'color' not in out and not out.get('sin_relleno'):
        out['sin_relleno'] = True
    return out


def estilo_desde_qml(ruta, geom='Polygon'):
    t = ET.parse(ruta).getroot()
    r = t.find('renderer-v2')
    syms = {s.get('name'): simbolo(s, geom) for s in r.findall('./symbols/symbol')} if r is not None else {}
    tipo = r.get('type') if r is not None else None
    res = {'_qml_tipo': tipo}
    if tipo == 'singleSymbol':
        res.update(tipo='unico', simbolo=syms.get('0', {}))
    elif tipo == 'categorizedSymbol':
        cats = [{'valor': c.get('value'), 'etiqueta': c.get('label'), 'simbolo': syms.get(c.get('symbol'), {}),
                 'visible': c.get('render') != 'false'} for c in r.findall('./categories/category')]
        res.update(tipo='categorizado', campo=r.get('attr'), categorias=cats)
    elif tipo == 'graduatedSymbol':
        rangos = [{'min': float(x.get('lower')), 'max': float(x.get('upper')), 'etiqueta': x.get('label'),
                   'simbolo': syms.get(x.get('symbol'), {}), 'visible': x.get('render') != 'false'}
                  for x in r.findall('./ranges/range')]
        res.update(tipo='graduado', campo=r.get('attr'), rangos=rangos)
    elif tipo == 'RuleRenderer':
        reglas = []
        def recorrer(nodo):
            for rule in nodo.findall('rule'):
                if rule.get('active') == '0': continue
                if rule.get('symbol') is not None:
                    reglas.append({'filtro': rule.get('filter'), 'etiqueta': rule.get('label') or rule.get('filter'),
                                   'simbolo': syms.get(rule.get('symbol'), {})})
                recorrer(rule)
        recorrer(r.find('rules'))
        res.update(tipo='reglas', reglas=reglas)
    return res


def filtro_a_python(expr):
    """Traduce un filtro sencillo de QGIS a una función Python f(props) -> bool."""
    if expr is None: return lambda p: True
    s = expr.strip()
    if s.upper() == 'ELSE': return None
    s = re.sub(r'"([^"]+)"', lambda m: f'p.get({m.group(1)!r})', s)
    s = re.sub(r'\bIS\s+NOT\s+NULL\b', ' is not None', s, flags=re.I)
    s = re.sub(r'\bIS\s+NULL\b', ' is None', s, flags=re.I)
    s = re.sub(r'<>', '!=', s)
    s = re.sub(r'(?<![<>!=])=(?!=)', '==', s)
    s = re.sub(r'\bAND\b', ' and ', s, flags=re.I); s = re.sub(r'\bOR\b', ' or ', s, flags=re.I)
    s = re.sub(r'\bNOT\b', ' not ', s, flags=re.I)
    code = compile(s, '<filtro>', 'eval')
    def f(p):
        try: return bool(eval(code, {}, {'p': p}))
        except (TypeError, ZeroDivisionError): return False
    return f
