"""
SERVIDOR LOCAL para probar el geovisualizador en tu computadora.

Por qué hace falta: los navegadores no permiten leer config-capas.json ni los
datos si abrís index.html con doble clic. Además, los rásteres COG se leen de a
pedazos (pedidos «Range»), y el servidor simple de Python no los acepta.

Cómo usarlo (Windows):
  1. Abrí la carpeta del geovisualizador en el Explorador de archivos.
  2. Escribí  cmd  en la barra de dirección y apretá Enter.
  3. Escribí:   python herramientas\\servidor_local.py
     (si no tenés Python, usá la consola «OSGeo4W Shell» que viene con QGIS)
  4. Abrí en el navegador:  http://localhost:8000
  Para detenerlo: Ctrl + C en la ventana negra.
"""
import http.server, os, re, sys

PUERTO = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # carpeta del visor


class Manejador(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=RAIZ, **k)

    def end_headers(self):
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_head(self):
        rango = self.headers.get("Range")
        ruta = self.translate_path(self.path)
        if not rango or not os.path.isfile(ruta):
            return super().send_head()
        m = re.match(r"bytes=(\d*)-(\d*)", rango)
        tam = os.path.getsize(ruta)
        if m.group(1):
            ini = int(m.group(1))
            fin = int(m.group(2)) if m.group(2) else tam - 1
        else:
            ini, fin = tam - int(m.group(2)), tam - 1
        fin = min(fin, tam - 1)
        with open(ruta, "rb") as f:
            f.seek(ini)
            datos = f.read(fin - ini + 1)
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(ruta))
        self.send_header("Content-Range", f"bytes {ini}-{fin}/{tam}")
        self.send_header("Content-Length", str(len(datos)))
        self.end_headers()
        self.wfile.write(datos)
        return None

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    print(f"Geovisualizador PRONORTE en  http://localhost:{PUERTO}   (Ctrl + C para salir)")
    http.server.ThreadingHTTPServer(("127.0.0.1", PUERTO), Manejador).serve_forever()
