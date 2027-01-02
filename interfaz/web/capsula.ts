/**
 * Una cápsula de vidrio junto a la figura por cada ejecución en el sandbox (sandbox.ts): lo de dentro cambia con la fase y, al
 * terminar, se deshace en partículas verdes o rojas. Solo en la interfaz ampliada.
 *
 * Se dibuja en 2D, y sin cápsulas no se dibuja ni queda nada programado.
 */
import { mezcla, quieto } from "./anillo.ts";
import { LEJANIA } from "./escena.ts";

type Fase = "arrancando" | "instalando" | "ejecutando" | "bien" | "mal" | "cancelado";
export type Uso = { id: string; entorno: "node" | "python"; fase: Fase };

const FASES: Record<Fase, string> = { arrancando: "Arrancando", instalando: "Instalando", ejecutando: "Ejecutando", bien: "Terminado", mal: "Ha fallado", cancelado: "Cancelado" };
const ENTORNOS = { node: "Node", python: "Python" };
const FINALES: Partial<Record<Fase, string>> = { bien: "#58f0b4", mal: "#ff7a6b", cancelado: "#a9c9dd" };
const PUESTOS = ["derecha", "izquierda"]; // tantos como ejecuciones admite sandbox.ts a la vez
const FPS = 30;
const SALIDA_MS = 1400; // lo que dura la despedida del rótulo en estilos.css
const VUELTA = Math.PI * 2;

const grupo = document.querySelector<HTMLElement>("#capsulas")!;
const nucleo = document.querySelector<HTMLElement>("#nucleo")!;
const amplia = matchMedia("(min-width: 1081px)"); // como en escena.ts
type Capsula = { caja: HTMLDivElement; lienzo: HTMLCanvasElement; puesto: number; fase: Fase; /** La última antes de terminar y los segundos que llevaba en ella. */ antes: Fase; llevaba: number; desde: number; adios: number };
const capsulas = new Map<string, Capsula>();
/** Medidas comunes, en píxeles de la página: las del vidrio y las del lienzo, más grande para que quepa lo que se dispersa. */
let ancho = 0, alto = 0, marcoAncho = 0, marcoAlto = 0, luz = "";

/** A los lados de la figura en reposo, con el pie a la altura de su base. Las medidas «offset» no cuentan cómo baja ante un aviso. */
function situar() {
  const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = nucleo, lado = Math.min(w, h);
  if (!lado) return;
  const medio = lado / 2 * LEJANIA; // como en placas.ts
  alto = amplia.matches ? medio * .6 : Math.max(64, Math.min(120, lado * .26));
  ancho = alto * .44;
  marcoAncho = Math.round(ancho * 2.6);
  marcoAlto = Math.round(alto * 1.45);
  // En las ventanas anchas justas, más cerca del arco: los apartados casi llegan a él.
  const aparte = amplia.matches ? medio * (innerWidth < 1300 ? 1.3 : 1.45) :Math.min(lado * .4 + ancho, w / 2 - ancho * .9);
  const suelo = amplia.matches ? y + h / 2 + medio * .92 : y + h - 38; // en estrecho no hay base: el rótulo, al pie del hueco
  for (const [nombre, valor] of [["x", x + w / 2], ["suelo", suelo], ["aparte", aparte], ["ancho", marcoAncho], ["alto", marcoAlto], ["pie", ancho * .2]] as const)
    grupo.style.setProperty(`--${nombre}`, `${valor}px`);
}
const tamanos = new ResizeObserver(() => { situar(); pedirFotograma(); });

/* ---------- Dibujo ---------- */
const azar = (n: number) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };
const limitar = (x: number) => Math.max(0, Math.min(1, x));

function punto(g: CanvasRenderingContext2D, x: number, y: number, radio: number, alfa: number) {
  g.globalAlpha = limitar(alfa) * .25;
  g.beginPath(); g.arc(x, y, radio * 2.6, 0, VUELTA); g.fill(); // su halo, sin desenfocar
  g.globalAlpha = limitar(alfa);
  g.beginPath(); g.arc(x, y, radio, 0, VUELTA); g.fill();
}

