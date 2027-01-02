"""Voz clonada en streaming sin chasquidos entre trozos.

El generador de faster-qwen3-tts corta el audio en seco al unir trozos. Aquí se retiene
el final de cada trozo y se funde con la versión que da la decodificación siguiente.
"""
import numpy as np
import torch
from faster_qwen3_tts import FasterQwen3TTS
from faster_qwen3_tts.streaming import fast_generate_streaming

MUESTRAS = 1920  # por código: 24 000 Hz / 12,5 códigos por segundo
CONTEXTO = 100   # códigos previos que se vuelven a decodificar; con 25 se degrada el sonido
FUNDIDO = 480    # 20 ms
TEMPERATURA = 0.6  # con 0,9, la del motor, la misma palabra suena unas veces bien y otras mal


def cargar(ruta, dispositivo="cuda:0"):
    modelo = FasterQwen3TTS.from_pretrained(str(ruta), device=dispositivo, local_files_only=True)
    # En bfloat16 el decodificador añade ruido; en float32 cuesta poca memoria.
    modelo.speech_tokenizer.model.to(torch.float32)
    return modelo


def decodificar(modelo, codigos):
    audio = modelo.speech_tokenizer.decode({"audio_codes": codigos.unsqueeze(0)})[0][0]
    return audio.flatten().float().cpu().numpy() if hasattr(audio, "cpu") else np.asarray(audio).flatten()


def codigos_en_trozos(modelo, texto, ref_audio, ref_texto, trozo=8, max_codigos=2048):
    """Devuelve los códigos de la referencia y un generador con los de la voz nueva."""
    _, talker, config, tie, tam, tth, tpe, ref = modelo._prepare_generation(
        text=texto, language="Spanish", ref_audio=ref_audio, ref_text=ref_texto,
        xvec_only=False, non_streaming_mode=False, append_silence=True,
        voice_clone_prompt=None, instruct=None,
    )
    return ref, (c for c, _ in fast_generate_streaming(
        talker=talker, talker_input_embeds=tie, attention_mask=tam, trailing_text_hiddens=tth,
        tts_pad_embed=tpe, config=config, predictor_graph=modelo.predictor_graph,
        talker_graph=modelo.talker_graph, max_new_tokens=max_codigos, chunk_size=trozo,
        temperature=TEMPERATURA,
    ))


def unir(modelo, ref, trozos, contexto=CONTEXTO, fundido=FUNDIDO):
    """Decodifica cada trozo con contexto previo y funde las uniones."""
    subida = np.linspace(0, 1, fundido, dtype=np.float32)
    previos, cola = ref, None
    for codigos in trozos:
        ventana = torch.cat([previos[-contexto:].to(codigos.device), codigos])
        audio = decodificar(modelo, ventana)
        inicio = (len(ventana) - len(codigos)) * MUESTRAS
        nuevo = audio[inicio:].copy()
        if cola is not None and fundido:
            # «cola» y audio[inicio - fundido:inicio] son el mismo instante.
            yield cola * (1 - subida) + audio[inicio - fundido:inicio] * subida
        cola = nuevo[-fundido:] if fundido else None
        yield nuevo[:-fundido] if fundido else nuevo
        previos = ventana
    if cola is not None:
        yield cola


def hablar(modelo, texto, ref_audio, ref_texto, trozo=8, max_codigos=2048):
    ref, trozos = codigos_en_trozos(modelo, texto, ref_audio, ref_texto, trozo, max_codigos)
    yield from unir(modelo, ref, trozos)
