/**
 * Los marcos de la interfaz ampliada: cada apartado, y el aviso, lleva detrás un marco de esquinas recortadas y trazo grueso
 * parcial. Alrededor de la figura hay además un arco graduado, unido por una línea fina con nodos a cada apartado.
 *
 * Con el aviso a la vista, le hace sitio entre la columna izquierda y la figura, y dibuja en un lienzo el haz que lo une a ella.
 * Todo se calcula con las posiciones reales y solo cuando cambia algún tamaño.
 */
const FOTOGRAMA_MS = 1000 / 30;
const ENTRADA_MS = 700; // lo que dura, con margen, la salida del aviso desde la figura
const SVG = "http://www.w3.org/2000/svg";

// Con la ventana estrecha se mantiene la disposición plana, sin arco ni haz.
const amplia = matchMedia("(min-width: 1081px)");
const quieto = matchMedia("(prefers-reduced-motion: reduce)");

const app = document.querySelector<HTMLElement>(".app")!;
const lado = app.querySelector<HTMLElement>(".lado")!;
const charla = app.querySelector<HTMLElement>(".charla")!;
const nucleo = document.querySelector<HTMLElement>("#nucleo")!;
const lugar = document.querySelector<HTMLElement>("#lugar-aviso")!;
const aviso = document.querySelector<HTMLElement>("#aviso")!;
const piezas = [...app.querySelectorAll<HTMLElement>("[data-placa]")];
const lienzo = document.querySelector<HTMLCanvasElement>("#haz-aviso")!;
const pincel = lienzo.getContext("2d")!;

