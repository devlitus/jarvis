/**
 * La papelera holográfica de la interfaz ampliada, de pie entre el explorador y la base de la figura. Al borrar, cada archivo
 * sale de su fila, describe un arco y cae dentro. Al pulsarla, una placa enseña lo borrado desde el explorador y deja
 * restaurarlo o vaciarla; lo que se puede hacer lo decide el servidor (../papelera.ts). Al vaciarla, las hojas se deshacen en
 * partículas de luz que suben por la boca y se apagan.
 *
 * Se dibuja en 2D. El cristal va en un lienzo pequeño, que solo se repinta cuando cambia algo; el arco, en otro a toda la
 * ventana que existe únicamente mientras hay fichas en el aire. En reposo y con la página oculta no queda nada programado.
 */
import { quieto } from "./anillo.ts";
import { LEJANIA } from "./escena.ts";
import { alTrazar, enmarcarAparte } from "./placas.ts";

/** Lo que sale de la lista: su nombre, el trazado de su icono (en 24×24) y dónde se veía su fila. */
export type Saliente = { nombre: string; icono: string; caja: { x: number; y: number; width: number; height: number } };
type Borrado = { id: string; nombre: string; carpeta: boolean; tamano: number | null; fecha: number; lugar: string };
/** Lo que pone el explorador: cómo hablar con el servidor y cómo enseñar sus elementos. */
type Explorador = {
  pedir: (accion: string, datos: object) => Promise<any>;
  icono: (e: { nombre: string; carpeta: boolean }) => HTMLElement;
  medir: (bytes: number) => string;
  fechar: (ms: number) => string;
  alRestaurar: () => void;
};

const FPS = 60;
const VUELO_MS = 1000, ESCALON_MS = 120, DESTELLO_MS = 360, FUNDIDO_MS = 600;
const EN_EL_AIRE = 6, EN_EL_MONTON = 6; // fichas volando a la vez y hojas que llegan a verse
const DESPRENDE = .18, CAE = .74; // partes del vuelo: se suelta de la lista, va por el arco y entra
const VACIADO_MS = 1200, ESCALON_VACIADO_MS = 70, CHISPAS = 34; // por hoja
const TANDA = 2000; // lo más que el servidor admite en una petición
const PROPORCION = .79; // ancho entre alto
const VUELTA = Math.PI * 2;
const DOC = "M6 3h8l4 4v14H6ZM14 3v4h4M9 12h6M9 16h6";

const app = document.querySelector<HTMLElement>(".app")!;
const explorador = app.querySelector<HTMLElement>("#explorador")!;
const centro = app.querySelector<HTMLElement>(".centro")!;
const nucleo = app.querySelector<HTMLElement>("#nucleo")!;
const teclas = app.querySelector<HTMLElement>(".teclas")!;
const franja = app.querySelector<HTMLElement>(".franja")!;
const aviso = app.querySelector<HTMLElement>("#lugar-aviso")!;
const amplia = matchMedia("(min-width: 1081px)");

const nodo = <K extends keyof HTMLElementTagNameMap>(etiqueta: K, clase = "", texto = "") => Object.assign(document.createElement(etiqueta), { className: clase, textContent: texto });
const caja = nodo("div", "papelera"), lienzo = nodo("canvas"), rotulo = nodo("p"), recuento = nodo("span"), boton = nodo("button");
rotulo.setAttribute("role", "status");
lienzo.ariaHidden = "true";
rotulo.append(nodo("b", "", "Papelera"), recuento);
boton.type = "button";
boton.title = "Ver lo borrado";
boton.ariaExpanded = "false";
boton.setAttribute("aria-controls", "placa-papelera");
caja.append(lienzo, rotulo, boton);

// Fuera de «placas.ts»: no cuenta en la disposición y solo se ve al pedirla.
const placa = nodo("section", "pieza placa-papelera"), dentro = nodo("div", "dentro");
const titulo = nodo("h2", "", "Papelera"), filas = nodo("ul", "borrados"), nota = nodo("p", "nota-borrados", "Solo lo borrado desde este explorador."), motivo = nodo("p", "motivo");
// Al pie: vaciar, con la confirmación en la propia placa.
const pie = nodo("div", "pie-borrados"), vaciador = nodo("button", "", "Vaciar"), pregunta = nodo("p"), si = nodo("button", "si", "Eliminar"), no = nodo("button", "", "Cancelar");
vaciador.type = si.type = no.type = "button";
pregunta.id = "pregunta-vaciar";
no.setAttribute("aria-describedby", pregunta.id);
pie.append(vaciador, pregunta, si, no);
pie.hidden = true;
placa.id = "placa-papelera";
placa.dataset.placa = "borrados";
titulo.id = "titulo-papelera";
placa.setAttribute("aria-labelledby", titulo.id);
filas.setAttribute("aria-label", "Lo borrado");
motivo.setAttribute("role", "alert");
placa.hidden = motivo.hidden = nota.hidden = true;
dentro.append(titulo, filas, nota, motivo, pie);
placa.append(dentro);
// Junto al explorador, para que el tabulador pase de uno a otra.
explorador.after(caja, placa);

