/**
 * El retrato de Jarvis en la interfaz ampliada: el anillo de anillo.ts, de frente y con un vaivén suave, sobre un suelo en
 * perspectiva, con trazas de circuito y nodos, que se pierde en un horizonte iluminado y refleja su luz. El polvo en
 * suspensión se acerca despacio a quien mira.
 */
import { Anillo, COMUN, PANTALLA, PUNTO_F, type Situacion } from "./anillo.ts";

const MOTAS = 260;
/** Cuánto se aleja el conjunto (figura, base, arco y suelo) hacia el horizonte: 1, en primer término. Los apartados no cambian. */
export const LEJANIA = .68;
const TAMANO = .9; // de la figura respecto a su base y su arco
const POLVO_V = COMUN + `
uniform float px; out vec4 col;
float h(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  float i = float(gl_VertexID) + 1.;
  float cerca = fract(h(i + 900.7) + t * .012), z = mix(4., .35, cerca); // de lejos a cerca
  vec2 p = (vec2(h(i), h(i + 500.3)) * 2. - 1.) * 2.2 / z;
  gl_Position = vec4(p, 0., 1.);
  float tam = px * .9 * (1. + 2. * pow(h(i + 77.), 6.)) / z;
  gl_PointSize = tam;
  col = vec4(tinte(.4) * .42 * (.6 + .4 * sin(t + i)) * smoothstep(0., .25, cerca) * smoothstep(1., .85, cerca) / (1. + tam * .12), 1.);
}`;
const FINAL_F = COMUN + `
in vec2 uv; out vec4 o; uniform sampler2D tex, brillo; uniform float destello;
uniform vec4 reposo; // centro y escala de la figura en reposo: el suelo no se mueve cuando ella baja
uniform float suelo; // altura del suelo bajo el centro, en radios; 0, sin suelo
uniform float espejado; // el reflejo se apaga con la figura apartada, porque no la seguiría
float raya(float x, float ancho) { float f = fwidth(x); return (1. - smoothstep(ancho, ancho + f * 1.5, abs(fract(x - .5) - .5))) * (1. - smoothstep(.25, .6, f)); }
float azar(vec2 p) { vec3 a = fract(p.xyx * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
// Trazo de un grosor dado, a «d» píxeles de su eje.
float trazo(float d, float ancho) { return 1. - smoothstep(ancho, ancho + 1.2, abs(d)); }
// Las trazas de circuito, sobre la malla «g»: en algunas calles, un hilo que cada dos celdas cambia de carril en ángulo recto.
float desvio(float calle, float tramo) { return .25 * (1. + floor(azar(vec2(calle, tramo)) * 3.)); }
vec2 circuito(vec2 g, vec2 f, float grosor) {
  float calle = floor(g.x), h = azar(vec2(calle, 71.));
  if (h > .45) return vec2(0.);
  float x = g.x - calle, codo = floor(g.y * .5 + .5);
  float a = desvio(calle, codo - 1.), b = desvio(calle, codo), dy = (g.y - codo * 2.) / f.y;
  float hilo = trazo((x - desvio(calle, floor(g.y * .5))) / f.x, grosor);
  hilo = max(hilo, trazo(dy, grosor) * step(min(a, b), x) * step(x, max(a, b)));
  float pulso = h < .24 ? exp(-fract(g.y * .07 + t * (.04 + h * .12) + h * 31.) * 11.) : 0.; // luz que se acerca por la traza
  return vec2(hilo, hilo * pulso) * (1. - smoothstep(.1, .3, f.x));
}
// Nodos encendidos en algunos cruces: redondos en pantalla, no aplastados por la perspectiva.
float nodo(vec2 g, vec2 f, float radio) {
  vec2 cruce = floor(g + .5); float h = azar(cruce);
  mat2 paso = mat2(dFdx(g), dFdy(g)); // lo que avanza la malla por píxel
  if (h < .81 || abs(determinant(paso)) < 1e-7) return 0.; // sobre el horizonte no avanza y no se puede invertir
  float d = length(inverse(paso) * (g - cruce)); // distancia en píxeles
  return (trazo(d, radio) + .45 * exp(-d * d / (radio * radio * 9.))) * (.7 + .3 * sin(t * .8 + h * 90.)) * (1. - smoothstep(.07, .24, f.y));
}
// El horizonte queda a la altura del centro, y la perspectiva coincide con la de la base de placas.ts (elipses de 0,17).
vec3 piso(vec2 q) {
  float z = suelo / max(-q.y, .02);
  vec2 m = vec2(q.x * z, (z - 1.) * suelo / .17); // punto del suelo, con el origen en la base
  float d = length(m), niebla = exp(-max(z - 1., 0.) * .36) * smoothstep(.03, .22, -q.y);
  vec2 g = m * 1.1 + vec2(.5, 0.), f = max(fwidth(g), vec2(1e-4));
  float malla = max(raya(g.x, .005), raya(g.y, .005));
  float onda = exp(-pow((d - fract(t * .07) * 9.) * 2.2, 2.)) * (1. - fract(t * .07)); // luz que sale de la base
  float foco = 1. / (1. + d * d * .16);
  vec2 traza = circuito(g, f, clamp(.8 / z, .3, 1.5));
  float punto = nodo(g, f, clamp(3. / z, 1.2, 4.5));
  vec2 espejo = reposo.xy + vec2(q.x, -2. * suelo - q.y) * reposo.zw;
  vec3 reflejo = texture(brillo, espejo * .5 + .5).rgb * .16 * espejado * smoothstep(2.3, 1., -q.y);
  vec3 luz = tinte(.35) * (malla * (.08 + .30 * foco + .5 * onda) + .05 * foco + .05 * onda)
    + tinte(.65) * traza.x * (.16 + .34 * foco + .4 * onda) + tinte(1.) * traza.y * .9
    + tinte(1.1) * punto * (.45 + .6 * foco + .4 * onda);
  return (luz + reflejo) * niebla;
}
// Resplandor ancho y bajo en el horizonte, con el núcleo más claro.
vec3 alba(vec2 q) {
  float x = q.x * q.x, y = abs(q.y);
  return tinte(.45) * (.23 * exp(-x * .15 - y * (q.y > 0. ? 5. : 7.)) + .07 * exp(-x * .05 - y * 2.2))
    + tinte(1.) * .30 * exp(-x * .35 - y * y * 60.)
    + tinte(.8) * .22 * exp(-x * .18 - y * y * 900.);
}
// Motas suspendidas justo encima del horizonte: una como mucho en cada celda, que sube despacio.
float motas(vec2 q) {
  vec2 g = q * 15. + vec2(0., -t * .12), f = max(fwidth(g), vec2(1e-4)), celda = floor(g);
  float h = azar(celda);
  if (h < .65) return 0.;
  float d = length((g - celda - .2 - .6 * vec2(azar(celda + 17.), azar(celda + 43.))) / f);
  float banda = (q.y - .1) / .24;
  return trazo(d, .4 + 3. * (h - .65)) * exp(-banda * banda - q.x * q.x * .12) * (.6 + .4 * sin(t * .9 + h * 70.));
}
// Círculos desenfocados en lo alto, muy tenues, que apenas se mueven.
float lejanos() {
  vec2 lienzo = vec2(textureSize(tex, 0)), p = (gl_FragCoord.xy - .5 * lienzo) / lienzo.y;
  float suma = 0.;
  for (int i = 0; i < 8; i++) {
    float n = float(i), h = azar(vec2(n, 5.)), radio = .010 + .030 * azar(vec2(n, 9.));
    // Uno en cada octavo del ancho, para que no se amontonen.
    vec2 c = vec2(((n + h) / 8. - .5) * lienzo.x / lienzo.y, .13 + .33 * azar(vec2(n, 13.)))
      + .018 * vec2(sin(t * .05 + n * 2.), cos(t * .04 + n * 3.));
    suma += (1. - smoothstep(radio * .5, radio * 1.15, length(p - c))) * (.35 + .65 * h);
  }
  return suma;
}
void main() {
  vec2 p = (uv * 2. - 1. - centro) / escala; float r = length(p);
  vec2 ca = (uv - .5) * .0011;
  vec3 c = vec3(texture(tex, uv + ca).r, texture(tex, uv).g, texture(tex, uv - ca).b) * .82;
  c += texture(brillo, uv).rgb * .24;
  c += tinte(.55) * destello * (.010 / (r * r + .010) * 1.3 + .16 * exp(-r * 2.6));
  c += tono * destello * exp(-r * r * 260.);
  c += tinte(.15) * .05 * exp(-r * .9);
  vec2 q = (uv * 2. - 1. - reposo.xy) / reposo.zw;
  if (suelo > 0.) {
    float tapa = smoothstep(.1, .5, texture(brillo, uv).a); // la figura
    c += piso(q) * (1. - tapa);
    c += (alba(q) + tinte(.9) * motas(q) * .8) * (1. - .8 * tapa);
    if (q.y > 0.) c += tinte(.45) * lejanos() * .07 * smoothstep(0., .5, q.y) * (1. - tapa);
  }
  c = 1. - exp(-c * 1.75);
  c += vec3(.006,.020,.036) * (1.2 - .5 * length(uv - .5));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453) - .5) / 200.;
  o = vec4(c, 1.);
}`;

