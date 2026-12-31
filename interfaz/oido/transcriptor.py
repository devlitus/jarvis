"""Transcribe audio con Whisper en local, en la CPU. Lo arranca y lo usa interfaz/servidor.ts.

Entrada (stdin):  4 bytes con el tamaño y el audio en float32, mono, a 16 kHz
Salida (stdout):  {"listo": true} al cargar y una línea JSON por audio: {"texto": "..."} o {"error": "..."}
Termina al cerrarse la entrada.
"""
import json
import os
import struct
import sys

MODELO = os.environ.get("JARVIS_WHISPER", "small")
# Orienta el reconocimiento hacia el vocabulario habitual.
CONTEXTO = "Jarvis, Claude, Claude Code, Git, commit, push, branch, main, origin, hook, README,TypeScript, Python, servidor, interfaz."


def main():
    salida = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)  # lo que impriman las bibliotecas va al registro

    def responder(**datos):
        salida.write(json.dumps(datos, ensure_ascii=False) + "\n")
        salida.flush()

    import numpy as np
    from faster_whisper import WhisperModel

    # Solo usa el modelo ya descargado: nunca se conecta a internet.
    whisper = WhisperModel(MODELO, device="cpu", compute_type="int8", cpu_threads=8, local_files_only=True)
    responder(listo=True)
    while True:
        cabecera = sys.stdin.buffer.read(4)
        if len(cabecera) < 4:
            return
        audio = np.frombuffer(sys.stdin.buffer.read(struct.unpack("<I", cabecera)[0]), dtype=np.float32)
        try:
            trozos, _ = whisper.transcribe(
                audio, language="es", beam_size=5, vad_filter=True,
                condition_on_previous_text=False, hotwords=CONTEXTO,
            )
            responder(texto=" ".join(t.text.strip() for t in trozos).strip())
        except Exception as e:
            responder(error=repr(e))


if __name__ == "__main__":
    main()
