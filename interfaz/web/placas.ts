/**
 * Los marcos de la interfaz ampliada: cada apartado, y el aviso, es una placa con grosor (cara trasera, cantos y marco
 * delantero de trazo grueso). Los giros y las distancias están en estilos.css.
 *
 * Alrededor de la figura hay una base de anillos de luz en perspectiva y un arco graduado en dos planos, unido por una línea
 * fina con nodos al borde proyectado de cada apartado. Con el aviso a la vista, la figura baja hasta la base y un lienzo dibuja
 * el haz que sube desde ella hasta el aviso. Los recuadros de voz y carpeta quedan al fondo, a los lados de la figura, y
 * encima de ellos, las cápsulas de capsula.ts.
 *
 * La columna de la izquierda, tan ancha como el 84 % de la derecha más su escalón, se deja libre.
 *
 * Todo se calcula con las posiciones reales y solo cuando cambia algún tamaño.
 */
import { LEJANIA } from "./escena.ts";

const FOTOGRAMA_MS = 1000 / 30;
const ENTRADA_MS = 650; // lo que dura, con margen, la subida del aviso
const SVG = "http://www.w3.org/2000/svg";
const ESCALA_FIGURA = .4; // la misma que aplica estilos.css a la figura con el aviso a la vista
const ESCALA_LEJOS = .66; // la misma que aplica estilos.css a voz y carpeta, que quedan al fondo
const MARGEN_RECUADRO = 50; // del arco a voz y a carpeta, como mínimo
const MARGEN_CHARLA = 25; // del marco de carpeta al de Conversación; voz queda a la misma distancia de la figura
const MARGEN_CAPSULA = 80; // del arco al vidrio de cada cápsula, igual a los dos lados

// Con la ventana estrecha se mantiene la disposición plana, sin arco, base ni haz.
const amplia = matchMedia("(min-width: 1081px)");
const quieto = matchMedia("(prefers-reduced-motion: reduce)");

const app = document.querySelector<HTMLElement>(".app")!;
const lado = app.querySelector<HTMLElement>(".lado")!;
const charla = app.querySelector<HTMLElement>(".charla")!;
const nucleo = document.querySelector<HTMLElement>("#nucleo")!;
const centro = app.querySelector<HTMLElement>(".centro")!;
const franja = app.querySelector<HTMLElement>(".franja")!;
const [voz, carpeta, archivos] = ["voz", "carpeta", "archivos"].map(n => app.querySelector<HTMLElement>(`[data-placa="${n}"]`)!);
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

type Marco = { frente: SVGSVGElement; trasera: SVGSVGElement; cantos: HTMLElement[]; ancla: HTMLElement };
const marcos = new Map<HTMLElement, Marco>(piezas.map(el => {
  const trasera = crearSvg("forma trasera"), frente = crearSvg("forma");
  const cantos = Array.from({ length: el === aviso ? 8 : 6 }, () => Object.assign(document.createElement("b"), { className: "canto", ariaHidden: "true" }));
  // Punto del borde al que llega la línea del arco: al ser un elemento, su posición proyectada la da el navegador.
  const ancla = Object.assign(document.createElement("i"), { className: "ancla", ariaHidden: "true" });
  el.prepend(trasera, ...cantos, frente, ancla);
  return [el, { frente, trasera, cantos, ancla }];
}));

type Punto = [number, number];
const trazo = (puntos: Punto[]) => "M" + puntos.map(p => p.join(" ")).join("L");
const ruta = (d: string, clase: string) => `<path class="${clase}" d="${d}"/>`;

/** El grosor: un canto por cada lado del contorno, que va desde el marco hacia atrás. */
function ponerCantos(cantos: HTMLElement[], v: Punto[]) {
  cantos.forEach((b, i) => {
    const [x, y] = v[i], [x2, y2] = v[(i + 1) % v.length];
    b.style.width = `${Math.hypot(x2 - x, y2 - y)}px`;
    b.style.transform = `translate3d(${x}px,${y}px,0) rotateZ(${Math.atan2(y2 - y, x2 - x)}rad) rotateX(-90deg)`;
  });
}