const lienzo = document.querySelector<HTMLCanvasElement>("#escena")!;
const zonaNucleo = document.querySelector<HTMLElement>("#nucleo")!;
const gl = lienzo.getContext("webgl2", { antialias: false, alpha: false, depth: false, powerPreference: "high-performance" });
if (!gl?.getExtension("EXT_color_buffer_float")) throw new Error("La interfaz necesita WebGL 2 con aceleración gráfica");
const anillo = new Anillo(gl, { tramos: 21600, lados: 8, niveles: 7 });
const pPolvo = anillo.programa(POLVO_V, PUNTO_F), pFinal = anillo.programa(PANTALLA, FINAL_F);

/** Lo que la escena representa; lo cambia principal.ts. */
export const escena: Situacion = { estado: "reposo", nivel: 0, uso: 0, agentes: 0 };
const amplia = matchMedia("(min-width: 1081px)"); // como en placas.ts: con la ventana estrecha no hay base ni suelo
let antes = 0;

let pedido = 0;
/** Detiene el dibujo mientras la ventana está oculta: el navegador no lo nota, porque la página sigue trabajando. */
export function animar(si: boolean) {
  if (si) pedido ||= requestAnimationFrame(dibujar);
  else { cancelAnimationFrame(pedido); pedido = 0; anillo.soltar(); }
}
function dibujar(ahora: number) {
  pedido = requestAnimationFrame(dibujar);
  const real = Math.min(.05, (ahora - antes) / 1000 || 0);
  antes = ahora;
  anillo.avanzar(real, escena);

  const caja = lienzo.getBoundingClientRect(), zona = zonaNucleo.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 1.5), W = Math.round(caja.width * dpr), H = Math.round(caja.height * dpr);
  if (!W || !H) return;
  if (lienzo.width !== W || lienzo.height !== H) { lienzo.width = W; lienzo.height = H; }
  const lejania = amplia.matches ? LEJANIA : 1;
  const radio = Math.min(zona.width, zona.height) / 2 * .88 * TAMANO * lejania;
  const centrar = (x: number, y: number) => [(x - caja.left) / caja.width * 2 - 1, 1 - (y - caja.top) / caja.height * 2];
  const escalar = (r: number) => [r / caja.width * 2, r / caja.height * 2];
  // Las medidas «offset» no cuentan la transformación con la que la figura baja ante un aviso.
  const marco = zonaNucleo.offsetParent!.getBoundingClientRect(), ancho = zonaNucleo.offsetWidth, alto = zonaNucleo.offsetHeight;
  gl!.useProgram(pFinal.p);
  gl!.uniform4fv(pFinal.u.reposo, [...centrar(marco.left + zonaNucleo.offsetLeft + ancho / 2, marco.top + zonaNucleo.offsetTop + alto / 2), ...escalar(Math.min(ancho, alto) / 2 * .88 * lejania)]);
  gl!.uniform1f(pFinal.u.suelo, amplia.matches ? .92 / .88 : 0); // la altura de la base en placas.ts
  // Ante un aviso solo baja; apartada junto al marco, se va a un lado.
  const aparte = Math.abs((zona.left + zona.right) / 2 - (marco.left + zonaNucleo.offsetLeft + ancho / 2)) / (ancho * .1);
  gl!.uniform1f(pFinal.u.espejado, Math.max(0, 1 - aparte));
  anillo.pintar({
    centro: centrar((zona.left + zona.right) / 2, (zona.top + zona.bottom) / 2),
    escala: escalar(radio),
    px: Math.max(.5, radio * dpr / 145),
    inclinacion: 0,
    vaiven: .5,
  }, pFinal, ["tex", "brillo"], { programa: pPolvo, puntos: MOTAS });
}
animar(true);
