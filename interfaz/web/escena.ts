/**
 * El retrato de Jarvis en la interfaz ampliada: el anillo de anillo.ts, de frente y con un vaivén suave, sobre un suelo en
 * perspectiva que se pierde en el horizonte y refleja su luz. El polvo en suspensión se acerca despacio a quien mira.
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
float raya(float x, float ancho) { float f = fwidth(x); return (1. - smoothstep(ancho, ancho + f * 1.5, abs(fract(x - .5) - .5))) * (1. - smoothstep(.25, .6, f)); }
// El horizonte queda a la altura del centro, y la perspectiva coincide con la de la base de placas.ts (elipses de 0,17).
vec3 piso(vec2 q) {
  float z = suelo / max(-q.y, .02);
  vec2 m = vec2(q.x * z, (z - 1.) * suelo / .17); // punto del suelo, con el origen en la base
  float d = length(m), niebla = exp(-max(z - 1., 0.) * .42) * smoothstep(.03, .22, -q.y);
  float malla = max(raya(m.x * 1.1 + .5, .005), raya(m.y * 1.1, .005));
  float onda = exp(-pow((d - fract(t * .07) * 9.) * 2.2, 2.)) * (1. - fract(t * .07)); // luz que sale de la base
  float foco = 1. / (1. + d * d * .16);
  vec2 espejo = reposo.xy + vec2(q.x, -2. * suelo - q.y) * reposo.zw;
  vec3 reflejo = texture(brillo, espejo * .5 + .5).rgb * .16 * smoothstep(2.3, 1., -q.y);
  return (tinte(.35) * (malla * (.10 + .38 * foco + .5 * onda) + .05 * foco + .05 * onda) + reflejo) * niebla;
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
    c += piso(q) * (1. - smoothstep(.1, .5, texture(brillo, uv).a)); // la figura lo tapa
    c += tinte(.3) * .07 * exp(-abs(q.y) * 5.) * exp(-q.x * q.x * .12); // bruma del horizonte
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
  anillo.pintar({
    centro: centrar((zona.left + zona.right) / 2, (zona.top + zona.bottom) / 2),
    escala: escalar(radio),
    px: Math.max(.5, radio * dpr / 145),
    inclinacion: 0,
    vaiven: .5,
  }, pFinal, ["tex", "brillo"], { programa: pPolvo, puntos: MOTAS });
}
animar(true);