/** El marco de un apartado. En los de la derecha («data-der») va reflejado: el lado que mira a la figura queda hacia ella. */
function enmarcar(el: HTMLElement, { frente, trasera, cantos, ancla }: Marco) {
  const w = el.offsetWidth, h = el.offsetHeight;
  if (!w || !h) return;
  if (el === aviso) return enmarcarAviso(w, h, frente, trasera, cantos);
  const reflejado = el.hasAttribute("data-der");
  const R = (puntos: Punto[]) => puntos.map(([x, y]): Punto => [reflejado ? w - x : x, y]);
  const P = (puntos: Punto[]) => trazo(R(puntos));
  const vertices = R([[0, 0], [w - 34, 0], [w, 34], [w, h], [26, h], [0, h - 26]]);
  const contorno = trazo(vertices) + "Z";
  frente.innerHTML = `<path class="fondo" fill="url(#vidrio)" d="${contorno}"/>` + ruta(contorno, "borde")
    // trazos gruesos: lado que mira a la figura, esquina exterior y base
    + ruta(P([[w * .62, -7], [w - 31, -7], [w + 7, 31], [w + 7, h * .58]]), "grueso")
    + ruta(P([[w + 7, h * .58 + 14], [w + 7, h * .58 + 40]]), "grueso tenue")
    + ruta(P([[-7, h * .44], [-7, h - 23], [23, h + 7], [w * .34, h + 7]]), "grueso")
    + ruta(P([[w * .34 + 14, h + 7], [w * .34 + 70, h + 7]]), "grueso tenue")
    + ruta(P([[-7, 34], [-7, -7], [w * .2, -7]]), "fino");
  trasera.innerHTML = ruta(contorno, "borde");
  ponerCantos(cantos, vertices);
  ancla.style.left = `${reflejado ? -7 : w + 7}px`;
  const fraccion = Number(el.dataset.ancla);
  ancla.style.top = `${fraccion ? h * fraccion : Math.min(h * .3, 70)}px`;
}

/** El marco del aviso: doble, con las esquinas recortadas y reforzadas. */
function enmarcarAviso(w: number, h: number, frente: SVGSVGElement, trasera: SVGSVGElement, cantos: HTMLElement[]) {
  const c = 30, m = 11; // esquina recortada y separación del segundo marco
  const ocho = (d: number, corte: number): Punto[] => [[d + corte, d], [w - d - corte, d], [w - d, d + corte], [w - d, h - d - corte], [w - d - corte, h - d], [d + corte, h - d], [d, h - d - corte], [d, d + corte]];
  const vertices = ocho(0, c), contorno = trazo(vertices) + "Z";
  const esquinas: Punto[][] = [
    [[-6, c + 52], [-6, c - 3], [c - 3, -6], [c + 52, -6]], [[w - c - 52, -6], [w - c + 3, -6], [w + 6, c - 3], [w + 6, c + 52]],
    [[w + 6, h - c - 52], [w + 6, h - c + 3], [w - c + 3, h + 6], [w - c - 52, h + 6]], [[c + 52, h + 6], [c - 3, h + 6], [-6, h - c + 3], [-6, h - c - 52]],
  ];
  frente.innerHTML = degradado("vidrio-aviso") + `<path class="fondo" fill="url(#vidrio-aviso)" d="${contorno}"/>` + ruta(contorno, "borde")
    + ruta(trazo(ocho(m, c - m * .6)) + "Z", "interior") + esquinas.map(p => ruta(trazo(p), "refuerzo")).join("")
    // pestañas en el centro de arriba y de abajo
    + ruta(trazo([[w * .32, -6], [w * .68, -6]]), "pestana") + ruta(trazo([[w * .4, h + 6], [w * .6, h + 6]]), "pestana");
  trasera.innerHTML = ruta(contorno, "borde");
  ponerCantos(cantos, vertices);
}

