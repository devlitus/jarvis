# Jarvis

Proyecto personal para manejar Claude Code por voz, con síntesis de voz local y sin coste por uso.

**Estado actual:** Claude Code responde en voz alta. Hay una primera interfaz propia, en pruebas, para dictar y ver las respuestas; desde ella Claude puede leer y modificar archivos y ejecutar comandos, y pide permiso para lo destructivo.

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

Si el repositorio está en un disco lento, `voz/modelo` y `voz/rapido/.venv` (unos 7 GB) pueden guardarse en un SSD. Cópielos allí, aparte los originales y deje en su lugar un enlace de carpeta, sin cambiar nada más:

```powershell
New-Item -ItemType Junction -Path voz/modelo -Target "$HOME/.jarvis/voz/modelo"
New-Item -ItemType Junction -Path voz/rapido/.venv -Target "$HOME/.jarvis/voz/entorno"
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

### Interfaz

Es una aplicación de escritorio hecha con Tauri 2, que muestra una página web local dentro de una ventana propia. Al abrirse arranca `interfaz/servidor.ts` y al cerrarse lo detiene.

Requiere Node 24 o posterior, pnpm, Rust con las herramientas de C++ de Visual Studio y dos modelos de dictado en la caché de Hugging Face: `dropbox-dash/faster-whisper-large-v3-turbo` (1,6 GB, para la tarjeta gráfica) y `Systran/faster-whisper-small` (la reserva, para la CPU). Para prepararla:

```powershell
uv sync --project interfaz/oido
interfaz/oido/.venv/Scripts/hf.exe download dropbox-dash/faster-whisper-large-v3-turbo
interfaz/oido/.venv/Scripts/hf.exe download Systran/faster-whisper-small
pnpm -C interfaz install
pnpm -C interfaz compilar
```

El programa queda en `interfaz/src-tauri/target/release/jarvis.exe`. Guarda la ruta del repositorio, así que hay que volver a compilarlo si se mueve la carpeta. Los cambios en `interfaz/web/` y `servidor.ts` no necesitan compilación: basta con cerrar y abrir.

Para abrirlo desde el escritorio, el menú Inicio o con Ctrl+Alt+J, cree los accesos directos una vez:

```powershell
powershell -ExecutionPolicy Bypass -File interfaz/accesos.ps1
```

La primera vez pide permiso para el micrófono. Mantenga el espaciador, espere a leer «Le escucho», hable y suelte. Si algo falla, revise `interfaz/jarvis.log`.

También funciona sin la ventana: `pnpm -C interfaz start` y <http://127.0.0.1:8770> en Chrome.
#### Carpeta de trabajo

Jarvis puede trabajar en cualquier carpeta. Se elige arriba a la izquierda, recuerda las últimas y al cambiar empieza una conversación nueva. La voz y el carácter son de Jarvis, así que no dependen de la carpeta; el `CLAUDE.md` y los hooks que haya en ella también se aplican, por lo que conviene abrir solo carpetas de confianza.

En una carpeta muy amplia (un disco entero, la del usuario o las del sistema) pregunta antes de cada cambio de archivos. En una sin Git pregunta más, porque lo que se borre no se puede recuperar.

Los ajustes, los registros de la voz y lo que genera ComfyUI se guardan en `~/.jarvis`. Para usar otra ubicación, defina `JARVIS_DATOS`.

#### Memoria

Es común a todas las carpetas y se guarda en `~/.jarvis/memoria`, sin cifrar, hasta que la borre:

- `notas.md`: decisiones y pendientes. Jarvis las anota en el momento y las lee al empezar cada conversación.
- `conversaciones/`: cada conversación mantenida a través de Jarvis, íntegra. Solo las consulta cuando las notas no bastan. De los adjuntos se guarda el nombre, no una copia.

La memoria es solo local y no debe subirse a ningún repositorio: un `.gitignore` en `~/.jarvis` hace que Git la ignore, y Jarvis tiene prohibido añadirla con sus comandos.

Se copia sola en `D:\copias de Jarvis` (u otra ruta definida en `JARVIS_COPIA`) al arrancar, al cambiar de carpeta y al cerrar. Hay una carpeta por día, con la última copia de ese día, y se conservan las 30 más recientes. Lo que borre seguirá en las copias de días anteriores hasta que caduquen.

Para borrar conversaciones, pídaselo: la orden se muestra en pantalla para que la confirme. Las sesiones de Claude Code en terminal no se guardan aquí. Lo que Jarvis lee de la memoria se envía a Anthropic, como el resto de la conversación.

#### Permisos

Claude lee, crea y modifica los archivos del proyecto y ejecuta comandos de PowerShell sin preguntar; la conversación anota cada acción. Pide permiso para:

- Reescribir un archivo, o borrar un fragmento, si lo que se pierde no está guardado en Git.
- Modificar los archivos de Jarvis que deciden estos permisos (`PROTEGIDOS`, en `interfaz/servidor.ts`), incluso después de un «sí a todo».
- Modificar la configuración (`.git`, `.claude`…) o archivos de fuera del proyecto, salvo sus notas de memoria (`~/.jarvis/memoria/notas.md` y `~/.claude/projects/*/memory/*.md`) y el modo de lectura (`~/.jarvis/voz/MODO`).
- Ejecutar los comandos destructivos de la lista `DESTRUCTIVOS`, en `interfaz/servidor.ts`: borrar archivos, descartar cambios de Git, `push --force`…

El resto de los comandos los revisa el modo automático de Claude Code. La lista no lo cubre todo: un script o una llamada a .NET que borre archivos puede ejecutarse sin preguntar.

Los demás archivos del programa de Jarvis (`interfaz/` y `voz/`) los modifica sin preguntar, aunque no estén en Git y aunque haya otra carpeta abierta. Antes guarda una copia en `~/.jarvis/copias`, en una carpeta con la fecha y la hora (en UTC); para volver atrás, cópiela sobre el archivo. Conserva las 300 últimas. Los cambios hechos con comandos no dejan copia.

Cuando pide permiso, la ventana muestra el cambio o la orden completa, lo pregunta en voz alta y escucha la respuesta sin pulsar nada:

- «Sí», «vale», «te doy permiso»: aprueba ese cambio.
- «Sí a todo»: aprueba también los demás cambios destructivos de archivos del proyecto hasta que termine de responder. No incluye los comandos destructivos, la configuración (`.git`, `.claude`…) ni lo que esté fuera del proyecto.
- «No», o «no, mejor…» seguido de lo que prefiera: rechaza el cambio y Claude recibe la indicación.
- Los comandos destructivos exigen una frase explícita, como «permítelo» o «adelante»: un «sí» suelto no basta.

Si la respuesta no se entiende, vuelve a preguntar. Si no contesta, la petición sigue pendiente: mantenga el espaciador para responder cuando quiera.

El dictado se transcribe en el propio equipo, con la tarjeta gráfica. Necesita el entorno `voz/rapido/.venv`, del que toma las bibliotecas de CUDA. Si no puede usarla, recurre a la CPU con el modelo pequeño, más lento y menos preciso; para forzarlo, defina `JARVIS_OIDO=cpu`. El texto va a Claude Code (`claude -p`), que usa los límites de la suscripción. El modelo se cambia con la variable `JARVIS_MODELO` (`sonnet` por defecto).

### Archivos

Arrastre un archivo a cualquier parte de la ventana o cópielo en el Explorador y péguelo con Ctrl+V, que también sirve para capturas. Aparece en «Archivos» y se envía con el siguiente mensaje, dictado o escrito: primero se añade y después se habla. Pulsar Enviar sin escribir nada envía solo los archivos.

- Admite texto y código, PNG, JPEG, GIF, WebP, PDF y notebooks: lo que Claude Code puede abrir. Word, Excel y otros binarios se rechazan.
- Hasta 5 archivos por mensaje, de 20 MB cada uno.
- Claude trabaja con una copia temporal, no con el original. Las copias se guardan en `%TEMP%\jarvis-adjuntos-8770` y se borran al volver a abrir Jarvis.
- El contenido que Claude lee se envía a Anthropic y puede quedar en el historial local de Claude Code.
- Un archivo ajeno puede contener instrucciones ocultas, y Claude aplica cambios y ejecuta comandos no destructivos sin preguntar. Añada solo archivos de confianza.

#### Blender y ComfyUI

Jarvis usa estos dos servidores MCP (programas que ofrecen herramientas a Claude) y ningún otro. Los busca al empezar cada conversación: la extensión de Blender de la aplicación de Claude y `comfy-mcp.exe`, de Python. Para indicar otra ruta, defina `JARVIS_BLENDER_MCP` o `JARVIS_COMFY_MCP`. Si falta uno, Jarvis lo muestra en «Comprobación» y sigue funcionando.

Consultar, capturar, renderizar y generar con modelos locales no pide permiso. Sí lo piden, y exigen un «permítelo»: ejecutar código en Blender, instalar o descargar, gastar créditos, detener ComfyUI y sobrescribir archivos sin copia en Git. La lista completa está en `interfaz/mcp.ts`; lo que no figure en ella también se consulta.

### Qué se lee

Lo decide el archivo `~/.jarvis/voz/MODO`, que contiene una sola palabra. Se consulta en cada respuesta, así que no hace falta reiniciar nada.

| Modo | Qué lee |
| --- | --- |
| `completo` | Toda la respuesta, salvo código y tablas |
| `resumen` | Solo la línea final marcada con 🔊; si falta, las primeras frases |
| `auto` | Enteras las respuestas de hasta 400 caracteres; de las demás, el resumen. Es el modo por defecto si no existe el archivo |

```powershell
Set-Content ~/.jarvis/voz/MODO auto
```

La línea 🔊 la escribe Claude porque así lo pide `CLAUDE.md`, que también define el tono de las respuestas.

### Silenciar

La voz calla mientras exista el archivo `~/.jarvis/voz/SILENCIO`, aunque esté vacío.

```powershell
New-Item ~/.jarvis/voz/SILENCIO
```

Para recuperarla:

```powershell
Remove-Item ~/.jarvis/voz/SILENCIO
```

### Si no suena

Revise `servidor.log` (salida del servidor) y `metricas.jsonl` (tiempos y errores), en `~/.jarvis/voz/logs/`. Con el servidor en marcha, <http://127.0.0.1:8765/estado> muestra su estado.

## Estructura

```text
CLAUDE.md             Personalidad e instrucciones de voz para Claude
interfaz/
  servidor.ts         Une la página, el dictado, Claude y la voz
  memoria.ts          Notas y conversaciones guardadas
  adjuntos.ts         Valida y guarda los archivos que se envían a Claude
  web/                Página: retrato de Jarvis y conversación
  src-tauri/          Ventana de escritorio
  oido/               Transcripción local con Whisper
  maqueta.html        Primera maqueta, con datos de ejemplo y otra figura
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

Git ignora lo que es local de cada equipo. Dentro de `voz/`: los entornos `.venv/`, `modelo/`, `ref/`, `muestras/` y `respaldo/`. En la raíz: `.claude/settings.local.json`.

## Créditos

- [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS), del equipo Qwen de Alibaba: modelo de síntesis y clonación de voz.
- [faster-qwen3-tts](https://github.com/andimarafioti/faster-qwen3-tts), de Andres Marafioti: motor acelerado que usa el servidor.
