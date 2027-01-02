/**
 * Los marcos de la interfaz ampliada: cada apartado, y el aviso, es una placa con grosor (cara trasera, cantos y marco
 * delantero, con un estilo distinto en Conversación, en Archivos y en el aviso). Los giros y las distancias están en estilos.css.
 *
 * Alrededor de la figura hay una base de anillos de luz en perspectiva y un arco graduado en dos planos, unido por una línea
 * fina con nodos al borde proyectado de cada apartado. Con el aviso a la vista, la figura baja hasta la base y un lienzo dibuja
 * el haz que sube desde ella hasta el aviso. A los lados de la figura aparecen las cápsulas de capsula.ts.
 *
 * La columna de la izquierda es del explorador, con el marco de Conversación en espejo.
 *
 * Todo se calcula con las posiciones reales y solo cuando cambia algún tamaño.
 */
import { LEJANIA } from "./escena.ts";

const FOTOGRAMA_MS = 1000 / 30;
const ENTRADA_MS = 650; // lo que dura, con margen, la subida del aviso
const SVG = "http://www.w3.org/2000/svg";
const ESCALA_FIGURA = .4; // la misma que aplica estilos.css a la figura con el aviso a la vista
const MARGEN_CAPSULA = 80; // del arco al vidrio de cada cápsula, igual a los dos lados

// Con la ventana estrecha se mantiene la disposición plana, sin arco, base ni haz.
const amplia = matchMedia("(min-width: 1081px)");
const quieto = matchMedia("(prefers-reduced-motion: reduce)");

const app = document.querySelector<HTMLElement>(".app")!;
const charla = app.querySelector<HTMLElement>(".charla")!;
const nucleo = document.querySelector<HTMLElement>("#nucleo")!;
const centro = app.querySelector<HTMLElement>(".centro")!;
const franja = app.querySelector<HTMLElement>(".franja")!;
const archivos = app.querySelector<HTMLElement>("[data-placa=archivos]")!;
const explorador = app.querySelector<HTMLElement>("[data-placa=explorador]")!;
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
const LADOS: Record<string, number> = { explorador: 15, chat: 15, archivos: 16, aviso: 8 };
function crearMarco(el: HTMLElement, lados: number): Marco {
  const trasera = crearSvg("forma trasera"), frente = crearSvg("forma");
  // tantos cantos como lados tiene su contorno
  const cantos = Array.from({ length: lados }, () =>Object.assign(document.createElement("b"), { className: "canto", ariaHidden: "true" }));
  // Punto del borde al que llega la línea del arco: al ser un elemento, su posición proyectada la da el navegador.
  const ancla = Object.assign(document.createElement("i"), { className: "ancla", ariaHidden: "true" });
  el.prepend(trasera, ...cantos, frente, ancla);
  return { frente, trasera, cantos, ancla };
}
const marcos = new Map<HTMLElement, Marco>(piezas.map(el => [el, crearMarco(el, LADOS[el.dataset.placa!])]));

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

/** Lo que traza un estilo de marco: el contorno, que comparten el frente, la cara trasera y los cantos, y el dibujo del frente. */
type Forma = { vertices: Punto[]; dibujo: string };
const fondo = (contorno: string, id = "vidrio") => `<path class="fondo" fill="url(#${id})" d="${contorno}"/>`;
const circulo = ([x, y]: Punto, r: number, clase: string) => `<circle class="${clase}" cx="${x}" cy="${y}" r="${r}"/>`;
/** Reflejo horizontal para los apartados de la derecha; las formas se describen con la figura a su derecha. */
const reflejo = (w: number, si: boolean) => (puntos: Punto[]) => puntos.map(([x, y]): Punto => [si ? w - x : x, y]);
type Reflejo = ReturnType<typeof reflejo>;

