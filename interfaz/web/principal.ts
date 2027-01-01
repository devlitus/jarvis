import { hayArchivos, resolverArchivos, tomarArchivos } from "./archivos.ts";
import { escena, type Estado } from "./escena.ts";
import { interpretar } from "./respuesta.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const quieto = matchMedia("(prefers-reduced-motion: reduce)");
const NOTAS: Record<string, string> = {
  auto: "Lee enteras las respuestas cortas y resume las largas.",
  resumen: "Lee solo una o dos frases de cada respuesta.",
  completo: "Lee toda la respuesta, salvo código y tablas.",
};
const HERRAMIENTAS: Record<string, string> = { Read: "Leyendo un archivo", Glob: "Buscando archivos", Grep: "Buscando en el proyecto", Edit: "Preparando un cambio", Write: "Preparando un archivo", PowerShell: "Preparando un comando", ToolSearch: "Buscando herramientas" };
const LETRAS_POR_SEGUNDO = 17.3; // ritmo medido de la voz: sirve para iluminar las palabras a su paso
const ESPERA_VOZ_MS = 30_000;

/* ---------- Estado y textos ---------- */
let cifrado = 0, rotulado = "";
function rotular(texto: string) {
  if (texto === rotulado) return;
  rotulado = texto;
  clearInterval(cifrado);
  if (quieto.matches) { $("estado").textContent = texto; return; }
  let n = 0;
  cifrado = window.setInterval(() => {
    n += .8;
    $("estado").textContent = [...texto].map((c, i) => i < n || c === " " ? c : "·:/<>+=|"[Math.random() * 8 | 0]).join("");
    if (n >= texto.length) clearInterval(cifrado);
  }, 28);
}
function poner(estado: Estado, rotulo: string, frase = "", oida = false) {
  document.body.classList.remove(escena.estado);
  document.body.classList.add(estado);
  escena.estado = estado;
  escena.nivel = 0;
  $("cambio").hidden = !permisos.length; // la propuesta sigue a la vista mientras se contesta
  rotular(rotulo);
  $("frase").textContent = frase;
  $("frase").classList.toggle("oida", oida);
  $<HTMLButtonElement>("callar").disabled = estado !== "hablando" && estado !== "pensando";
}
function anotar(clase: "yo" | "jarvis" | "aviso", texto: string) {
  const p = document.createElement("p");
  p.className = clase;
  p.textContent = texto;
  if (clase !== "aviso") escena.palabras += texto.split(/\s+/).length;
  $("mensajes").append(p);
  const todos = [...$("mensajes").children] as HTMLElement[];
  todos.forEach((x, i) => x.style.setProperty("--n", String(todos.length - 1 - i)));
  $("mensajes").scrollTop = $("mensajes").scrollHeight;
}
// El último mensaje sigue a la vista aunque cambie el tamaño de la ventana.
new ResizeObserver(() => { $("mensajes").scrollTop = $("mensajes").scrollHeight; }).observe($("mensajes"));
function avisar(texto: string) {
  esperando = false;
  anotar("aviso", texto);
  reposar("A la espera", texto);
}

/* ---------- Piezas ---------- */
type Pieza = { situacion: "cargando" | "lista" | "error"; detalle: string };
const piezas: Record<string, Pieza> = { micro: { situacion: "cargando", detalle: "Pedirá permiso la primera vez" } };
const NOMBRES: Record<string, string> = { micro: "Micrófono", oido: "Transcripción", claude: "Claude", voz: "Voz", blender: "Blender", comfyui: "ComfyUI" };
function pintarPiezas() {
  $("piezas").replaceChildren(...Object.keys(NOMBRES).filter(k => piezas[k]).map(k => {
    const li = document.createElement("li"), detalle = document.createElement("span");
    li.className = piezas[k].situacion;
    li.textContent = NOMBRES[k];
    detalle.textContent = piezas[k].detalle;
    li.append(detalle);
    return li;
  }));
}
function situar(pieza: string, situacion: Pieza["situacion"], detalle: string) {
  piezas[pieza] = { situacion, detalle };
  pintarPiezas();
}
navigator.permissions.query({ name: "microphone" as PermissionName }).then(p => {
  const ver = () => {
    if (p.state === "granted") situar("micro", "lista", "Permitido");
    if (p.state === "denied") situar("micro", "error", "Bloqueado: permítalo en el icono de la barra de direcciones");
  };
  p.onchange = ver;
  ver();
}).catch(() => {});

