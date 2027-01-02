import type { Estado } from "./anillo.ts";
import { hayArchivos, resolverArchivos, tomarArchivos } from "./archivos.ts";
import { lineasDe, tituloDe, type Permiso } from "./cambio.ts";
import { animarCapsulas, mostrarSandbox } from "./capsula.ts";
import { eventoEditor, PAGINA, reconectado } from "./editor.ts";
import { animar, escena } from "./escena.ts";
import { alCallarse, alCambiarEscenario, animarEscenario, hayPrograma, olvidarEspera, pausarAudio, ponerEscenario, resaltarExplorador, sinHuesped, sonarAudio } from "./escenario.ts";
import { mostrarExplorador, refrescar as refrescarExplorador, seguir as seguirExplorador } from "./explorador.ts";
import { contenidoDe, PAUSA_MS, respuestaDe } from "./ficha.ts";
import { animarHologramas, mostrarAgentes } from "./hologramas.ts";
import { devolver, listo, nombreDelSistema, preparar, tomar } from "./microfono.ts";
import { animarPapelera } from "./papelera.ts";
import { animarPlacas, proyectar } from "./placas.ts";
import { decir, nivelDeUso, oir, renovacion, type Ficha, type ParaLaPrincipal, type Uso } from "./puente.ts";
import { interpretar } from "./respuesta.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ESPERA_VOZ_MS = 30_000;

/* ---------- Estado y textos ---------- */
/** El estado se ve en el color y el movimiento de la figura y de lo que la rodea. */
function poner(estado: Estado) {
  document.body.classList.remove(escena.estado);
  document.body.classList.add(estado);
  escena.estado = estado;
  escena.nivel = 0;
  if (estado === "reposo" && !esperando) alCallarse();
  publicar();
}
function anotar(clase: "yo" | "jarvis" | "aviso", texto: string) {
  const p = document.createElement("p");
  p.className = clase;
  p.textContent = texto;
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
  avisarFuera(texto);
  reposar();
}

/* ---------- Figura y panel del escritorio (puente.ts) ---------- */
const BREVE_MS = 6000;
const IMPRESCINDIBLES = ["micro", "oido", "claude", "voz"]; // si fallan, se avisa fuera; los demás solo se ven aquí
let uso: Uso = null;
let aviso = "", relojAviso = 0; // lo último de lo que hay que enterarse; se retira al volver a hablar o al descartarlo
let porRevisar = ""; // por qué no se ha enviado lo que está en el cuadro de texto
const enterado = new Set<string>(); // fallos de piezas que el usuario ya ha descartado

function ficha(): Ficha | undefined {
  if (permisos.length) return { clase: "permiso", permiso: permisos[0], nota: notaDe(permisos[0]) };
  if (sesion.falta && !enterado.has("claude" + piezas.claude?.detalle)) // por delante del aviso: sin sesión no se puede hacer nada
    return { clase: "sesion", titulo: "Claude: falta iniciar sesión", texto: sesion.entrando ? "Termine en la ventana y en el navegador que se han abierto." : `${piezas.claude.detalle}. Se abrirán una ventana y el navegador: entre con esa cuenta.`, entrando: sesion.entrando };
  if (aviso) return { clase: "aviso", titulo: "Jarvis", texto: aviso };
  const escrito = $<HTMLInputElement>("texto").value.trim();
  if (porRevisar && escrito) return { clase: "revisar", titulo: porRevisar, texto: escrito };
  const rota = IMPRESCINDIBLES.find(k => piezas[k]?.situacion === "error" && !enterado.has(k + piezas[k].detalle));
  if (rota) return { clase: "aviso", titulo: `${NOMBRES[rota]}: no funciona`, texto: piezas[rota].detalle };
}
let publicado = false;
/** Cuenta fuera cómo está todo. Junta los cambios seguidos en un solo mensaje. */
function publicar() {
  if (publicado) return;
  publicado = true;
  escena.uso = uso?.porcentaje ?? 0;
  queueMicrotask(() => {
    publicado = false;
    const actual = ficha();
    // Con un programa en el marco, su ventana taparía el aviso: lo enseña, y lo decide, solo el panel del escritorio.
    pintarAviso(hayPrograma() ? undefined : actual);
    decir({ tipo: "vista", vista: { estado: escena.estado, uso, agentes: escena.agentes, ficha: actual } });
  });
}