/** Marco grande (Conversación y el explorador): línea clara con chaflanes, escalones y nodos, barra de trama y cuadrícula tenue. */
function marcoGrande(w: number, h: number, R: Reflejo, nombre: string): Forma {
  const C = limitar(24, Math.min(w * .1, h * .14), 45); // chaflán del lado de la figura
  const E = 10; // alto de los escalones y fondo del entrante
  const D = limitar(14, h * .07, 34), F = 12; // chaflanes de abajo: el exterior y el de la figura
  const e = w * .22, s = w * .3, y1 = h * .2, y2 = y1 + limitar(30, h * .16, 150);
  const vertices = R([[0, 0], [e, 0], [e + E, E], [w - C, E], [w, E + C], [w, h - E - F], [w - F, h - E], [s + E, h - E], [s, h], [D, h], [0, h - D], [0, y2 + E], [E, y2], [E, y1 + E], [0, y1]]);
  const contorno = trazo(vertices) + "Z";

  // barra de arriba: rayas diagonales, un tramo central de rayas verticales y tres puntos al final
  const x0 = e + E + 12, x1 = w - C - 42, medio = (x0 + x1) / 2, t = Math.min(40, (x1 - x0) * .24) / 2;
  let diagonales = "", verticales = "";
  for (let x = x0; x <= x1 - 6; x += 6) if (x + 8 < medio - t || x > medio + t + 2) diagonales += trazo(R([[x, 6.5], [x + 6, .5]]));
  for (let x = medio - t; x <= medio + t; x += 5) verticales += trazo(R([[x, 0], [x, 7]]));
  const puntos = R([[x1 + 10, 3.5], [x1 + 18, 3.5], [x1 + 26, 3.5]]).map(p => circulo(p, 2, "claro")).join("");
  // fila de rectángulos de abajo
  const inicio = s + E + w * .12, cuantos = Math.min(12, Math.floor((w - inicio - F) / 8));
  let rectangulos = "";
  for (let i = 0; i < cuantos; i++) {
    const x = inicio + i * 8;
    rectangulos += trazo(R([[x, h - 5], [x + 5, h - 5], [x + 5, h], [x, h]])) + "Z";
  }
  const nodos = R([[e, 0], [w - C, E], [w, E + C], [w - F, h - E], [s + E, h - E], [D, h], [E, y1 + E]])
    .map(p => circulo(p, 11, "halo") + circulo(p, 7.5, "halo") + circulo(p, 4.5, "nodo")).join("");

  return {
    vertices,
    dibujo: `<pattern id="reja-${nombre}" width="22" height="22" patternUnits="userSpaceOnUse"><path class="reja" d="M22 0H0V22"/></pattern>`
      + fondo(contorno) + `<path class="cuadricula" style="fill:url(#reja-${nombre})" d="${contorno}"/>`
      + ruta(contorno, "resplandor") + ruta(contorno, "contorno")
      + (x1 - x0 >= 60 ? ruta(diagonales, "trama") + ruta(verticales, "trama viva") + puntos : "")
      + `<path class="claro" d="${rectangulos}"/>` + nodos,
  };
}

/** Marco pequeño (Archivos): contorno limpio con dos muescas, líneas sueltas de circuito y un brillo en una esquina. */
function marcoPequeno(w: number, h: number, R: Reflejo): Forma {
  const c = limitar(10, Math.min(h * .14, w * .05), 24), N = 10; // chaflán, corto para no llegar al título, y fondo de las muescas
  const a1 = Math.max(c + 14, w * .14), a2 = a1 + limitar(54, w * .28, 190); // muesca de arriba
  const b1 = w * .4, b2 = b1 + limitar(50, w * .24, 160); // muesca de abajo
  const vertices = R([[c, 0], [a1, 0], [a1 + N, N], [a2 - N, N], [a2, 0], [w - c, 0], [w, c], [w, h - c], [w - c, h], [b2, h], [b2 - N, h - N], [b1 + N, h - N], [b1, h], [c, h], [0, h - c], [0, c]]);
  const contorno = trazo(vertices) + "Z";
  const circuitos: Punto[][] = [
    [[a1 + 12, -2], [a1 + 17, 3], [a2 - 17, 3], [a2 - 12, -2]],
    [[c + 34, -10], [c - 4, -10], [-10, c - 4], [-10, h * .64]],
    [[w + 10, h * .55], [w + 10, h - c + 4], [w - c + 4, h + 10], [w * .7, h + 10]],
  ];
  const [centro] = R([[0, 0]]);
  return {
    vertices,
    dibujo: `<radialGradient class="brillo" id="brillo-archivos" gradientUnits="userSpaceOnUse" cx="${centro[0]}" cy="${centro[1]}" r="${limitar(140, w * .6, 340)}"><stop offset="0"/><stop offset="1"/></radialGradient>`
      + fondo(contorno) + `<path class="luz" style="fill:url(#brillo-archivos)" d="${contorno}"/>`
      + ruta(contorno, "resplandor") + ruta(contorno, "borde")
      + circuitos.map(puntos => {
        const p = R(puntos);
        return ruta(trazo(p), "circuito") + [p[0], p.at(-1)!].map(x => circulo(x, 5, "halo") + circulo(x, 2.5, "nodo")).join("");
      }).join(""),
  };
}

