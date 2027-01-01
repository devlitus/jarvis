"""Servidor TTS local. Mantiene Qwen3-TTS cargado y reproduce lo que recibe mientras lo genera.

Usa el motor acelerado y se ejecuta con rapido/.venv. La versión anterior está en el primer commit.

GET  /estado  -> estado y métricas de la última frase
GET  /sonido  -> eventos SSE con lo que suena en cada momento, para animar la interfaz
POST /hablar  -> {"texto": "...", "modo": "resumen"}; responde al instante y habla en segundo plano
                 opcional: "reproducir" (false solo mide) y "sesion" (quién habla)
POST /callar  -> detiene el audio y descarta lo pendiente; con {"sesion": "..."}, solo lo de esa sesión
POST /salir   -> cierra el servidor y libera la memoria
"""
import json
import os
import queue
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from datos import DATOS

RAIZ = Path(__file__).resolve().parent
sys.path.insert(0, str(RAIZ / "rapido"))
PUERTO = int(os.environ.get("JARVIS_PUERTO_VOZ", 8765))
MODELO = Path(os.environ.get("JARVIS_MODELO_VOZ") or RAIZ / "modelo")  # la aplicación instalada lo guarda fuera del programa
INACTIVIDAD_S = 15 * 60  # se cierra solo para no retener VRAM
VRAM_MINIMA_GB = 4.5     # con menos memoria libre se usa la CPU
MAX_CARACTERES = 6000
MAX_BLOQUE = 450         # el motor admite unos 2 minutos de audio seguidos
MAX_FRAGMENTO = 110      # en la CPU se generan frases sueltas
HZ = 24000
REF_AUDIO = str(RAIZ / "ref" / "referencia.mp3")
REF_TEXTO = "Hola, soy Jarvis. Todos los sistemas están en línea. ¿En qué puedo ayudarte hoy?"

estado = {"listo": False, "dispositivo": None, "carga_s": None, "ultima": None, "error": None}
cola: "queue.Queue[dict]" = queue.Queue(maxsize=5)
altavoz: "queue.Queue[tuple]" = queue.Queue()  # (sesion, turno, onda, recibido, texto); onda None = fin
oyentes = set()  # una cola por cada conexión a /sonido
turnos = {}  # por sesión; aumenta con cada /callar y lo de turnos anteriores se descarta
turno_general = 0  # igual, pero para todas las sesiones a la vez
ultimo_uso = time.monotonic()


def turno_de(sesion):
    return turno_general, turnos.get(sesion, 0)


