# Jarvis

Proyecto personal para manejar Claude Code por voz, con síntesis de voz local y sin coste por uso.

**Estado actual:** Claude Code responde en voz alta. Para dictar se usa la función propia de la aplicación. La interfaz visual es un plan: todavía no existe.

## Cómo funciona

```text
Claude termina de responder
  └─ hook Stop (voz/hook_stop.py)
       └─ servidor local en 127.0.0.1:8765 (voz/servidor.py)
            └─ Qwen3-TTS ─> altavoces

El usuario envía un mensaje
  └─ hook UserPromptSubmit (voz/hook_callar.py) ─> detiene la voz y arranca el servidor si falta
```

Un *hook* es un comando que Claude Code ejecuta solo cuando ocurre un evento.

- Los hooks arrancan el servidor si no está en marcha.
- El servidor mantiene el modelo cargado, reproduce el audio mientras lo genera y se cierra tras 15 minutos sin uso para liberar la memoria.
- La síntesis se hace en el propio equipo: el texto no se envía a ningún servicio de voz externo.

Medidas orientativas en una RTX 4070: primer sonido en unos 0,3 s, generación unas 2,5 veces más rápida que el tiempo real, unos 4,2 GB de VRAM y unos 19 s de arranque en frío.

## Requisitos

- Windows
- GPU NVIDIA. Si no hay suficiente VRAM libre, el servidor usa la CPU, un modo sin mediciones publicadas aquí.
- Python 3.12
- [uv](https://docs.astral.sh/uv/), que crea los entornos e instala las dependencias
- Claude Code

## Instalación

Los comandos son para PowerShell y se ejecutan desde la raíz del repositorio.

### 1. Entornos

Hay dos: los hooks usan `voz/.venv` y el servidor, `voz/rapido/.venv`.

```powershell
uv sync --project voz
uv sync --project voz/rapido
```

### 2. Modelo

El modelo es [`Qwen/Qwen3-TTS-12Hz-0.6B-Base`](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base) y debe quedar en `voz/modelo/`. Los pesos principales ocupan unos 1,8 GB, a los que se suma el tokenizador de voz.

```powershell
voz/.venv/Scripts/hf.exe download Qwen/Qwen3-TTS-12Hz-0.6B-Base --local-dir voz/modelo
```

### 3. Voz de referencia

El modelo imita la voz de una grabación, que no se incluye en el repositorio. Guarde una propia, o una que tenga permiso para usar, en `voz/ref/referencia.mp3`.

Su transcripción debe coincidir con `REF_TEXTO`, en `voz/servidor.py`. Grabe esa misma frase o cambie la constante:

> Hola, soy Jarvis. Todos los sistemas están en línea. ¿En qué puedo ayudarte hoy?

### 4. Hooks

Añada esto a `.claude/settings.local.json`. Si el archivo ya existe, combine la clave `hooks` con su contenido.

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PROJECT_DIR}/voz/.venv/Scripts/python.exe",
            "args": ["${CLAUDE_PROJECT_DIR}/voz/hook_stop.py"],
            "async": true,
            "timeout": 30
          }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "${CLAUDE_PROJECT_DIR}/voz/.venv/Scripts/python.exe",
            "args": ["${CLAUDE_PROJECT_DIR}/voz/hook_callar.py"],
            "async": true,
            "timeout": 5
          }
        ]
      }
    ]
  }
}
```

## Uso

Abra Claude Code en el repositorio y envíe un mensaje: la respuesta se leerá en voz alta. La primera tarda más, porque hay que cargar el modelo.

### Qué se lee

Lo decide el archivo `voz/MODO`, que contiene una sola palabra. Se consulta en cada respuesta, así que no hace falta reiniciar nada.

| Modo | Qué lee |
| --- | --- |
| `completo` | Toda la respuesta, salvo código y tablas |
| `resumen` | Solo la línea final marcada con 🔊; si falta, las primeras frases |
| `auto` | Enteras las respuestas de hasta 400 caracteres; de las demás, el resumen. Es el modo por defecto si no existe el archivo |

```powershell
Set-Content voz/MODO auto
```

La línea 🔊 la escribe Claude porque así lo pide `CLAUDE.md`, que también define el tono de las respuestas.

### Silenciar

La voz calla mientras exista el archivo `voz/SILENCIO`, aunque esté vacío.

```powershell
New-Item voz/SILENCIO
```

Para recuperarla:

```powershell
Remove-Item voz/SILENCIO
```

### Si no suena

Revise `voz/logs/servidor.log` (salida del servidor) y `voz/logs/metricas.jsonl` (tiempos y errores). Con el servidor en marcha, <http://127.0.0.1:8765/estado> muestra su estado.

## Estructura

```text
CLAUDE.md             Personalidad e instrucciones de voz para Claude
voz/
  servidor.py         Servidor local de síntesis y reproducción
  hook_stop.py        Envía cada respuesta al servidor
  hook_callar.py      Detiene la voz al enviar un mensaje y arranca el servidor
  comparar.py         Mide el servidor sin reproducir audio
  ejemplo.md          Respuesta de ejemplo para las mediciones
  rapido/
    motor.py          Generación de voz por trozos
    medir.py          Mide el motor acelerado
    uniones.py        Comprueba las uniones entre trozos de audio
```

Git ignora lo que es local de cada equipo. Dentro de `voz/`: los entornos `.venv/`, `modelo/`, `ref/`, `logs/`, `muestras/`, `respaldo/`, `MODO` y `SILENCIO`. En la raíz: `.claude/settings.local.json`.

## Créditos

- [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS), del equipo Qwen de Alibaba: modelo de síntesis y clonación de voz.
- [faster-qwen3-tts](https://github.com/andimarafioti/faster-qwen3-tts), de Andres Marafioti: motor acelerado que usa el servidor.