type Vuelo = Saliente & { desde: number };
let vuelos: Vuelo[] = [], enReserva: string[] = []; // los que no vuelan: entran con el último
let total = 0;
const monton: { icono: string; desde: number }[] = [];
let destello = -Infinity;
let trayecto: HTMLCanvasElement | undefined;
/** El vaciado en marcha, con las hojas que había en el montón. */
let vaciado: { desde: number; dura: number; hojas: { icono: string }[] } | undefined;

/** Medidas en píxeles de la página. «cx» y «suelo», respecto a «.app»; «ancho» 0, no cabe. */
let ancho = 0, alto = 0, cx = 0, suelo = 0;
let luz = "", texto = "", fondo = "";

/* ---------- Sitio ---------- */
/** A la derecha del explorador, sobre su suelo, por debajo de su línea y sin llegar a la base de la figura ni a los hologramas. */
function situar() {
  ancho = 0;
  if (amplia.matches && explorador.offsetHeight && nucleo.offsetWidth) {
    const origen = app.getBoundingClientRect();
    const izquierda = explorador.getBoundingClientRect().right - origen.x;
    const ancla = explorador.querySelector(".ancla")?.getBoundingClientRect();
    const linea = ancla ? ancla.y - origen.y : explorador.offsetTop + explorador.offsetHeight * .82;
    const figura = centro.offsetLeft + nucleo.offsetLeft + nucleo.offsetWidth / 2 - Math.min(nucleo.offsetWidth, nucleo.offsetHeight) / 2 * LEJANIA * .86;
    const derecha = Math.min(figura, centro.offsetLeft + centro.offsetWidth * .06); // donde empieza el primer holograma
    suelo = app.clientHeight * .915;
    const cabe = Math.min(app.clientHeight * .153, suelo - linea - 8);
    const w = Math.min(cabe * PROPORCION, (derecha - izquierda - 16) / 1.16);
    if (w >= 48) {
      ancho = w;
      alto = w / PROPORCION;
      cx = Math.min(Math.max(izquierda + app.clientHeight * .12, izquierda + w * .66 + 8), derecha - w * .58);
      // El rótulo no debe pisar el texto de ayuda.
      const ayuda = document.createRange();
      ayuda.selectNodeContents(teclas);
      const r = ayuda.getBoundingClientRect();
      if (r.width && suelo + 44 > r.y - origen.y) cx = Math.max(izquierda + w * .66 + 4, Math.min(cx, r.x - origen.x - 46));
    }
  }
  caja.hidden = !ancho;
  if (!ancho) { acabarVaciado(); return cerrar(); }
  const estilo = getComputedStyle(app);
  [luz, texto, fondo] = ["--luz", "--texto", "--fondo"].map(v => estilo.getPropertyValue(v).trim());
  caja.style.left = `${cx}px`;
  caja.style.top = `${suelo}px`;
  rotulo.style.top = `${ancho * .14}px`;
  // El botón cubre el cubo y su rótulo.
  boton.style.left = `${-ancho * .66}px`;
  boton.style.top = `${-alto}px`;
  boton.style.width = `${ancho * 1.32}px`;
  boton.style.height = `${alto + ancho * .14 + rotulo.offsetHeight}px`;
  situarPlaca();
}

/* ---------- Dibujo ---------- */
const azar = (n: number) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };
const limitar = (x: number) => Math.max(0, Math.min(1, x));
const mezcla = (a: number, b: number, t: number) => a + (b - a) * t;
const suave = (t: number) => t * t * (3 - 2 * t);

/** El cubo, con el origen en el centro de su base: «y» de la boca y del fondo, y los dos radios de cada elipse. */
function medidas() {
  const w = ancho, ry = w * .135, pieRy = w * .095;
  return { boca: -alto + ry, pie: -pieRy * .8, rx: w / 2, ry, pieRx: w * .36, pieRy, hoja: w * .5 };
}
type Medidas = ReturnType<typeof medidas>;

/** Una ficha de «w» por «h» centrada en el origen: hoja con la esquina doblada y su icono. */
function ficha(g: CanvasRenderingContext2D, w: number, h: number, icono: string, alfa: number, nombre = "", desplegada = 0) {
  const x = -w / 2, y = -h / 2, doblez = Math.min(w, h) * .24;
  const hoja = new Path2D(`M${x} ${y}H${x + w - doblez}L${x + w} ${y + doblez}V${y + h}H${x}Z`);
  g.save();
  g.globalAlpha *= alfa;
  const relleno = g.createLinearGradient(x, y, x + w, y + h);
  relleno.addColorStop(0, luz + "70");
  relleno.addColorStop(1, luz + "20");
  g.fillStyle = fondo + "b0";
  g.fill(hoja);
  g.fillStyle = relleno;
  g.fill(hoja);
  g.strokeStyle = luz;
  g.lineWidth = 1.1;
  g.shadowColor = luz;
  g.shadowBlur = 8;
  g.stroke(hoja);
  g.shadowBlur = 0;
  g.stroke(new Path2D(`M${x + w - doblez} ${y}v${doblez}h${doblez}`));
  const lado = Math.min(w, h) * mezcla(.6, .75, desplegada);
  g.save();
  g.translate(mezcla(0, x + lado / 2 + 5, desplegada) - lado / 2, -lado / 2);
  g.scale(lado / 24, lado / 24);
  g.strokeStyle = texto;
  g.lineWidth = 1.7;
  g.lineCap = g.lineJoin = "round";
  g.stroke(new Path2D(icono));
  g.restore();
  if (desplegada > 2 / 3) { // todavía con la forma de su fila; el nombre se va antes de que el icono llegue al centro
    g.globalAlpha *= desplegada * 3 - 2;
    g.fillStyle = texto;
    g.font = `${Math.min(15, h * .5)}px "Segoe UI", system-ui, sans-serif`;
    g.textBaseline = "middle";
    g.fillText(nombre, x + lado + 12, 1, Math.max(0, w - lado - 22));
  }
  g.restore();
}