/** Posición de reposo respecto a la interfaz, sin contar los desplazamientos con «transform». */
function sitio(el: HTMLElement) {
  let x = 0, y = 0;
  for (let n: HTMLElement | null = el; n && n !== app; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop; }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}
/** El centro de la figura en reposo, medio lado del hueco en el que se dibuja, ya alejado, y dónde queda la base. */
function figura() {
  const z = sitio(nucleo), medio = Math.min(z.w, z.h) / 2 * LEJANIA, cy = z.y + z.h / 2;
  return { cx: z.x + z.w / 2, cy, medio, suelo: cy + medio * .92 };
}

/* ---------- Lo que rodea la figura ---------- */
const limitar = (a: number, x: number, b: number) => Math.max(a, Math.min(b, x));
/** El radio del arco con sitio de sobra: el de sus líneas y los huecos se calculan con él. */
const radio = (medio: number) => medio * .87 * 1.24;
/**
 * Hasta dónde se puede llegar a cada lado: la columna libre de la izquierda y, a la derecha, lo que se ve de Conversación
 * («derecha») y de Archivos («arriba»), que sobresale. El giro los acerca a la figura, con su marco, más que su sitio en la página.
 */
function margenes() {
  const columna = sitio(charla), escalon = Math.max(0, -archivos.offsetLeft), origen = app.getBoundingClientRect().x;
  const borde = (el: Element) => el.getBoundingClientRect().x - origen - 8;
  return { izquierda: app.clientWidth - columna.x - columna.w + columna.w * .84 + escalon, derecha: borde(charla.querySelector(".chat")!), arriba: borde(archivos) };
}
/** La letra del rótulo de las cápsulas, como en estilos.css, y la mitad de lo que ocupa de ancho cada una. */
function medidasCapsula(medio: number) {
  const letra = innerWidth <= 1500 ? 11 : parseFloat(getComputedStyle(centro).fontSize) * .86;
  return { letra, mitad: (alto = medio * .6) => Math.max(letra * 3.9, alto * .36) };
}
/** Media anchura del aviso: a sus lados tienen que caber las cápsulas. Con menos de 180 px no se podría leer. */
function mitadAviso() {
  const { cx, medio } = figura(), m = margenes(), libre = Math.min(cx - m.izquierda, m.arriba - cx);
  return limitar(180, libre - 2 * medidasCapsula(medio).mitad() - 20, Math.min(500, app.clientWidth / 4));
}

let bajados = false;
/**
 * Voz a la izquierda de la figura y Carpeta a la derecha, respecto a la figura en reposo: no cambian con el estado. Si entre el
 * arco y las columnas no caben, bajan por debajo de él, a los lados de la base.
 */
function colocar() {
  const recuadros = [voz, carpeta];
  if (!amplia.matches) {
    for (const el of recuadros) { el.removeAttribute("style"); el.classList.remove("justa"); }
    return;
  }
  const { cx, cy, medio } = figura(), R = radio(medio), m = margenes();
  // «derecha» ya descuenta el marco de Conversación; los 5 píxeles son lo que sobresale el de carpeta, reducido.
  const libre = Math.min(cx - m.izquierda, m.derecha - cx) - MARGEN_CHARLA - 5, nominal = limitar(218, innerWidth * .12, 410);
  const alLado = libre - R - MARGEN_RECUADRO >= 180 * ESCALA_LEJOS;
  bajados = !alLado;
  const aparte = alLado ? R + MARGEN_RECUADRO : medio * .84 + 6; // sin sitio, justo fuera de la base
  // Se reducen hacia el lado de la figura: el ancho es el de antes de reducir. Cerca del horizonte, que pasa por el centro.
  const ancho = Math.round(Math.min(nominal, (libre - aparte) / ESCALA_LEJOS)), y = Math.round(cy + R * (alLado ? .16 : .8));
  const poner = (separa: number) => recuadros.forEach((el, derecha) => {
    el.classList.toggle("justa", ancho < 200);
    Object.assign(el.style, { width: `${ancho}px`, left: `${Math.round(derecha ? cx + separa : cx - separa - ancho)}px`, top: `${y}px` });
  });
  poner(aparte);
  if (!alLado) return;
  // Se llevan hacia fuera hasta el margen. El giro y la perspectiva cambian lo que ocupa carpeta: se mide, y en dos pasadas se ajusta.
  let separa = aparte;
  for (let i = 0; i < 2; i++) {
    separa = Math.max(aparte, separa + cx + libre - (carpeta.getBoundingClientRect().right - app.getBoundingClientRect().x));
    poner(separa);
  }
}