/* ---------- Aviso proyectado en la interfaz ampliada ---------- */
let proyectada: Ficha | undefined, huella = "", relojPausa = 0; // la ficha que se ve en el aviso
/** Lo mismo que el panel del escritorio, que no sale mientras esta ventana está en primer plano. */
function pintarAviso(nueva: Ficha | undefined) {
  const nuevaHuella = JSON.stringify(nueva ?? "");
  if (nuevaHuella === huella) return;
  huella = nuevaHuella;
  proyectada = nueva;
  clearTimeout(relojPausa);
  const si = $<HTMLButtonElement>("aviso-si");
  si.disabled = true;
  if (nueva) {
    const c = contenidoDe(nueva);
    $("aviso").classList.toggle("pide", c.pide);
    $("aviso").classList.toggle("peligro", c.peligro);
    $("aviso-titulo").textContent = c.titulo;
    $("aviso-texto").textContent = c.texto;
    $("cambio-nota").textContent = c.nota;
    $("cambio-nota").hidden = $("cambio").hidden = !c.permiso;
    $("cambio-texto").replaceChildren(...c.permiso ? lineasDe(c.permiso) : []);
    $("cambio-texto").scrollTo(0, 0);
    si.hidden = !c.si;
    si.textContent = c.si;
    $("aviso-no").textContent = c.no;
    if (!c.entrando) relojPausa = window.setTimeout(() => { si.disabled = false; }, PAUSA_MS);
  }
  $("lugar-aviso").classList.toggle("visible", !!nueva); // al retirarse, conserva el texto mientras se recoge
  proyectar(!!nueva);
}
/** Muestra un aviso en el panel; si es breve, se retira solo. */
function avisarFuera(texto: string, breve = false) {
  clearTimeout(relojAviso);
  aviso = texto;
  if (breve && texto) relojAviso = window.setTimeout(() => avisarFuera(""), BREVE_MS);
  publicar();
}
/** Lo que piden los botones, sean del panel del escritorio o del aviso de esta ventana. */
function atender(m: ParaLaPrincipal) {
  if (m.tipo === "hola") publicar();
  if (m.tipo === "decidir" && permisos[0]?.id === m.id) decidir(m.permitir); // nunca sobre una petición distinta de la que se ve
  if (m.tipo === "enviar" && porRevisar) $<HTMLFormElement>("escribir").requestSubmit();
  if (m.tipo === "entrar") entrar();
  if (m.tipo === "descartar") {
    if (ficha()?.clase === "sesion") { enterado.add("claude" + piezas.claude.detalle); return publicar(); }
    if (aviso) return avisarFuera("");
    if (porRevisar) $<HTMLInputElement>("texto").value = porRevisar = "";
    else for (const k of IMPRESCINDIBLES) if (piezas[k]?.situacion === "error") enterado.add(k + piezas[k].detalle);
    publicar();
  }
}
oir<ParaLaPrincipal>(atender);
function pulsarAviso(si: boolean) {
  const mensaje = proyectada && respuestaDe(proyectada, si);
  if (mensaje) atender(mensaje);
}
$("aviso-si").onclick = () => pulsarAviso(true);
$("aviso-no").onclick = () => pulsarAviso(false);
let volumen = 0;
setInterval(() => {
  if (escena.nivel === volumen) return;
  volumen = escena.nivel;
  decir({ tipo: "nivel", nivel: volumen });
}, 50);