/** Dónde reposa la hoja «i» del montón, y con qué giro: siempre igual. */
function hueco(i: number, m: Medidas) {
  return {
    x: ([0, -.5, .5, -.2, .35, -.05][i] + (azar(i + 3) - .5) * .16) * m.pieRx,
    y: m.pie - m.hoja * .5 - [0, .02, .05, .2, .24, .34][i] * alto,
    giro: [-.18, .42, -.5, .16, -.3, .06][i],
  };
}

function enElSuelo(g: CanvasRenderingContext2D, m: Medidas, brillo: number) {
  const rx = ancho * .66, ry = rx * .2;
  const haz = g.createLinearGradient(0, 0, 0, -alto * .6);
  haz.addColorStop(0, luz + "3c");
  haz.addColorStop(1, luz + "00");
  g.fillStyle = haz;
  g.beginPath(); g.moveTo(-rx * .74, 0); g.lineTo(-rx * .95, -alto * .6); g.lineTo(rx * .95, -alto * .6); g.lineTo(rx * .74, 0); g.fill();
  g.fillStyle = g.strokeStyle = luz;
  g.globalAlpha = .2 + .25 * brillo;
  g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, VUELTA); g.fill();
  g.globalAlpha = .85;
  g.lineWidth = 1.2;
  g.shadowColor = luz;
  g.shadowBlur = 8 + 12 * brillo;
  g.stroke();
  g.shadowBlur = 0;
  g.globalAlpha = .5;
  g.beginPath(); g.ellipse(0, 0, rx * .82, ry * .82, 0, 0, VUELTA); g.stroke();
  g.globalAlpha = 1;
}

/** El contorno de la pared: de un borde de la boca al otro, pasando por el fondo; por arriba, la mitad delantera o la trasera. */
function pared(m: Medidas, trasera: boolean) {
  const p = new Path2D();
  p.ellipse(0, m.boca, m.rx, m.ry, 0, Math.PI, 0, !trasera);
  p.lineTo(m.pieRx, m.pie);
  p.ellipse(0, m.pie, m.pieRx, m.pieRy, 0, 0, Math.PI);
  p.closePath();
  return p;
}

/** El interior, visto a través del hueco: la pared del fondo, el suelo y la mitad de atrás del borde. */
function detras(g: CanvasRenderingContext2D, m: Medidas) {
  g.fillStyle = luz + "1a";
  g.fill(pared(m, true));
  g.strokeStyle = luz;
  g.lineWidth = .8;
  g.globalAlpha = .18;
  g.beginPath();
  for (let a = 200; a <= 340; a += 28) {
    const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
    g.moveTo(c * m.rx, m.boca + s * m.ry); g.lineTo(c * m.pieRx, m.pie + s * m.pieRy);
  }
  g.stroke();
  g.globalAlpha = .4;
  g.beginPath(); g.ellipse(0, m.pie, m.pieRx, m.pieRy, 0, Math.PI, VUELTA); g.stroke();
  g.fillStyle = fondo;
  g.globalAlpha = .35;
  g.beginPath(); g.ellipse(0, m.boca, m.rx, m.ry, 0, 0, VUELTA); g.fill();
  g.globalAlpha = .65;
  g.lineWidth = 1.4;
  g.beginPath(); g.ellipse(0, m.boca, m.rx, m.ry, 0, Math.PI, VUELTA); g.stroke();
  g.globalAlpha = 1;
}

/** Tres flechas que se persiguen por los lados de un triángulo, cada una doblando una esquina. */
function reciclaje(g: CanvasRenderingContext2D, x: number, y: number, radio: number) {
  const vertice = (i: number) => { const a = (i * 120 - 90) * Math.PI / 180; return [Math.cos(a) * radio, Math.sin(a) * radio]; };
  const entre = (a: number[], b: number[], t: number) => [mezcla(a[0], b[0], t), mezcla(a[1], b[1], t)] as const;
  g.save();
  g.translate(x, y);
  g.lineWidth = radio * .27;
  g.lineJoin = "round";
  g.lineCap = "butt";
  for (let i = 0; i < 3; i++) {
    const antes = vertice(i + 2), esquina = vertice(i), despues = vertice(i + 1);
    const [x0, y0] = entre(antes, esquina, .6), [x1, y1] = entre(esquina, despues, .34);
    g.beginPath(); g.moveTo(x0, y0); g.arcTo(esquina[0], esquina[1], despues[0], despues[1], radio * .24); g.lineTo(x1, y1); g.stroke();
    // La punta, en la dirección del lado.
    const [px, py] = entre(esquina, despues, .54), largo = Math.hypot(despues[0] - esquina[0], despues[1] - esquina[1]);
    const nx = -(despues[1] - esquina[1]) / largo * radio * .3, ny = (despues[0] - esquina[0]) / largo * radio * .3;
    const [bx, by] = entre(esquina, despues, .32);
    g.beginPath(); g.moveTo(px, py); g.lineTo(bx + nx, by + ny); g.lineTo(bx - nx, by - ny); g.closePath(); g.fill();
  }
  g.restore();
}

