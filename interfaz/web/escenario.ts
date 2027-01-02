/**
 * Lo que se abre dentro de la interfaz ampliada (escenario.ts, en el servidor): el marco central, con un programa, una
 * imagen o el editor (editor.ts), y el reproductor de audio. La figura se aparta a la derecha del marco y proyecta hacia él un haz.
 *
 * El programa es una ventana de verdad, que la aplicación de escritorio pone encima del hueco: aquí solo se dibuja el marco y
 * se comunica dónde ha quedado, en píxeles de la pantalla. Lo que la página pintara ahí quedaría tapado.
 */
import { alSoltarEditor, pedirCierre, ponerEditor } from "./editor.ts";
import { LEJANIA } from "./escena.ts";
import { crearHaz } from "./haz-programa.ts";
import { recolocarPapelera } from "./papelera.ts";
import { alTrazar, enmarcarAparte } from "./placas.ts";

type Central = { clave: string; nombre: string } & ({ clase: "programa"; ventana: string } | { clase: "imagen"; url: string } | { clase: "editor" });
type Audio = { clave: string; nombre: string; url: string };

const ASENTADO_MS = 600; // lo que tarda el marco en llegar a su sitio, con margen
const RESALTE_MS = 1600;
const BARRAS = 56;
const MAXIMO_ONDA = 40 * 1024 * 1024; // de un audio mayor no se calcula la onda

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const app = $(".app"), marco = $("#marco"), hueco = $("#hueco"), reproductor = $("#reproductor"), nucleo = $("#nucleo"), centro = $(".centro");
const imagen = $<HTMLImageElement>("#visor"), sonido = $<HTMLAudioElement>("#sonido"), tocar = $<HTMLButtonElement>("#tocar"), onda = $("#onda");
const haz = crearHaz($<HTMLCanvasElement>("#haz-programa"));
const amplia = matchMedia("(min-width: 1081px)"); // como en placas.ts

let central: Central | undefined, audio: Audio | undefined, visible = true, reloj = 0, enviado = "";
let oyente = () => {};
/** Avisa cuando cambia lo que hay en el marco. */
export const alCambiarEscenario = (hacer: () => void) => { oyente = hacer; };
/** Con un programa delante, lo que la página pintara sobre el hueco no se vería. */
export const hayPrograma = () => central?.clase === "programa";

const pedir = (datos: object) => fetch("/escenario", { method: "POST", body: JSON.stringify(datos) }).catch(() => {});

/** Dónde ha quedado el hueco, cuando el marco ya no se mueve. */
function anunciar() {
  clearTimeout(reloj);
  if (!visible || central?.clase !== "programa") return;
  const { clave } = central;
  reloj = window.setTimeout(() => {
    const r = hueco.getBoundingClientRect(), d = devicePixelRatio;
    const datos = { accion: "hueco", clave, x: Math.round(r.x * d), y: Math.round(r.y * d), ancho: Math.round(r.width * d), alto: Math.round(r.height * d) };
    const huella = JSON.stringify(datos);
    if (huella === enviado) return;
    enviado = huella;
    pedir(datos);
  }, ASENTADO_MS);
}

