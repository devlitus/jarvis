"""Transcribe audio con Whisper en local. Lo arranca y lo usa interfaz/servidor.ts.

Usa la tarjeta gráfica con un modelo grande; si no puede, la CPU con uno pequeño.

Entrada (stdin):  4 bytes con el tamaño y el audio en float32, mono, a 16 kHz
Salida (stdout):  {"listo": true, "detalle": "..."} al cargar y una línea JSON por audio: {"texto": "...", "dudoso": false} o {"error": "..."}
Termina al cerrarse la entrada.
"""
import json
import os
import re
import struct
import sys
import wave
from datetime import datetime
from pathlib import Path

# No se usa la versión «turbo», el doble de rápida: confunde algunas frases en español con islandés, también con los pesos originales.
MODELO = os.environ.get("JARVIS_WHISPER", "Systran/faster-whisper-large-v3")
MODELO_CPU = os.environ.get("JARVIS_WHISPER_CPU", "small")
# CTranslate2 no incluye cuBLAS: se aprovecha el que trae PyTorch en el entorno de la voz.
PYTHON_VOZ = Path(os.environ.get("JARVIS_PYTHON_VOZ") or Path(__file__).resolve().parents[2] / "voz/rapido/.venv/Scripts/python.exe")
CUDA = PYTHON_VOZ.parents[1] / "Lib/site-packages/torch/lib"
# Orienta el reconocimiento hacia el vocabulario habitual.
CONTEXTO = "Hola, Jarvis. Jarvis, Claude, Claude Code, Sonnet, subagente, worktree, worktrees, sandbox, jcpm, ComfyUI, Blender, VRAM, Git, CLI, GitHub CLI, commit, push, branch, main, origin, hook, README, TypeScript, Python, pnpm, Tauri, pull request, servidor, interfaz, carpeta work, UI, Opus."
# Por debajo de esta confianza (media del logaritmo de la probabilidad), el texto puede ser inventado.
# El modelo grande pasa de -0.5 en lo que entiende bien; el pequeño es menos seguro también cuando acierta.
CONFIANZA_MINIMA, CONFIANZA_MINIMA_CPU = -0.7, -1.0
# Letras que no se usan en español: el modelo ha creído oír otro idioma.
OTRO_ALFABETO = re.compile(r"[^\W\d_a-zA-ZáéíóúüñçàèòïÁÉÍÓÚÜÑÇÀÈÒÏªº]")
# Lo que Whisper inventa cuando solo hay ruido, aprendido de subtítulos de vídeos.
INVENTOS = re.compile(r"\W*(subt[ií]tul(os|ado)\b.*\bpor\b.*|¡?(muchas )?gracias por ver (el|este) v[ií]deo\W*|¡?suscr[ií]bete( al canal)?\W*)", re.I)
GRACIAS = re.compile(r"(\W*(muchas )?gracias\W*)+", re.I)


def valorar(texto, confianza, sin_voz, minima=CONFIANZA_MINIMA):
    """Devuelve el texto, vacío si parece inventado a partir de ruido, y si es dudoso. «sin_voz» es la probabilidad de que no hable nadie."""
    dudoso = confianza < minima
    if INVENTOS.fullmatch(texto) or (dudoso and sin_voz > 0.3) or (confianza < -0.45 and GRACIAS.fullmatch(texto)):
        return "", False
    return texto, bool(texto) and (dudoso or OTRO_ALFABETO.search(texto) is not None)


def cargar(gpu):
    """Devuelve una función que transcribe un audio. Solo usa modelos ya descargados: nunca se conecta a internet."""
    import numpy as np
    from faster_whisper import WhisperModel

    if gpu:
        whisper = WhisperModel(MODELO, device="cuda", compute_type="int8_float16", local_files_only=True)
    else:
        whisper = WhisperModel(MODELO_CPU, device="cpu", compute_type="int8", cpu_threads=8, local_files_only=True)

    def transcribir(audio, vad=True):
        """Devuelve el texto y si es dudoso. El filtro de voz (VAD) quita antes el silencio, con el que el modelo inventa frases."""
        trozos, _ = whisper.transcribe(
            audio, language="es", beam_size=5, vad_filter=vad,
            condition_on_previous_text=False, hotwords=CONTEXTO,
        )
        trozos = list(trozos)
        return valorar(" ".join(t.text.strip() for t in trozos).strip(),
                       min((t.avg_logprob for t in trozos), default=0), max((t.no_speech_prob for t in trozos), default=0),
                       CONFIANZA_MINIMA if gpu else CONFIANZA_MINIMA_CPU)

    # La primera vez es más lenta y es cuando fallan las bibliotecas de CUDA que falten.
    transcribir(np.zeros(16000, dtype=np.float32), vad=False)
    return transcribir


def guardar(audio, texto):
    """Diagnóstico: mientras exista la carpeta, guarda en ella cada audio y su transcripción. Borrarla lo desactiva."""
    carpeta = Path(os.environ.get("JARVIS_DATOS") or Path.home() / ".jarvis") / "diagnostico-oido"
    if not carpeta.is_dir():
        return
    try:
        base = carpeta / datetime.now().strftime("%Y-%m-%d_%H-%M-%S-%f")
        with wave.open(f"{base}.wav", "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes((audio.clip(-1, 1) * 32767).astype("<i2").tobytes())
        base.with_suffix(".txt").write_text(texto, encoding="utf-8")
    except OSError as e:
        print(f"No se ha podido guardar el diagnóstico: {e!r}", file=sys.stderr, flush=True)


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
                texto, dudoso = transcribir(audio)
            except RuntimeError as e:
                if not gpu:
                    raise
                # Por ejemplo, si otro programa ha ocupado la memoria de la tarjeta.
                print(f"Falla la tarjeta gráfica, se pasa a la CPU: {e!r}", file=sys.stderr, flush=True)
                transcribir = None  # libera su memoria
                gpu = False
                transcribir = cargar(gpu)
                avisar()
                texto, dudoso = transcribir(audio)
            guardar(audio, texto)
            responder(texto=texto, dudoso=dudoso)
        except Exception as e:
            responder(error=repr(e))


if __name__ == "__main__":
    main()
