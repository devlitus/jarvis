/**
 * Panel junto a la figura: permisos, errores y dictados por revisar. Se retira cuando no queda nada pendiente.
 *
 * La ventana que lo contiene no acepta órdenes de la página: lee en el título la altura que necesita («panel 240»; 0 la
 * oculta) y si hay que abrir la conversación. Al colocarla, llama a «situar» con el sitio en el que ha quedado la figura y el
 * margen que la ventana tiene a cada lado de la ficha. Antes de mostrarla u ocultarla llama a «aLaVista», para que «Permitir»
 * no reaparezca habilitado bajo un clic que iba a otro programa.
 *
 * La ficha es la cara de una placa inclinada (placa.ts). El haz está en otra ventana (haz.html): en cada fotograma recibe de
 * aquí el color y las cuatro esquinas traseras ya proyectadas.
 */
import { lineasDe } from "./cambio.ts";
import { contenidoDe, PAUSA_MS, respuestaDe } from "./ficha.ts";
import { CANTO, encajar, enInstante, giroDe, margen, ORIGEN, PERSPECTIVA, type Sitio } from "./placa.ts";
import { decir, oir, type DeLaPrincipal, type Ficha } from "./puente.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const REDUCIDO = matchMedia("(prefers-reduced-motion: reduce)").matches; // placa inclinada y haz fijos
const SALIDA_MS = REDUCIDO ? 0 : 280; // lo que tarda en recogerse
const FOTOGRAMA_MS = 1000 / 30;
const marco = $("marco"), entrada = $("entrada"), placa = $("placa");
let sitio: Sitio = "cerca", holgura = 0; // dónde está la figura y el margen de la ventana a cada lado
let natural = 0, factor = 1; // alto que querría la ficha y cuánto se inclina para caber
let cuadro = 0, dibujado = 0;
let ficha: Ficha | undefined, anterior = "", reloj = 0, salida = 0;
let porEntrar = false; // la ficha acaba de aparecer y su ventana todavía no está colocada
let visible = true; // la ventana; lo contradice la aplicación de escritorio cuando la oculta

// El canto: una pila de siluetas por detrás de la ficha, y una marca en cada esquina trasera.
for (let i = 0; i < CANTO / 2; i++) {
  const c = Object.assign(document.createElement("div"), { className: "canto", ariaHidden: "true" });
  c.style.transform = `translateZ(${i * 2 - CANTO}px)`;
  c.style.filter = `brightness(${i === 0 || i === CANTO / 2 - 1 ? .95 : .2 + i * .018})`;
  placa.append(c);
}
const marcas = [[0, 0], [100, 0], [100, 100], [0, 100]].map(([x, y]) => {
  const m = Object.assign(document.createElement("i"), { className: "marca", ariaHidden: "true" });
  m.style.cssText = `left:${x}%;top:${y}%;transform:translateZ(${-CANTO}px)`;
  placa.append(m);
  return m;
});
marco.style.perspective = `${PERSPECTIVA}px`;
marco.style.perspectiveOrigin = `calc(50% + ${ORIGEN.x}px) calc(50% + ${ORIGEN.y}px)`;

const haz = new BroadcastChannel("jarvis-haz");
/** Sin figura o sin ficha, «null»: no hay haz. */
const enviar = () => haz.postMessage(!marco.hidden && sitio ? {
  clases: marco.className,
  esquinas: marcas.map(m => { const r = m.getBoundingClientRect(); return [r.x, r.y]; }),
} : null);
function inclinar(segundos: number) {
  const { x, y } = enInstante(giroDe(sitio), factor, segundos);
  placa.style.transform = `rotateX(${x}deg) rotateY(${y}deg)`;
}
function fotograma(ahora: number) {
  cuadro = requestAnimationFrame(fotograma);
  if (ahora - dibujado < FOTOGRAMA_MS - 2) return;
  dibujado = ahora;
  inclinar(ahora / 1000);
  enviar();
}
/** El vaivén solo corre con la ficha a la vista y figura de la que salga; si no, un único dibujo y nada en marcha. */
function animar() {
  cancelAnimationFrame(cuadro);
  cuadro = 0;
  inclinar(0);
  enviar();
  if (!marco.hidden && sitio && !REDUCIDO) cuadro = requestAnimationFrame(fotograma);
}
/** Acomoda la ficha en el alto que tenga la ventana. */
function ajustar() {
  if (!marco.hidden) {
    const cabe = encajar(placa.offsetWidth, natural, innerHeight, holgura, giroDe(sitio));
    factor = cabe.factor;
    entrada.style.maxHeight = cabe.alto < natural ? `${cabe.alto}px` : "none";
  }
  animar();
}
function medir() {
  let alto = 0;
  if (ficha) {
    marco.style.height = "auto"; // la altura que querría tener; la ventana la limita a lo que quepa
    entrada.style.maxHeight = "none";
    natural = placa.offsetHeight;
    alto = Math.ceil((natural + 2 * margen(placa.offsetWidth, natural, giroDe(sitio)) + 1) * devicePixelRatio); // en píxeles de la pantalla
    marco.style.height = "";
  }
  document.title = `panel ${alto}`;
  ajustar();
}
/**
 * La llama la ventana al colocarse. «donde»: dónde está la figura, cerca, a su derecha, o lejos, en la esquina; vacío, sin haz.
 */
