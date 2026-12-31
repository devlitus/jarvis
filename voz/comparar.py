"""Mide resumen y respuesta completa sin reproducir. Uso: comparar.py [lote ...]"""
import json
import sys
import time

from hook_stop import URL, RAIZ, abrir, arrancar, completo, resumen, urllib

sys.stdout.reconfigure(encoding="utf-8")
MENSAJE = (RAIZ / "ejemplo.md").read_text(encoding="utf-8")


def estado():
    return json.load(abrir(f"{URL}/estado", timeout=5))


def medir(texto, modo, lote):
    datos = json.dumps({"texto": texto, "modo": modo, "lote": lote, "reproducir": False}).encode()
    abrir(urllib.request.Request(f"{URL}/hablar", datos, {"Content-Type": "application/json"}), timeout=5).close()
    while (e := estado())["pendientes"]:
        time.sleep(0.3)
    print(json.dumps(e["ultima"], ensure_ascii=False), flush=True)


try:
    estado()
except OSError:
    arrancar()
    time.sleep(3)
while not estado()["listo"]:
    time.sleep(0.5)
medir(resumen(MENSAJE), "resumen", 1)
medir(resumen(MENSAJE), "resumen", 6)
for lote in map(int, sys.argv[1:] or ["6"]):
    medir(completo(MENSAJE), "completo", lote)
