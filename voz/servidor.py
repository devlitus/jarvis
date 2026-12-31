"""Servidor TTS local. Mantiene Qwen3-TTS cargado y reproduce lo que recibe.

GET  /estado  -> estado y métricas de la última frase
POST /hablar  -> {"texto": "...", "modo": "resumen"}; responde al instante y habla en segundo plano
                 opcionales: "lote" (fragmentos simultáneos) y "reproducir" (false solo mide)
POST /callar  -> detiene el audio y descarta lo pendiente
POST /salir   -> cierra el servidor y libera la memoria
"""
import json
import os
import queue
import re
import sys
import threading
import time
import winsound
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

RAIZ = Path(__file__).resolve().parent
PUERTO = 8765
INACTIVIDAD_S = 15 * 60  # se cierra solo para no retener VRAM
VRAM_MINIMA_GB = 3.5     # con menos memoria libre se usa la CPU
MAX_CARACTERES = 6000
MAX_FRAGMENTO = 110      # el texto se parte en fragmentos de este tamaño
PRIMER_FRAGMENTO = 60    # los primeros son más cortos para empezar a hablar antes
PRIMER_LOTE = 3
LOTE = 9                 # fragmentos que se generan a la vez en la GPU
REF_AUDIO = str(RAIZ / "ref" / "referencia.mp3")
REF_TEXTO = "Hola, soy Jarvis. Todos los sistemas están en línea. ¿En qué puedo ayudarte hoy?"

estado = {"listo": False, "dispositivo": None, "carga_s": None, "ultima": None, "error": None}
cola: "queue.Queue[dict]" = queue.Queue(maxsize=5)
altavoz: "queue.Queue[tuple[int, str, float]]" = queue.Queue()
callado = threading.Event()
turno = 0  # aumenta con cada /callar; lo de turnos anteriores se descarta
ultimo_uso = time.monotonic()