function situar(donde: Sitio, lado: number) {
  const cambia = donde !== sitio || lado !== holgura;
  [sitio, holgura] = [donde, lado];
  marco.style.padding = `0 ${holgura}px`;
  marco.classList.toggle("cerca", sitio === "cerca");
  marco.classList.toggle("lejos", sitio === "lejos");
  if (porEntrar) marco.classList.add("entra");
  porEntrar = false;
  if (cambia && ficha) medir(); // otro giro u otro ancho: otros márgenes
  else animar();
}
/**
 * Deshabilita «Permitir» y, con la ventana a la vista, lo habilita pasada una pausa: un clic destinado a otra cosa podría
 * aprobar lo que no se ha leído. Oculta, se queda deshabilitado, así nunca aparece ya dispuesto.
 */
function pausar() {
  const si = $<HTMLButtonElement>("si");
  clearTimeout(reloj);
  si.disabled = true;
  if (visible && ficha && !contenidoDe(ficha).entrando) reloj = window.setTimeout(() => { si.disabled = false; }, PAUSA_MS);
}
/** La llama la aplicación de escritorio antes de mostrar la ventana o de ocultarla. */
function aLaVista(si: boolean) {
  visible = si;
  pausar();
}
Object.assign(window, { situar, aLaVista });

function mostrar(nueva: Ficha | undefined) {
  const huella = JSON.stringify(nueva ?? "");
  if (huella === anterior) return;
  anterior = huella;
  ficha = nueva;
  clearTimeout(reloj);
  clearTimeout(salida);
  marco.classList.remove("sale");
  if (!nueva) { // se recoge y después se oculta la ventana
    marco.classList.remove("entra");
    marco.classList.add("sale");
    salida = window.setTimeout(() => { marco.hidden = true; marco.classList.remove("sale"); medir(); }, SALIDA_MS);
    return;
  }
  if (marco.hidden) { porEntrar = true; marco.classList.remove("entra"); }
  marco.hidden = false;
  const c = contenidoDe(nueva);
  marco.classList.toggle("pide", c.pide);
  marco.classList.toggle("peligro", c.peligro);
  $("titulo").textContent = c.titulo;
  $("texto").textContent = c.texto;
  $("nota").textContent = c.nota;
  $("nota").hidden = $("cambio").hidden = !c.permiso;
  $("cambio-texto").replaceChildren(...c.permiso ? lineasDe(c.permiso) : []);
  $("si").hidden = !c.si;
  $("si").textContent = c.si;
  $("no").textContent = c.no;
  pausar();
  medir();
}
function pulsar(si: boolean) {
  const mensaje = ficha && respuestaDe(ficha, si); // sin ficha, se está recogiendo
  if (mensaje) decir(mensaje);
}
$("si").onclick = () => pulsar(true);
$("no").onclick = () => pulsar(false);
$("abrir").onclick = () => {
  document.title = "conversacion";
  setTimeout(medir, 300);
};
oir<DeLaPrincipal>(m => { if (m.tipo === "vista") mostrar(m.vista.ficha); });
decir({ tipo: "hola" });
document.fonts.ready.then(medir);
let ancho = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === ancho) return ajustar();
  ancho = innerWidth;
  medir(); // con otro ancho, el texto ocupa otra altura
});