/** Lo que se mueve dentro del vidrio: «t», segundos en la fase; «cx» y «pie», el centro y el fondo de la cápsula. */
function actividad(g: CanvasRenderingContext2D, fase: Fase, t: number, cx: number, pie: number, fuerza: number) {
  const r = Math.max(.9, ancho * .022), arriba = pie - alto;
  if (fase === "arrancando") for (let i = 0; i < 9; i++) { // pocas y lentas
    const x = cx + (azar(i) - .5) * ancho * .6 + Math.sin(t * .7 + i * 2) * ancho * .06;
    punto(g, x, pie - alto * (.14 + .7 * azar(i + 40)) + Math.cos(t * .5 + i) * alto * .035, r, fuerza * (.45 + .25 * Math.sin(t * 1.6 + i)));
  }
  if (fase === "instalando") {
    // Las que ya han caído, apiladas en hileras desde el fondo; las que caen, hasta la altura del montón.
    const filas = 8, columnas = 9, caidas = quieto.matches ? 40 : Math.min(filas * columnas, Math.floor(t * 7) + 6);
    const paso = ancho * .092, monton = Math.ceil(caidas / columnas) * paso * .75;
    for (let i = 0; i < caidas; i++) {
      const fila = Math.floor(i / columnas), columna = (i % columnas) - (columnas - 1) / 2;
      punto(g, cx + (columna + (azar(i + 7) - .5) * .7) * paso, pie - ancho * .13 - fila * paso * .75 + Math.abs(columna) ** 2 * -paso * .1, r, fuerza * (.55 + .25 * azar(i)));
    }
    if (!quieto.matches) for (let i = 0; i < 16; i++) {
      const caida = (azar(i + 3) + t * (.45 + .3 * azar(i + 11))) % 1;
      const x = cx + (azar(i + 21) - .5) * ancho * .68, y = arriba + alto * .08 + caida * caida * Math.max(0, alto * .88 - monton);
      g.globalAlpha = fuerza * .35;
      g.fillRect(x - r * .4, y - alto * .07 * caida, r * .8, alto * .07 * caida); // su estela
      punto(g, x, y, r, fuerza * .9);
    }
  }
  if (fase === "ejecutando") for (let i = 0; i < 46; i++) { // giran alrededor del eje, cada una a su altura y a su paso
    const radio = ancho * (.14 + .27 * azar(i + 5)), y = pie - alto * (.1 + .8 * azar(i + 17)) + Math.sin(t * 2 + i) * alto * .02;
    const giro = t * (2.2 + 2.6 * azar(i + 29)) + azar(i) * VUELTA, delante = (Math.sin(giro) + 1) / 2;
    for (let cola = 4; cola >= 0; cola--) {
      const a = giro - cola * .16;
      punto(g, cx + Math.cos(a) * radio, y + Math.sin(a) * radio * .28, r * (.55 + .65 * delante) * (1 - cola * .15), fuerza * (.3 + .7 * delante) * (1 - cola * .2));
    }
  }
}

function vidrio(g: CanvasRenderingContext2D, color: string, cx: number, pie: number, alfa: number, brillo: number) {
  const arriba = pie - alto, izquierda = cx - ancho / 2;
  g.fillStyle = g.strokeStyle = color;
  const cuerpo = new Path2D();
  cuerpo.roundRect(izquierda, arriba, ancho, alto, ancho / 2);
  const relleno = g.createLinearGradient(izquierda, 0, izquierda + ancho, 0);
  for (const [sitio, opaco] of [[0, "55"], [.22, "1c"], [.6, "0c"], [1, "45"]] as const) relleno.addColorStop(sitio, color + opaco);
  g.globalAlpha = alfa;
  g.fillStyle = relleno;
  g.fill(cuerpo);
  g.fillStyle = color;
  g.globalAlpha = alfa * brillo * .75;
  g.fill(cuerpo); // el destello
  g.globalAlpha = alfa * .95;
  g.lineWidth = Math.max(1, ancho * .016);
  g.shadowColor = color;
  g.shadowBlur = ancho * (.14 + .4 * brillo);
  g.stroke(cuerpo);
  g.shadowBlur = 0;
  // Los reflejos del cristal y los dos aros de sus extremos.
  g.lineCap = "round";
  g.globalAlpha = alfa * .5;
  g.lineWidth = ancho * .05;
  g.beginPath(); g.moveTo(izquierda + ancho * .16, arriba + ancho * .52); g.lineTo(izquierda + ancho * .16, pie - ancho * .72); g.stroke();
  g.globalAlpha = alfa * .4;
  g.lineWidth = 1;
  for (const y of [arriba + ancho * .34, pie - ancho * .34]) { g.beginPath(); g.ellipse(cx, y, ancho * .47, ancho * .07, 0, 0, VUELTA); g.stroke(); }
}