/**
 * Dónde va cada cápsula, en las coordenadas de «.centro»: junto al arco, en la mitad alta de la figura, por debajo de la franja y
 * de la línea de Archivos. Con el aviso a la vista se aparta hasta dejarle su ancho («conAviso»). Si no hay altura, se reduce; si
 * no cabe entre el arco, o el aviso, y Archivos, pasa por debajo de este, junto a Conversación.
 */
export function sitioCapsulas() {
  if (!amplia.matches) return null;
  const { cx, cy, medio } = figura(), m = margenes(), origen = app.getBoundingClientRect(), { letra, mitad } = medidasCapsula(medio);
  const cajas = [voz, carpeta].map(el => el.getBoundingClientRect());
  const fondo = Math.min(cy, ...cajas.map(c => c.y - origen.y - 14)), rotulo = letra * 2.6 + 2;
  const probar = (techo: number, derecha: number) => {
    // Bajo su apoyo quedan el rótulo y algo de la cápsula (.088 de su alto); sobre él, el vidrio (1,07).
    const alto = Math.max(40, Math.min(medio * .6, (fondo - techo - rotulo) / 1.16));
    // El vidrio mide .44 de su alto: entre su borde y la línea del arco quedan siempre MARGEN_CAPSULA píxeles.
    const ancho = mitad(alto), aparte = radio(medio) + MARGEN_CAPSULA + alto * .22, conAviso = Math.max(aparte, mitadAviso() + 14 + ancho);
    return { alto, aparte, conAviso, cabe: conAviso <= Math.min(cx - m.izquierda, derecha - cx) - ancho - 2 };
  };
  let sitioBueno = probar(Math.max(franja.offsetTop + franja.offsetHeight, marcos.get(archivos)!.ancla.getBoundingClientRect().y - origen.y) + 10, m.arriba);
  if (!sitioBueno.cabe) sitioBueno = probar(archivos.getBoundingClientRect().bottom - origen.y + 10, m.derecha);
  const { alto, aparte, conAviso } = sitioBueno, base = sitio(centro);
  return { x: cx - base.x, suelo: fondo - rotulo - alto * .088 - base.y, aparte, conAviso, alto };
}

const elipse = (x: number, y: number, rx: number, clase: string) => `<ellipse class="${clase}" cx="${x}" cy="${y}" rx="${rx}" ry="${rx * .17}"/>`;
/** La mitad de una elipse que queda delante. */
const delante = (x: number, y: number, rx: number, clase: string) => ruta(`M${x - rx} ${y}A${rx} ${rx * .17} 0 0 0 ${x + rx} ${y}`, clase);

/** La base de anillos en perspectiva y la luz que devuelve a la figura. */
function base(cx: number, medio: number, suelo: number) {
  const r = medio * .78;
  const degradadoRadial = (id: string, dentro: string) => `<radialGradient id="${id}"><stop class="${dentro}" offset="0"/><stop class="borde-luz" offset="1"/></radialGradient>`;
  let s = degradadoRadial("charco", "centro-luz") + degradadoRadial("reflejo", "centro-reflejo")
    + `<ellipse cx="${cx}" cy="${suelo - medio * .16}" rx="${medio * .62}" ry="${medio * .34}" fill="url(#reflejo)"/>`
    + `<ellipse cx="${cx}" cy="${suelo}" rx="${r * 1.08}" ry="${r * .2}" fill="url(#charco)"/>`;
  // de fuera adentro; los interiores, algo elevados, como un pedestal
  s += elipse(cx, suelo + 5, r, "aro sombra") + elipse(cx, suelo, r, "aro") + delante(cx, suelo, r, "aro vivo");
  s += elipse(cx, suelo - 2, r * .88, "aro trazos");
  s += elipse(cx, suelo - 5, r * .7, "aro ancho") + delante(cx, suelo - 5, r * .7, "aro vivo");
  s += elipse(cx, suelo - 10, r * .48, "aro") + delante(cx, suelo - 10, r * .48, "aro vivo");
  s += elipse(cx, suelo - 14, r * .27, "aro ancho");
  return `<g class="base">${s}</g>`;
}