/** La pared de delante, que se pinta por encima de lo de dentro: vidrio, trama, símbolo, aristas y el borde grueso. */
function delante(g: CanvasRenderingContext2D, m: Medidas, brillo: number) {
  const frente = pared(m, false);
  g.fillStyle = fondo;
  g.globalAlpha = .3;
  g.fill(frente);
  g.globalAlpha = 1;
  const vidrio = g.createLinearGradient(-m.rx, 0, m.rx, 0);
  for (const [sitio, opaco] of [[0, "66"], [.2, "26"], [.55, "14"], [1, "50"]] as const) vidrio.addColorStop(sitio, luz + opaco);
  g.fillStyle = vidrio;
  g.fill(frente);
  g.strokeStyle = g.fillStyle = luz;
  if (brillo > 0) {
    g.globalAlpha = brillo * .4;
    g.fill(frente);
  }
  // Trama fina, repartida como sobre una superficie curva.
  g.save();
  g.clip(frente);
  g.lineWidth = .7;
  g.globalAlpha = .2;
  g.beginPath();
  for (let a = 15; a < 180; a += 15) {
    const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
    g.moveTo(c * m.rx, m.boca + s * m.ry); g.lineTo(c * m.pieRx, m.pie + s * m.pieRy);
  }
  g.stroke();
  for (let t = .1; t < 1; t += .11) {
    g.beginPath(); g.ellipse(0, mezcla(m.boca, m.pie, t), mezcla(m.rx, m.pieRx, t), mezcla(m.ry, m.pieRy, t), 0, 0, Math.PI); g.stroke();
  }
  g.restore();
  // El símbolo, con su halo.
  g.globalAlpha = .95;
  g.strokeStyle = g.fillStyle = texto;
  g.shadowColor = luz;
  g.shadowBlur = 9 + 8 * brillo;
  reciclaje(g, 0, mezcla(m.boca + m.ry, m.pie + m.pieRy, .48), ancho * .22);
  g.strokeStyle = g.fillStyle = luz;
  g.globalAlpha = 1;
  g.lineWidth = 1.5;
  g.shadowBlur = 10 + 14 * brillo;
  g.beginPath();
  g.moveTo(-m.rx, m.boca); g.lineTo(-m.pieRx, m.pie);
  g.ellipse(0, m.pie, m.pieRx, m.pieRy, 0, Math.PI, 0, true);
  g.lineTo(m.rx, m.boca);
  g.stroke();
  // El borde de la boca, con grosor.
  const labio = ancho * .05;
  g.fillStyle = luz + "55";
  g.beginPath();
  g.ellipse(0, m.boca, m.rx, m.ry, 0, Math.PI, 0, true);
  g.ellipse(0, m.boca + labio, m.rx * .985, m.ry, 0, 0, Math.PI);
  g.closePath();
  g.fill();
  g.lineWidth = 1;
  g.stroke();
  g.lineWidth = 2;
  g.strokeStyle = texto;
  g.beginPath(); g.ellipse(0, m.boca, m.rx, m.ry, 0, 0, Math.PI); g.stroke();
  g.shadowBlur = 0;
  // Un reflejo del cristal.
  g.lineCap = "round";
  g.lineWidth = ancho * .035;
  g.globalAlpha = .35;
  g.beginPath(); g.moveTo(-m.rx * .82, m.boca + m.ry + alto * .08); g.lineTo(-m.pieRx * .8, m.pie - alto * .08); g.stroke();
  g.globalAlpha = 1;
}

function preparar(c: HTMLCanvasElement, w: number, h: number) {
  const dpr = Math.min(devicePixelRatio || 1, 1.5), W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const g = c.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return g;
}

/** Dónde está una ficha en el aire: en «p», de 0 a 1. Las coordenadas son las de «.app». */
function trayectoria(v: Vuelo, p: number, m: Medidas) {
  const { x, y, width, height } = v.caja, w = m.hoja * .78, h = m.hoja;
  const x0 = x + width / 2, y0 = y + height / 2;
  const x1 = cx, y1 = suelo + m.boca - h * .52; // sobre la boca
  if (p < DESPRENDE) {
    const t = suave(p / DESPRENDE);
    return { x: x0 + 14 * t, y: y0 - 12 * t, w: mezcla(width, w, t), h: mezcla(height, h, t), giro: -.06 * t, desplegada: 1 - t };
  }
  // Una curva que sube y llega a la boca desde arriba.
  const t = suave(limitar((p - DESPRENDE) / (CAE - DESPRENDE))), u = 1 - t, inicio = x0 + 14, salida = y0 - 12;
  const cima = Math.max(60, Math.min(salida, y1) - alto * .9);
  const curva = (a: number, b: number, c: number, d: number) => u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d;
  return { x: curva(inicio, mezcla(inicio, x1, .45), x1, x1), y: curva(salida, cima, Math.max(40, y1 - alto * .8), y1), w, h, giro: -.06 * u + Math.sin(Math.PI * t) * .5, desplegada: 0 };
}

