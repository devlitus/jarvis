"""Hook Stop: envía la respuesta al servidor de voz local. Nunca bloquea a Claude.

El archivo MODO elige qué se lee: «resumen», «completo» o «auto» (por defecto),
que lee enteras las respuestas cortas y resume las largas.
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from datos import DATOS

RAIZ = Path(__file__).resolve().parent
URL = f"http://127.0.0.1:{os.environ.get('JARVIS_PUERTO_VOZ', '8765')}"
PYTHON = os.environ.get("JARVIS_PYTHON_VOZ")  # lo define la aplicación instalada, que guarda el entorno fuera del programa
MAX_COMPLETO = 400  # caracteres; en «auto», lo que pase de aquí se resume
abrir = urllib.request.build_opener(urllib.request.ProxyHandler({})).open


def ajeno() -> bool:
    """La interfaz de Jarvis trae sus propios hooks: si se lanza desde ella, los del proyecto no hacen nada."""
    return "JARVIS_INTERFAZ" in os.environ and "--interfaz" not in sys.argv


def limpiar(texto: str) -> str:
    texto = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", texto)
    texto = re.sub(r"https?://\S+", "", texto)
    return re.sub(r"[*_`#]+", "", texto)


def completo(mensaje: str) -> str:
    """Toda la respuesta salvo código, tablas, separadores y la línea 🔊."""
    texto = re.sub(r"```.*?(```|\Z)", "", mensaje, flags=re.S)
    lineas = []
    for linea in texto.splitlines():
        if not linea.strip() or "🔊" in linea or re.match(r"\s*(\||---)", linea):
            continue
        linea = limpiar(re.sub(r"^\s*(>|[-*+]|\d+\.)\s+", "", linea)).strip()
        if linea:
            lineas.append(linea if linea[-1] in ".!?:;…" else linea + ".")
    return "\n".join(lineas)


def resumen(mensaje: str) -> str:
    """Usa la línea «🔊 …»; si falta, las primeras frases sin código ni tablas."""
    sin_codigo = re.sub(r"```.*?(```|\Z)", "", mensaje, flags=re.S)
    marcadas = re.findall(r"^\W*🔊\s*(.+)$", sin_codigo, flags=re.M)
    texto = marcadas[-1] if marcadas else " ".join(
        l for l in sin_codigo.splitlines() if l.strip() and not re.match(r"\s*([|#>]|---)", l)
    )
    texto = limpiar(texto)
    texto = re.sub(r"\s+", " ", texto).strip()
    if not marcadas:
        texto = " ".join(re.split(r"(?<=[.!?])\s+", texto)[:2])
    if len(texto) > 300:
        texto = texto[:300].rsplit(" ", 1)[0] + "."
    return texto


def enviar(texto: str, modo: str, sesion: str) -> None:
    # El servidor lee hasta 6000 caracteres y rechaza las peticiones demasiado grandes.
    datos = json.dumps({"texto": texto[:6000], "modo": modo, "sesion": sesion}).encode()
    abrir(urllib.request.Request(
        f"{URL}/hablar", datos, {"Content-Type": "application/json"}), timeout=3).close()


def arrancar() -> None:
    (DATOS / "logs").mkdir(parents=True, exist_ok=True)
    with open(DATOS / "logs" / "servidor.log", "w", encoding="utf-8") as log:
        subprocess.Popen(
            [PYTHON, "-B", str(RAIZ / "servidor.py")] if PYTHON
            else [str(RAIZ / "rapido/.venv/Scripts/python.exe"), str(RAIZ / "servidor.py")],
            cwd=DATOS, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
            creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP,
        )


def main() -> None:
    if ajeno() or (DATOS / "SILENCIO").exists():
        return
    entrada = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    archivo = DATOS / "MODO"
    elegido = archivo.read_text(encoding="utf-8").strip().lower() if archivo.exists() else "auto"
    mensaje = entrada.get("last_assistant_message") or ""
    if mensaje.lstrip().startswith("<relevo>"):
        return  # resumen interno para la sesión siguiente (interfaz/servidor.ts)
    modo, texto = "completo", completo(mensaje)
    if elegido == "resumen" or not texto or (elegido != "completo" and len(texto) > MAX_COMPLETO):
        modo, texto = "resumen", resumen(mensaje)
    if not texto:
        return
    sesion = entrada.get("session_id") or ""
    try:
        return enviar(texto, modo, sesion)
    except urllib.error.HTTPError:
        return
    except OSError:
        arrancar()
    for _ in range(20):
        time.sleep(0.5)
        try:
            return enviar(texto, modo, sesion)
        except OSError:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"voz: {e!r}", file=sys.stderr)
    sys.exit(0)