/** La base, el arco graduado, en dos mitades, y las líneas que lo unen a cada apartado. */
function enlazar() {
  if (!amplia.matches) { enlaces.replaceChildren(); return; }
  const { cx, cy, medio, suelo } = figura(), figuraR = medio * .87;
  if (!figuraR) return;
  const origen = app.getBoundingClientRect();
  const lados = piezas.filter(el => el !== aviso && el.offsetHeight).map(el => {
    const r = marcos.get(el)!.ancla.getBoundingClientRect();
    return { el, derecha: el.hasAttribute("data-der"), columna: charla.contains(el), x: r.x - origen.x, y: r.y - origen.y };
  });
  // Separado de la figura y, si las columnas están cerca, encogido para no pisarlas. Voz y carpeta no cuentan: se apartan ellas.
  const hueco = Math.min(...lados.filter(l => l.columna).map(l => Math.abs(l.x - cx))) - 34;
  const R = Math.max(figuraR * 1.1, Math.min(radio(medio), hueco));
  const G = Math.PI / 180;
  const polar = (a: number, r: number, dy = 0): Punto => [cx + Math.cos(a * G) * r, cy + dy + Math.sin(a * G) * r];
  const arco = (a: number, b: number, r: number, dy = 0) => `M${polar(a, r, dy)}A${r} ${r} 0 0 1 ${polar(b, r, dy)}`;
  const mitad = (derecha: boolean) => {
    const [a, b] = derecha ? [-48, 48] : [132, 228];
    // Plano de detrás: más pequeño, fino y apagado, y algo más alto, como visto en profundidad.
    const Rf = R * .91, fondo = -medio * .035;
    let s = ruta(arco(a - 16, b + 16, Rf, fondo), "atras") + ruta(arco(a - 16, b + 16, Rf - 16, fondo), "atras punteado");
    for (let g = a - 15; g <= b + 15; g += 3) s += ruta(trazo([polar(g, Rf - 3, fondo), polar(g, Rf - 12, fondo)]), "atras");
    for (const g of [a, (a + b) / 2, b]) s += ruta(trazo([polar(g, Rf, fondo), polar(g, R - 12)]), "tirante");
    // Plano de delante, con grosor.
    s += ruta(arco(a, b, R - 12), "canto-arco") + ruta(arco(a, b, R), "arco")
      + ruta(arco(a, a + 16, R + 14), "tramo") + ruta(arco(b - 16, b, R + 14), "tramo") + ruta(arco(a + 24, b - 24, R + 9), "tramo fino");
    for (let g = a; g <= b; g += 3) {
      const mayor = (g - a) % 18 === 0;
      s += ruta(trazo([polar(g, R), polar(g, R - (mayor ? 12 : 7))]), mayor ? "marca mayor" : "marca");
    }
    for (const l of lados.filter(l => l.derecha === derecha)) {
      const signo = derecha ? 1 : -1, seno = Math.max(-.72, Math.min(.72, (l.y - cy) / R));
      const nodo: Punto = [cx + signo * R * Math.sqrt(1 - seno * seno), cy + R * seno];
      const codo = nodo[0] + signo * (Math.abs(nodo[1] - l.y) + 36);
      let camino: Punto[] = [nodo, [derecha ? Math.min(codo, l.x - 20) : Math.max(codo, l.x + 20), l.y], [l.x, l.y]];
      if (bajados && l.el.classList.contains("chat")) { // con Carpeta debajo del arco, la línea de Conversación la rodea
        const c = sitio(carpeta), x = (c.x + c.w + l.x) / 2;
        camino = [nodo, [x, nodo[1]], [x, l.y], [l.x, l.y]];
      }
      s += ruta(trazo(camino), "linea")
        + [nodo, [l.x, l.y]].map(([x, y]) => `<circle class="nodo" cx="${x}" cy="${y}" r="7"/><circle class="punto" cx="${x}" cy="${y}" r="3"/>`).join("");
    }
    return `<g class="mitad">${s}</g>`;
  };
  enlaces.innerHTML = base(cx, medio, suelo) + mitad(false) + mitad(true);
}

