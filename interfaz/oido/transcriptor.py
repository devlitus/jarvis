"""Transcribe audio con Whisper en local. Lo arranca y lo usa interfaz/servidor.ts.

Usa la tarjeta gráfica con un modelo grande; si no puede, la CPU con uno pequeño.

Entrada (stdin):  4 bytes con el tamaño y el audio en float32, mono, a 16 kHz
Salida (stdout):  {"listo": true, "detalle": "..."} al cargar y una línea JSON por audio: {"texto": "..."} o {"error": "..."}
Termina al cerrarse la entrada.
"""
import json
import os
import struct
import sys
from pathlib import Path

MODELO = os.environ.get("JARVIS_WHISPER", "dropbox-dash/faster-whisper-large-v3-turbo")
MODELO_CPU = "small"
# CTranslate2 no incluye cuBLAS: se aprovecha el que trae PyTorch en el entorno de la voz.
CUDA = Path(__file__).resolve().parents[2] / "voz/rapido/.venv/Lib/site-packages/torch/lib"
# Orienta el reconocimiento hacia el vocabulario habitual.
CONTEXTO = "Jarvis, Claude, Claude Code, Git, commit, push, branch, main, origin, hook, README, TypeScript, Python, pnpm, Tauri, pull request, servidor, interfaz."


def cargar(gpu):
    """Devuelve una función que transcribe un audio. Solo usa modelos ya descargados: nunca se conecta a internet."""
    import numpy as np
    from faster_whisper import WhisperModel

    if gpu:
        whisper = WhisperModel(MODELO, device="cuda", compute_type="int8_float16", local_files_only=True)
    else:
        whisper = WhisperModel(MODELO_CPU, device="cpu", compute_type="int8", cpu_threads=8, local_files_only=True)

    def transcribir(audio, vad=True):
        trozos, _ = whisper.transcribe(
            audio, language="es", beam_size=5, vad_filter=vad,
            condition_on_previous_text=False, hotwords=CONTEXTO,
        )
        return " ".join(t.text.strip() for t in trozos).strip()

    # La primera vez es más lenta y es cuando fallan las bibliotecas de CUDA que falten.
    transcribir(np.zeros(16000, dtype=np.float32), vad=False)
    return transcribir


def main():
    salida = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)  # lo que impriman las bibliotecas va al registro

    def responder(**datos):
        salida.write(json.dumps(datos, ensure_ascii=False) + "\n")
        salida.flush()

    import numpy as np

    os.environ["PATH"] = f"{CUDA}{os.pathsep}{os.environ['PATH']}"
    gpu = os.environ.get("JARVIS_OIDO") != "cpu"
    try:
        transcribir = cargar(gpu)
    except Exception as e:
        if not gpu:
            raise
        print(f"Sin tarjeta gráfica, se usa la CPU: {e!r}", file=sys.stderr, flush=True)
        gpu = False
        transcribir = cargar(gpu)

    def avisar():
        responder(listo=True, detalle="Whisper, en la tarjeta gráfica" if gpu else "Whisper, en la CPU (menos preciso)")

    avisar()
    while True:
        cabecera = sys.stdin.buffer.read(4)
        if len(cabecera) < 4:
            return
        audio = np.frombuffer(sys.stdin.buffer.read(struct.unpack("<I", cabecera)[0]), dtype=np.float32)
        try:
            try:
                texto = transcribir(audio)
            except RuntimeError as e:
                if not gpu:
                    raise
                # Por ejemplo, si otro programa ha ocupado la memoria de la tarjeta.
                print(f"Falla la tarjeta gráfica, se pasa a la CPU: {e!r}", file=sys.stderr, flush=True)
                transcribir = None  # libera su memoria
                gpu = False
                transcribir = cargar(gpu)
                avisar()
                texto = transcribir(audio)
            responder(texto=texto)
        except Exception as e:
            responder(error=repr(e))


if __name__ == "__main__":
    main()
