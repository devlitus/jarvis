/**
 * El retrato de Jarvis en la interfaz ampliada: el anillo de anillo.ts, que sigue al ratón, sobre un fondo oscuro con polvo
 * en suspensión.
 */
import { Anillo, COMUN, mezcla, PANTALLA, PUNTO_F, type Situacion } from "./anillo.ts";

const MOTAS = 260;
const POLVO_V = COMUN + `
uniform float px; out vec4 col;
float h(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  float i = float(gl_VertexID) + 1.;
  vec3 p = vec3(h(i), h(i + 500.3), h(i + 900.7)) * 2. - 1.;
  p.y = fract(p.y * .5 + .5 + t * .008 * (1. + h(i + 33.))) * 2. - 1.;
  gl_Position = vec4(p.xy * 1.05, 0., 1.);
  float tam = px * .45 * (1. + 5. * pow(h(i + 77.), 6.));
  gl_PointSize = tam; col = vec4(tinte(.4) * .30 * (.6 + .4 * sin(t + i)) / (1. + tam * .12), 1.);
}`;
const FINAL_F = COMUN + `
in vec2 uv; out vec4 o; uniform sampler2D tex, brillo; uniform float destello;
void main() {
  vec2 p = (uv * 2. - 1. - centro) / escala; float r = length(p);
  vec2 ca = (uv - .5) * .0011;
  vec3 c = vec3(texture(tex, uv + ca).r, texture(tex, uv).g, texture(tex, uv - ca).b) * .82;
  c += texture(brillo, uv).rgb * .24;
  c += tinte(.55) * destello * (.010 / (r * r + .010) * 1.3 + .16 * exp(-r * 2.6));
  c += tono * destello * exp(-r * r * 260.);
  c += tinte(.15) * .05 * exp(-r * .9);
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
const raton = [0, 0], mira = [0, 0];
let antes = 0;
addEventListener("pointermove", e => { raton[0] = e.clientX / innerWidth * 2 - 1; raton[1] = e.clientY / innerHeight * 2 - 1; });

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
  for (const i of [0, 1]) mira[i] = mezcla(mira[i], raton[i], 1 - Math.exp(-real * 3));

  const caja = lienzo.getBoundingClientRect(), zona = zonaNucleo.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 1.5), W = Math.round(caja.width * dpr), H = Math.round(caja.height * dpr);
  if (!W || !H) return;
  if (lienzo.width !== W || lienzo.height !== H) { lienzo.width = W; lienzo.height = H; }
  const radio = Math.min(zona.width, zona.height) / 2 * .88;
  anillo.pintar({
    centro: [((zona.left + zona.right) / 2 - caja.left) / caja.width * 2 - 1, 1 - ((zona.top + zona.bottom) / 2 - caja.top) / caja.height * 2],
    escala: [radio / caja.width * 2, radio / caja.height * 2],
    px: Math.max(.5, radio * dpr / 145),
    inclinacion: mira[1] * .25,
    giro: mira[0] * .35,
  }, pFinal, ["tex", "brillo"], { programa: pPolvo, puntos: MOTAS });
}
animar(true);
