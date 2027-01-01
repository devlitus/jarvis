/**
 * La figura de Jarvis en el escritorio y el aro con el consumo de la ventana de 5 horas.
 *
 * Es el mismo retrato que escena.ts, con fondo transparente, menos tramos y los fotogramas limitados: está siempre a la vista
 * y comparte la tarjeta gráfica con ComfyUI y Blender. Solo muestra lo que dice la página principal (puente.ts).
 */
import type { Estado } from "./escena.ts";
import { decir, nivelDeUso, oir, renovacion, type DeLaPrincipal, type Uso } from "./puente.ts";

const TRAMOS = 10800; // la mitad que en la ventana: a este tamaño no se distingue
const FPS: Record<Estado, number> = { reposo: 12, escuchando: 30, pensando: 24, hablando: 30, permiso: 12 };
const NIVELES = 5, NUDOS = 120;

const COMUN = `#version 300 es
precision highp float;
uniform float t, niv, cabeza, fase; uniform vec3 tono;
uniform vec2 escala, res; uniform mat3 vista;
vec3 tinte(float b) {
  vec3 c = mix(tono * tono * .45, tono, smoothstep(0., .6, b));
  return mix(c, vec3(1.), .85 * smoothstep(.7, 1.7, b));
}
mat2 giro(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec4 proyectar(vec3 p) { return vec4(p.xy * escala * 3.2 / max(.4, 3.2 - p.z), 0., 1.); }
`;
const PANTALLA = `#version 300 es
out vec2 uv; void main() { uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;

const HILO = COMUN + `
vec3 hilo(float s) {
  float b = 6.2831853 * 55. * s, a = 6.2831853 * 144. * s + t * .16;
  float grosor = .375 + .008 * sin(b * 3. + t * .35) + .005 * sin(b * 5. - t * .23);
  float r = .565 + grosor * cos(a);
  vec3 p = vec3(cos(b) * r, sin(b) * r, grosor * sin(a) * .9);
  p.yz *= giro(-.38 + .07 * sin(t * .31)); p.xz *= giro(.16 * sin(t * .23));
  return p;
}
float luz(float s, vec3 p) {
  float estela = exp(-fract(cabeza - s) * 11.);
  float onda = pow(.5 + .5 * sin(length(p) * 11. - fase), 3.) * niv;
  return .20 + .95 * estela + 1.5 * onda;
}
`;
// El color ya va multiplicado por su cobertura; el canal alfa acumula cuánto hilo hay en cada punto.
const HILO_V = HILO + `
uniform float px; out vec4 col; out float lado;
void main() {
  int i = gl_VertexID / 6, k = gl_VertexID % 6;
  float extremo = k == 1 || k == 4 || k == 5 ? 1. : 0.;
  lado = k == 2 || k == 3 || k == 5 ? 1. : -1.;
  float s0 = float(i) / ${TRAMOS}., s1 = float(i + 1) / ${TRAMOS}.;
  vec3 p0 = hilo(s0), p1 = hilo(s1);
  vec4 a = proyectar(vista * p0), b = proyectar(vista * p1);
  vec2 d = normalize((b.xy - a.xy) * res + 1e-6);
  float s = extremo > .5 ? s1 : s0; vec3 p = extremo > .5 ? p1 : p0;
  float prof = smoothstep(-.7, .7, (vista * p).z), l = luz(s, p);
  gl_Position = extremo > .5 ? b : a;
  gl_Position.xy += vec2(-d.y, d.x) * lado * px * (.75 + .55 * prof + .8 * smoothstep(.6, 1.2, l)) * 2. / res;
  col = vec4(tinte(l) * l * (.16 + .62 * prof), 1.);
}`;
const HILO_F = `#version 300 es
precision highp float; in vec4 col; in float lado; out vec4 o; void main() { o = col * (1. - lado * lado); }`;

const NUDO_V = HILO + `
uniform float px, nudos; out vec4 col;
void main() {
  float n = float(gl_VertexID), s = fract(n * .75487767 + .11);
  vec3 p = hilo(s), q = vista * p;
  float nuevo = exp(-max(0., nudos - n) * .05), nace = clamp(nudos - n, 0., 1.);
  float l = .85 + .7 * nuevo + luz(s, p) * .5;
  gl_Position = proyectar(q);
  gl_PointSize = px * nace * (4. + 3. * nuevo) * (.6 + .7 * smoothstep(-.7, .7, q.z));
  col = vec4(tinte(l) * l * (.25 + .75 * smoothstep(-.6, .6, q.z)), 1.);
}`;
const PUNTO_F = `#version 300 es
precision highp float; in vec4 col; out vec4 o;
void main() { float d = length(gl_PointCoord - .5) * 2.; o = col * smoothstep(1., .1, d); }`;

const REDUCIR_F = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D tex; uniform vec2 paso;
void main() { o = .25 * (texture(tex, uv + paso) + texture(tex, uv - paso) + texture(tex, uv + paso * vec2(1,-1)) + texture(tex, uv - paso * vec2(1,-1))); }`;
const AMPLIAR_F = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D tex; uniform vec2 paso;
void main() { vec4 s = texture(tex, uv) * 4.; vec2 p = paso;
  s += 2. * (texture(tex, uv + vec2(p.x,0)) + texture(tex, uv - vec2(p.x,0)) + texture(tex, uv + vec2(0,p.y)) + texture(tex, uv - vec2(0,p.y)));
  s += texture(tex, uv + p) + texture(tex, uv - p) + texture(tex, uv + p * vec2(1,-1)) + texture(tex, uv - p * vec2(1,-1));
  o = s / 16. * .85; }`;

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
  c += texture(brillo, uv).rgb * .36;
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

const quieto = matchMedia("(prefers-reduced-motion: reduce)");
const lienzo = document.querySelector<HTMLCanvasElement>("#escena")!;
const contexto = lienzo.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true, depth: false, powerPreference: "low-power" });
if (!contexto?.getExtension("EXT_color_buffer_float")) throw new Error("La figura necesita WebGL 2 con aceleración gráfica");
const gl: WebGL2RenderingContext = contexto;

type Programa = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };
function programa(vs: string, fs: string): Programa {
  const p = gl.createProgram();
  for (const [tipo, fuente] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(tipo)!;
    gl.shaderSource(s, fuente); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "Shader no válido");
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "Programa no válido");
  const u: Programa["u"] = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
    const n = gl.getActiveUniform(p, i)!.name;
    u[n] = gl.getUniformLocation(p, n);
  }
  return { p, u };
}
const pHilo = programa(HILO_V, HILO_F), pNudo = programa(NUDO_V, PUNTO_F), pReducir = programa(PANTALLA, REDUCIR_F), pAmpliar = programa(PANTALLA, AMPLIAR_F), pFinal = programa(PANTALLA, FINAL_F);
gl.bindVertexArray(gl.createVertexArray()); // los puntos se calculan en el shader, sin búferes

type Nivel = { w: number; h: number; tex: WebGLTexture; fb: WebGLFramebuffer };
let niveles: Nivel[] = [];
function redimensionar(w: number, h: number) {
  for (const n of niveles) { gl.deleteTexture(n.tex); gl.deleteFramebuffer(n.fb); }
  niveles = [];
  for (let i = 0; i < NIVELES; i++) {
    const n = { w: Math.max(1, w >> i), h: Math.max(1, h >> i), tex: gl.createTexture(), fb: gl.createFramebuffer() };
    gl.bindTexture(gl.TEXTURE_2D, n.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, n.w, n.h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, n.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, n.tex, 0);
    niveles.push(n);
  }
}

const TONOS: Record<Estado, number[]> = {
  reposo: [.16, .56, 1],
  escuchando: [.08, .95, .62],
  pensando: [.58, .34, 1],
  hablando: [.30, .88, 1],
  permiso: [1, .56, .12],
};
const RITMOS: Record<Estado, number> = { reposo: .035, escuchando: .035, pensando: .17, hablando: .07, permiso: .012 };
let estado: Estado = "reposo", volumen = 0; // lo que dice la página principal
const tono = [...TONOS.reposo];
let tiempo = 0, antes = 0, nivel = 0, cabeza = .3, fase = 0, ritmo = RITMOS.reposo;
const mezcla = (a: number, b: number, k: number) => a + (b - a) * k;

type Encuadre = { escala: number[]; vista: number[]; px: number };
function comunes({ p, u }: Programa, d: Encuadre) {
  gl.useProgram(p);
  gl.uniform1f(u.t, tiempo); gl.uniform1f(u.niv, nivel); gl.uniform1f(u.cabeza, cabeza); gl.uniform1f(u.fase, fase);
  gl.uniform3fv(u.tono, tono); gl.uniform2f(u.res, lienzo.width, lienzo.height); gl.uniform2fv(u.escala, d.escala);
  gl.uniformMatrix3fv(u.vista, false, d.vista); gl.uniform1f(u.px, d.px);
}
function pasada(prog: Programa, origen: Nivel, destino: Nivel) {
  gl.useProgram(prog.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, destino.fb); gl.viewport(0, 0, destino.w, destino.h);
  gl.bindTexture(gl.TEXTURE_2D, origen.tex);
  gl.uniform2f(prog.u.paso, .5 / destino.w, .5 / destino.h);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
function pintar(real: number) {
  const dt = real * (quieto.matches ? .15 : 1);
  tiempo += dt;
  const suave = 1 - Math.exp(-real * 3.2);
  TONOS[estado].forEach((c, i) => { tono[i] = mezcla(tono[i], c, suave); });
  ritmo = mezcla(ritmo, RITMOS[estado], suave);
  cabeza = (cabeza + ritmo * dt) % 1;
  fase = (fase + dt * (estado === "escuchando" ? -9 : 9)) % (Math.PI * 2); // al escuchar, las ondas entran
  nivel = mezcla(nivel, quieto.matches ? 0 : volumen, 1 - Math.exp(-real * 18));

  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  const W = Math.round(lienzo.clientWidth * dpr), H = Math.round(lienzo.clientHeight * dpr);
  if (!W || !H) return;
  if (lienzo.width !== W || lienzo.height !== H || !niveles.length) { lienzo.width = W; lienzo.height = H; redimensionar(W, H); }
  const radio = lienzo.clientWidth / 1.4 / 2;
  const ay = .12 * Math.sin(tiempo * .3), cy = Math.cos(ay), sy = Math.sin(ay);
  const d = {
    escala: [radio / lienzo.clientWidth * 2, radio / lienzo.clientHeight * 2],
    vista: [cy, 0, -sy, 0, 1, 0, sy, 0, cy],
    px: Math.max(.9, radio * dpr / 220),
  };

  gl.activeTexture(gl.TEXTURE0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, niveles[0].fb); gl.viewport(0, 0, W, H);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  comunes(pHilo, d); gl.drawArrays(gl.TRIANGLES, 0, TRAMOS * 6);
  comunes(pNudo, d); gl.uniform1f(pNudo.u.nudos, NUDOS); gl.drawArrays(gl.POINTS, 0, NUDOS);
  gl.disable(gl.BLEND);
  for (let i = 1; i < niveles.length; i++) pasada(pReducir, niveles[i - 1], niveles[i]);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); // el resplandor suma color; el alfa de cada nivel se conserva
  for (let i = niveles.length - 1; i > 1; i--) pasada(pAmpliar, niveles[i], niveles[i - 1]);
  gl.disable(gl.BLEND);

  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
  comunes(pFinal, d);
  gl.uniform1f(pFinal.u.destello, .10 * (1 + nivel * 1.6) * (.9 + .1 * Math.sin(tiempo * 1.7)));
  (["tex", "brillo", "cerca", "ancha"] as const).forEach((nombre, n) => {
    gl.uniform1i(pFinal.u[nombre], n);
    gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, niveles[n].tex);
  });
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
/** Entre un fotograma y otro no se pide nada al navegador: en reposo son 12 por segundo, sea cual sea el monitor. */
let espera = 0, pedido = 0;
function dibujar(ahora: number) {
  pedido = 0;
  pintar(Math.min(.1, (ahora - antes) / 1000));
  antes = ahora;
  espera = window.setTimeout(pedirFotograma, 1000 / (quieto.matches ? 6 : FPS[estado]) - 4);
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
function mostrarUso(uso: Uso) {
  const clases = document.body.classList;
  clases.toggle("con-uso", Boolean(uso)); // sin dato no hay aro: no se inventa una cifra
  if (!uso) return;
  const nivel = nivelDeUso(uso.porcentaje);
  clases.toggle("ambar", nivel === "ambar");
  clases.toggle("rojo", nivel === "rojo");
  document.getElementById("lleno")!.style.strokeDashoffset = String(100 - uso.porcentaje);
  const largo = Object.assign(document.createElement("span"), { className: "largo", textContent: renovacion(uso.hora) });
  document.getElementById("uso")!.replaceChildren(`${uso.porcentaje} %`, ...uso.hora ? [" · ", largo, uso.hora] : []);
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
  if (m.vista.estado === estado) return;
  estado = m.vista.estado;
  volumen = 0;
  pedirFotograma(); // el color cambia en el acto, sin esperar al ritmo de reposo
});
decir({ tipo: "hola" });