/** Calcula el marco, la figura apartada y el reproductor a partir de dónde quedan los apartados. */
function disponer() {
  if (!visible || !central && !audio) return;
  const origen = app.getBoundingClientRect(), caja = (s: string) => $(s).getBoundingClientRect();
  const franja = $(".franja"), techo = franja.offsetTop + franja.offsetHeight + 14;
  const ancha = amplia.matches;
  const izquierda = ancha ? caja("#explorador").right - origen.x + 26 : 12;
  const chat = ancha ? caja(".chat").left - origen.x - 20 : app.clientWidth - 12;
  const archivos = ancha ? caja("#archivos").left - origen.x - 20 : chat;

  // Reproductor: arriba, junto al explorador. Su alto se reserva siempre, para que el programa no salte al sonar algo.
  const anchoAudio = Math.round(Math.max(Math.min(400, chat - izquierda), Math.min(480, app.clientWidth * .14))), altoAudio = 100;
  Object.assign(reproductor.style, { left: `${Math.round(izquierda)}px`, top: `${Math.round(techo)}px`, width: `${anchoAudio}px`, height: `${altoAudio}px` });
  if (audio) enmarcarAparte(reproductor, [anchoAudio, altoAudio]);
  if (!central) return;

  // El marco termina por encima de la papelera; a su derecha queda la columna de la figura.
  const papelera = document.querySelector(".papelera button")?.getBoundingClientRect();
  const y0 = techo + altoAudio + 16;
  const y1 = !ancha ? centro.offsetTop + centro.offsetHeight : (papelera?.height ? papelera.top - origen.y : app.clientHeight * .77) - 16;
  const columna = ancha ? Math.round(Math.max(220, Math.min(430, app.clientWidth * .125))) : 0;
  const maximo = Math.min(archivos, chat - columna) - izquierda, alto = Math.round(y1 - y0);
  // Dentro del marco: 22 px a cada lado, 46 arriba y 22 abajo.
  const proporcion = central.clase === "imagen" && imagen.naturalHeight ? imagen.naturalWidth / imagen.naturalHeight : 0;
  const ancho = Math.round(proporcion ? Math.max(Math.min(260, maximo), Math.min(maximo, (alto - 68) * proporcion + 44)) : maximo);
  // Marco y figura, centrados juntos en el espacio libre.
  const x0 = Math.round(izquierda + Math.max(0, chat - izquierda - ancho - columna) / 2);
  Object.assign(marco.style, { left: `${x0}px`, top: `${Math.round(y0)}px`, width: `${ancho}px`, height: `${alto}px` });
  enmarcarAparte(marco, [ancho, alto]); // con la medida final: durante la transición el dibujo se estira con la caja
  anunciar();
  if (!ancha) return;

  // La figura: reducida, a la derecha del marco y sobre su base.
  const w = nucleo.offsetWidth, h = nucleo.offsetHeight, medio = Math.min(w, h) / 2 * LEJANIA;
  const cx = centro.offsetLeft + nucleo.offsetLeft + w / 2, cy = centro.offsetTop + nucleo.offsetTop + h / 2, suelo = cy + medio * .92;
  const fx = x0 + ancho + columna / 2 + 6, k = columna * .7 / (medio * 1.584), fy = y0 + alto * .66;
  const poner = (n: string, v: number, unidad = "px") => app.style.setProperty(n, `${v}${unidad}`);
  poner("--fx", fx - cx);
  poner("--fy", fy - cy);
  poner("--fk", k, "");
  poner("--bx", fx - k * cx);
  poner("--by", fy + medio * .92 * k - k * suelo);
  // Las cápsulas del sandbox, sobre la figura (coordenadas de «.centro»).
  poner("--cx", fx + columna * .2 - centro.offsetLeft);
  poner("--cx2", fx - columna * .2 - centro.offsetLeft);
  poner("--cy", fy - columna * .52 - centro.offsetTop);
  // Los hologramas, en una fila bajo el marco y la figura, a la derecha de la papelera.
  const grupo = $("#hologramas"), teclas = $(".teclas");
  const hx = Math.max(izquierda, papelera?.width ? papelera.right - origen.x + 24 : 0), hy = y1 + 8;
  poner("--hx", hx - centro.offsetLeft - grupo.offsetLeft);
  poner("--hy", hy - centro.offsetTop - grupo.offsetTop);
  poner("--hw", chat - hx);
  poner("--hh", Math.max(60, centro.offsetTop + teclas.offsetTop - 6 - hy));

  // El haz nace en el centro de la figura y se abre hasta el borde del marco, sin entrar en él.
  haz.trazar({ borde: x0 + ancho + 1, x: fx, y: fy, arriba: fy - alto * .36, abajo: fy + alto * .1 });
}

function aplicar() {
  app.classList.toggle("ocupado", !!central);
  marco.classList.toggle("visible", !!central);
  reproductor.classList.toggle("visible", !!audio);
  haz.animar(visible && !!central);
  if (central) {
    $("#marco-nombre").textContent = central.nombre;
    $("#marco-nombre").title = central.nombre;
    $("#cerrar-imagen").hidden = central.clase === "programa";
    $("#cerrar-imagen").ariaLabel = central.clase === "editor" ? "Cerrar el editor" : "Cerrar la imagen";
    imagen.hidden = central.clase !== "imagen";
    marco.classList.toggle("editor", central.clase === "editor"); // al cerrar se queda, mientras el marco se apaga
  }
  disponer();
  recolocarPapelera();
  oyente();
}