/** La base de luz de la que flota y el haz que sube de ella. */
function base(g: CanvasRenderingContext2D, color: string, cx: number, suelo: number, alfa: number) {
  const rx = ancho * .82, ry = rx * .2;
  const haz = g.createLinearGradient(0, suelo, 0, suelo - alto * .7);
  haz.addColorStop(0, color + "40");
  haz.addColorStop(1, color + "00");
  g.globalAlpha = alfa;
  g.fillStyle = haz;
  g.beginPath(); g.moveTo(cx - rx * .72, suelo); g.lineTo(cx - rx, suelo - alto * .7); g.lineTo(cx + rx, suelo - alto * .7); g.lineTo(cx + rx * .72, suelo); g.fill();
  g.fillStyle = g.strokeStyle = color;
  g.globalAlpha = alfa * .22;
  g.beginPath(); g.ellipse(cx, suelo, rx, ry, 0, 0, VUELTA); g.fill();
  g.globalAlpha = alfa * .8;
  g.lineWidth = 1.2;
  g.stroke();
  g.beginPath(); g.ellipse(cx, suelo, rx * .55, ry * .55, 0, 0, VUELTA); g.stroke();
}

/** El vidrio, ya deshecho: puntos de su contorno y de dentro que salen despedidos y se frenan. «t», de 0 a 1. */
function dispersar(g: CanvasRenderingContext2D, color: string, cx: number, pie: number, t: number) {
  const recto = alto - ancho, media = Math.PI * ancho / 2, contorno = 2 * recto + 2 * media, avance = 1 - (1 - t) ** 3;
  g.fillStyle = color;
  for (let i = 0; i < 130; i++) {
    let d = (i * .618034 % 1) * contorno, x: number, y: number;
    if (d < 2 * recto) { x = (d < recto ? -1 : 1) * ancho / 2; y = (d % recto) - recto / 2; }
    else {
      d -= 2 * recto;
      const a = (d < media ? Math.PI : 0) + (d % media) / media * Math.PI; // las tapas: arriba y abajo
      x = Math.cos(a) * ancho / 2; y = Math.sin(a) * ancho / 2 + (d < media ? -1 : 1) * recto / 2;
    }
    const hondo = i % 3 ? 1 : .2 + .7 * azar(i); // una de cada tres, de dentro
    x *= hondo; y *= hondo;
    const vuelo = (.25 + .75 * azar(i + 50)) * avance;
    punto(g,
      cx + x + (x / ancho + azar(i + 60) - .5) * ancho * 1.25 * vuelo,
      pie - alto / 2 + y + (y / alto + azar(i + 70) - .5) * alto * .34 * vuelo + alto * .08 * t * t,
      Math.max(.9, ancho * .026) * (1.2 - .7 * t), (1 - t) ** 1.2 * (.6 + .4 * azar(i + 80)));
  }
}

function pintar(c: Capsula, ahora: number) {
  const dpr = Math.min(devicePixelRatio || 1, 1.5), W = Math.round(marcoAncho * dpr), H = Math.round(marcoAlto * dpr);
  if (!W || !H) return;
  const { lienzo, fase } = c;
  if (lienzo.width !== W || lienzo.height !== H) { lienzo.width = W; lienzo.height = H; }
  const g = lienzo.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.globalCompositeOperation = "source-over";
  g.clearRect(0, 0, marcoAncho, marcoAlto);
  const t = (ahora - c.desde) / 1000, final = FINALES[fase], color = final ?? luz;
  const cx = marcoAncho / 2, suelo = marcoAlto - ancho * .2, pie = suelo - ancho * .16; // flota sobre su base
  const parte = final ? limitar((ahora - c.desde) / SALIDA_MS) : 0;
  const rompe = !quieto.matches && (fase === "bien" || fase === "mal") ? limitar((parte - .14) / .86) : 0;
  const queda = !final ? 1 : fase === "cancelado" || quieto.matches ? 1 - parte ** 2 : limitar(1 - rompe * 5);
  const destello = final && fase !== "cancelado" && !quieto.matches ? Math.sin(Math.PI * limitar(parte / .3)) : final ? .15 : 0;
  base(g, color, cx, suelo, 1 - parte ** 2);
  if (queda > 0) {
    vidrio(g, color, cx, pie, queda, destello);
    const dentro = new Path2D();
    dentro.roundRect(cx - ancho / 2, pie - alto, ancho, alto, ancho / 2);
    g.save();
    g.clip(dentro);
    g.globalCompositeOperation = "lighter";
    g.fillStyle = color;
    // Al terminar, lo de la última fase sigue donde iba y se apaga con el vidrio. Cada fase entra poco a poco.
    const entra = mezcla(.25, 1, limitar(t / .4));
    actividad(g, final ? c.antes : fase, quieto.matches ? 0 : final ? c.llevaba + t : t, cx, pie, final ? queda : entra);
    g.restore();
  }
  if (rompe > 0) {
    g.globalCompositeOperation = "lighter";
    dispersar(g, color, cx, pie, rompe);
  }
  g.globalAlpha = 1;
}

