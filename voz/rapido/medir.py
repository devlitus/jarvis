"""Mide el motor acelerado con la misma voz, sin reproducir. Guarda las muestras en ../muestras."""
import json
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from faster_qwen3_tts import FasterQwen3TTS

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
sys.stdout.reconfigure(encoding="utf-8")
from hook_stop import completo, resumen  # noqa: E402
from servidor import REF_AUDIO, REF_TEXTO  # noqa: E402

MENSAJE = (RAIZ / "ejemplo.md").read_text(encoding="utf-8")


def medir(modelo, texto, trozo, nombre=None):
    """Simula la reproducción: cuenta como pausa cada vez que el audio se agota."""
    t = time.perf_counter()
    primero, fin, pausas, ondas = None, 0.0, 0.0, []
    for onda, sr, _ in modelo.generate_voice_clone_streaming(
        text=texto, language="Spanish", ref_audio=REF_AUDIO, ref_text=REF_TEXTO, chunk_size=trozo,
    ):
        ahora = time.perf_counter() - t
        if primero is None:
            primero = ahora
        else:
            pausas += max(0.0, ahora - fin)
        fin = max(ahora, fin) + len(onda) / sr
        ondas.append(onda)
    total = time.perf_counter() - t
    audio = np.concatenate(ondas)
    if nombre:
        sf.write(RAIZ / "muestras" / nombre, audio, sr, subtype="PCM_16")
    print(json.dumps({
        "caracteres": len(texto), "trozo": trozo, "primer_audio_s": round(primero, 2),
        "generar_s": round(total, 2), "audio_s": round(len(audio) / sr, 2),
        "x_tiempo_real": round(len(audio) / sr / total, 2), "pausas_s": round(pausas, 2),
        "pico": round(float(np.abs(audio).max()), 2),
        "vram_gb": round(torch.cuda.max_memory_reserved() / 1e9, 2),
    }, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    t = time.perf_counter()
    modelo = FasterQwen3TTS.from_pretrained(str(RAIZ / "modelo"), local_files_only=True)
    modelo.warmup()
    print("carga_s", round(time.perf_counter() - t, 1), flush=True)
    corto, largo = resumen(MENSAJE), completo(MENSAJE)
    medir(modelo, "Sistemas listos.", 8)  # calentamiento
    for trozo in (4, 8, 12):
        for n in range(3):
            medir(modelo, corto, trozo, f"1_rapida_resumen_{n + 1}.wav" if trozo == 8 else None)
    medir(modelo, largo, 8, "1_rapida_completa.wav")
    medir(modelo, largo, 8)