/* ---------- Audio ---------- */
const barras = Array.from({ length: BARRAS }, () => document.createElement("i"));
onda.append(...barras);
const alturas = (de: (i: number) => number) => barras.forEach((b, i) => { b.style.height = `${18 + 78 * de(i)}%`; });
const minutos = (s: number) => Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00";
function pintarTiempo() {
  $("#tiempo").textContent = `${minutos(sonido.currentTime)} / ${minutos(sonido.duration)}`;
  const parte = sonido.currentTime / sonido.duration || 0;
  barras.forEach((b, i) => b.classList.toggle("oido", i / BARRAS < parte));
}
/** El volumen a lo largo del audio. Si no se puede calcular, las barras se quedan iguales. */
async function dibujarOnda({ clave, url }: Audio) {
  alturas(() => .25);
  try {
    const r = await fetch(url);
    if (!r.ok || Number(r.headers.get("content-length")) > MAXIMO_ONDA) return void r.body?.cancel();
    const datos = (await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await r.arrayBuffer())).getChannelData(0);
    const tramo = Math.floor(datos.length / BARRAS) || 1;
    const picos = barras.map((_, i) => {
      let pico = 0;
      for (let j = i * tramo; j < (i + 1) * tramo && j < datos.length; j++) pico = Math.max(pico, Math.abs(datos[j]));
      return pico;
    });
    const mayor = Math.max(...picos) || 1;
    if (audio?.clave === clave) alturas(i => picos[i] / mayor);
  } catch { /* un formato que no se puede analizar */ }
}
let enEspera = false; // se ha pedido que suene, pero Jarvis aún tiene que hablar
export function pausarAudio() { enEspera = false; sonido.pause(); }
/** Lo pide Jarvis. Si va a hablar, el audio espera a «alCallarse». */
export function sonarAudio({ clave, sonar }: { clave: string; sonar: boolean }, ocupado: boolean) {
  if (clave !== audio?.clave) return;
  if (!sonar) return pausarAudio();
  enEspera = true;
  if (!ocupado) alCallarse();
}
/** Jarvis ha terminado de hablar: suena lo que estuviera esperando. */
export function alCallarse() {
  if (!enEspera) return;
  enEspera = false;
  sonido.play().catch(() => {});
}
/** El usuario ha mandado callar: lo que esperaba ya no suena. */
export function olvidarEspera() { enEspera = false; }
for (const evento of ["timeupdate", "durationchange"]) sonido.addEventListener(evento, pintarTiempo);
for (const evento of ["play", "pause", "emptied"]) sonido.addEventListener(evento, () => {
  tocar.classList.toggle("sonando", !sonido.paused);
  tocar.ariaLabel = sonido.paused ? "Reproducir" : "Pausar";
});
tocar.onclick = () => { enEspera = false; if (sonido.paused) sonido.play().catch(() => {}); else sonido.pause(); };
onda.onclick = e => {
  const r = onda.getBoundingClientRect();
  if (Number.isFinite(sonido.duration)) sonido.currentTime = (e.clientX - r.x) / r.width * sonido.duration;
};

/* ---------- Lo que dice el servidor ---------- */
let ultimo: { central?: Central; audio?: Audio } = {};
alSoltarEditor(() => ponerEscenario(ultimo));
export function ponerEscenario(e: { central?: Central; audio?: Audio }) {
  ultimo = e;
  const nuevo = e.audio?.clave !== audio?.clave;
  // Un editor con cambios sin guardar se queda, diga lo que diga el servidor.
  const pedido = ponerEditor(e.central?.clase === "editor" ? e.central : undefined) ? central : e.central;
  if (pedido?.clave !== central?.clave) {
    enviado = "";
    clearTimeout(reloj);
    if (pedido?.clase === "imagen") {
      imagen.src = pedido.url;
      imagen.alt = pedido.nombre;
    } else imagen.removeAttribute("src"); // oculta, no hace falta en memoria
  }
  central = pedido;
  audio = e.audio;
  if (nuevo) enEspera = false;
  if (nuevo && audio) {
    sonido.src = audio.url; // en pausa: si sonara ya, se solaparía con la voz de Jarvis
    $("#pista-nombre").textContent = audio.nombre;
    $("#pista-nombre").title = audio.nombre;
    dibujarOnda(audio);
    pintarTiempo();
  } else if (nuevo) {
    sonido.removeAttribute("src");
    sonido.load();
  }
  aplicar();
}
/** La aplicación de escritorio ve que la ventana del marco se ha cerrado o minimizado (src-tauri/src/huesped.rs). */
export function sinHuesped(ventana: string) {
  pedir({ accion: "perdido", ventana });
  if (central?.clase !== "programa" || central.ventana !== ventana) return;
  central = undefined;
  aplicar();
}
let resalte = 0;
export function resaltarExplorador() {
  const explorador = $("#explorador");
  clearTimeout(resalte);
  explorador.classList.add("resalta");
  resalte = window.setTimeout(() => explorador.classList.remove("resalta"), RESALTE_MS);
}
/** La llama principal.ts al ocultar y al mostrar la ventana. El audio sigue sonando. */
export function animarEscenario(si: boolean) {
  visible = si;
  enviado = "";
  if (!si) clearTimeout(reloj);
  haz.animar(si && !!central);
  disponer();
}

$("#cerrar-imagen").onclick = () => central?.clase === "editor" ? pedirCierre() : pedir({ accion: "cerrar", que: "imagen", clave: central?.clave });
$("#cerrar-audio").onclick = () => pedir({ accion: "cerrar", que: "audio", clave: audio?.clave });
imagen.onload = disponer; // el marco toma su proporción
alTrazar(disponer);
new ResizeObserver(() => requestAnimationFrame(disponer)).observe(app);
