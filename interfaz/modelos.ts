/**
 * Modelos que descarga Jarvis instalado (preparacion.ts), todos gratuitos y de Hugging Face.
 *
 * La revisión y los hashes están fijados: se descarga siempre lo mismo que se ha probado, aunque el repositorio cambie.
 */
export type Archivo = [ruta: string, bytes: number, sha256: string];
export type Modelo = { repositorio: string; revision: string; archivos: Archivo[] };

export const MODELOS = {
  /** Dictado, para la tarjeta gráfica. */
  oidoGpu: {
    repositorio: "Systran/faster-whisper-large-v3",
    revision: "edaa852ec7e145841d8ffdb056a99866b5f0a478",
    archivos: [
      ["config.json", 2394, "a9306624f5ec14270a014b647e5c316b6e03a662c369758d1b90697a7b0655b9"],
      ["model.bin", 3087284237, "69f74147e3334731bc3a76048724833325d2ec74642fb52620eda87352e3d4f1"],
      ["preprocessor_config.json", 340, "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711"],
      ["tokenizer.json", 2480617, "6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca"],
      ["vocabulary.json", 1068114, "c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1"],
    ],
  },
  /** Dictado de reserva, para la CPU. */
  oidoCpu: {
    repositorio: "Systran/faster-whisper-small",
    revision: "536b0662742c02347bc0e980a01041f333bce120",
    archivos: [
      ["config.json", 2370, "b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828"],
      ["model.bin", 483546902, "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671"],
      ["tokenizer.json", 2203239, "fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab"],
      ["vocabulary.txt", 459861, "34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913"],
    ],
  },
  voz: {
    repositorio: "Qwen/Qwen3-TTS-12Hz-0.6B-Base",
    revision: "5d83992436eae1d760afd27aff78a71d676296fc",
    archivos: [
      ["config.json", 4494, "2e714c787c8edb98b05432685cddb634add2de4d4e645f653d68251ef72ba011"],
      ["generation_config.json", 245, "f1b90b4513f3b34c62851049e2492d7b4c5940daf1276f89c82b8ef04127f3aa"],
      ["merges.txt", 1671839, "599bab54075088774b1733fde865d5bd747cbcc7a547c5bc12610e874e26f5e3"],
      ["model.safetensors", 1829344272, "180b3b10eb1c9f1b4db7806d5475bae3071c0243c299d49926bab1da3b6946f6"],
      ["preprocessor_config.json", 127, "efdde1022ea9d76928bf7a9cd53139138f5ba2e466e837f08f6105ab1af1c119"],
      ["speech_tokenizer/config.json", 2336, "ee65bb901c876664ab8707c487157aa1a6ee57c65969b28fb5ec9dc211e68167"],
      ["speech_tokenizer/configuration.json", 76, "6bc26d64eb5024b4d1dab5a52371958b429256d6c9d59787f1f5294a54e0cebd"],
      ["speech_tokenizer/model.safetensors", 682293092, "836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258"],
      ["speech_tokenizer/preprocessor_config.json", 234, "fcb3805e597e786d4067706e602f6688524640f8d3396790e2e09b5942fcbdfb"],
      ["tokenizer_config.json", 7344, "dc3c31c3bdaedd5016382bb3cbe07323026775ad51f5a4fb564505992ae4a670"],
      ["vocab.json", 2776833, "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910"],
    ],
  },
} satisfies Record<string, Modelo>;