def registrar(**datos):
    datos["hora"] = time.strftime("%Y-%m-%d %H:%M:%S")
    with open(RAIZ / "logs" / "metricas.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(datos, ensure_ascii=False) + "\n")


def fragmentar(texto):
    """Parte el texto en frases: une las muy cortas y divide las largas."""
    partes = []
    for frase in re.split(r"(?<=[.!?…;])\s+|\n+", texto):
        while len(frase) > (limite := PRIMER_FRAGMENTO if len(partes) < PRIMER_LOTE else MAX_FRAGMENTO):
            corte = frase.rfind(", ", limite // 3, limite) + 1 or frase.rfind(" ", 0, limite)
            corte = corte if corte > 0 else limite
            partes.append(frase[:corte].strip())
            frase = frase[corte:].strip()
        if partes and len(partes[-1]) + len(frase) < PRIMER_FRAGMENTO:
            partes[-1] += " " + frase
        elif frase.strip():
            partes.append(frase.strip())
    return [p for p in partes if re.search(r"\w", p)]


def reproducir():
    global ultimo_uso
    while True:
        de_turno, archivo, duracion = altavoz.get()
        try:
            callado.clear()
            if de_turno == turno and not (RAIZ / "SILENCIO").exists():
                # Asíncrono: así /callar puede cortarlo a mitad de frase.
                winsound.PlaySound(archivo, winsound.SND_FILENAME | winsound.SND_ASYNC)
                if callado.wait(duracion + 0.05):
                    winsound.PlaySound(None, 0)
        except Exception as e:
            registrar(evento="error_audio", error=repr(e))
        finally:
            ultimo_uso = time.monotonic()
            Path(archivo).unlink(missing_ok=True)
            altavoz.task_done()


def trabajar():
    global ultimo_uso
    try:
        import numpy as np
        import soundfile as sf
        import torch
        from qwen_tts import Qwen3TTSModel

        inicio = time.perf_counter()
        elegido = os.environ.get("JARVIS_DISPOSITIVO")
        if not elegido:
            libre = torch.cuda.mem_get_info()[0] / 1e9 if torch.cuda.is_available() else 0
            elegido = "cuda:0" if libre >= VRAM_MINIMA_GB else "cpu"
        gpu = elegido.startswith("cuda")
        modelo = Qwen3TTSModel.from_pretrained(
            str(RAIZ / "modelo"),
            device_map=elegido,
            dtype=torch.bfloat16 if gpu else torch.float32,
            attn_implementation="sdpa",
        )
        voz = modelo.create_voice_clone_prompt(ref_audio=REF_AUDIO, ref_text=REF_TEXTO)
        # La primera frase es mucho más lenta: se gasta aquí, sin reproducirla.
        modelo.generate_voice_clone(
            text="Sistemas listos.", language="Spanish", voice_clone_prompt=voz, max_new_tokens=60
        )
        estado.update(listo=True, dispositivo=elegido, carga_s=round(time.perf_counter() - inicio, 1))
        registrar(evento="carga", **{k: estado[k] for k in ("dispositivo", "carga_s")})
    except Exception as e:
        estado["error"] = repr(e)
        registrar(evento="error_carga", error=repr(e))
        os._exit(1)

    numero = 0
    while True:
        pedido = cola.get()
        try:
            t = time.monotonic()
            fragmentos = fragmentar(pedido["texto"])
            lote = pedido["lote"]
            primero = None
            pausas = audio_s = fin_audio = 0.0
            ondas_todas = []
            i = 0
            while i < len(fragmentos) and pedido["turno"] == turno:
                grupo = fragmentos[i:i + (min(PRIMER_LOTE, lote) if i == 0 else lote)]
                i += len(grupo)
                ondas, sr = modelo.generate_voice_clone(
                    text=grupo, language=["Spanish"] * len(grupo),
                    voice_clone_prompt=voz * len(grupo), max_new_tokens=400,
                )
                ahora = time.monotonic() - t
                duracion = sum(len(o) for o in ondas) / sr
                if primero is None:
                    primero = ahora
                else:
                    pausas += max(0.0, ahora - fin_audio)
                fin_audio = max(ahora, fin_audio) + duracion
                audio_s += duracion
                ondas_todas.extend(ondas)
                if pedido["reproducir"]:
                    for onda in ondas:
                        numero += 1
                        archivo = str(RAIZ / "logs" / f"sonido_{numero}.wav")
                        sf.write(archivo, onda, sr, subtype="PCM_16")
                        altavoz.put((pedido["turno"], archivo, len(onda) / sr))
            generar = time.monotonic() - t
            if ondas_todas:
                sf.write(RAIZ / "logs" / f"ultima_{pedido['modo']}.wav",
                         np.concatenate(ondas_todas), sr, subtype="PCM_16")
            estado["ultima"] = {
                "modo": pedido["modo"],
                "lote": lote,
                "caracteres": len(pedido["texto"]),
                "fragmentos": len(fragmentos),
                "cancelado": pedido["turno"] != turno,
                "cola_s": round(t - pedido["recibido"], 2),
                "primer_audio_s": round(primero or 0, 2),
                "generar_s": round(generar, 2),
                "audio_s": round(audio_s, 2),
                "pausas_s": round(pausas, 2),
                "vram_pico_gb": round(torch.cuda.max_memory_reserved() / 1e9, 2) if gpu else 0,
            }
            registrar(evento="frase", dispositivo=elegido, **estado["ultima"])
        except Exception as e:
            estado["error"] = repr(e)
            registrar(evento="error_frase", error=repr(e))
        finally:
            ultimo_uso = time.monotonic()
            cola.task_done()


def vigilar():
    while True:
        time.sleep(20)
        if cola.unfinished_tasks + altavoz.unfinished_tasks == 0 and time.monotonic() - ultimo_uso > INACTIVIDAD_S:
            os._exit(0)


class Manejador(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def responder(self, codigo, datos):
        cuerpo = json.dumps(datos, ensure_ascii=False).encode()
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def permitido(self):
        # Impide que una página web abierta en el navegador use el servidor.
        ok = self.headers.get("Host") == f"127.0.0.1:{PUERTO}" and not self.headers.get("Origin")
        if not ok:
            self.responder(403, {"error": "origen no permitido"})
        return ok

    def do_GET(self):
        if self.permitido():
            self.responder(200, {**estado, "pendientes": cola.unfinished_tasks, "sonando": altavoz.unfinished_tasks})

    def do_POST(self):
        global ultimo_uso, turno
        if not self.permitido():
            return
        if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
            return self.responder(415, {"error": "se espera application/json"})
        if self.path == "/salir":
            self.responder(200, {"ok": True})
            threading.Timer(0.2, os._exit, (0,)).start()
            return
        if self.path == "/callar":
            turno += 1
            callado.set()
            return self.responder(200, {"ok": True})
        if self.path != "/hablar":
            return self.responder(404, {"error": "ruta desconocida"})
        try:
            n = min(int(self.headers.get("Content-Length", 0)), 20000)
            datos = json.loads(self.rfile.read(n))
            texto = str(datos["texto"]).strip()[:MAX_CARACTERES]
            lote = max(1, min(int(datos.get("lote", LOTE)), 12))
            modo = "completo" if datos.get("modo") == "completo" else "resumen"
        except (ValueError, KeyError, TypeError):
            return self.responder(400, {"error": "JSON no válido"})
        if not texto:
            return self.responder(400, {"error": "texto vacío"})
        ultimo_uso = time.monotonic()
        try:
            cola.put_nowait({
                "texto": texto, "modo": modo, "lote": lote,
                "reproducir": datos.get("reproducir", True) is not False,
                "recibido": time.monotonic(),
                "turno": turno,
            })
        except queue.Full:
            return self.responder(429, {"error": "cola llena"})
        self.responder(202, {"ok": True})


class Servidor(ThreadingHTTPServer):
    allow_reuse_address = False  # en Windows evitaría detectar un duplicado
    daemon_threads = True


if __name__ == "__main__":
    (RAIZ / "logs").mkdir(exist_ok=True)
    # Prioridad algo superior a la normal: generar voz depende de un solo núcleo.
    import ctypes
    k32 = ctypes.WinDLL("kernel32")
    k32.GetCurrentProcess.restype = ctypes.c_void_p
    k32.SetPriorityClass(ctypes.c_void_p(k32.GetCurrentProcess()), 0x00008000)
    try:
        servidor = Servidor(("127.0.0.1", PUERTO), Manejador)
    except OSError:
        sys.exit("Ya hay un servidor en marcha.")
    for viejo in (RAIZ / "logs").glob("sonido_*.wav"):
        viejo.unlink(missing_ok=True)
    threading.Thread(target=trabajar, daemon=True).start()
    threading.Thread(target=reproducir, daemon=True).start()
    threading.Thread(target=vigilar, daemon=True).start()
    servidor.serve_forever()