/* ---------- Piezas ---------- */
type Pieza = { situacion: "cargando" | "lista" | "error"; detalle: string };
const piezas: Record<string, Pieza> = { micro: { situacion: "cargando", detalle: "Pedirá permiso la primera vez" } };
const NOMBRES: Record<string, string> = { micro: "Micrófono", oido: "Transcripción", claude: "Claude", agentes: "Agentes", voz: "Voz", blender: "Blender", comfyui: "ComfyUI", escritorio: "Ventanas", sandbox: "Sandbox" };
let sesion = { falta: false, entrando: false }; // de Claude, en la cuenta que se usa
const entrar = () => { pedir("/sesion", "{}").catch(() => {}); };
const nodo = (tipo: string, clase: string, texto = "") => Object.assign(document.createElement(tipo), { className: clase, textContent: texto });
/** El consumo de la ventana de 5 horas: un indicador de 20 tramos, la cifra y cuándo se renueva. */
function consumoDe({ porcentaje, hora }: NonNullable<Uso>) {
  const caja = nodo("span", `consumo ${nivelDeUso(porcentaje)}`), graduada = nodo("span", "graduada");
  const renueva = hora && `${renovacion(hora)}${hora}`;
  Object.assign(graduada, { role: "meter", ariaLabel: "Ventana de 5 horas", ariaValueMin: "0", ariaValueMax: "100", ariaValueNow: String(porcentaje), ariaValueText: [`${porcentaje}\u00a0%`, renueva].filter(Boolean).join(", ") });
  graduada.append(...Array.from({ length: 20 }, (_, i) => nodo("i", i < porcentaje / 5 ? "lleno" : "")));
  caja.append(nodo("i", "separador"), nodo("span", "titulo", "Ventana de 5 horas"), graduada, nodo("b", "", `${porcentaje}\u00a0%`), nodo("span", "renueva", renueva));
  return caja;
}
/** «Predeterminado - Micrófono de los auriculares (2- MOMENTUM 4 Hands-Free) (Bluetooth)» queda en «MOMENTUM 4». */
function marcaDe(microfono: string) {
  const nombre = microfono.replace(/^[^(]*? - /, "").replace(/\s*\((?:bluetooth|[\da-f]{4}:[\da-f]{4})\)$/i, "");
  return (/\((.+)\)$/.exec(nombre)?.[1] ?? nombre).replace(/^\d+- /, "").replace(/\s+(?:hands-?free|manos libres).*$/i, "");
}
const AURICULARES = /auricular|head(?:set|phone)|earbud|hands-?free|manos libres/i;
function pintarPiezas() {
  const pintar = (k: string) => {
    const { situacion, detalle } = piezas[k], caja = nodo("p", `dato ${k} ${situacion}`), texto = nodo("span", "detalle", k === "micro" && situacion === "lista" ? marcaDe(detalle) : detalle);
    texto.title = `${NOMBRES[k]}: ${detalle}`;
    caja.append(nodo("b", "", k === "micro" && situacion === "lista" && AURICULARES.test(detalle) ? "Auriculares" : NOMBRES[k]), texto);
    if (k === "claude" && situacion !== "error" && uso) caja.append(consumoDe(uso));
    if (k === "claude" && sesion.falta) {
      const boton = Object.assign(document.createElement("button"), { textContent: sesion.entrando ? "Termine en el navegador" : "Iniciar sesión", disabled: sesion.entrando, onclick: entrar });
      caja.append(boton);
    }
    return caja;
  };
  $("piezas").replaceChildren(...["micro", "claude"].filter(k => piezas[k]).map(pintar));
  $("fallos").replaceChildren(...["oido", "agentes"].filter(k => piezas[k]?.situacion === "error").map(pintar));
}
function situar(pieza: string, situacion: Pieza["situacion"], detalle: string) {
  piezas[pieza] = { situacion, detalle };
  if (situacion === "lista") for (const e of enterado) if (e.startsWith(pieza)) enterado.delete(e); // si vuelve a fallar, se avisa otra vez
  pintarPiezas();
  publicar();
}
/** El nombre se pide al sistema, sin abrir el micrófono, al empezar y cuando se conecta o se quita alguno. */
async function nombrarMicrofono() {
  const nombre = await nombreDelSistema().catch(() => "");
  if (nombre && !grabacion) situar("micro", "lista", nombre);
}
navigator.mediaDevices.addEventListener("devicechange", nombrarMicrofono);
navigator.permissions.query({ name: "microphone" as PermissionName }).then(p => {
  const ver = () => {
    if (p.state === "granted") { situar("micro", "lista", "Permitido"); nombrarMicrofono(); preparar(); }
    if (p.state === "denied") situar("micro", "error", "Bloqueado: permítalo en el icono de la barra de direcciones");
    // Con este título, la aplicación muestra la ventana: la pregunta del navegador no se vería con ella oculta.
    document.title = p.state === "prompt" ? "Jarvis: permiso para el micrófono" : "Jarvis";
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
  avisarFuera("");
  esperando = true;
  clearTimeout(relojVoz);
  poner("pensando");
  const adjuntos = await tomarArchivos();
  if (!texto && !adjuntos.length) return informar("No he podido preparar los archivos.");
  const r = await pedir("/mensaje", JSON.stringify({ texto, adjuntos })).catch(() => undefined);
  resolverArchivos(adjuntos, r?.ok ? "enviados" : r?.status === 422 ? "perdidos" : "pendientes");
  if (r?.status === 422) revisar(texto, "No he enviado el mensaje: los archivos ya no estaban disponibles.");
  else if (r?.status === 409) { // no hay sesión de Claude iniciada
    for (const e of enterado) if (e.startsWith("claude")) enterado.delete(e);
    revisar(texto, "No he enviado el mensaje: faltaba iniciar sesión en Claude.");
  } else if (!r?.ok) revisar(texto, "No he podido enviar el mensaje. ¿Sigue en marcha el servidor de la interfaz?");
}
/** «conservar»: se calla para atender otra petición, sin cancelar los encargos en marcha. */
function callar(conservar = false) {
  esperando = false;
  olvidarEspera();
  clearTimeout(relojVoz);
  if (escena.estado === "hablando" || escena.estado === "pensando") poner("reposo");
  return pedir("/callar", JSON.stringify({ conservar })).catch(() => {});
}

let retraso = .1;
function alSonar(e: any) {
  if (e.retraso) retraso = e.retraso;
  // La tarjeta de sonido tarda un instante en reproducir lo que recibe: la imagen espera lo mismo.
  setTimeout(() => {
    if (grabacion) return;
    if (permisos.length) { // el aviso hablado no tapa la petición; al terminar, se escucha la respuesta
      escena.nivel = e.fase === "nivel" ? e.nivel : 0;
      if (e.fase === "inicio") avisoSonando = e.pregunta; // antes puede sonar el final de una respuesta
      if (e.fase === "fin" && avisoSonando) { avisoSonando = false; escuchar(true); }
      return;
    }
    if (e.fase === "inicio") {
      if (e.propia) { esperando = false; clearTimeout(relojVoz); }
      poner("hablando");
    } else if (escena.estado === "hablando") {
      if (e.fase === "nivel") escena.nivel = e.nivel;
      else if (esperando) poner("pensando");
      else poner("reposo");
    }
  }, e.fase === "fin" ? 0 : retraso * 1000);
}
function alResponder(e: { bien: boolean; texto: string }) {
  refrescarExplorador(); // Claude puede haber cambiado archivos
  if (!e.bien) return avisar(e.texto);
  const visible = e.texto.split("\n").filter(l => !l.includes("🔊")).join("\n").trim() || e.texto.replace("🔊", "").trim();
  anotar("jarvis", visible);
  if (!esperando) return;
  if (!$<HTMLInputElement>("voz").checked) { esperando = false; avisarFuera(visible); return poner("reposo"); }
  poner("pensando"); // hasta que empiece a sonar
  relojVoz = window.setTimeout(() => {
    esperando = false;
    avisarFuera(visible); // lo que no se puede oír, que se pueda leer
    poner("reposo");
  }, ESPERA_VOZ_MS);
}

const eventos = new EventSource(`/eventos?pagina=${PAGINA}`);
eventos.onmessage = m => {
  const e = JSON.parse(m.data);
  if (e.tipo === "inicio") {
    Object.assign(piezas, e.piezas);
    sesion = e.sesion ?? sesion;
    uso = e.uso ?? null;
    escena.agentes = e.agentes ?? 0;
    mostrarAgentes(e.lista ?? []);
    mostrarSandbox(e.usos ?? []);
    pintarPiezas();
    mostrarAjustes(e.ajustes);
    mostrarCarpeta(e.carpeta);
    permisos.splice(0, Infinity, ...e.permisos);
    ponerEscenario(e.escenario ?? {});
    reconectado();
    if (permisos.length) { esperando = true; mostrarPermiso(); }
    else if (escena.estado === "permiso") poner("reposo");
    publicar();
    entregar();
  }
  if (e.tipo === "uso") { uso = e.uso; pintarPiezas(); publicar(); }
  if (e.tipo === "agentes") { escena.agentes = e.numero; mostrarAgentes(e.lista ?? []); publicar(); }
  if (e.tipo === "sandbox") mostrarSandbox(e.usos);
  if (e.tipo === "explorador") { seguirExplorador(e); if (e.resalta) resaltarExplorador(); }
  if (e.tipo === "escenario") ponerEscenario(e);
  if (e.tipo === "editor") eventoEditor(e);
  if (e.tipo === "sonar") sonarAudio(e, esperando || escena.estado !== "reposo");
  if (e.tipo === "aviso") { anotar("aviso", e.texto); avisarFuera(e.texto, e.breve); }
  if (e.tipo === "cuenta") anotar("aviso", e.texto);
  if (e.tipo === "sesion") { sesion = e.sesion; pintarPiezas(); publicar(); }
  if (e.tipo === "pieza") situar(e.pieza, e.situacion, e.detalle);
  if (e.tipo === "voz") alSonar(e);
  if (e.tipo === "carpeta") {
    mostrarCarpeta(e.carpeta);
    $("mensajes").replaceChildren(); // lo de la carpeta anterior no se mezcla
    if (e.retomada) anotar("aviso", "Continúa la conversación anterior de esta carpeta.");
    poner("reposo");
  }
  if (e.tipo === "permiso") {
    permisos.push(e.permiso);
    publicar();
    if (!grabacion && permisos.length === 1) {
      mostrarPermiso();
      if (!$<HTMLInputElement>("voz").checked) escuchar(true); // sin aviso hablado, se escucha ya
    }
  }
  if (e.tipo === "permitido") { anotar("yo", `Permitido: ${e.archivo}`); }
  if (e.tipo === "encargo") anotar("yo", `Encargado: ${e.detalle}`);
  if (e.tipo === "ejecutado")anotar("yo", `${e.bien ? "Ejecutado" : "Sin éxito"}: ${e.orden}`);
  if (e.tipo === "permiso-resuelto") resolverPermiso(e.id);
  if (e.tipo === "respuesta") alResponder(e);};
eventos.onerror = () => { sesion = { falta: false, entrando: false }; escena.agentes = 0; mostrarAgentes([]); mostrarSandbox([]); for (const k of ["oido", "claude", "agentes", "voz", "blender", "comfyui", "escritorio", "sandbox"]) situar(k, "error", "Sin conexión con el servidor"); };

/* ---------- Permisos ---------- */
const permisos: Permiso[] = [];
const REPETICIONES = 2; // veces que vuelve a preguntar antes de esperar en silencio
let dudas = 0;
let avisoSonando = false; // solo se escucha la respuesta cuando la pregunta ha sonado entera
function callarVoz() {
  avisoSonando = false;
  return pedir("/callar", '{"soloVoz":true}').catch(() => {});
}

const tituloPermiso = () => tituloDe(permisos[0]);
let observacion = { id: "", texto: "" }; // por qué se vuelve a preguntar
function notaDe(p: Permiso) {
  const ayuda = p.orden ? "Diga «permítelo» o «no»." : "Diga «sí», «no», «sí a todo», o «no» y lo que prefiera.";
  return [observacion.id === p.id && observacion.texto, p.nota, ayuda].filter(Boolean).join(" ");
}
function mostrarPermiso(texto = "") {
  const p = permisos[0];
  observacion = { id: p.id, texto };
  poner("permiso"); // qué se pide, el cambio y la nota salen en el aviso, desde publicar()
}
/** Vuelve a lo que estuviera pendiente: un permiso o nada. */
function reposar() {
  if (permisos.length) mostrarPermiso();
  else poner("reposo");
}
async function decidir(permitir: boolean, mensaje = "", todo = false) {
  const p = permisos[0];
  if (!p) return;
  const callada = callarVoz();
  if (grabacion?.automatica) { grabacion.cancelada = grabacion.suelto = true; grabacion.parar?.(); } // ya se ha contestado de otro modo
  dudas = 0;
  anotar("yo", mensaje || `${permitir ? todo ? "Todo permitido, desde" : "Permitido" : "No permitido"}: ${p.archivo}`);
  await callada; // si no, callaría la pregunta siguiente
  const r = await pedir("/permiso", JSON.stringify({ id: p.id, permitir, mensaje, todo })).catch(() => undefined);
  if (!r) avisar("No he podido enviar su decisión. ¿Sigue en marcha el servidor de la interfaz?");
}
/** Con reparo, lo oído no es de fiar: no decide y se vuelve a preguntar. */
async function contestarPermiso(texto: string, reparo = "") {
  const p = permisos[0], comando = p.orden, respuesta = reparo ? "confusa" : interpretar(texto, comando);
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
  publicar();
  if (!n) avisoSonando = false; // su pregunta se corta: no hay que escuchar la respuesta
  dudas = 0;
  if (escena.estado === "permiso" || escena.estado === "pensando") {
    if (permisos.length) mostrarPermiso();
    else if (esperando) poner("pensando");
    else poner("reposo");
  }
  entregar();
}

/* ---------- Dictado ---------- */
type Grabacion = {
  suelto: boolean; automatica: boolean; empezar?: () => void; parar?: () => void;
  global?: boolean; // con Control derecha, desde cualquier programa
  tomada?: boolean; // empezó sola y la tecla la ha tomado después
  cancelada?: boolean; // era una combinación de teclas: no se envía
};
/** Dictado o texto escrito que aún no se ha entregado. Sin texto, se está transcribiendo; con reparo, no se envía solo. */
type Pendiente = { texto?: string; consultado?: string; reparo?: string };
const SILENCIO_MS = 1000, SIN_VOZ_MS = 7000, MAXIMO_MS = 20_000, UMBRAL = .012; // para saber cuándo ha terminado de contestar
const ECO_MS = 200; // el final de la pregunta, si suena por altavoces, no debe tomarse por respuesta
let grabacion: Grabacion | undefined;
let pendientes: Pendiente[] = []; // en el orden en que se dijeron

function grabar(flujo: MediaStream) {
  const trozos: Blob[] = [], grabadora = new MediaRecorder(flujo);
  grabadora.ondataavailable = e => trozos.push(e.data);
  const fin = new Promise<unknown>(r => { grabadora.onstop = r; });
  grabadora.start();
  return { trozos, grabadora, fin, inicio: performance.now() };
}
const CONFIRMAR_MS = 250;
/** Control derecha también sirve para combinaciones: solo cuenta como dictado si se mantiene un instante sin otra tecla. */
function confirmar(esta: Grabacion) {
  return new Promise<boolean>(r => {
    if (esta.suelto) return r(false);
    const reloj = setTimeout(() => { esta.parar = undefined; r(true); }, CONFIRMAR_MS);
    esta.parar = () => { clearTimeout(reloj); r(false); };
  });
}
/** Dicta mientras se mantiene la tecla; en automático, hasta que el usuario calla. */
async function escuchar(automatica = false, global = false) {
  if (grabacion) { // la tecla toma el mando
    if (automatica) return;
    if (global && grabacion.automatica) grabacion.global = grabacion.tomada = true;
    grabacion.automatica = false;
    return grabacion.empezar?.();
  }
  const consultado = permisos[0]?.id;
  const esta: Grabacion = grabacion = { suelto: false, automatica, global };
  let flujo: MediaStream | undefined, contexto: AudioContext | undefined, ultimaVoz = 0;
  let confirmada = !global;
  try {
    // Si hay que abrirlo, no se abre por una combinación de teclas: con Bluetooth empeoraría el sonido.
    if (global && !listo() && !(confirmada = await confirmar(esta))) { grabacion = undefined; return; }
    // Lo primero es grabar: nada de lo dicho antes de pulsar se recoge, y nada de lo dicho después se pierde.
    const microfono = tomar();
    if (microfono instanceof MediaStream) flujo = microfono;
    let toma = flujo && !automatica ? grabar(flujo) : undefined;
    // Mientras tanto no se ha callado ni interrumpido nada. Si no era un dictado, lo grabado se descarta aquí mismo.
    if (toma && !confirmada && !await confirmar(esta)) {
      toma.grabadora.stop();
      grabacion = undefined;
      esta.cancelada = true;
      return;
    }
    avisarFuera("");
    pausarAudio(); // el micrófono lo recogería
    // También calla a las demás sesiones: la voz es una sola y se harían esperar.
    if (!consultado) callar(true);
    else if (!automatica) callarVoz();
    if (!toma) {
      poner("pensando");
      flujo = await microfono;
      if (esta.automatica) await new Promise<void>(r => { esta.empezar = r; setTimeout(r, ECO_MS); });
      if (esta.suelto) { grabacion = undefined; return descartar("Micrófono listo", "Mantenga pulsado hasta terminar de hablar."); }
      toma = grabar(flujo);
    }
    const { trozos, grabadora, fin, inicio } = toma;
    situar("micro", "lista", flujo!.getAudioTracks()[0].label || "Permitido");
    poner("escuchando");

    contexto = new AudioContext();
    const analizador = contexto.createAnalyser(), muestras = new Float32Array(1024);
    analizador.fftSize = 1024;
    contexto.createMediaStreamSource(flujo!).connect(analizador);
    const medidor = setInterval(() => {
      analizador.getFloatTimeDomainData(muestras);
      const volumen = Math.sqrt(muestras.reduce((s, x) => s + x * x, 0) / muestras.length), ahora = performance.now();
      escena.nivel = Math.min(1, volumen * 7);
      if (volumen > UMBRAL) ultimaVoz = ahora;
      const callado = ultimaVoz ? ahora - ultimaVoz > SILENCIO_MS : ahora - inicio > SIN_VOZ_MS;
      if (esta.automatica && (callado || ahora - inicio > MAXIMO_MS)) esta.parar?.();
    }, 40);
    // La grabación también termina si se desconecta el micrófono.
    await new Promise<void>(r => { esta.parar = r; fin.then(() => r()); if (esta.suelto) r(); });
    if (grabadora.state !== "inactive") await new Promise(r => setTimeout(r, 250)); // no cortar la última sílaba
    clearInterval(medidor);
    const cortada = grabadora.state === "inactive";
    if (!cortada) grabadora.stop();
    await fin;
    grabacion = undefined;
    if (esta.cancelada || (esta.automatica && !ultimaVoz)) return descartar();
    if (performance.now() - inicio < 600) return descartar("Demasiado breve", "Mantenga pulsado hasta terminar de hablar.");
    transcribir(trozos, { consultado, reparo: cortada ? "El micrófono se ha desconectado mientras hablaba." : undefined });
  } catch (e) {
    grabacion = undefined;
    const nombre = (e as Error).name;
    avisar(nombre === "NotAllowedError" ? "El navegador no tiene permiso para usar el micrófono."
      : nombre === "NotFoundError" ? "No encuentro ningún micrófono." : `Ha fallado el dictado: ${(e as Error).message}`);
  } finally {
    contexto?.close();
    devolver(flujo, ultimaVoz > 0 || Boolean(esta.cancelada)); // tras una combinación, el silencio no indica ningún fallo
    entregar();
  }
}
async function transcribir(trozos: Blob[], este: Pendiente) {
  pendientes.push(este);
  poner("pensando");
  let fallo = "";
  try {
    const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await new Blob(trozos).arrayBuffer());
    const { texto, dudoso, error } = await (await pedir("/transcribir", audio.getChannelData(0))).json();
    if (error) fallo = `No he podido transcribir: ${error}`;
    este.texto = texto;
    if (dudoso) este.reparo ??= "No estoy seguro de haberle entendido.";
  } catch (e) { fallo = `Ha fallado el dictado: ${(e as Error).message}`; }
  if (!este.texto) {
    pendientes = pendientes.filter(p => p !== este);
    if (fallo) informar(fallo);
    else if (grabacion) informar("No he detectado voz en la grabación anterior.");
    else descartar("No le he oído", "No he detectado voz en la grabación.");
  }
  entregar();
}
/** Tras una grabación sin nada que entregar, vuelve a lo que hubiera: otro dictado a medio transcribir, un permiso o nada. */
function descartar(motivo?: string, consejo?: string) {
  if (motivo) avisarFuera(`${motivo}. ${consejo}`, true);
  if (pendientes.length && !permisos.length) poner("pensando");
  else reposar();
}
/** Avisa sin tapar el dictado en curso. */
function informar(texto: string) {
  if (grabacion) { anotar("aviso", texto); avisarFuera(texto); }
  else avisar(texto);
}
/** Deja en el cuadro de texto lo que no debe enviarse solo, para que el usuario lo corrija, lo envíe o lo borre. */
function revisar(texto: string, motivo: string) {
  const cuadro = $<HTMLInputElement>("texto");
  cuadro.value = [cuadro.value.trim(), texto].filter(Boolean).join(" ");
  informar(texto ? `${motivo} He dejado el texto escrito para que lo revise.` : motivo);
  if (texto) { porRevisar = motivo; avisarFuera(""); } // el panel muestra el texto, con el motivo, en vez del aviso
}
/** Entrega lo pendiente cuando ya no se está dictando ni transcribiendo: nada se pierde, se adelanta ni se responde a medias. */
function entregar() {
  if (grabacion || !pendientes.length || pendientes.some(p => p.texto === undefined)) return;
  const unir = (lista: Pendiente[]) => lista.map(p => p.texto).filter(Boolean).join(" ");
  const reparo = (lista: Pendiente[]) => lista.find(p => p.reparo)?.reparo;
  const vigentes = pendientes.filter(p => p.consultado && p.consultado === permisos[0]?.id);
  const caducadas = pendientes.filter(p => p.consultado && !vigentes.includes(p));
  pendientes = pendientes.filter(p => !p.consultado);
  // Una respuesta nunca decide sobre un cambio que el usuario no ha visto.
  if (caducadas.length) revisar(unir(caducadas), "Esa petición ya no estaba pendiente.");
  // Las respuestas a una misma petición se interpretan juntas: «sí» y después «no, espera» no la aprueba.
  if (vigentes.length) return void contestarPermiso(unir(vigentes), reparo(vigentes));
  if (!pendientes.length) return;
  if (permisos.length) return mostrarPermiso("Su mensaje se enviará después."); // dictado antes de que apareciera la petición
  const mensajes = pendientes.splice(0), motivo = reparo(mensajes);
  if (motivo) revisar(unir(mensajes), motivo);
  else enviar(unir(mensajes));
}
function soltar() {
  if (!grabacion || grabacion.automatica) return;
  grabacion.suelto = true;
  grabacion.parar?.();
}
/** Con Control derecha pulsada ha llegado otra tecla. */
function cancelar() {
  if (!grabacion?.global) return;
  if (grabacion.tomada) { // sigue escuchando la respuesta como antes de pulsarla
    grabacion.automatica = true;
    grabacion.global = grabacion.tomada = false;
    return;
  }
  grabacion.cancelada = true;
  soltar();
}
// Las llama la aplicación de escritorio (src-tauri/src/main.rs).
Object.assign(window, {
  sinHuesped,
  mostrada(si: boolean) { animar(si); animarEscenario(si); animarPlacas(si); animarHologramas(si); animarCapsulas(si); animarPapelera(si); if (si) refrescarExplorador(); },
  tecla(cambio: "pulsada" | "soltada" | "combinada") {
    if (cambio === "pulsada") escuchar(false, true);
    else if (cambio === "soltada") soltar();
    else cancelar();
  },
});

/* ---------- Controles ---------- */
function mostrarAjustes(a: { modo: string; voz: boolean }) {
  $<HTMLSelectElement>("modo").value = a.modo;
  $<HTMLInputElement>("voz").checked = a.voz;
}
const ajustar = async (cambio: object) => mostrarAjustes(await (await pedir("/ajustes", JSON.stringify(cambio))).json());
$("modo").onchange = () => {
  $("modo").blur(); // el espaciador vuelve a servir para hablar
  ajustar({ modo: $<HTMLSelectElement>("modo").value });
};
$("voz").onchange = () => ajustar({ voz: $<HTMLInputElement>("voz").checked });

type Carpeta = { ruta: string; nombre: string };
let carpeta: Carpeta & { amplia: boolean; recientes: Carpeta[] };
function mostrarCarpeta(c: typeof carpeta) {
  carpeta = c;
  const opciones = [c, ...c.recientes].map(({ ruta, nombre }) => Object.assign(new Option(nombre, ruta), { title: ruta }));
  $("carpetas").replaceChildren(...opciones, new Option("Elegir otra…", ""));
  $("carpeta-nota").hidden = !c.amplia;
  $("carpetas").title = c.ruta;
  mostrarExplorador(c);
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

addEventListener("keydown", e => {
  // Con el foco en el editor, el espaciador escribe, y Esc es suyo si lo usa (cerrar la búsqueda): nunca rechaza un permiso.
  if ((e.target as HTMLElement).closest("#editor")) { if (e.key === "Escape" && !e.defaultPrevented && !permisos.length) callar(); return; }
  // Con un programa en el marco, aquí no se decide sobre nada pendiente: eso es del panel o de la voz.
  if (e.key === "Escape") { if (!permisos.length) callar(); else if (hayPrograma()) callarVoz(); else decidir(false); return; }
  const destino = e.target as HTMLElement;
  // En el explorador tampoco los botones se activan con el espaciador: ahí también sirve para hablar.
  if (e.code !== "Space" || destino.closest("input, select") || destino.closest("button") && !destino.closest("#explorador, .menu-explorador")) return;
  e.preventDefault();
  if (!e.repeat) escuchar();
});
addEventListener("keyup", e => {
  if (e.code === "Space") soltar();
});
addEventListener("blur", () => { if (!grabacion?.global) soltar(); });
$("texto").oninput = () => { if (porRevisar) publicar(); };
alCambiarEscenario(publicar);
// Tras un clic, los controles sueltan el foco para que el espaciador vuelva a servir para hablar.
addEventListener("click", e => { if (e.detail && !(e.target as HTMLElement).closest(".cm-editor")) (e.target as HTMLElement).closest<HTMLElement>("button, .interruptor input")?.blur(); });
$("escribir").onsubmit = async e => {
  e.preventDefault();
  const texto = $<HTMLInputElement>("texto").value.trim();
  if (grabacion || (!texto && (permisos.length || !hayArchivos()))) return;
  if (permisos.length && hayPrograma()) return anotar("aviso", "Decida en el panel que está sobre el programa.");
  $<HTMLInputElement>("texto").value = porRevisar = "";
  if (permisos.length) return void contestarPermiso(texto);
  pendientes.push({ texto }); // detrás de lo que se esté transcribiendo
  await callar(true);
  entregar();
};
poner("reposo");