/* ---------- Servidor ---------- */
const pedir = (ruta: string, cuerpo: BodyInit) => fetch(ruta, { method: "POST", body: cuerpo });
let esperando = false; // hay una respuesta de Claude pendiente, o su voz
let relojVoz = 0;
async function enviar(texto: string) {
  anotar("yo", texto || "Archivos sin mensaje");
  esperando = true;
  clearTimeout(relojVoz);
  poner("pensando", "Pensando", texto, true);
  const adjuntos = await tomarArchivos();
  if (!texto && !adjuntos.length) return avisar("No he podido preparar los archivos.");
  const r = await pedir("/mensaje", JSON.stringify({ texto, adjuntos })).catch(() => undefined);
  resolverArchivos(adjuntos, r?.ok ? "enviados" : r?.status === 422 ? "perdidos" : "pendientes");
  if (r?.status === 422) avisar("No he enviado el mensaje: los archivos ya no estaban disponibles.");
  else if (!r?.ok) avisar("No he podido enviar el mensaje. ¿Sigue en marcha el servidor de la interfaz?");
}
function callar() {
  esperando = false;
  clearTimeout(relojVoz);
  if (escena.estado === "hablando" || escena.estado === "pensando") poner("reposo", "A la espera");
  return pedir("/callar", "{}").catch(() => {});
}

let palabras: { i: HTMLElement; hasta: number }[] = [], frases: { texto: string; desde: number }[] = [], fraseActual = -1;
function empezarVoz(texto: string) {
  let desde = 0;
  frases = texto.split(/(?<=[.?!…])\s+|\n+/).map(f => { const r = { texto: f, desde }; desde += f.length + 1; return r; });
  fraseActual = -1;
  poner("hablando", "Hablando");
  iluminar(0);
}
function iluminar(segundos: number) {
  const letra = segundos * LETRAS_POR_SEGUNDO;
  const n = Math.max(0, frases.findLastIndex(f => f.desde <= letra));
  if (n !== fraseActual && frases[n]) {
    fraseActual = n;
    let hasta = frases[n].desde;
    palabras = frases[n].texto.split(/\s+/).map(p => {
      const i = document.createElement("i");
      i.textContent = p;
      const palabra = { i, hasta };
      hasta += p.length + 1;
      return palabra;
    });
    $("frase").replaceChildren(...palabras.flatMap(p => [p.i, " "]));
  }
  for (const p of palabras) p.i.classList.toggle("dicha", p.hasta <= letra);
}

