"""Compara, con los mismos códigos, las uniones en seco y fundidas frente a decodificar todo de una vez."""
import sys
import numpy as np
import soundfile as sf
import torch
from faster_qwen3_tts import FasterQwen3TTS
from medir import MENSAJE, RAIZ, REF_AUDIO, REF_TEXTO, completo
from motor import MUESTRAS, codigos_en_trozos, decodificar, unir

TROZO = 8


def chasquidos(x):
    d = np.abs(np.diff(x))
    def exceso(i):
        zona = d[i - 3:i + 4].max()
        return zona / (max(d[i - 100:i - 3].max(), d[i + 4:i + 100].max()) + 1e-3), zona
    malos = []
    for u in range(TROZO * MUESTRAS, len(x) - 200, TROZO * MUESTRAS):
        r = max((exceso(i) for i in (u - 480, u - 240, u - 1)), key=lambda e: e[0])
        if r[0] > 1.5 and r[1] > 0.02:
            malos.append((round(u / 24000, 2), round(float(r[1]), 2)))
    return malos


modelo = FasterQwen3TTS.from_pretrained(str(RAIZ / "modelo"), local_files_only=True)
for n in range(3):
    torch.manual_seed(n)
    ref, gen = codigos_en_trozos(modelo, completo(MENSAJE), REF_AUDIO, REF_TEXTO, TROZO)
    trozos = list(gen)
    entero = decodificar(modelo, torch.cat([ref.to(trozos[0].device), *trozos]))[len(ref) * MUESTRAS:]
    print("prueba", n, "audio_s", round(len(entero) / 24000, 1), "de una vez", chasquidos(entero), flush=True)
    for nombre, f in (("en seco", 0), ("fundido", 480)):
        x = np.concatenate(list(unir(modelo, ref, trozos, fundido=f)))
        err = x[:len(entero)] - entero[:len(x)]
        print("  ", nombre, len(x) == len(entero), "chasquidos", chasquidos(x),
              "error rms", round(float(np.sqrt((err ** 2).mean())), 4), flush=True)
    sf.write(RAIZ / "muestras" / f"2_fundida_completa_{n + 1}.wav", x, 24000, subtype="PCM_16")