/** El aviso, en el centro y encima de la figura reducida. Dice además cuánto baja esta. */
function situarAviso() {
  if (!amplia.matches) { lugar.removeAttribute("style"); nucleo.style.removeProperty("--baja"); return; }
  const { cy, medio, suelo } = figura();
  lugar.style.setProperty("--ancho-aviso", `${Math.round(mitadAviso() * 2)}px`);
  const baja = suelo - medio * .88 * ESCALA_FIGURA - cy;
  nucleo.style.setProperty("--baja", `${baja}px`);
  const pie = cy + baja - medio * .88 * ESCALA_FIGURA - medio * .06; // justo por encima de la figura reducida
  lugar.style.bottom = `${app.clientHeight - pie}px`;
  lugar.style.setProperty("--salida", `${suelo - pie}px`); // de dónde sale: de la base
}

let visible = true, proyectando = false, pintado = false;
let pedido = 0, dibujado = 0, fin = 0;

/** El haz sube desde la base hasta el borde inferior del aviso, sin pasar por encima de su texto. */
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
  const a = aviso.getBoundingClientRect(), { cx, medio, suelo } = figura();
  const x = caja.x + cx, y = caja.y + suelo, boca = medio * .34, borde = a.bottom + 8;
  const tono = getComputedStyle(aviso).getPropertyValue("--tono").trim();
  const color = (alfa: number) => tono.startsWith("#") ? tono + Math.round(alfa * 255).toString(16).padStart(2, "0") : tono;
  const luz = pincel.createLinearGradient(0, y, 0, borde);
  luz.addColorStop(0, color(.063));
  luz.addColorStop(.6, color(.016));
  luz.addColorStop(1, color(.039));
  pincel.globalCompositeOperation = "lighter";
  pincel.fillStyle = luz;
  // conos superpuestos, cada vez más estrechos, para que los lados se desvanezcan sin desenfocar
  for (let abre = 1; abre > .3; abre -= .07) {
    const arriba = (a.width / 2 - 40) * abre;
    pincel.beginPath();
    pincel.moveTo(x - boca * abre, y); pincel.lineTo(x - arriba, borde); pincel.lineTo(x + arriba, borde); pincel.lineTo(x + boca * abre, y);
    pincel.fill();
  }
  pincel.globalCompositeOperation = "source-over";
}

function cuadro(ahora: number) {
  pedido = ahora < fin ? requestAnimationFrame(cuadro) : 0;
  if (pedido && ahora - dibujado < FOTOGRAMA_MS - 2) return;
  dibujado = ahora;
  iluminar();
}
/** El haz sigue al aviso mientras sube; después queda quieto. */
function seguir() {
  cancelAnimationFrame(pedido);
  pedido = 0;
  if (!visible) return;
  iluminar();
  if (proyectando && amplia.matches && !quieto.matches && performance.now() < fin) pedido = requestAnimationFrame(cuadro);
}
const oyentes: (() => void)[] = [];
/** Avisa cada vez que se recalculan las posiciones: la usa capsula.ts. */
export const alTrazar = (oyente: () => void) => { oyentes.push(oyente); };
/** Vuelve a calcularlo todo. Con la ventana oculta, nada. */
function trazar() {
  if (!visible) return;
  colocar();
  situarAviso();
  for (const [el, marco] of marcos) enmarcar(el, marco);
  enlazar();
  seguir();
  for (const oyente of oyentes) oyente();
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