function crearSvg(clase: string) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", clase);
  svg.setAttribute("aria-hidden", "true");
  return svg;
}
// El degradado del cristal es común a los apartados; el aviso lleva el suyo dentro, para que tome su color.
const degradado = (id: string) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset=".45"/><stop offset="1"/></linearGradient>`;
const comunes = crearSvg("definiciones");
comunes.innerHTML = degradado("vidrio");
const enlaces = crearSvg("enlaces");
app.prepend(comunes, enlaces);
const marcos = new Map(piezas.map(el => {
  const svg = crearSvg("forma");
  el.prepend(svg);
  return [el, svg];
}));

type Punto = [number, number];
const trazo = (puntos: Punto[]) => "M" + puntos.map(p => p.join(" ")).join("L");
const ruta = (d: string, clase: string) => `<path class="${clase}" d="${d}"/>`;

/** El marco de un apartado. En los de la derecha va reflejado: el lado que mira a la figura queda siempre hacia ella. */
function enmarcar(el: HTMLElement, svg: SVGSVGElement) {
  const w = el.offsetWidth, h = el.offsetHeight;
  if (!w || !h) return;
  const reflejado = !!el.closest(".charla"), propio = el === aviso;
  const P = (puntos: Punto[]) => trazo(puntos.map(([x, y]) => [reflejado ? w - x : x, y]));
  const contorno = P([[0, 0], [w - 34, 0], [w, 34], [w, h], [26, h], [0, h - 26]]) + "Z";
  svg.innerHTML = (propio ? degradado("vidrio-aviso") : "")
    + `<path class="fondo" fill="url(#${propio ? "vidrio-aviso" : "vidrio"})" d="${contorno}"/>` + ruta(contorno, "borde")
    // trazos gruesos: lado que mira a la figura, esquina exterior y base
    + ruta(P([[w * .62, -7], [w - 31, -7], [w + 7, 31], [w + 7, h * .58]]), "grueso")
    + ruta(P([[w + 7, h * .58 + 14], [w + 7, h * .58 + 40]]), "grueso tenue")
    + ruta(P([[-7, h * .44], [-7, h - 23], [23, h + 7], [w * .34, h + 7]]), "grueso")
    + ruta(P([[w * .34 + 14, h + 7], [w * .34 + 70, h + 7]]), "grueso tenue")
    + ruta(P([[-7, 34], [-7, -7], [w * .2, -7]]), "fino");
}

/** Posición de reposo respecto a la interfaz, sin contar los desplazamientos con «transform». */
function sitio(el: HTMLElement) {
  let x = 0, y = 0;
  for (let n: HTMLElement | null = el; n && n !== app; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop; }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}
/** El centro de la figura y medio lado del hueco en el que se dibuja. */
function figura() {
  const z = sitio(nucleo);
  return { cx: z.x + z.w / 2, cy: z.y + z.h / 2, medio: Math.min(z.w, z.h) / 2 };
}

/** El arco graduado, en dos mitades, y las líneas que lo unen a cada apartado. */
function enlazar() {
  if (!amplia.matches) { enlaces.replaceChildren(); return; }
  const { cx, cy, medio } = figura(), figuraR = medio * .87;
  if (!figuraR) return;
  const lados = piezas.filter(el => el !== aviso && el.offsetHeight).map(el => {
    const r = sitio(el), derecha = !!el.closest(".charla");
    return { derecha, x: derecha ? r.x - 7 : r.x + r.w + 7, y: r.y + Math.min(r.h * .3, 70) };
  });
  // Separado de la figura y, si los apartados están cerca, encogido para no pisarlos.
  const hueco = Math.min(...lados.map(l => Math.abs(l.x - cx))) - 30;
  const R = Math.max(figuraR * 1.08, Math.min(figuraR * 1.25, hueco));
  const G = Math.PI / 180;
  const polar = (a: number, r: number): Punto => [cx + Math.cos(a * G) * r, cy + Math.sin(a * G) * r];
  const arco = (a: number, b: number, r: number) => `M${polar(a, r)}A${r} ${r} 0 0 1 ${polar(b, r)}`;
  const mitad = (derecha: boolean) => {
    const [a, b] = derecha ? [-54, 54] : [126, 234];
    let s = ruta(arco(a, b, R), "arco") + ruta(arco(a, a + 16, R + 13), "tramo") + ruta(arco(b - 16, b, R + 13), "tramo");
    for (let g = a; g <= b; g += 3) {
      const mayor = (g - a) % 18 === 0;
      s += ruta(trazo([polar(g, R - 5), polar(g, R - (mayor ? 19 : 11))]), mayor ? "marca mayor" : "marca");
    }
    for (const l of lados.filter(l => l.derecha === derecha)) {
      const signo = derecha ? 1 : -1, seno = Math.max(-.76, Math.min(.76, (l.y - cy) / R));
      const nodo: Punto = [cx + signo * R * Math.sqrt(1 - seno * seno), cy + R * seno];
      const codo = nodo[0] + signo * (Math.abs(nodo[1] - l.y) + 36);
      s += ruta(trazo([nodo, [derecha ? Math.min(codo, l.x - 20) : Math.max(codo, l.x + 20), l.y], [l.x, l.y]]), "linea")
        + [nodo, [l.x, l.y]].map(([x, y]) => `<circle class="nodo" cx="${x}" cy="${y}" r="7"/><circle class="punto" cx="${x}" cy="${y}" r="3"/>`).join("");
    }
    return `<g class="${derecha ? "derecha" : "izquierda"}">${s}</g>`;
  };
  enlaces.innerHTML = mitad(false) + mitad(true);
}

/** Entre la columna izquierda, ya sin escalonado, y la figura, sin pasar de la línea del estado. */
function situarAviso() {
  if (!amplia.matches) { lugar.removeAttribute("style"); return; }
  const estilo = getComputedStyle(app), letra = parseFloat(estilo.fontSize);
  const encoger = parseFloat(estilo.getPropertyValue("--encoger")) || 1;
  const { cx, cy, medio } = figura();
  const desde = parseFloat(estilo.getPropertyValue("--orilla")) + lado.offsetWidth * encoger + 7 + 12; // 7: lo que sobresale el trazo
  const hasta = cx - medio * .88 - 8; // el radio con el que escena.ts dibuja la figura
  const ancho = Math.max(13 * letra, Math.min(27 * letra, hasta - desde));
  const x = Math.max(desde, hasta - ancho);
  lugar.style.left = `${x}px`;
  lugar.style.width = `${ancho}px`;
  lugar.style.bottom = `${app.clientHeight - sitio(document.getElementById("estado")!).y + 8}px`;
  // De dónde sale: del centro de la figura.
  lugar.style.setProperty("--salida", `${cx - x - ancho / 2}px, ${cy - lugar.offsetTop - lugar.offsetHeight / 2}px`);
}

let visible = true, proyectando = false, pintado = false;
let pedido = 0, dibujado = 0, fin = 0;

/** La luz sale del interior de la figura y llega a las cuatro esquinas del aviso. */
function iluminar() {
  const hay = proyectando && amplia.matches;
  if (!hay && !pintado) return; // sin aviso, el lienzo no se toca
  pintado = hay;
  const escala = Math.min(devicePixelRatio, 1.5), caja = lienzo.getBoundingClientRect();
  const ancho = Math.round(caja.width * escala), alto = Math.round(caja.height * escala);
  if (lienzo.width !== ancho || lienzo.height !== alto) [lienzo.width, lienzo.height] = [ancho, alto];
  pincel.setTransform(escala, 0, 0, escala, -caja.x * escala, -caja.y * escala);
  pincel.clearRect(caja.x, caja.y, caja.width, caja.height);
  if (!hay) return;
  const a = aviso.getBoundingClientRect();
  const esquinas: Punto[] = [[a.left, a.top], [a.right, a.top], [a.right, a.bottom], [a.left, a.bottom]];
  const z = nucleo.getBoundingClientRect(), cx = z.x + z.width / 2, cy = z.y + z.height / 2, radio = Math.min(z.width, z.height) * .125;
  const mx = a.x + a.width / 2, my = a.y + a.height / 2;
  const d = Math.hypot(mx - cx, my - cy) || 1, ox = cx + (mx - cx) / d * radio, oy = cy + (my - cy) / d * radio;
  const tono = getComputedStyle(aviso).getPropertyValue("--tono").trim();
  const color = (alfa: number) => tono + Math.round(alfa * 255).toString(16).padStart(2, "0");
  const luz = pincel.createRadialGradient(ox, oy, 0, ox, oy, Math.max(...esquinas.map(([x, y]) => Math.hypot(x - ox, y - oy))));
  luz.addColorStop(0, color(.42));
  luz.addColorStop(.35, color(.17));
  luz.addColorStop(1, color(.05));
  pincel.globalCompositeOperation = "lighter";
  pincel.fillStyle = pincel.strokeStyle = luz;
  pincel.lineWidth = 1.2;
  esquinas.forEach(([x, y], i) => {
    const [x2, y2] = esquinas[(i + 1) % 4];
    pincel.beginPath(); pincel.moveTo(ox, oy); pincel.lineTo(x, y); pincel.lineTo(x2, y2); pincel.fill();
    pincel.beginPath(); pincel.moveTo(ox, oy); pincel.lineTo(x, y); pincel.stroke();
  });
  pincel.globalCompositeOperation = "source-over";
}

function cuadro(ahora: number) {
  pedido = ahora < fin ? requestAnimationFrame(cuadro) : 0;
  if (pedido && ahora - dibujado < FOTOGRAMA_MS - 2) return;
  dibujado = ahora;
  iluminar();
}
/** El haz sigue al aviso mientras sale de la figura; después queda quieto. */
function seguir() {
  cancelAnimationFrame(pedido);
  pedido = 0;
  if (!visible) return;
  iluminar();
  if (proyectando && amplia.matches && !quieto.matches && performance.now() < fin) pedido = requestAnimationFrame(cuadro);
}
/** Vuelve a calcularlo todo. Con la ventana oculta, nada. */
function trazar() {
  if (!visible) return;
  situarAviso();
  for (const [el, svg] of marcos) enmarcar(el, svg);
  enlazar();
  seguir();
}

/** La llama principal.ts al ocultar y al mostrar la ventana. */
export function animarPlacas(si: boolean) {
  visible = si;
  if (si) trazar();
  else seguir();
}
/** Enciende o apaga el haz del aviso. */
export function proyectar(si: boolean) {
  if (si && !proyectando) {
    situarAviso();
    fin = performance.now() + ENTRADA_MS;
  }
  proyectando = si;
  seguir();
}

const tamanos = new ResizeObserver(trazar);
for (const el of [app, lado, charla, nucleo, ...piezas]) tamanos.observe(el, { box: "border-box" });
lugar.addEventListener("transitionend", iluminar);
amplia.addEventListener("change", trazar);