/* ---------- Vaciado ---------- */
/** Lo que lleva deshecho la hoja «i», de 0 a 1. Empiezan escalonadas y acaban juntas; sin movimiento, todas a la vez. */
function deshecho(i: number, ahora: number) {
  const { desde, dura, hojas } = vaciado!;
  if (quieto.matches) return limitar((ahora - desde) / dura);
  return limitar((ahora - desde - i * ESCALON_VACIADO_MS) / (dura - (hojas.length - 1) * ESCALON_VACIADO_MS));
}
/** Las hojas se consumen de arriba abajo, con un filo de luz; sin movimiento, solo se funden. */
function consumir(g: CanvasRenderingContext2D, m: Medidas, ahora: number) {
  const w = m.hoja * .78, h = m.hoja;
  vaciado!.hojas.forEach((hoja, i) => {
    const p = deshecho(i, ahora), corte = -h / 2 + h * limitar(p / .55), { x, y, giro } = hueco(i, m);
    if (p >= (quieto.matches ? 1 : .55)) return;
    g.save();
    g.translate(x, y);
    g.rotate(giro);
    if (quieto.matches) ficha(g, w, h, hoja.icono, 1 - p);
    else {
      g.save();
      g.beginPath(); g.rect(-w, p ? corte : -h, w * 2, h * 2); g.clip();
      ficha(g, w, h, hoja.icono, 1);
      g.restore();
      if (p) {
        g.fillStyle = texto;
        g.shadowColor = luz;
        g.shadowBlur = 10;
        g.fillRect(-w / 2, corte - .8, w, 1.6);
      }
    }
    g.restore();
  });
}
/** Lo que se desprende de cada hoja a la altura del filo: sube, sale por la boca y se apaga. */
function chispas(g: CanvasRenderingContext2D, m: Medidas, ahora: number) {
  g.save();
  g.globalCompositeOperation = "lighter";
  vaciado!.hojas.forEach((_, i) => {
    const p = deshecho(i, ahora), { x, y, giro } = hueco(i, m), c = Math.cos(giro), s = Math.sin(giro);
    for (let k = 0; k < CHISPAS; k++) {
      const n = i * 97 + k, v = azar(n + .3), nace = v * .55, t = (p - nace) / (1 - nace);
      if (t <= 0 || t >= 1) continue;
      const lx = (azar(n) - .5) * m.hoja * .78, ly = (v - .5) * m.hoja, x0 = x + lx * c - ly * s, y0 = y + lx * s + ly * c;
      const px = mezcla(x0, x0 * .5 + (azar(n + .5) - .5) * m.rx, suave(t)) + Math.sin(t * 6 + n) * ancho * .035;
      const py = mezcla(y0, m.boca - alto * (.2 + .8 * azar(n + .7)), t * (.4 + .6 * t));
      const alfa = Math.min(1, t * 8) * (1 - t * t), radio = ancho * (.008 + .012 * azar(n + .9));
      g.fillStyle = luz;
      g.globalAlpha = alfa * .35;
      g.beginPath(); g.arc(px, py, radio * 2.8, 0, VUELTA); g.fill();
      g.fillStyle = texto;
      g.globalAlpha = alfa;
      g.beginPath(); g.arc(px, py, radio, 0, VUELTA); g.fill();
    }
  });
  g.restore();
}

