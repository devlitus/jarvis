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

Son los del repositorio. Con el [instalador de Windows](#instalador-de-windows) no hace falta preparar nada de esto.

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

## Instalador de Windows

Un solo archivo, para uso personal, que instala la interfaz con su propio Node y [uv](https://docs.astral.sh/uv/). No necesita administrador ni depende del repositorio.

### Generarlo

Requiere lo mismo que compilar la interfaz (Node, pnpm, Rust) y la voz de referencia en `voz/ref/referencia.mp3`, que queda incluida: no lo comparta si no quiere compartir esa voz.

```powershell
pnpm -C interfaz install
pnpm -C interfaz instalador
```

El resultado queda en `interfaz/src-tauri/target/instalador/release/bundle/nsis/`. Node y uv se descargan de sus sitios oficiales, con la versión y el hash fijados en `interfaz/instalador/empaquetar.ts`. Si añade un archivo al programa, inclúyalo en la lista de ese guion.

### Usarlo

Ábralo, acepte y ejecute Jarvis. Como no está firmado, Windows puede avisar de que el editor es desconocido. Instala el programa en `%LOCALAPPDATA%\Jarvis` y crea los accesos directos, el del menú Inicio con Ctrl+Alt+J; sustituyen a los que hubiera creado `accesos.ps1`.

La primera vez, una pantalla muestra cómo se prepara lo que falte:

| Qué | Descarga | Dónde queda |
| --- | --- | --- |
| Python 3.12 y las bibliotecas del oído y de la voz | 3,3 GB | `~/.jarvis/python` y `~/.jarvis/entornos` |
| Modelos de dictado y de voz | 6,1 GB | `~/.jarvis/modelos` |
| Claude Code, con su [instalador oficial](https://code.claude.com/docs/en/setup) | 0,3 GB | `~/.local/bin` |

- Si no hay nada descargado, necesita unos 17 GB libres para prepararse y ocupa después unos 12. Lo comprueba antes de empezar.
- Usa sin modificarlo lo que ya esté completo: `~/.jarvis/voz/entorno`, `~/.jarvis/voz/modelo`, la caché de Hugging Face y Claude Code.
- Cerrar la ventana no la detiene. Si se corta o se sale de Jarvis, continúa al volver a abrirlo. Si algo falla, lo explica y permite reintentar.
- Al final, si hace falta, un botón abre el inicio de sesión de Claude. Es lo único manual, y se hace una sola vez.

Diferencias con el uso desde el repositorio: el registro está en `~/.jarvis/jarvis.log` y la primera carpeta de trabajo es `~/Jarvis`. Los ajustes, la memoria y las carpetas recientes son los mismos. Los dos no pueden estar abiertos a la vez: el segundo muestra la ventana del primero.

Para actualizar, ejecute un instalador nuevo; los cambios hechos a mano en la carpeta del programa se pierden. Al desinstalar no se borra `~/.jarvis`: si no va a usarlo más, bórrelo a mano, sabiendo que contiene la memoria.

## Uso

Abra Claude Code en el repositorio y envíe un mensaje: la respuesta se leerá en voz alta. La primera tarda más, porque hay que cargar el modelo.

### Interfaz

Es una aplicación de escritorio hecha con Tauri 2, que muestra páginas web locales en ventanas propias. Al abrirse arranca `interfaz/servidor.ts` y al salir lo detiene.

Tiene dos formas, que se relevan:

- **Interfaz compacta:** solo la figura de Jarvis, en el centro del escritorio. Es la habitual.
- **Interfaz ampliada:** la conversación, los archivos y los ajustes, a pantalla completa y sin marco ni botones de ventana, cada apartado en un marco con grosor, girado hacia la figura y unido por una línea a un arco graduado que la rodea sobre una base de luz; al aparecer un permiso o un aviso, la figura baja a la base y lo proyecta en el centro. Arriba, una franja muestra los auriculares o el micrófono, el modelo y el consumo de Claude, los ajustes de voz, la carpeta de trabajo y, en ámbar, lo que falle. En una ventana estrecha los apartados se ven sin marco, y no hay arco ni base. Mientras está abierta, la figura se oculta; al cerrarla, vuelve.

El color de la figura indica qué hace: azul, a la espera; verde, escuchando; violeta, pensando; celeste, hablando; ámbar, necesita permiso. Además, por cada subagente en marcha (hasta seis) la recorre una luz violeta, que destella y se apaga cuando termina.

- **Hablar:** mantenga pulsada la tecla Control derecha desde cualquier programa y suéltela para enviar. Si pulsa otra tecla a la vez, se toma por una combinación y no se envía nada. Hablar también interrumpe a Jarvis.
- **Panel:** los permisos, los errores y los dictados dudosos aparecen junto a la figura, con botones, y se retiran al resolverse. Con la interfaz ampliada en primer plano salen dentro de ella; si está detrás de otro programa, en el panel.
- **Abrir la ampliada:** pídaselo a Jarvis o use el icono junto al reloj, que también permite salir.
- **Cerrar la ampliada:** pídaselo a Jarvis o pulse Alt+F4. Cerrarla no cierra Jarvis.
- **Sitio:** si una ventana ocupa el centro, a pantalla completa o no, la figura se retira en pequeño a la esquina inferior derecha y vuelve cuando queda libre. Los clics la atraviesan.

La figura no lleva fondo: el negro es el del escritorio. Si usa otro fondo, se verá detrás. Solo se usa la pantalla principal.

Requiere Node 24 o posterior, pnpm, Rust con las herramientas de C++ de Visual Studio y dos modelos de dictado en la caché de Hugging Face: `Systran/faster-whisper-large-v3` (3,1 GB, para la tarjeta gráfica) y `Systran/faster-whisper-small` (la reserva, para la CPU). Para prepararla:

```powershell
uv sync --project interfaz/oido
interfaz/oido/.venv/Scripts/hf.exe download Systran/faster-whisper-large-v3
interfaz/oido/.venv/Scripts/hf.exe download Systran/faster-whisper-small
pnpm -C interfaz install
pnpm -C interfaz compilar
```

El programa queda en `interfaz/src-tauri/target/release/jarvis.exe`. Guarda la ruta del repositorio, así que hay que volver a compilarlo si se mueve la carpeta. Los cambios en `interfaz/web/` y `servidor.ts` no necesitan compilación: basta con cerrar y abrir.

Para abrirlo desde el escritorio, el menú Inicio o con Ctrl+Alt+J, cree los accesos directos una vez:

```powershell
powershell -ExecutionPolicy Bypass -File interfaz/accesos.ps1
```

Mantenga Control derecha, hable y suelte; en la ventana de conversación sirve también el espaciador. La primera vez se abre esa ventana y pide permiso para el micrófono. Si algo falla, revise `interfaz/jarvis.log`.

- La tecla solo se observa: llega igual al programa que esté usando, y AltGr no la activa. No funciona mientras esté delante un programa abierto como administrador, porque Windows no lo permite. Para usar otra, defina `JARVIS_TECLA` con su [código de Windows](https://learn.microsoft.com/windows/win32/inputdev/virtual-key-codes) en decimal, o 0 para ninguna.
- El micrófono queda abierto mientras Jarvis lo está, para no perder el principio de la frase, y Windows lo muestra en uso. Solo graba desde que se pulsa la tecla, o al pedir un permiso: lo anterior no se guarda ni se analiza. Lo grabado durante una combinación de teclas se descarta.
- Si es Bluetooth, se abre solo para hablar, porque abierto empeora el sonido de los auriculares. En ese caso, espere a que la figura se ponga verde.
- Puede dictar otra frase sin esperar a que se transcriba la anterior: se envían juntas y en orden.
- Lo que no se ha entendido con seguridad no se envía: el panel lo muestra para que lo envíe o lo descarte, y queda en el cuadro de texto de la conversación por si quiere corregirlo.

También funciona sin la aplicación, sin figura ni colocación de ventanas: `pnpm -C interfaz start` y <http://127.0.0.1:8770> en Chrome.

#### Programas alrededor de la figura

Pida a Jarvis que abra un programa, una carpeta o un documento: con la interfaz ampliada cerrada, coloca el primero a la derecha, el segundo a la izquierda y los demás repartiendo la altura. También entiende «ponlo a la izquierda», «ciérralo» (solo lo que ha abierto él, y sin forzarlo) y «deja solo este», que minimiza las demás ventanas sin cerrar ninguna.

Con la interfaz ampliada abierta, lo que abre aparece dentro de ella:

- **Programas y documentos:** su propia ventana, ajustada a un marco en el centro; la figura se aparta a la derecha. Cabe uno: al abrir otro, el anterior se minimiza. Si no admite el tamaño del marco, queda centrada y sobresale. Al cerrar la ampliada se minimiza, y vuelve con ella.
- **Imágenes** (PNG, JPEG, GIF, WebP y BMP): en el propio marco, sin abrir otro programa.
- **Audio** (MP3, WAV, FLAC, OGG y M4A): en un reproductor arriba, en pausa. Suena con su botón o al pedírselo a Jarvis, en cuanto él termina de hablar, y se pausa al empezar a dictar.
- **Carpetas de la carpeta de trabajo:** en el explorador. Las demás, en el Explorador de Windows, dentro del marco.
- Mientras haya un programa en el marco, los permisos y avisos salen solo en el panel, sobre él.
- **Texto y código:** en un editor propio, dentro del marco. Guarda (Ctrl+S) solo lo que está en la carpeta de trabajo y las notas; lo demás es de solo lectura.
- **Notas:** al pedir una nota o el Bloc de notas se crea un `.txt` en `~/.jarvis/notas`, común a todos los proyectos y distinto de la memoria, y se abre en ese editor. Nunca sobrescribe ni borra. Con la ampliada cerrada, o si pide el programa, se usa el de Windows.

- Solo mueve lo que ha abierto él, salvo que le pida otra cosa. Si el programa ya estaba abierto, lo trae al frente sin moverlo.
- Las ventanas de programas abiertos como administrador no se pueden mover: Windows no lo permite, y Jarvis lo dice.
- Abre sin preguntar los programas del menú Inicio, las carpetas y los documentos que no ejecutan nada. Lo demás lo abre con PowerShell, con los permisos de siempre.
- Los títulos de las ventanas abiertas se envían a Anthropic cuando Jarvis las consulta.

Lo ofrece a Claude un servidor MCP (un programa que le da herramientas) dentro del propio `servidor.ts`: `interfaz/escritorio.ts` decide y `jarvis.exe --escritorio` mueve las ventanas.

#### Consumo de Claude

El aro que rodea la figura se llena con lo gastado de la ventana de 5 horas de la suscripción, y debajo se lee el porcentaje y la hora a la que se renueva. Es ámbar desde el 75 % y rojo desde el 90 %; al llegar ahí, Jarvis avisa de viva voz una vez por ventana. La interfaz ampliada lo muestra en la franja superior, junto a «Claude», con un indicador graduado de los mismos colores.

El dato sale de la orden [`/usage`](https://code.claude.com/docs/en/agent-sdk/typescript) de Claude Code, que no gasta cuota. Se consulta al arrancar, cada cinco minutos y después de cada respuesta. Al reiniciar se ve enseguida la última cifra, guardada en `~/.jarvis/uso.json`, si su ventana no se ha renovado. Si no está disponible, no hay aro. Anthropic declara experimental su formato: una actualización de Claude Code podría dejarlo sin dato.

#### Cuentas de Claude

Si existe Claude Account Switcher, el conmutador de cuentas de Claude Desktop, Jarvis usa la cuenta que esté activa en él, `dev` o `jcpm`. Del conmutador solo lee el nombre, en `%LOCALAPPDATA%\ClaudeAccountSwitcher\v2\state.json` (u otra ruta definida en `JARVIS_CONMUTADOR`). Si no puede leerlo o no conoce la cuenta, sigue con la que tenía.

- La cuenta en uso se ve en la franja superior de la interfaz ampliada, junto a Claude. El cambio se aplica en unos segundos; si hay una respuesta, un permiso, un subagente o un comando en segundo plano, cuando terminen.
- `dev` es la sesión habitual de Claude Code, en `~/.claude`. `jcpm` tiene la suya en `~/.jarvis/cuentas/jcpm`, mediante [`CLAUDE_CONFIG_DIR`](https://code.claude.com/docs/en/authentication), y hay que iniciarla una vez: cuando falta, Jarvis lo dice y el panel y la franja superior muestran «Iniciar sesión». En el navegador, compruebe que entra con esa cuenta.
- La conversación continúa al cambiar, así que lo ya hablado se envía también a la otra cuenta. Si no se puede continuar, Jarvis avisa y empieza una nueva.
- Las dos comparten el `CLAUDE.md` global, las reglas, las conversaciones, la memoria de los proyectos y los ajustes de la lista `AJUSTES`, en `interfaz/cuentas.ts`. No comparten la sesión, los plugins ni las skills.

#### Explorador

La columna izquierda de la interfaz ampliada muestra la carpeta de trabajo: navegar, filtrar, abrir, pasar a la conversación, copiar, mover, renombrar, borrar y crear carpetas. En ventanas estrechas no aparece. Está en `interfaz/explorador.ts`.

- Solo ve y cambia lo que hay dentro de la carpeta de trabajo, y no sigue los enlaces que salen de ella.
- Nunca sobrescribe.
- Borrar es siempre mandar a la papelera. No borra lo que está en una unidad sin papelera o lo que pasa del 90 % de su tamaño máximo, porque Windows lo destruiría sin avisar.
- Lo que se abre desde él, con doble clic o pidiéndoselo a Jarvis, aparece dentro de la interfaz ampliada, aunque su programa ya estuviera abierto. Con ella cerrada, en su ventana de Windows.
- Antes de abrir un programa o un guion, pregunta, y lo lanza en Windows, fuera del marco.
- Lo que hace usted en él no pide permiso.

Jarvis también puede manejarlo: mostrar una carpeta o un archivo, abrir documentos (nada que pueda ejecutarse), crear, renombrar, copiar, mover, borrar, y ver, restaurar y vaciar lo borrado desde él, siempre dentro de la carpeta de trabajo y con el panel siguiendo la carpeta y la selección. Lo hace al momento, salvo:

- Borrar y vaciar la papelera, que se consultan siempre.
- Crear, renombrar, copiar o mover cuando afecta a la configuración (lo que empieza por «.»), a los archivos que deciden los permisos de Jarvis o a una carpeta que los contiene, y cualquier cambio si la carpeta de trabajo es muy amplia.
- Lo borrado que estaba fuera de la carpeta de trabajo o en su configuración no lo restaura él: hágalo desde la papelera.

Junto a él, una papelera: lo borrado entra volando y, al pulsarla, se ve la lista con «Restaurar». Solo recoge lo borrado desde este explorador, desde cualquier carpeta de trabajo, y lo anota en `~/.jarvis/papelera.json`. Restaurar no sobrescribe ni crea carpetas. Está en `interfaz/papelera.ts`.

«Vaciar», al pie de esa lista, elimina para siempre, tras confirmarlo, solo lo anotado ahí: el resto de la papelera de Windows no se toca. Claude también puede hacerlo, con lo que estaba dentro de la carpeta de trabajo, y siempre lo consulta antes. Lo que ya no coincide con lo anotado no se elimina.

#### Carpeta de trabajo

Jarvis puede trabajar en cualquier carpeta. Se elige en la franja superior de la interfaz ampliada, que recuerda las últimas. Al volver a una, continúa su última conversación, si la cuenta en uso la conserva; la pantalla no recupera lo ya dicho. La voz y el carácter son de Jarvis, así que no dependen de la carpeta; el `CLAUDE.md` y los hooks que haya en ella también se aplican, por lo que conviene abrir solo carpetas de confianza.

En una carpeta muy amplia (un disco entero, la del usuario o las del sistema) pregunta antes de cada cambio de archivos, salvo en la [zona de trabajo](#zona-de-trabajo). En una sin Git pregunta más, porque lo que se borre no se puede recuperar.

En la aplicación de escritorio también se cambia de palabra: «vamos al proyecto mi-proyecto», o con su ruta completa; si pide una conversación nueva, la empieza. El cambio ocurre cuando termina de responder.

- Busca el nombre entre las carpetas recientes y, si no está, junto a ellas y en la raíz de sus discos, sin distinguir tildes, mayúsculas ni separadores. Si hay varias, pregunta cuál. No crea carpetas.
- A una reciente cambia sin preguntar. A cualquier otra pide un «permítelo», porque allí modificará archivos sin preguntar.
- No cambia de palabra a carpetas muy amplias, de red, cuyo nombre o el de alguna superior empiece por `.` o `$`, ni a las de datos de Jarvis.
- No cambia con subagentes o comandos en marcha. Lo que diga mientras cambia se envía ya en el proyecto nuevo; interrumpir la respuesta anula el cambio.

#### Cambio de sesión

En cualquier carpeta, cuando la conversación ocupa el 30 % de la ventana de contexto (lo que el modelo puede tener presente a la vez), Jarvis pasa solo a una sesión nueva. Al acabar la respuesta, y sin subagentes ni comandos en marcha, escribe un resumen de lo hecho, lo decidido y lo pendiente, con el que empieza la siguiente, y avisa en una frase.

- Lo que diga mientras tanto se envía ya en la sesión nueva. Esc cancela el cambio, que se vuelve a intentar tras la próxima respuesta; también si falla el resumen.
- El resumen no lo recoge todo: la conversación íntegra sigue en la [memoria](#memoria).
- `JARVIS_LIMITE_CONTEXTO` cambia el tanto por ciento.

Los ajustes, los registros de la voz, la conversación de cada carpeta (`conversaciones.json`) y lo que genera ComfyUI se guardan en `~/.jarvis`. Para usar otra ubicación, defina `JARVIS_DATOS`.

#### Memoria

Es común a todas las carpetas y se guarda en `~/.jarvis/memoria`, sin cifrar, hasta que la borre:

- `notas.md`: el índice, con lo que debe tener siempre presente y una línea por tema. Es lo único que lee al empezar cada conversación.
- `temas/`: una nota por tema, con su estado y sus pendientes; lo terminado pasa a `resuelto.md`. Jarvis anota en el momento y abre solo las que necesita.
- `conversaciones/`: cada conversación mantenida a través de Jarvis, íntegra. Solo las consulta cuando las notas no bastan. De los adjuntos se guarda el nombre, no una copia.

Son archivos Markdown: puede abrirlos y corregirlos con cualquier editor.

La memoria es solo local y no debe subirse a ningún repositorio: un `.gitignore` en `~/.jarvis` hace que Git la ignore, y Jarvis tiene prohibido añadirla con sus comandos.

Se copia sola en `D:\copias de Jarvis` (u otra ruta definida en `JARVIS_COPIA`) al arrancar, al cambiar de carpeta y al cerrar. Hay una carpeta por día, con la última copia de ese día, y se conservan las 30 más recientes. Lo que borre seguirá en las copias de días anteriores hasta que caduquen.

Para borrar conversaciones, pídaselo: la orden se muestra en pantalla para que la confirme. Las sesiones de Claude Code en terminal no se guardan aquí. Lo que Jarvis lee de la memoria se envía a Anthropic, como el resto de la conversación.

#### Permisos

Claude lee, crea y modifica los archivos del proyecto y ejecuta comandos de PowerShell sin preguntar; la conversación anota cada acción. Pide permiso para:

- Reescribir un archivo, o borrar un fragmento, si lo que se pierde no está guardado en Git.
- Modificar los archivos de Jarvis que deciden estos permisos (`PROTEGIDOS`, en `interfaz/servidor.ts`).
- Modificar la configuración (`.git`, `.claude`, `~/.jarvis/cuentas`…) o archivos de fuera del proyecto y de la [zona de trabajo](#zona-de-trabajo), salvo sus notas de memoria (`~/.jarvis/memoria/notas.md`, `~/.jarvis/memoria/temas/*.md` y `~/.claude/projects/*/memory/*.md`) y el modo de lectura (`~/.jarvis/voz/MODO`).
- Ejecutar los comandos destructivos de la lista `DESTRUCTIVOS`, en `interfaz/servidor.ts`: borrar archivos, descartar cambios de Git, `push --force`…

El resto de los comandos los revisa el modo automático de Claude Code. La lista no lo cubre todo: un script o una llamada a .NET que borre archivos puede ejecutarse sin preguntar.

Los demás archivos del programa de Jarvis (`interfaz/` y `voz/`) los modifica sin preguntar, aunque no estén en Git y aunque haya otra carpeta abierta. Antes guarda una copia en `~/.jarvis/copias`, en una carpeta con la fecha y la hora (en UTC); para volver atrás, cópiela sobre el archivo. Conserva las 300 últimas. Los cambios hechos con comandos no dejan copia.

Cuando pide permiso, el panel y la ventana muestran el cambio o la orden completa. Puede contestar con los botones del panel o de viva voz: lo pregunta en voz alta y escucha la respuesta sin pulsar nada:

- «Sí», «vale», «te doy permiso»: aprueba ese cambio.
- «Sí a todo»: aprueba ese cambio y todos los siguientes, sea cual sea el archivo (también la configuración, lo que esté fuera del proyecto y los permisos de Jarvis), hasta que se cierre Jarvis o se cambie de carpeta. No incluye los comandos destructivos ni `~/.jarvis/zona.json`.
- «No», o «no, mejor…» seguido de lo que prefiera: rechaza el cambio y Claude recibe la indicación.
- Los comandos destructivos exigen una frase explícita, como «permítelo» o «adelante»: un «sí» suelto no basta.

La pregunta no interrumpe lo que Jarvis esté diciendo: suena al terminar. Si hay varias peticiones, pregunta de una en una. Si la respuesta no se entiende, vuelve a preguntar. Si no contesta, la petición sigue pendiente: mantenga Control derecha para responder cuando quiera.

##### Zona de trabajo

Por defecto, los cambios fuera de la carpeta abierta se consultan. Para que Jarvis trabaje también en otros proyectos sin cambiar de carpeta, cree `~/.jarvis/zona.json` y reinícielo:

```json
{ "raices": ["X:\\"], "excluidas": ["X:\\privado", "X:\\trabajo\\cliente"] }
```

- `raices`: discos locales o carpetas donde puede crear y editar archivos con las mismas reglas que en el proyecto abierto.
- `excluidas`: carpetas de esas raíces donde se sigue consultando. Ponga `[]` si no hay ninguna.

Las dos claves son obligatorias, con rutas absolutas y `\\` en lugar de `\`. Si el archivo falta o algo no es válido, no hay zona; el motivo queda en el registro.

Dentro de la zona se consulta siempre:

- La configuración: todo lo que tenga un tramo que empiece por punto (`.git`, `.claude`, `.env`…).
- Reescribir o vaciar un archivo que no esté guardado en el Git de su propio repositorio. Antes de otras ediciones de un archivo así se guarda una copia en `~/.jarvis/copias`, dentro de `zona`.
- Los archivos sueltos en la raíz de un disco, las carpetas del sistema, las de programas y las de datos y copias de Jarvis.
- Lo que, a través de un enlace, quede fuera de la zona o en una carpeta excluida, los archivos con enlaces duros y las rutas de red.

Abrir con la herramienta de lectura un archivo de una carpeta excluida también se consulta. Los comandos de PowerShell siguen sus propias reglas: la exclusión no los limita, ni al leer ni al escribir. Al empezar cada conversación, las carpetas de la zona que no estén excluidas se añaden a las de trabajo de Claude Code.

##### Dictado

El dictado se transcribe en el propio equipo, con la tarjeta gráfica: unos 0,3 s por frase y 1,7 GB de VRAM en una RTX 4070. Necesita el entorno `voz/rapido/.venv`, del que toma las bibliotecas de CUDA. Si no puede usarla, recurre a la CPU con el modelo pequeño, más lento y menos preciso; para forzarlo, defina `JARVIS_OIDO=cpu`. El texto va a Claude Code (`claude -p`), que usa los límites de la suscripción. El modelo y el esfuerzo se cambian con las variables `JARVIS_MODELO` (`claude-opus-5-6` por defecto) y `JARVIS_ESFUERZO` (`medium`).

Si se agota el límite de uso de Claude, Jarvis lo dice en español, con la hora a la que vuelve (`interfaz/limite.ts`). Ese aviso no necesita a Claude.

### Archivos

Abra la conversación, arrastre un archivo a cualquier parte de la ventana o cópielo en el Explorador y péguelo con Ctrl+V, que también sirve para capturas. Aparece en «Archivos» y se envía con el siguiente mensaje, dictado o escrito: primero se añade y después se habla. Pulsar Enviar sin escribir nada envía solo los archivos.

- Admite texto y código, PNG, JPEG, GIF, WebP, PDF y notebooks: lo que Claude Code puede abrir. Word, Excel y otros binarios se rechazan.
- Hasta 5 archivos por mensaje, de 20 MB cada uno.
- Claude trabaja con una copia temporal, no con el original. Las copias se guardan en `%TEMP%\jarvis-adjuntos-8770` y se borran al volver a abrir Jarvis.
- El contenido que Claude lee se envía a Anthropic y puede quedar en el historial local de Claude Code.
- Un archivo ajeno puede contener instrucciones ocultas, y Claude aplica cambios y ejecuta comandos no destructivos sin preguntar. Añada solo archivos de confianza.

#### Blender y ComfyUI

Además de los suyos, el del escritorio y el del [sandbox](#sandbox), Jarvis usa estos dos servidores MCP y ningún otro. Los busca al empezar cada conversación: la extensión de Blender de la aplicación de Claude y `comfy-mcp.exe`, de Python. Para indicar otra ruta, defina `JARVIS_BLENDER_MCP` o `JARVIS_COMFY_MCP`. Si falta uno, Jarvis sigue funcionando; la franja superior no lo muestra, pero puede preguntárselo.

Consultar, capturar, renderizar y generar con modelos locales no pide permiso. Sí lo piden, y exigen un «permítelo»: ejecutar código en Blender, instalar o descargar, gastar créditos, detener ComfyUI y sobrescribir archivos sin copia en Git. La lista completa está en `interfaz/mcp.ts`; lo que no figure en ella también se consulta.

#### Sandbox

Para probar código ajeno sin ejecutarlo en Windows, Jarvis y sus subagentes disponen de un sandbox: un contenedor de Docker (un Linux aislado) que se crea para cada encargo y se borra al terminar, también si falla, se cancela o se agota el tiempo. Solo entra ahí la orden que se prueba; Claude sigue en Windows. Está en `interfaz/sandbox.ts`.

La interfaz ampliada muestra cada ejecución como una cápsula de vidrio junto a la figura, a su derecha y, si hay dos, también a su izquierda, con el entorno y la fase: arrancando, instalando o ejecutando. Al terminar se deshace en partículas verdes si la orden acabó con el código 0, o rojas si no; cancelada, se desvanece. La figura compacta no cambia.

Necesita WSL2 con Ubuntu y, dentro, Docker (probado con la versión 29), utilizable por su usuario sin `sudo`. Usa la distribución predeterminada de WSL; para otra, defina `JARVIS_SANDBOX_WSL`. Ubuntu se arranca solo al usarlo, y con él los contenedores que tenga configurados para iniciarse. Sin Ubuntu o Docker, Jarvis funciona igual y avisa al intentarlo. La primera vez descarga las imágenes oficiales de Node (90 MB) y de Python (46 MB).

- **Aislamiento:** sin red, sin acceso a los discos ni a Ubuntu, sin administrador y con topes: 3 GB de memoria, 2 procesadores, 512 procesos, 1 GB para los archivos y 10 minutos. Claude no puede cambiar estas opciones. Como máximo hay dos a la vez.
- **Qué entra:** una copia de los archivos indicados, hasta 200 MB, sin `.git`, `node_modules`, enlaces ni archivos que suelen llevar credenciales (`.env`, `.npmrc`, claves…); Claude recibe la lista de lo que falta. De las carpetas excluidas de la [zona de trabajo](#zona-de-trabajo) no se copia nada.
- **Qué sale:** el texto, recortado, y los archivos nuevos o modificados, en una carpeta de `~/.jarvis/sandbox`. Los originales no cambian. Se descartan los enlaces y los nombres peligrosos en Windows, y se conservan los 20 últimos resultados.
- **Permisos:** sin red y con archivos del proyecto o de la zona no pregunta. Pide un «permítelo» para copiar archivos de otro sitio y para instalar dependencias.
- **Dependencias:** se instalan antes, en otro contenedor que solo llega a los registros de npm o de PyPI a través de un intermediario, y no a Windows, a Ubuntu ni a la red local. La orden se ejecuta después, ya sin red.

Límites:

- No es una garantía ante código hostil avanzado: el contenedor comparte el núcleo de Linux con Ubuntu, y un fallo del núcleo o de Docker permitiría salir de él. Para algo que crea malicioso, use un equipo aparte.
- Un paquete malicioso podría enviar a internet, mientras se instala, los archivos copiados. La detección de credenciales va por el nombre del archivo, no por su contenido.
- No sirve para programas de Windows.
- Lo que devuelve no es de fiar: revíselo antes de abrirlo.

`pnpm -C interfaz probar` lo comprueba con contenedores reales, en un par de minutos.

#### Subagentes

Jarvis coordina y puede encargar trabajo a subagentes (ayudantes que resuelven un encargo aparte), en segundo plano, mientras se sigue conversando: `rapido` (Haiku, esfuerzo bajo), `tecnico` (Sonnet, medio) y `experto` (Opus, alto), definidos en `interfaz/agentes.ts`. La conversación anota cada encargo. El coordinador usa Opus 5.6 con esfuerzo medio (`JARVIS_MODELO` y `JARVIS_ESFUERZO`). Si un encargo usa un modelo superior al suyo, pide permiso. Los subagentes siguen las mismas reglas de permisos y consumen cuota de la suscripción.

En un repositorio, un encargo que modifique archivos puede hacerse en un worktree (una copia de trabajo con su propia rama, en `.claude\worktrees`), para que varios agentes no se pisen. La copia parte del último commit local, sin lo que esté sin confirmar, y el agente deja ahí su commit. En otro repositorio de la zona de trabajo, la copia la crea antes Jarvis con `git worktree add`. Editar dentro de la copia sigue las reglas del proyecto; incorporar la rama o quitar la copia se pregunta siempre.

Dictar o escribir no los interrumpe; el mensaje espera a que Jarvis termine la frase en curso. Esc mientras Jarvis responde los cancela.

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
  proyectos.ts        Busca el proyecto que se pide y recuerda su conversación
  agentes.ts          Subagentes: modelo y esfuerzo de cada uno
  worktrees.ts        Copias de trabajo de Git para los subagentes
  zona.ts             Zona de trabajo: dónde se edita sin preguntar, además de la carpeta abierta
  adjuntos.ts         Valida y guarda los archivos que se envían a Claude
  explorador.ts       Explorador de la carpeta de trabajo
  papelera.ts         Lo borrado desde él: cómo restaurarlo o eliminarlo
  preparacion.ts      Localiza los programas y, instalado, descarga lo que falte
  modelos.ts          Modelos que se descargan, con su versión y su hash
  instalador/         Genera el instalador de Windows
  escritorio.ts       Herramientas para abrir y colocar programas
  escenario.ts        Lo que se abre dentro de la interfaz ampliada
  notas.ts            Las notas del usuario
  sandbox.ts          Ejecución de código ajeno en un contenedor desechable
  sandbox-tar.ts      Qué archivos entran y salen de él
  pruebas/            Pruebas automáticas
  uso.ts              Consumo de la ventana de 5 horas de Claude
  cuentas.ts          Cuenta de Claude en uso y qué comparte con la otra
  web/                Páginas: conversación, figura y panel
  src-tauri/          Aplicación de escritorio: figura, tecla para hablar, icono y ventanas
  oido/               Transcripción local con Whisper
voz/
  servidor.py         Servidor local de síntesis y reproducción
  pronunciacion.json  Palabras que se leen de otra forma: "Git" como "Guit"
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