let retraso = .1;
function alSonar(e: any) {
  if (e.retraso) retraso = e.retraso;
  // La tarjeta de sonido tarda un instante en reproducir lo que recibe: la imagen espera lo mismo.
  setTimeout(() => {
    if (grabacion) return;
    if (permisos.length) { // el aviso hablado no tapa la petición; al terminar, se escucha la respuesta
      escena.nivel = e.fase === "nivel" ? e.nivel : 0;
      if (e.fase === "inicio") avisoSonando = e.propia;
      if (e.fase === "fin" && avisoSonando) { avisoSonando = false; escuchar(true); }
      return;
    }
    if (e.fase === "inicio") {
      if (e.propia) { esperando = false; clearTimeout(relojVoz); }
      empezarVoz(e.texto);
    } else if (escena.estado === "hablando") {
      if (e.fase === "nivel") { escena.nivel = e.nivel; iluminar(e.sonado); }
      else if (esperando) poner("pensando", "Pensando");
      else poner("reposo", "A la espera");
    }
  }, e.fase === "fin" ? 0 : retraso * 1000);
}
function alResponder(e: { bien: boolean; texto: string }) {
  if (!e.bien) return avisar(e.texto);
  const visible = e.texto.split("\n").filter(l => !l.includes("🔊")).join("\n").trim() || e.texto.replace("🔊", "").trim();
  anotar("jarvis", visible);
  if (!esperando) return;
  if (!$<HTMLInputElement>("voz").checked) { esperando = false; return poner("reposo", "Voz desactivada", visible); }
  poner("pensando", "Preparando la voz");
  relojVoz = window.setTimeout(() => {
    esperando = false;
    poner("reposo", "La voz no ha respondido", visible);
  }, ESPERA_VOZ_MS);
}

const eventos = new EventSource("/eventos");
eventos.onmessage = m => {
  const e = JSON.parse(m.data);
  if (e.tipo === "inicio") {
    Object.assign(piezas, e.piezas);
    pintarPiezas();
    mostrarAjustes(e.ajustes);
    mostrarCarpeta(e.carpeta);
    permisos.splice(0, Infinity, ...e.permisos);
    if (permisos.length) { esperando = true; mostrarPermiso(); }
    else if (escena.estado === "permiso") poner("reposo", "A la espera");
  }
  if (e.tipo === "pieza") situar(e.pieza, e.situacion, e.detalle);
  if (e.tipo === "voz") alSonar(e);
  if (e.tipo === "carpeta") {
    mostrarCarpeta(e.carpeta);
    $("mensajes").replaceChildren(); // empieza una conversación nueva
    poner("reposo", "A la espera", `Trabajo en ${e.carpeta.nombre}.`);
  }
  if (e.tipo === "permiso") {
    permisos.push(e.permiso);
    if (!grabacion && permisos.length === 1) {
      mostrarPermiso();
      if (!$<HTMLInputElement>("voz").checked) escuchar(true); // sin aviso hablado, se escucha ya
    }
  }
  if (e.tipo === "permitido") { anotar("yo", `Permitido: ${e.archivo}`); if (escena.estado === "pensando") rotular(`Modificando ${e.archivo.split("/").at(-1)}`); }
  if (e.tipo === "ejecutado") anotar("yo", `${e.bien ? "Ejecutado" : "Sin éxito"}: ${e.orden}`);
  if (e.tipo === "permiso-resuelto") resolverPermiso(e.id);
  if (e.tipo === "respuesta") alResponder(e);
  if (e.tipo === "actividad" && escena.estado === "pensando") rotular(HERRAMIENTAS[e.herramienta] ?? (/^mcp__(blender|comfyui)__/.test(e.herramienta) ? `Usando ${NOMBRES[e.herramienta.split("__")[1]]}` : "Trabajando"));
};
eventos.onerror = () => { for (const k of ["oido", "claude", "voz", "blender", "comfyui"]) situar(k, "error", "Sin conexión con el servidor"); };

/* ---------- Permisos ---------- */
type Permiso = { id: string; herramienta: string; archivo: string; antes: string; despues: string; nota: string; orden: boolean; titulo?: string };
const permisos: Permiso[] = [];
const REPETICIONES = 2; // veces que vuelve a preguntar antes de esperar en silencio
let dudas = 0;
let avisoSonando = false; // solo se escucha la respuesta cuando la pregunta ha sonado entera
function callarVoz() {
  avisoSonando = false;
  pedir("/callar", '{"soloVoz":true}').catch(() => {});
}