function pintar(ahora: number) {
  if (!ancho) return;
  const enPolvo = vaciado && !quieto.matches; // las partículas suben más que el lienzo de siempre: se amplía mientras duran
  const m = medidas(), w = Math.ceil(ancho * 1.8), arriba = Math.ceil(enPolvo ? alto * 2.1 : alto + m.hoja * 1.4), abajo = Math.ceil(ancho * .2);
  lienzo.style.width = `${w}px`;
  lienzo.style.height = `${arriba + abajo}px`;
  lienzo.style.left = `${-w / 2}px`;
  lienzo.style.top = `${-arriba}px`;
  const g = preparar(lienzo, w, arriba + abajo);
  g.translate(w / 2, arriba);
  const brillo = quieto.matches ? 0 : Math.max(1 - limitar((ahora - destello) / DESTELLO_MS), vaciado ? Math.sin(Math.PI * limitar((ahora - vaciado.desde) / vaciado.dura)) : 0);
  enElSuelo(g, m, brillo);
  detras(g, m);
  // Lo de dentro y lo que está entrando, sin salirse por los lados.
  g.save();
  const interior = pared(m, false);
  interior.rect(-m.rx, m.boca - m.hoja * 1.4, m.rx * 2, m.hoja * 1.4);
  g.clip(interior);
  if (vaciado) consumir(g, m, ahora);
  monton.forEach((hoja, i) => {
    const { x, y, giro } = hueco(i, m);
    g.save();
    g.translate(x, y);
    g.rotate(giro);
    ficha(g, m.hoja * .78, m.hoja, hoja.icono, quieto.matches ? limitar((ahora - hoja.desde) / FUNDIDO_MS) : 1);
    g.restore();
  });
  for (const v of vuelos) {
    const p = (ahora - v.desde) / VUELO_MS;
    if (p < CAE) continue;
    const t = limitar((p - CAE) / (1 - CAE)), destino = hueco(Math.min(monton.length, EN_EL_MONTON - 1), m), encoge = mezcla(1, .86, Math.sin(Math.PI * t));
    g.save();
    g.translate(destino.x * suave(t), mezcla(m.boca - m.hoja * .52, destino.y, t * t));
    g.rotate(destino.giro * suave(t));
    ficha(g, m.hoja * .78 * encoge, m.hoja * encoge, v.icono, 1);
    g.restore();
  }
  g.restore();
  delante(g, m, brillo);
  if (enPolvo) chispas(g, m, ahora);

  // El arco, por encima de todo: hasta la boca, la ficha no tiene nada delante.
  const enArco = vuelos.filter(v => (ahora - v.desde) / VUELO_MS < CAE);
  if (!enArco.length) { trayecto?.remove(); trayecto = undefined; return; }
  if (!trayecto) {
    trayecto = nodo("canvas", "trayecto-papelera");
    trayecto.ariaHidden = "true";
    app.append(trayecto);
  }
  const t = preparar(trayecto, app.clientWidth, app.clientHeight);
  for (const v of enArco) {
    const p = Math.max(0, (ahora - v.desde) / VUELO_MS), q = trayectoria(v, p, m);
    t.save();
    t.translate(q.x, q.y);
    t.rotate(q.giro);
    ficha(t, q.w, q.h, v.icono, 1, v.nombre, q.desplegada);
    t.restore();
  }
}

/* ---------- Contenido ---------- */
function anotar() {
  recuento.textContent = total === 0 ? "Vacía" : total === 1 ? "1 elemento" : `${total} elementos`;
}
function guardar(icono: string, ahora: number) {
  total++;
  if (monton.length < EN_EL_MONTON) monton.push({ icono, desde: ahora });
  else monton[EN_EL_MONTON - 1] = { icono, desde: ahora };
}
function acabarVaciado() {
  if (!vaciado) return;
  vaciado = undefined;
  caja.classList.remove("vaciando");
  queueMicrotask(reflejar); // después de este cuadro
}
/** Da por llegados los vuelos terminados, o todos; y por hecho el vaciado, si ha acabado. */
function asentar(ahora: number, todos = false) {
  if (vaciado && (todos || ahora - vaciado.desde >= vaciado.dura)) acabarVaciado();
  const llegados = vuelos.filter(v => todos || ahora - v.desde >= VUELO_MS);
  if (llegados.length) {
    vuelos = vuelos.filter(v => !llegados.includes(v));
    for (const v of llegados) guardar(v.icono, ahora);
    destello = ahora;
    if (!vuelos.length) queueMicrotask(reflejar); // después de este cuadro
  }
  if (!vuelos.length) for (const icono of enReserva.splice(0)) guardar(icono, ahora);
  anotar();
}

let pedido = 0, ultimo = 0, visible = !document.hidden;
const animando = (ahora: number) => vaciado !== undefined || vuelos.length > 0 ||(!quieto.matches && ahora - destello < DESTELLO_MS) || (quieto.matches && monton.some(h => ahora - h.desde < FUNDIDO_MS));
function cuadro(ahora: number) {
  if (ahora - ultimo < 1000 / FPS - 2) return void (pedido = requestAnimationFrame(cuadro));
  ultimo = ahora;
  asentar(ahora);
  pintar(ahora);
  pedido = animando(ahora) ? requestAnimationFrame(cuadro) : 0;
}
/** Pinta ahora y, si hay algo en marcha, sigue hasta que termine. */
function repintar() {
  cancelAnimationFrame(pedido);
  pedido = 0;
  if (!visible) return;
  const ahora = performance.now();
  pintar(ahora);
  if (ancho && animando(ahora)) pedido = requestAnimationFrame(cuadro);
}

/** Lo que el servidor confirma que se ha borrado. Sin sitio, sin ventana a la vista o sin movimiento, entra sin volar. */
export function echar(salientes: Saliente[]) {
  const ahora = performance.now(), origen = app.getBoundingClientRect();
  for (const s of salientes) {
    const icono = s.icono || DOC;
    if (!ancho || !visible || quieto.matches) guardar(icono, ahora);
    else if (vuelos.length >= EN_EL_AIRE) enReserva.push(icono);
    else {
      const desde = Math.max(ahora, (vuelos.at(-1)?.desde ?? -Infinity) + ESCALON_MS);
      vuelos.push({ ...s, icono, desde, caja: { x: s.caja.x - origen.x, y: s.caja.y - origen.y, width: s.caja.width, height: s.caja.height } });
    }
  }
  anotar();
  repintar();
}
/**
 * El servidor confirma que se ha vaciado, del todo o en parte: lo que había en el montón se deshace, y al terminar el dibujo
 * se iguala a la lista. Sin sitio o sin ventana a la vista, se iguala sin más.
 */