let espera = 0, pedido = 0, ultimo = 0, visible = true;
function dibujar(ahora: number) {
  if (ahora - ultimo < 1000 / FPS - 1) return void (pedido = requestAnimationFrame(dibujar));
  pedido = 0;
  ultimo = ahora;
  for (const c of capsulas.values()) pintar(c, ahora);
  espera = window.setTimeout(pedirFotograma, 1000 / FPS - 4);
}
function pedirFotograma() {
  clearTimeout(espera);
  if (visible && capsulas.size) pedido ||= requestAnimationFrame(dibujar);
}
function parar() {
  clearTimeout(espera);
  cancelAnimationFrame(pedido);
  pedido = 0;
}
/** La llama principal.ts al ocultar y al mostrar la ventana. */
export function animarCapsulas(si: boolean) {
  visible = si;
  if (si) pedirFotograma();
  else parar();
}

/* ---------- Cápsulas ---------- */
function retirar(id: string) {
  const c = capsulas.get(id);
  if (!c) return;
  clearTimeout(c.adios);
  c.caja.remove();
  capsulas.delete(id);
  if (capsulas.size) return;
  parar();
  tamanos.disconnect();
}
/** Ocupa el primer puesto libre, que conserva hasta el final; si no queda ninguno, el de una que se esté despidiendo. */
function crear({ id, entorno, fase }: Uso) {
  const libre = () => PUESTOS.findIndex((_, i) => ![...capsulas.values()].some(c => c.puesto === i));
  if (libre() < 0) retirar([...capsulas].filter(([, c]) => c.adios).sort((a, b) => a[1].desde - b[1].desde)[0]?.[0] ?? "");
  const puesto = libre();
  if (puesto < 0) return;
  const caja = document.createElement("div"), lienzo = document.createElement("canvas"), rotulo = document.createElement("p");
  caja.className = `capsula ${PUESTOS[puesto]}`;
  lienzo.ariaHidden = "true";
  rotulo.append(Object.assign(document.createElement("b"), { textContent: `Sandbox · ${ENTORNOS[entorno]}` }), document.createElement("span"));
  caja.append(lienzo, rotulo);
  if (!capsulas.size) {
    luz = getComputedStyle(grupo).getPropertyValue("--luz").trim();
    tamanos.observe(nucleo, { box: "border-box" });
    situar();
  }
  grupo.append(caja);
  const c: Capsula = { caja, lienzo, puesto, fase, antes: fase, llevaba: 0, desde: performance.now(), adios: 0 };
  capsulas.set(id, c);
  anotar(c);
  return c;
}
function anotar({ caja, fase }: Capsula) {
  caja.dataset.fase = fase;
  caja.querySelector("span")!.textContent = FASES[fase];
}
/**
 * Deja una cápsula por cada ejecución en marcha. El final solo se anima en una que ya estaba a la vista; las que faltan de la
 * lista sin haber terminado, como al perder la conexión, se retiran sin más.
 */
export function mostrarSandbox(usos: Uso[]) {
  const siguen = new Set(usos.map(u => u.id));
  for (const [id, c] of capsulas) if (!siguen.has(id) && !c.adios) retirar(id);
  for (const uso of usos) {
    const c = capsulas.get(uso.id), terminado = uso.fase in FINALES;
    if (!c) { if (!terminado) crear(uso); continue; }
    if (c.adios || c.fase === uso.fase) continue;
    if (terminado && !visible) { retirar(uso.id); continue; }
    const ahora = performance.now();
    c.antes = c.fase;
    c.llevaba = (ahora - c.desde) / 1000;
    c.fase = uso.fase;
    c.desde = ahora;
    anotar(c);
    if (terminado) {
      c.caja.classList.add("saliendo");
      c.adios = window.setTimeout(() => retirar(uso.id), SALIDA_MS);
    }
  }
  pedirFotograma();
}
