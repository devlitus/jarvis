/**
 * La figura de Jarvis en el escritorio y el consumo de la ventana de 5 horas, que marcan sus chispas. Por cada subagente en
 * marcha la recorre una luz violeta.
 *
 * El anillo es el de anillo.ts, con el fondo transparente y los fotogramas limitados: está siempre a la vista y comparte la
 * tarjeta gráfica con ComfyUI y Blender. Solo muestra lo que dice la página principal (puente.ts).
 */
import { Anillo, COMUN, PANTALLA, quieto, type Estado } from "./anillo.ts";
import { decir, nivelDeUso, oir, renovacion, type DeLaPrincipal, type Uso } from "./puente.ts";

const FPS: Record<Estado, number> = { reposo: 12, escuchando: 30, pensando: 24, hablando: 30, permiso: 12 };
const FPS_CON_LUCES = 20; // como mínimo: a 12, las luces de los subagentes avanzan a saltos

// Composición final: la luz encima de una base oscura que sigue la silueta, todo con alfa premultiplicado.
const FINAL_F = COMUN + `
in vec2 uv; out vec4 o; uniform sampler2D tex, brillo, cerca, ancha; uniform float destello;
float densidad(sampler2D s) {
  vec2 p = 1. / vec2(textureSize(s, 0));
  return .25 * (texture(s, uv + p * .6).a + texture(s, uv - p * .6).a + texture(s, uv + p * vec2(.6,-.6)).a + texture(s, uv - p * vec2(.6,-.6)).a);
}
void main() {
  vec2 p = (uv * 2. - 1.) / escala; float r = length(p);
  float borde = 1. - smoothstep(1.08, 1.37, r); // nada llega al canto del lienzo: no hay rectángulo
  vec2 ca = (uv - .5) * .0022;
  vec3 c = vec3(texture(tex, uv + ca).r, texture(tex, uv).g, texture(tex, uv - ca).b) * .82;
  c += texture(brillo, uv).rgb * .24;
  c += tinte(.55) * destello * (.010 / (r * r + .010) * 1.3 + .16 * exp(-r * 2.6)) * (1. - smoothstep(.3, .9, r));
  c += tono * destello * exp(-r * r * 260.);
  c = (1. - exp(-c * 1.75)) * borde;

  // Solo donde hay hilo (umbral), para que la base no sobresalga como un halo.
  float silueta = smoothstep(.13, .44, densidad(cerca) * .6 + densidad(ancha) * .4);
  float nucleo = 1. - smoothstep(.28, .48, r); // el centro vacío también necesita fondo para su luz
  float base = .88 * max(silueta, nucleo) * borde;

  float luzA = max(c.r, max(c.g, c.b));
  float resto = base * (1. - luzA);
  o = vec4(c + vec3(.006,.024,.050) * resto, luzA + resto);
}`;

const lienzo = document.querySelector<HTMLCanvasElement>("#escena")!;
const gl = lienzo.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true, depth: false, powerPreference: "low-power" });
if (!gl?.getExtension("EXT_color_buffer_float")) throw new Error("La figura necesita WebGL 2 con aceleración gráfica");
const anillo = new Anillo(gl, { tramos: 14400, lados: 6, niveles: 5 });
const pFinal = anillo.programa(PANTALLA, FINAL_F);

let estado: Estado = "reposo", volumen = 0; // lo que dice la página principal
let uso = 0; // porcentaje; sin dato, ninguna chispa encendida
let agentes = 0;
let antes = 0;
function pintar(real: number) {
  anillo.avanzar(real, { estado, nivel: volumen, uso, agentes });
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  const W = Math.round(lienzo.clientWidth * dpr), H = Math.round(lienzo.clientHeight * dpr);
  if (!W || !H) return;
  if (lienzo.width !== W || lienzo.height !== H) { lienzo.width = W; lienzo.height = H; }
  const radio = lienzo.clientWidth / 1.4 / 2;
  anillo.pintar({
    centro: [0, 0],
    escala: [radio / lienzo.clientWidth * 2, radio / lienzo.clientHeight * 2],
    px: Math.max(.5, radio * dpr / 145),
    inclinacion: .52,
    vaiven: 1,
  }, pFinal, ["tex", "brillo", "cerca", "ancha"]);
}
/** Entre un fotograma y otro no se pide nada al navegador: en reposo son 12 por segundo, sea cual sea el monitor. */
let espera = 0, pedido = 0;
function dibujar(ahora: number) {
  pedido = 0;
  pintar(Math.min(.1, (ahora - antes) / 1000));
  antes = ahora;
  const fps = anillo.conLuces ? Math.max(FPS[estado], FPS_CON_LUCES) : FPS[estado];
  espera = window.setTimeout(pedirFotograma, 1000 / (quieto.matches ? 6 : fps) - 4);
}
let oculta = false;
function pedirFotograma() {
  clearTimeout(espera);
  if (!oculta) pedido ||= requestAnimationFrame(dibujar);
}
pedirFotograma();
// La llama la aplicación de escritorio (src-tauri/src/figura.rs): oculta, no gasta tarjeta gráfica.
Object.assign(window, { mostrada(si: boolean) { oculta = !si; pedirFotograma(); } });

/* ---------- Consumo ---------- */
function mostrarUso(dato: Uso) {
  const clases = document.body.classList;
  clases.toggle("con-uso", Boolean(dato)); // sin dato no se inventa una cifra
  uso = dato?.porcentaje ?? 0;
  if (!dato) return;
  const nivel = nivelDeUso(uso);
  clases.toggle("ambar", nivel === "ambar");
  clases.toggle("rojo", nivel === "rojo");
  const largo = Object.assign(document.createElement("span"), { className: "largo", textContent: renovacion(dato.hora) });
  document.getElementById("uso")!.replaceChildren(`${uso} %`, ...dato.hora ? [" · ", largo, dato.hora] : []);
  ajustarTexto();
}
function ajustarTexto() {
  const texto = document.getElementById("uso")!, clases = document.body.classList;
  clases.remove("corto");
  clases.toggle("corto", texto.scrollWidth > texto.clientWidth);
}
addEventListener("resize", ajustarTexto);

oir<DeLaPrincipal>(m => {
  if (m.tipo === "nivel") volumen = m.nivel;
  if (m.tipo !== "vista") return;
  mostrarUso(m.vista.uso);
  if (m.vista.estado === estado && m.vista.agentes === agentes) return;
  if (m.vista.estado !== estado) volumen = 0;
  estado = m.vista.estado;
  agentes = m.vista.agentes;
  pedirFotograma(); // el color y las luces cambian en el acto, sin esperar al ritmo de reposo
});
decir({ tipo: "hola" });