export function vaciarPapelera() {
  rehacer = true;
  if (!ancho || !visible || !monton.length) return;
  vaciado = { desde: performance.now(), dura: quieto.matches ? FUNDIDO_MS : VACIADO_MS, hojas: monton.splice(0) };
  caja.classList.add("vaciando");
  repintar();
}
/** Lo que hay dentro, del más antiguo al más reciente. */
function ponerContenido(cuantos: number, iconos: string[]) {
  destello = -Infinity;
  total = cuantos;
  monton.splice(0, Infinity, ...iconos.map(icono => ({ icono, desde: -Infinity })));
  anotar();
  repintar();
}
/** La llama principal.ts al ocultar y al mostrar la ventana. */
export function animarPapelera(si: boolean) {
  visible = si;
  if (si) { situar(); return repintar(); }
  asentar(performance.now(), true);
  cancelAnimationFrame(pedido);
  pedido = 0;
  trayecto?.remove();
  trayecto = undefined;
}

/* ---------- Lo que hay en el servidor ---------- */
let origen: Explorador;
let borrados: Borrado[] = [], huella = "", turno = 0, retenidas = 0;
let porReflejar = false; // ha llegado una lista que el dibujo aún no recoge
let rehacer = false; // tras un vaciado, el montón se rehace aunque la cuenta coincida
let restaurando = false, vaciando = false;
let porEliminar: string[] | undefined; // lo que se está preguntando si eliminar: lo que había a la vista

export function conectar(explorador: Explorador) { origen = explorador; }
/** El dibujo se iguala a la lista, pero no en mitad de un borrado, de un vuelo ni de un vaciado, que ya lo van contando. */
function reflejar() {
  if (!porReflejar || retenidas || vuelos.length || enReserva.length || vaciado) return;
  porReflejar = false;
  if (!rehacer && borrados.length === total) return;
  rehacer = false;
  ponerContenido(borrados.length, borrados.slice(0, EN_EL_MONTON).reverse().map(b => origen.icono(b).querySelector("path")!.getAttribute("d")!));
}
/** Se llama mientras se borra: lo nuevo no debe contarse antes de que llegue volando. Devuelve cómo soltarla. */
export function retenerPapelera() {
  retenidas++;
  return () => { retenidas--; reflejar(); };
}
export async function actualizarPapelera() {
  const este = ++turno;
  porReflejar = false;
  const r = await origen.pedir("papelera", {});
  if (este !== turno || !r.elementos) return;
  borrados = r.elementos;
  porReflejar = true;
  reflejar();
  const nueva = JSON.stringify(borrados);
  if (nueva === huella) return;
  huella = nueva;
  pintarLista();
}