def registrar(**datos):
    datos["hora"] = time.strftime("%Y-%m-%d %H:%M:%S")
    with open(DATOS / "logs" / "metricas.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(datos, ensure_ascii=False) + "\n")


def avisar(**datos):
    """Informa a la interfaz sin retrasar nunca el audio: si no da abasto, pierde eventos."""
    for oyente in list(oyentes):
        try:
            oyente.put_nowait(datos)
        except queue.Full:
            pass


def fragmentar(texto, maximo):
    """Agrupa las frases en bloques de hasta «maximo» caracteres y divide las que no caben."""
    partes = []
    for frase in re.split(r"(?<=[.!?…;])\s+|\n+", texto):
        while len(frase) > maximo:
            corte = frase.rfind(", ", maximo // 3, maximo) + 1 or frase.rfind(" ", 0, maximo)
            corte = corte if corte > 0 else maximo
            partes.append(frase[:corte].strip())
            frase = frase[corte:].strip()
        if partes and len(partes[-1]) + len(frase) < maximo:
            partes[-1] += " " + frase
        else:
            partes.append(frase.strip())
    return [p for p in partes if re.search(r"\w", p)]


def pronunciar(texto):
    """Escribe como suenan las palabras de pronunciacion.json. Se lee cada vez: los cambios valen sin reiniciar."""
    try:
        formas = json.loads((RAIZ / "pronunciacion.json").read_text(encoding="utf-8"))
        formas = {k.lower(): v for k, v in formas.items() if k and isinstance(v, str)}
    except (OSError, ValueError, AttributeError) as e:
        registrar(evento="error_pronunciacion", error=repr(e))
        return texto
    if not formas:
        return texto
    palabras = "|".join(re.escape(p) for p in sorted(formas, key=len, reverse=True))
    return re.sub(rf"(?<!\w)(?:{palabras})(?!\w)", lambda m: formas[m[0].lower()], texto, flags=re.I)


def abrir_salida():
    import sounddevice as sd

    # Reiniciar PortAudio actualiza la lista de dispositivos.
    sd._terminate()
    sd._initialize()
    # El primer dispositivo de salida de MME es el asignador de Windows, que usa la salida elegida.
    mme = next(a for a in sd.query_hostapis() if a["name"] == "MME")
    asignador = next(d for d in mme["devices"] if sd.query_devices(d)["max_output_channels"] > 0)
    salida = sd.OutputStream(device=asignador, samplerate=HZ, channels=1, dtype="float32")
    salida.start()
    return salida


def reproducir():
    """Escribe el audio en la tarjeta de sonido según llega; /callar lo corta al momento.

    La salida solo está abierta mientras habla.
    """
    global ultimo_uso
    salida = None
    nueva = True  # la próxima onda empieza una frase
    sonado = 0.0  # segundos de la frase ya enviados a la tarjeta
    while True:
        sesion, de_turno, onda, recibido, texto = altavoz.get()
        try:
            if onda is None:
                nueva = True
                if salida is not None:
                    vieja, salida = salida, None
                    # stop() espera a que suene lo pendiente; abort() lo descarta.
                    vieja.stop() if de_turno == turno_de(sesion) else vieja.abort()
                    vieja.close()
                    avisar(tipo="fin", sesion=sesion)
                continue
            for i in range(0, len(onda), HZ // 20):
                if de_turno != turno_de(sesion) or (DATOS / "SILENCIO").exists():
                    break
                parte = onda[i:i + HZ // 20].reshape(-1, 1)
                try:
                    if salida is None:
                        salida = abrir_salida()
                    salida.write(parte)
                except Exception as e:
                    # Por ejemplo, si se desconectan los auriculares: se reabre y se repite.
                    registrar(evento="error_audio", error=repr(e))
                    if salida is not None:
                        try:
                            salida.close()
                        except Exception:
                            pass
                    salida = None
                    salida = abrir_salida()
                    salida.write(parte)
                if nueva:
                    estado["sonido_s"] = round(time.monotonic() - recibido, 2)
                    nueva = False
                    sonado = 0.0
                    avisar(tipo="inicio", sesion=sesion, texto=texto)
                sonado += len(parte) / HZ
                avisar(tipo="nivel", nivel=round(min(1.0, float((parte ** 2).mean()) ** 0.5 * 5), 3),
                       sonado=round(sonado, 2), retraso=round(salida.latency, 3))
        except Exception as e:
            registrar(evento="error_audio", error=repr(e))
        finally:
            ultimo_uso = time.monotonic()
            altavoz.task_done()


def cargar():
    """Devuelve el dispositivo y una función que genera el audio de un texto por trozos."""
    import torch

    elegido = os.environ.get("JARVIS_DISPOSITIVO")
    if not elegido:
        libre = torch.cuda.mem_get_info()[0] / 1e9 if torch.cuda.is_available() else 0
        elegido = "cuda:0" if libre >= VRAM_MINIMA_GB else "cpu"
    if elegido.startswith("cuda"):
        import motor

        modelo = motor.cargar(MODELO, elegido)

        def generar(texto):
            for bloque in fragmentar(texto, MAX_BLOQUE):
                # El límite evita que un fallo del modelo lo deje hablando sin fin.
                yield from motor.hablar(modelo, bloque, REF_AUDIO, REF_TEXTO, max_codigos=100 + 3 * len(bloque))
    else:
        from qwen_tts import Qwen3TTSModel

        modelo = Qwen3TTSModel.from_pretrained(
            str(MODELO), device_map=elegido, dtype=torch.float32, attn_implementation="sdpa",
        )
        voz = modelo.create_voice_clone_prompt(ref_audio=REF_AUDIO, ref_text=REF_TEXTO)

        def generar(texto):
            for frase in fragmentar(texto, MAX_FRAGMENTO):
                ondas, _ = modelo.generate_voice_clone(
                    text=frase, language="Spanish", voice_clone_prompt=voz, max_new_tokens=400,
                )
                yield ondas[0]
    # La primera frase es mucho más lenta: se gasta aquí, sin reproducirla.
    for _ in generar("Sistemas listos."):
        pass
    return elegido, generar


def trabajar():
    global ultimo_uso
    try:
        inicio = time.perf_counter()
        import numpy as np
        import soundfile as sf
        import torch

        elegido, generar = cargar()
        gpu = elegido.startswith("cuda")
        estado.update(listo=True, dispositivo=elegido, carga_s=round(time.perf_counter() - inicio, 1))
        registrar(evento="carga", **{k: estado[k] for k in ("dispositivo", "carga_s")})
    except Exception as e:
        estado["error"] = repr(e)
        registrar(evento="error_carga", error=repr(e))
        os._exit(1)

    while True:
        pedido = cola.get()
        try:
            t = time.monotonic()
            primero = None
            pausas = audio_s = fin_audio = 0.0
            ondas = []
            for onda in generar(pronunciar(pedido["texto"])):  # en pantalla se ve el texto original
                if pedido["turno"] != turno_de(pedido["sesion"]):
                    break
                ahora = time.monotonic() - t
                if primero is None:
                    primero = ahora
                else:
                    pausas += max(0.0, ahora - fin_audio)
                fin_audio = max(ahora, fin_audio) + len(onda) / HZ
                audio_s += len(onda) / HZ
                onda = np.asarray(onda, dtype=np.float32)
                ondas.append(onda)
                if pedido["reproducir"]:
                    altavoz.put((pedido["sesion"], pedido["turno"], onda, pedido["recibido"], pedido["texto"]))
            generar_s = time.monotonic() - t
            if ondas:
                sf.write(DATOS / "logs" / f"ultima_{pedido['modo']}.wav",
                         np.concatenate(ondas), HZ, subtype="PCM_16")
            estado["ultima"] = {
                "modo": pedido["modo"],
                "caracteres": len(pedido["texto"]),
                "cancelado": pedido["turno"] != turno_de(pedido["sesion"]),
                "cola_s": round(t - pedido["recibido"], 2),
                "primer_audio_s": round(primero or 0, 2),
                "generar_s": round(generar_s, 2),
                "audio_s": round(audio_s, 2),
                "pausas_s": round(pausas, 2),
                "vram_pico_gb": round(torch.cuda.max_memory_reserved() / 1e9, 2) if gpu else 0,
            }
            registrar(evento="frase", dispositivo=elegido, **estado["ultima"])
        except Exception as e:
            estado["error"] = repr(e)
            registrar(evento="error_frase", error=repr(e))
        finally:
            if pedido["reproducir"]:
                altavoz.put((pedido["sesion"], pedido["turno"], None, pedido["recibido"], ""))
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

    def emitir_sonido(self):
        oyente = queue.Queue(maxsize=400)
        oyentes.add(oyente)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.end_headers()
            while True:
                try:
                    linea = "data: " + json.dumps(oyente.get(timeout=10), ensure_ascii=False)
                except queue.Empty:
                    linea = ": sigo aquí"  # detecta las conexiones cerradas
                self.wfile.write((linea + "\n\n").encode())
        except OSError:
            pass
        finally:
            oyentes.discard(oyente)

    def do_GET(self):
        if self.permitido():
            if self.path == "/sonido":
                return self.emitir_sonido()
            self.responder(200, {**estado, "pendientes": cola.unfinished_tasks, "sonando": altavoz.unfinished_tasks})

    def do_POST(self):
        global ultimo_uso, turno_general
        if not self.permitido():
            return
        if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
            return self.responder(415, {"error": "se espera application/json"})
        if self.path == "/salir":
            self.responder(200, {"ok": True})
            threading.Timer(0.2, os._exit, (0,)).start()
            return
        if self.path == "/callar":
            try:
                n = min(int(self.headers.get("Content-Length", 0)), 20000)
                sesion = str(json.loads(self.rfile.read(n) or b"{}").get("sesion") or "")
            except (ValueError, AttributeError):
                return self.responder(400, {"error": "JSON no válido"})
            if sesion:
                turnos[sesion] = turnos.get(sesion, 0) + 1
            else:
                turno_general += 1
            return self.responder(200, {"ok": True})
        if self.path != "/hablar":
            return self.responder(404, {"error": "ruta desconocida"})
        try:
            n = min(int(self.headers.get("Content-Length", 0)), 20000)
            datos = json.loads(self.rfile.read(n))
            texto = str(datos["texto"]).strip()[:MAX_CARACTERES]
            sesion = str(datos.get("sesion") or "")
            modo = "completo" if datos.get("modo") == "completo" else "resumen"
        except (ValueError, KeyError, TypeError):
            return self.responder(400, {"error": "JSON no válido"})
        if not texto:
            return self.responder(400, {"error": "texto vacío"})
        ultimo_uso = time.monotonic()
        try:
            cola.put_nowait({
                "texto": texto, "modo": modo,
                "reproducir": datos.get("reproducir", True) is not False,
                "recibido": time.monotonic(),
                "sesion": sesion,
                "turno": turno_de(sesion),
            })
        except queue.Full:
            return self.responder(429, {"error": "cola llena"})
        self.responder(202, {"ok": True})


class Servidor(ThreadingHTTPServer):
    allow_reuse_address = False  # en Windows evitaría detectar un duplicado
    daemon_threads = True


if __name__ == "__main__":
    (DATOS / "logs").mkdir(parents=True, exist_ok=True)
    # Prioridad algo superior a la normal: generar voz depende de un solo núcleo.
    import ctypes
    k32 = ctypes.WinDLL("kernel32")
    k32.GetCurrentProcess.restype = ctypes.c_void_p
    k32.SetPriorityClass(ctypes.c_void_p(k32.GetCurrentProcess()), 0x00008000)
    try:
        servidor = Servidor(("127.0.0.1", PUERTO), Manejador)
    except OSError:
        sys.exit("Ya hay un servidor en marcha.")
    threading.Thread(target=trabajar, daemon=True).start()
    threading.Thread(target=reproducir, daemon=True).start()
    threading.Thread(target=vigilar, daemon=True).start()
    servidor.serve_forever()
