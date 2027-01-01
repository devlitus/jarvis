/**
 * Las placas de cristal de la interfaz ampliada: cada apartado, y el aviso, es una placa girada en un mismo espacio, con cara
 * trasera, cantos y marcas en las esquinas. Su contenido y su cristal son hermanos, porque recortar o desvanecer a un padre
 * aplanaría lo que tiene dentro.
 *
 * Con el aviso a la vista, dibuja además en un lienzo el haz que lo une a la figura.
 */
const CANTO = 30, CORTE = 20; // fondo de la placa y esquina cortada
const FOTOGRAMA_MS = 1000 / 30;
const SVG = "http://www.w3.org/2000/svg";

type Postura = { x: number; z: number; ry: number };
// Las del lado derecho son el reflejo de estas: cambian de signo «x» y «ry».
const POSTURAS: Record<string, Postura> = {
  carpeta: { z: -70, ry: 17, x: -10 }, piezas: { z: 60, ry: 25, x: 26 }, voz: { z: -20, ry: 20, x: -4 },
  archivos: { z: -60, ry: 18, x: -8 }, chat: { z: 50, ry: 25, x: 22 }, aviso: { z: 130, ry: 20, x: 0 },
};

// Con la ventana estrecha se mantiene la disposición plana; con menos movimiento, los giros son fijos.
const amplia = matchMedia("(min-width: 1081px)");
const quieto = matchMedia("(prefers-reduced-motion: reduce)");

class Placa {
  el: HTMLElement;
  signo: number;
  postura: Postura;
  desfase = Math.random() * 6;
  cuerpo = Object.assign(document.createElement("div"), { className: "cuerpo", ariaHidden: "true" });
  cantos: HTMLElement[];
  marcas: HTMLElement[];

  constructor(el: HTMLElement) {
    this.el = el;
    this.signo = el.closest(".charla") ? -1 : 1;
    this.postura = POSTURAS[el.dataset.placa!];
    this.#cara("trasera");
    this.cantos = Array.from({ length: 6 }, () => this.cuerpo.appendChild(Object.assign(document.createElement("b"), { className: "canto" })));
    this.#cara("frente");
    this.marcas = Array.from({ length: 4 }, () => this.cuerpo.appendChild(Object.assign(document.createElement("i"), { className: "marca" })));
    el.prepend(this.cuerpo);
  }

  #cara(clase: string) {
    const cara = this.cuerpo.appendChild(Object.assign(document.createElement("div"), { className: clase }));
    cara.appendChild(document.createElementNS(SVG, "svg")).append(document.createElementNS(SVG, "polygon"));
  }

  /** Ajusta el contorno, los cantos y las marcas al tamaño de la placa, que los giros no cambian. */
  medir() {
    const w = this.el.offsetWidth, h = this.el.offsetHeight, c = CORTE;
    if (!w || !h) return;
    const v = [[c, 0], [w, 0], [w, h - c], [w - c, h], [0, h], [0, c]];
    for (const p of this.cuerpo.querySelectorAll("polygon")) p.setAttribute("points", v.join(" "));
    this.cantos.forEach((b, i) => {
      const [x, y] = v[i], [x2, y2] = v[(i + 1) % 6];
      b.style.width = `${Math.hypot(x2 - x, y2 - y)}px`;
      b.style.transform = `translate3d(${x}px,${y}px,0) rotateZ(${Math.atan2(y2 - y, x2 - x)}rad) rotateX(-90deg)`;
    });
    [[0, 0], [w, 0], [w, h], [0, h]].forEach(([x, y], i) => { this.marcas[i].style.transform = `translate3d(${x}px,${y}px,${-CANTO}px)`; });
  }

  /** «t», en segundos; «vaiven», 0 para dejarla en su postura. */
  colocar(t: number, vaiven: number) {
    if (!amplia.matches) { this.el.style.transform = ""; return; }
    const { x, z, ry } = this.postura, s = this.signo, fase = this.desfase;
    const vx = vaiven * .9 * Math.sin(t * .47 + fase), vy = vaiven * 1.3 * Math.sin(t * .6 + fase);
    this.el.style.transform = `translate3d(${x * s}px,${vaiven * 3 * Math.sin(t * .8 + fase)}px,${z}px) rotateX(${vx}deg) rotateY(${ry * s + vy}deg)`;
  }
}

const placas = [...document.querySelectorAll<HTMLElement>(".app [data-placa]")].map(e => new Placa(e));
const aviso = placas.find(p => p.el.dataset.placa === "aviso")!;
const lienzo = document.querySelector<HTMLCanvasElement>("#haz-aviso")!;
const pincel = lienzo.getContext("2d")!;
const nucleo = document.querySelector<HTMLElement>("#nucleo")!;

let visible = true, proyectando = false, pintado = false;
let pedido = 0, dibujado = 0;

/** La luz sale del interior de la figura y llega a las cuatro esquinas traseras del aviso. */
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
  const esquinas = aviso.marcas.map(m => { const r = m.getBoundingClientRect(); return [r.x, r.y]; });
  const z = nucleo.getBoundingClientRect(), cx = z.x + z.width / 2, cy = z.y + z.height / 2, radio = Math.min(z.width, z.height) * .125;
  const mx = esquinas.reduce((a, e) => a + e[0], 0) / 4, my = esquinas.reduce((a, e) => a + e[1], 0) / 4;
  const d = Math.hypot(mx - cx, my - cy) || 1, ox = cx + (mx - cx) / d * radio, oy = cy + (my - cy) / d * radio;
  const tono = getComputedStyle(aviso.el).getPropertyValue("--tono").trim();
  const color = (a: number) => tono + Math.round(a * 255).toString(16).padStart(2, "0");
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

function dibujar(ahora: number, vaiven: number) {
  for (const p of placas) p.colocar(ahora / 1000, vaiven);
  iluminar();
}
function cuadro(ahora: number) {
  pedido = requestAnimationFrame(cuadro);
  if (ahora - dibujado < FOTOGRAMA_MS - 2) return;
  dibujado = ahora;
  dibujar(ahora, 1);
}
/** Deja en marcha el bucle solo si hay algo que mover; si no, un único dibujo. Oculta, nada. */
function ajustar() {
  cancelAnimationFrame(pedido);
  pedido = 0;
  if (!visible) return;
  const mueve = amplia.matches && !quieto.matches;
  dibujar(performance.now(), mueve ? 1 : 0);
  if (mueve) pedido = requestAnimationFrame(cuadro);
}

/** La llama principal.ts al ocultar y al mostrar la ventana. */
export function animarPlacas(si: boolean) {
  visible = si;
  ajustar();
}
/** Enciende o apaga el haz del aviso. */
export function proyectar(si: boolean) {
  proyectando = si;
  ajustar();
}

const tamanos = new ResizeObserver(() => { for (const p of placas) p.medir(); ajustar(); });
for (const p of placas) tamanos.observe(p.el, { box: "border-box" });
tamanos.observe(nucleo);
tamanos.observe(lienzo);
amplia.addEventListener("change", ajustar);
quieto.addEventListener("change", ajustar);
