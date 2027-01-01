"""Hook UserPromptSubmit: calla la voz de esta sesión y deja en marcha el servidor. No imprime nada."""
import json
import sys
import urllib.error
import urllib.request

from hook_stop import DATOS, ajeno, arrancar

if ajeno():
    sys.exit(0)

try:
    sesion = json.loads(sys.stdin.buffer.read().decode("utf-8")).get("session_id") or ""
except (ValueError, AttributeError):
    sesion = ""  # sin sesión, el servidor calla todas

try:
    urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
        urllib.request.Request("http://127.0.0.1:8765/callar", json.dumps({"sesion": sesion}).encode(),
                               {"Content-Type": "application/json"}),
        timeout=2,
    ).close()
except urllib.error.HTTPError:
    pass
except OSError:
    # El servidor no está en marcha: se carga mientras Claude prepara la respuesta.
    if not (DATOS / "SILENCIO").exists():
        arrancar()