/* ---------- Placa ---------- */
function avisar(mensaje = "") {
  motivo.textContent = mensaje;
  motivo.hidden = !mensaje;
}
function fila(b: Borrado) {
  const li = nodo("li"), nombre = nodo("b", "", b.nombre), lugar = nodo("small", "lugar"), cuando = nodo("small", "cuando", origen.fechar(b.fecha));
  const restaurar = nodo("button", "", "Restaurar");
  li.dataset.id = b.id;
  nombre.title = b.nombre;
  lugar.title = b.lugar;
  lugar.append(nodo("bdi", "", b.lugar)); // se recorta por delante: lo que distingue está al final
  restaurar.type = "button";
  restaurar.ariaLabel = `Restaurar ${b.nombre}`;
  restaurar.disabled = restaurando || vaciando;
  restaurar.onclick = () => recuperar(b.id);
  li.append(origen.icono(b), nombre, cuando, restaurar, lugar, nodo("small", "peso", b.tamano === null ? "" : origen.medir(b.tamano)));
  return li;
}
const botonDe = (li?: Element | null) => li?.querySelector("button");
function pintarLista() {
  const arriba = filas.scrollTop, conFoco = document.activeElement?.closest<HTMLElement>("li[data-id]")?.dataset.id;
  filas.replaceChildren(...borrados.map(fila));
  nota.hidden = borrados.length > 0;
  filas.dataset.vacio = "La papelera está vacía.";
  filas.scrollTop = arriba;
  if (conFoco && !placa.hidden) botonDe([...filas.children].find(li => (li as HTMLElement).dataset.id === conFoco))?.focus({ preventScroll: true });
  // Si la lista ya no es la que se estaba viendo al preguntar, la pregunta no vale.
  if (porEliminar && porEliminar.join() !== borrados.map(b => b.id).join()) retirarPregunta();
  else marcarMandos();
}
/** Los botones, según lo que se esté haciendo. */
function marcarMandos() {
  const ocupada = restaurando || vaciando;
  for (const b of filas.querySelectorAll("button")) b.disabled = ocupada;
  pie.hidden = !borrados.length;
  vaciador.hidden = porEliminar !== undefined;
  pregunta.hidden = si.hidden = no.hidden = !vaciador.hidden;
  vaciador.disabled = ocupada;
  vaciador.textContent = vaciando ? "Vaciando…" : "Vaciar";
}
function preguntar() {
  porEliminar = borrados.map(b => b.id);
  pregunta.textContent = `¿Eliminar ${porEliminar.length === 1 ? "1 elemento" : `${porEliminar.length} elementos`} para siempre?`;
  avisar();
  marcarMandos();
  no.focus({ preventScroll: true });
}
function retirarPregunta() {
  const conFoco = document.activeElement === si || document.activeElement === no;
  porEliminar = undefined;
  marcarMandos();
  if (conFoco && !placa.hidden) (pie.hidden ? boton : vaciador).focus({ preventScroll: true });
}
/** Elimina lo que se ha confirmado, por tandas si es mucho. */
async function eliminar() {
  const ids = porEliminar;
  if (!ids || restaurando || vaciando) return;
  const conFoco = placa.contains(document.activeElement);
  const soltar = retenerPapelera(); // una lista que llegue antes que la respuesta no debe adelantarse a la animación
  vaciando = true;
  porEliminar = undefined;
  marcarMandos();
  const fallos: string[] = [];
  let hechos = 0;
  for (let i = 0; i < ids.length; i += TANDA) {
    const r = await origen.pedir("vaciar", { ids: ids.slice(i, i + TANDA) });
    if (r.error) { fallos.push(r.error); break; }
    hechos += r.hechos;
    fallos.push(...r.errores, ...r.avisos);
  }
  if (hechos) vaciarPapelera();
  soltar();
  await actualizarPapelera();
  vaciando = false;
  marcarMandos();
  avisar(fallos.join(" · "));
  if (conFoco && !placa.hidden) (pie.hidden ? boton : vaciador).focus({ preventScroll: true });
}
async function recuperar(id: string) {
  if (restaurando || vaciando) return;
  const sitio = borrados.findIndex(b => b.id === id), conFoco = placa.contains(document.activeElement);
  restaurando = true;
  porEliminar = undefined;
  avisar();
  marcarMandos();
  const r = await origen.pedir("restaurar", { ids: [id] });
  await actualizarPapelera();
  restaurando = false;
  marcarMandos();
  avisar(r.error ?? [...r.errores ?? [], ...r.avisos ?? []].join(" · "));
  if (r.hechos) origen.alRestaurar();
  // Con el teclado, se sigue en la lista.
  if (conFoco && !placa.hidden) (botonDe(filas.children[Math.min(sitio, filas.children.length - 1)]) ?? boton).focus({ preventScroll: true });
}
/** A la derecha del explorador y por encima de la papelera, sin salirse de la ventana. */
function situarPlaca() {
  if (placa.hidden) return;
  const base = app.getBoundingClientRect(), caja = explorador.getBoundingClientRect();
  // Con algo en el marco central va sobre el explorador: la ventana de un programa la taparía.
  const tapado = app.classList.contains("ocupado");
  const izquierda = tapado ? caja.x - base.x + 8 : caja.right - base.x + 14;
  const pie = suelo - alto - 14, techo = franja.offsetTop + franja.offsetHeight + 12;
  placa.style.left = `${izquierda}px`;
  placa.style.bottom = `${app.clientHeight - pie}px`;
  placa.style.maxHeight = `${pie - techo}px`;
  placa.style.width = `${tapado ? caja.width - 16 : Math.min(Math.max(340, app.clientWidth * .24), 620, app.clientWidth - izquierda - 16)}px`;
}
export { situarPlaca as recolocarPapelera };
function abrir() {
  if (aviso.classList.contains("visible")) return; // no se tapa un aviso
  placa.hidden = false;
  boton.ariaExpanded = "true";
  avisar();
  pintarLista();
  situarPlaca();
  enmarcarAparte(placa);
  actualizarPapelera();
}
/** Con «devolver», el foco que estuviera dentro vuelve a la papelera. */
function cerrar(devolver = false) {
  if (placa.hidden) return;
  const conFoco = placa.contains(document.activeElement);
  placa.hidden = true;
  boton.ariaExpanded = "false";
  porEliminar = undefined;
  if (devolver && conFoco) boton.focus({ preventScroll: true });
}
boton.onclick = () => placa.hidden ? abrir() : cerrar(true);
vaciador.onclick = preguntar;
no.onclick = retirarPregunta;
si.onclick = eliminar;
// En la fase de captura y antes que nadie: Esc retira la pregunta o cierra la placa sin callar la voz ni rechazar un permiso.
addEventListener("keydown", e => {
  if (e.key !== "Escape" || placa.hidden) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (porEliminar) retirarPregunta();
  else cerrar(true);
}, true);
addEventListener("pointerdown", e => { if (!placa.contains(e.target as Node) && e.target !== boton) cerrar(); }, true);
new MutationObserver(() => { if (aviso.classList.contains("visible")) cerrar(); }).observe(aviso, { attributeFilter: ["class"] });
new ResizeObserver(() => { if (!placa.hidden) enmarcarAparte(placa); }).observe(placa, { box: "border-box" });

anotar();
alTrazar(() => { situar(); repintar(); });
amplia.addEventListener("change", () => { situar(); repintar(); });
document.addEventListener("visibilitychange", () => animarPapelera(!document.hidden));
