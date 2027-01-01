"""Hook UserPromptSubmit: calla la voz de esta sesión y deja en marcha el servidor. No imprime nada."""
import json
import sys
import urllib.error
import urllib.request

from hook_stop import DATOS, URL, ajeno, arrancar

if ajeno():
    sys.exit(0)

try:
    entrada = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sesion = entrada.get("session_id") or ""
    interna = str(entrada.get("prompt") or "").startswith("<peticion-relevo>")
except (ValueError, AttributeError):
    sesion, interna = "", False  # sin sesión, el servidor calla todas

if interna:
    sys.exit(0)  # la pide interfaz/servidor.ts, no el usuario: la respuesta anterior se sigue leyendo

try:
    urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
        urllib.request.Request(f"{URL}/callar", json.dumps({"sesion": sesion}).encode(),
                               {"Content-Type": "application/json"}),
        timeout=2,
    ).close()
except urllib.error.HTTPError:
    pass
except OSError:
    # El servidor no está en marcha: se carga mientras Claude prepara la respuesta.
    if not (DATOS / "SILENCIO").exists():
        arrancar()