/** Marco del aviso: doble, el de fuera con tramos de distinto grosor y el de dentro fino, con destellos en las esquinas. */
function marcoAviso(w: number, h: number): Forma {
  const c = 14, m = 11, ci = c - m * .6; // esquina recortada, separación del segundo marco y su esquina
  const ocho = (d: number, corte: number): Punto[] => [[d + corte, d], [w - d - corte, d], [w - d, d + corte], [w - d, h - d - corte], [w - d - corte, h - d], [d + corte, h - d], [d, h - d - corte], [d, d + corte]];
  const vertices = ocho(0, c), contorno = trazo(vertices) + "Z", interior = trazo(ocho(m, ci)) + "Z";
  const alto = Math.min(h * .4, 150), bajo = Math.min(h * .36, 130), y = h * .2, largo = limitar(14, h * .12, 44);
  const bloques: Punto[][] = [
    [[w * .56, -1], [w * .56 + 7, -8], [w - c + 3, -8], [w + 8, c - 3], [w + 8, alto], [w + 3, alto + 5], [w + 1, alto + 5], [w + 1, c], [w - c, -1]],
    [[w * .3, h + 1], [w * .3 - 5, h + 6], [c - 2, h + 6], [-6, h - c + 2], [-6, h - bajo], [-1, h - bajo - 5], [-1, h - c], [c, h + 1]],
    [[-8, y], [-1, y - 6], [-1, y + largo + 6], [-8, y + largo]],
  ];
  const destellos: Punto[][] = [
    [[m, m + ci + 24], [m, m + ci], [m + ci, m], [m + ci + 24, m]], [[w - m - ci - 24, m], [w - m - ci, m], [w - m, m + ci], [w - m, m + ci + 24]],
    [[w - m, h - m - ci - 24], [w - m, h - m - ci], [w - m - ci, h - m], [w - m - ci - 24, h - m]], [[m + ci + 24, h - m], [m + ci, h - m], [m, h - m - ci], [m, h - m - ci - 24]],
  ];
  const rayas = (x: number, y: number) => Array.from({ length: 9 }, (_, i) => trazo([[x + (i - 4) * 6, y - 6], [x + (i - 4) * 6, y + 6]])).join("");
  const destello = destellos.map(p => trazo(p)).join("");
  return {
    vertices,
    dibujo: degradado("vidrio-aviso") + fondo(contorno, "vidrio-aviso") + ruta(contorno, "resplandor") + ruta(contorno, "borde")
      + bloques.map(p => `<path class="relleno" d="${trazo(p)}Z"/>`).join("")
      + ruta(trazo([[c + 4, -4.5], [w * .17, -4.5]]), "tramo")
      + ruta(trazo([[w + 5, h * .6], [w + 5, h - c + 2], [w - c + 2, h + 5], [w * .72, h + 5]]), "tramo fino")
      + ruta(interior, "resplandor") + ruta(interior, "interior") + ruta(destello, "resplandor") + ruta(destello, "destello")
      + ruta(rayas(w * .28, 0) + rayas(w * .58, h), "rayas"),
  };
}

