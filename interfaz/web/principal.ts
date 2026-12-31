import { escena, type Estado } from "./escena.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const quieto = matchMedia("(prefers-reduced-motion: reduce)");
const NOTAS: Record<string, string> = {
  auto: "Lee enteras las respuestas cortas y resume las largas.",
  resumen: "Lee solo una o dos frases de cada respuesta.",
  completo: "Lee toda la respuesta, salvo código y tablas.",
};
const HERRAMIENTAS: Record<string, string> = { Read: "Leyendo un archivo", Glob: "Buscando archivos", Grep: "Buscando en el proyecto", Edit: "Preparando un cambio", Write: "Preparando un archivo" };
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
  if (estado !== "permiso") $("cambio").hidden = true;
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
function avisar(texto: string) {
  esperando = false;
  anotar("aviso", texto);
  reposar("A la espera", texto);
}

/* ---------- Piezas ---------- */
type Pieza = { situacion: "cargando" | "lista" | "error"; detalle: string };
const piezas: Record<string, Pieza> = { micro: { situacion: "cargando", detalle: "Pedirá permiso la primera vez" } };
const NOMBRES: Record<string, string> = { micro: "Micrófono", oido: "Transcripción", claude: "Claude", voz: "Voz" };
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
  anotar("yo", texto);
  esperando = true;
  clearTimeout(relojVoz);
  poner("pensando", "Pensando", texto, true);
  const r = await pedir("/mensaje", JSON.stringify({ texto })).catch(() => undefined);
  if (!r?.ok) avisar("No he podido enviar el mensaje. ¿Sigue en marcha el servidor de la interfaz?");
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
    if (permisos.length) { escena.nivel = e.fase === "nivel" ? e.nivel : 0; return; } // el aviso hablado no tapa la petición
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
    permisos.splice(0, Infinity, ...e.permisos);
    if (permisos.length) { esperando = true; mostrarPermiso(); }
    else if (escena.estado === "permiso") poner("reposo", "A la espera");
  }
  if (e.tipo === "pieza") situar(e.pieza, e.situacion, e.detalle);
  if (e.tipo === "voz") alSonar(e);
  if (e.tipo === "permiso") {
    permisos.push(e.permiso);
    if (!grabacion && permisos.length === 1) mostrarPermiso();
  }
  if (e.tipo === "permiso-resuelto") resolverPermiso(e.id);
  if (e.tipo === "respuesta") alResponder(e);
  if (e.tipo === "actividad" && escena.estado === "pensando") rotular(HERRAMIENTAS[e.herramienta] ?? "Trabajando");
};
eventos.onerror = () => { for (const k of ["oido", "claude", "voz"]) situar(k, "error", "Sin conexión con el servidor"); };

/* ---------- Permisos ---------- */
type Permiso = { id: string; herramienta: string; archivo: string; antes: string; despues: string; nota: string };
const permisos: Permiso[] = [];
const SI = new Set(["si", "permitir", "permitelo", "si permitelo", "si permitir", "adelante", "si adelante", "de acuerdo"]);
const NO = new Set(["no", "no permitir", "no lo permitas", "no permitas", "rechazar", "cancelar"]);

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
function mostrarPermiso() {
  const p = permisos[0];
  const accion = p.herramienta === "Edit" || p.antes ? "Modificar" : p.herramienta === "Write" ? "Crear" : p.herramienta;
  poner("permiso", "Necesito su permiso", `${accion} ${p.archivo}`);
  $("cambio-nota").textContent = p.nota;
  pintarCambio(p.antes, p.despues);
  $("cambio").hidden = false;
}
/** Vuelve a lo que estuviera pendiente: un permiso o nada. */
function reposar(rotulo = "A la espera", frase = "") {
  if (permisos.length) mostrarPermiso();
  else poner("reposo", rotulo, frase);
}
async function decidir(permitir: boolean, mensaje = "") {
  const p = permisos[0];
  if (!p) return;
  pedir("/callar", '{"soloVoz":true}').catch(() => {});
  anotar("yo", mensaje || `${permitir ? "Permitido" : "No permitido"}: ${p.archivo}`);
  const r = await pedir("/permiso", JSON.stringify({ id: p.id, permitir, mensaje })).catch(() => undefined);
  if (!r) avisar("No he podido enviar su decisión. ¿Sigue en marcha el servidor de la interfaz?");
}
/** Con un cambio pendiente, solo un sí o un no exactos deciden; lo demás es un no con indicaciones. */
function contestarPermiso(texto: string) {
  const claro = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim()
    .replace(/^jarvis /, "").replace(/ (jarvis|gracias|por favor)$/, "");
  if (SI.has(claro)) return decidir(true);
  if (NO.has(claro)) return decidir(false);
  return decidir(false, texto);
}
function resolverPermiso(id: string) {
  const n = permisos.findIndex(p => p.id === id);
  if (n < 0) return;
  permisos.splice(n, 1);
  if (escena.estado !== "permiso" && escena.estado !== "pensando") return;
  if (permisos.length) mostrarPermiso();
  else if (esperando) poner("pensando", "Pensando");
  else poner("reposo", "A la espera");
}
$("permitir").onclick = () => decidir(true);
$("negar").onclick = () => decidir(false);

/* ---------- Dictado ---------- */
type Grabacion = { suelto: boolean; parar?: () => void };
let grabacion: Grabacion | undefined;

async function escuchar() {
  if (grabacion) return;
  const consultado = permisos[0]?.id;
  // También calla a las demás sesiones: la voz es una sola y se harían esperar.
  if (consultado) pedir("/callar", '{"soloVoz":true}').catch(() => {});
  else callar();
  const esta: Grabacion = grabacion = { suelto: false };
  let flujo: MediaStream | undefined, contexto: AudioContext | undefined;
  try {
    poner("pensando", "Abriendo el micrófono");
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
    poner("escuchando", "Le escucho");
    let midiendo = true;
    const medir = () => {
      if (!midiendo) return;
      analizador.getFloatTimeDomainData(muestras);
      escena.nivel = Math.min(1, Math.sqrt(muestras.reduce((s, x) => s + x * x, 0) / muestras.length) * 7);
      requestAnimationFrame(medir);
    };
    medir();
    await new Promise<void>(r => { esta.parar = r; if (esta.suelto) r(); });
    await new Promise(r => setTimeout(r, 250)); // no cortar la última sílaba
    midiendo = false;
    grabadora.stop();
    await fin;
    // Se cierra enseguida: con el micrófono abierto, los auriculares Bluetooth suenan peor.
    flujo.getTracks().forEach(t => t.stop());
    grabacion = undefined;
    if (performance.now() - inicio < 600) return reposar("Demasiado breve", "Mantenga pulsado hasta terminar de hablar.");

    poner("pensando", "Transcribiendo");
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
  if (!grabacion) return;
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
  if (e.code !== "Space" || (destino.closest("input, button") && destino !== $("hablar"))) return;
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
  if (!texto || grabacion) return;
  $<HTMLInputElement>("texto").value = "";
  if (permisos.length) return void contestarPermiso(texto);
  await callar();
  enviar(texto);
};
poner("reposo", "A la espera");
