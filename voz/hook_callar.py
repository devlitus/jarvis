"""Hook UserPromptSubmit: calla la voz al enviar un mensaje. No imprime nada."""
import urllib.request

try:
    urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
        urllib.request.Request("http://127.0.0.1:8765/callar", b"{}", {"Content-Type": "application/json"}),
        timeout=2,
    ).close()
except OSError:
    pass  # el servidor no está en marcha: no hay nada que callar