/** El marco de cada apartado. En los de la derecha («data-der») va reflejado: el lado que mira a la figura queda hacia ella. */
function enmarcar(el: HTMLElement, { frente, trasera, cantos, ancla }: Marco, [w, h] = [el.offsetWidth, el.offsetHeight]) {
  if (!w || !h) return;
  const reflejado = el.hasAttribute("data-der"), R = reflejo(w, reflejado);
  const { vertices, dibujo } = el === aviso ? marcoAviso(w, h) : el === archivos ? marcoPequeno(w, h, R) : marcoGrande(w, h, R, el.dataset.placa ?? el.id);
  frente.innerHTML = dibujo;
  trasera.innerHTML = ruta(trazo(vertices) + "Z", "borde");
  ponerCantos(cantos, vertices);
  if (el === aviso) return;
  ancla.style.left = `${reflejado ? 0 : w}px`;
  const fraccion = Number(el.dataset.ancla);
  ancla.style.top = `${fraccion ? h * fraccion : Math.min(h * .3, 70)}px`;
}

const aparte = new Map<HTMLElement, Marco>();
/**
 * Para una placa que no rodea la figura (la lista de la papelera, el marco central y el reproductor): el marco grande, sin
 * línea al arco ni contar en la disposición. Se vuelve a llamar cuando cambia de tamaño. Con «medida», la que tendrá al
 * acabar de moverse, y el dibujo se estira con la caja mientras tanto.
 */
export function enmarcarAparte(el: HTMLElement, medida?: [number, number]) {
  let marco = aparte.get(el);
  if (!marco) aparte.set(el, marco = crearMarco(el, LADOS.explorador));
  enmarcar(el, marco, medida);
  if (medida) for (const svg of [marco.frente, marco.trasera]) {
    svg.setAttribute("viewBox", `0 0 ${medida[0]} ${medida[1]}`);
    svg.setAttribute("preserveAspectRatio", "none");
  }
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
 * Hasta dónde se puede llegar a cada lado: lo que se ve del explorador a la izquierda y, a la derecha, de Conversación
 * («derecha») y de Archivos («arriba»), que sobresale. El giro los acerca a la figura, con su marco, más que su sitio en la página.
 */
function margenes() {
  const origen = app.getBoundingClientRect().x;
  const borde = (el: Element) => el.getBoundingClientRect().x - origen - 8;
  return { izquierda: explorador.getBoundingClientRect().right - origen + 8, derecha: borde(charla.querySelector(".chat")!), arriba: borde(archivos) };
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

/**
 * Dónde va cada cápsula, en las coordenadas de «.centro»: junto al arco, en la mitad alta de la figura, por debajo de la franja y
 * de la línea de Archivos. Con el aviso a la vista se aparta hasta dejarle su ancho («conAviso»). Si no hay altura, se reduce; si
 * no cabe entre el arco, o el aviso, y Archivos, pasa por debajo de este, junto a Conversación.
 */
export function sitioCapsulas() {
  if (!amplia.matches) return null;
  const { cx, cy, medio } = figura(), m = margenes(), origen = app.getBoundingClientRect(), { letra, mitad } = medidasCapsula(medio);
  const fondo = cy, rotulo = letra * 2.6 + 2;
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
    return { derecha: el.hasAttribute("data-der"), x: r.x - origen.x, y: r.y - origen.y };
  });
  // Separado de la figura y, si las columnas están cerca, encogido para no pisarlas.
  const hueco = Math.min(...lados.map(l => Math.abs(l.x - cx))) - 34;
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
      const camino: Punto[] = [nodo, [derecha ? Math.min(codo, l.x - 20) : Math.max(codo, l.x + 20), l.y], [l.x, l.y]];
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
for (const el of [app, charla, nucleo, ...piezas]) tamanos.observe(el, { box: "border-box" });
lugar.addEventListener("transitionend", iluminar);
amplia.addEventListener("change", trazar);