/** Muestra las líneas que cambian, con tres de contexto a cada lado. */
function pintarCambio(antes: string, despues: string) {
  const a = antes ? antes.split(/\r?\n/) : [], b = despues ? despues.split(/\r?\n/) : [];
  let i = 0, j = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const linea = (clase: string, texto: string) => Object.assign(document.createElement("span"), { className: clase, textContent: texto });
  $("cambio-texto").replaceChildren(
    ...(i > 3 ? [linea("salto", `  … ${i - 3} líneas sin cambios`)] : []),
    ...a.slice(Math.max(0, i - 3), i).map(x => linea("", "  " + x)),
    ...a.slice(i, a.length - j).map(x => linea("quita", "- " + x)),
    ...b.slice(i, b.length - j).map(x => linea("pone", "+ " + x)),
    ...a.slice(a.length - j).slice(0, 3).map(x => linea("", "  " + x)),
    ...(j > 3 ? [linea("salto", `  … ${j - 3} líneas sin cambios`)] : []),
  );
}
function tituloPermiso() {
  const p = permisos[0];
  if (p.titulo) return p.titulo;
  const accion = p.orden ? "Ejecutar" : p.herramienta === "Edit" || p.antes ? "Modificar" : p.herramienta === "Write" ? "Crear" : p.herramienta;
  return `${accion} ${p.archivo}`;
}
function mostrarPermiso(aviso = "") {
  const p = permisos[0], orden = p.orden;
  poner("permiso", "Necesito su permiso", tituloPermiso());
  const ayuda = orden ? "Diga «permítelo» o «no»." : "Diga «sí», «no», «sí a todo», o «no» y lo que prefiera.";
  $("cambio-nota").textContent = [aviso, p.nota, ayuda].filter(Boolean).join(" ");
  // Un comando se muestra entero y con ajuste de línea: nada queda oculto a un lado.
  if (orden) $("cambio-texto").replaceChildren(Object.assign(document.createElement("span"), { className: "orden", textContent: p.despues }));
  else pintarCambio(p.antes, p.despues);
}
/** Vuelve a lo que estuviera pendiente: un permiso o nada. */
function reposar(rotulo = "A la espera", frase = "") {
  if (permisos.length) mostrarPermiso();
  else poner("reposo", rotulo, frase);
}
async function decidir(permitir: boolean, mensaje = "", todo = false) {
  const p = permisos[0];
  if (!p) return;
  callarVoz();
  if (grabacion?.automatica) grabacion.parar?.();
  dudas = 0;
  anotar("yo", mensaje || `${permitir ? todo ? "Todo permitido, desde" : "Permitido" : "No permitido"}: ${p.archivo}`);
  const r = await pedir("/permiso", JSON.stringify({ id: p.id, permitir, mensaje, todo })).catch(() => undefined);
  if (!r) avisar("No he podido enviar su decisión. ¿Sigue en marcha el servidor de la interfaz?");
}
async function contestarPermiso(texto: string) {
  const p = permisos[0], comando = p.orden, respuesta = interpretar(texto, comando);
  if (respuesta === "si" || respuesta === "todo") return decidir(true, "", respuesta === "todo");
  if (respuesta === "no") return decidir(false);
  if (respuesta === "correccion") return decidir(false, texto);
  // No está claro: el cambio sigue pendiente y se vuelve a preguntar.
  mostrarPermiso(`He oído «${texto}».`);
  if (dudas++ < REPETICIONES) await pedir("/repetir", JSON.stringify({ id: p.id, comando: respuesta === "comando" })).catch(() => {});
}
function resolverPermiso(id: string) {
  const n = permisos.findIndex(p => p.id === id);
  if (n < 0) return;
  permisos.splice(n, 1);
  dudas = 0;
  if (escena.estado !== "permiso" && escena.estado !== "pensando") return;
  if (permisos.length) mostrarPermiso();
  else if (esperando) poner("pensando", "Pensando");
  else poner("reposo", "A la espera");
}

/* ---------- Dictado ---------- */
type Grabacion = { suelto: boolean; automatica: boolean; parar?: () => void };
const SILENCIO_MS = 1000, SIN_VOZ_MS = 7000, MAXIMO_MS = 20_000, UMBRAL = .012; // para saber cuándo ha terminado de contestar
let grabacion: Grabacion | undefined;

/** Dicta mientras se mantiene la tecla; en automático, hasta que el usuario calla. */
async function escuchar(automatica = false) {
  if (grabacion) { if (!automatica) grabacion.automatica = false; return; } // la tecla toma el mando
  const consultado = permisos[0]?.id;
  // También calla a las demás sesiones: la voz es una sola y se harían esperar.
  if (!consultado) callar();
  else if (!automatica) callarVoz();
  const esta: Grabacion = grabacion = { suelto: false, automatica };
  let flujo: MediaStream | undefined, contexto: AudioContext | undefined;
  try {
    poner("pensando", "Abriendo el micrófono", consultado ? tituloPermiso() : "");
    flujo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    situar("micro", "lista", flujo.getAudioTracks()[0].label || "Permitido");
    if (esta.suelto) { grabacion = undefined; return reposar("Micrófono listo", "Mantenga pulsado hasta terminar de hablar."); }

    contexto = new AudioContext();
    const analizador = contexto.createAnalyser(), muestras = new Float32Array(1024);
    analizador.fftSize = 1024;
    contexto.createMediaStreamSource(flujo).connect(analizador);
    const trozos: Blob[] = [], grabadora = new MediaRecorder(flujo);
    grabadora.ondataavailable = e => trozos.push(e.data);
    const fin = new Promise(r => { grabadora.onstop = r; });
    grabadora.start();
    const inicio = performance.now();
    poner("escuchando", "Le escucho", consultado ? tituloPermiso() : "");
    let ultimaVoz = 0;
    const medidor = setInterval(() => {
      analizador.getFloatTimeDomainData(muestras);
      const volumen = Math.sqrt(muestras.reduce((s, x) => s + x * x, 0) / muestras.length), ahora = performance.now();
      escena.nivel = Math.min(1, volumen * 7);
      if (volumen > UMBRAL) ultimaVoz = ahora;
      const callado = ultimaVoz ? ahora - ultimaVoz > SILENCIO_MS : ahora - inicio > SIN_VOZ_MS;
      if (esta.automatica && (callado || ahora - inicio > MAXIMO_MS)) esta.parar?.();
    }, 40);
    await new Promise<void>(r => { esta.parar = r; if (esta.suelto) r(); });
    await new Promise(r => setTimeout(r, 250)); // no cortar la última sílaba
    clearInterval(medidor);
    grabadora.stop();
    await fin;
    // Se cierra enseguida: con el micrófono abierto, los auriculares Bluetooth suenan peor.
    flujo.getTracks().forEach(t => t.stop());
    grabacion = undefined;
    if (esta.automatica && !ultimaVoz) return reposar();
    if (performance.now() - inicio < 600) return reposar("Demasiado breve", "Mantenga pulsado hasta terminar de hablar.");

    poner("pensando", "Transcribiendo", consultado ? tituloPermiso() : "");
    const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await new Blob(trozos).arrayBuffer());
    const { texto, error } = await (await pedir("/transcribir", audio.getChannelData(0))).json();
    if (grabacion) return; // ya está dictando otra cosa
    if (error) return avisar(`No he podido transcribir: ${error}`);
    if (!texto) return reposar("No le he oído", "No he detectado voz en la grabación.");
    if (!consultado && !permisos.length) await enviar(texto);
    else if (permisos[0]?.id === consultado) await contestarPermiso(texto);
    else reposar("A la espera", "Esa petición ya no estaba pendiente."); // nunca decide sobre un cambio que no ha visto
  } catch (e) {
    grabacion = undefined;
    const nombre = (e as Error).name;
    avisar(nombre === "NotAllowedError" ? "El navegador no tiene permiso para usar el micrófono."
      : nombre === "NotFoundError" ? "No encuentro ningún micrófono." : `Ha fallado el dictado: ${(e as Error).message}`);
  } finally {
    flujo?.getTracks().forEach(t => t.stop());
    contexto?.close();
  }
}
function soltar() {
  if (!grabacion || grabacion.automatica) return;
  grabacion.suelto = true;
  grabacion.parar?.();
}

/* ---------- Controles ---------- */
function mostrarAjustes(a: { modo: string; voz: boolean }) {
  document.querySelector<HTMLInputElement>(`[name=modo][value=${a.modo}]`)!.checked = true;
  $<HTMLInputElement>("voz").checked = a.voz;
  $("nota").textContent = NOTAS[a.modo];
}
const ajustar = async (cambio: object) => mostrarAjustes(await (await pedir("/ajustes", JSON.stringify(cambio))).json());
document.querySelectorAll<HTMLInputElement>("[name=modo]").forEach(r => { r.onchange = () => ajustar({ modo: r.value }); });
$("voz").onchange = () => ajustar({ voz: $<HTMLInputElement>("voz").checked });

type Carpeta = { ruta: string; nombre: string };
let carpeta: Carpeta & { amplia: boolean; recientes: Carpeta[] };
function mostrarCarpeta(c: typeof carpeta) {
  carpeta = c;
  const opciones = [c, ...c.recientes].map(({ ruta, nombre }) => Object.assign(new Option(nombre, ruta), { title: ruta }));
  $("carpetas").replaceChildren(...opciones, new Option("Elegir otra…", ""));
  $("carpeta-nota").textContent = c.amplia ? `${c.ruta}. Es muy amplia: preguntaré antes de cada cambio.` : c.ruta;
  $("carpeta-nota").classList.toggle("amplia", c.amplia);
}
$("carpetas").onchange = async () => {
  const lista = $<HTMLSelectElement>("carpetas"), ruta = lista.value;
  lista.blur(); // el espaciador vuelve a servir para hablar
  lista.disabled = true;
  const r = await pedir("/carpeta", JSON.stringify({ ruta })).catch(() => undefined);
  lista.disabled = false;
  if (r?.ok) return mostrarCarpeta(await r.json());
  mostrarCarpeta(carpeta);
  avisar(`No he cambiado de carpeta. ${r ? (await r.json()).error : "¿Sigue en marcha el servidor de la interfaz?"}`);
};

$("callar").onclick = callar;
$("hablar").onpointerdown = e => {
  if (e.button !== 0) return;
  $("hablar").setPointerCapture(e.pointerId);
  escuchar();
};
$("hablar").onpointerup = $("hablar").onpointercancel = soltar;
addEventListener("keydown", e => {
  if (e.key === "Escape") { if (permisos.length) decidir(false); else callar(); return; }
  const destino = e.target as HTMLElement;
  if (e.code !== "Space" || (destino.closest("input, button, select") && destino !== $("hablar"))) return;
  e.preventDefault();
  if (!e.repeat) escuchar();
});
addEventListener("keyup", e => {
  if (e.code !== "Space") return;
  if (e.target === $("hablar")) e.preventDefault();
  soltar();
});
addEventListener("blur", soltar);
// Tras un clic, los controles sueltan el foco para que el espaciador vuelva a servir para hablar.
addEventListener("click", e => { if (e.detail) (e.target as HTMLElement).closest<HTMLElement>("button, .modos input, .interruptor input")?.blur(); });
$("escribir").onsubmit = async e => {
  e.preventDefault();
  const texto = $<HTMLInputElement>("texto").value.trim();
  if (grabacion || (!texto && (permisos.length || !hayArchivos()))) return;
  $<HTMLInputElement>("texto").value = "";
  if (permisos.length) return void contestarPermiso(texto);
  await callar();
  enviar(texto);
};
poner("reposo", "A la espera");
