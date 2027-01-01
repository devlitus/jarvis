/**
 * Escena WebGL: el retrato de Jarvis.
 *
 * Un único hilo de luz sin principio ni fin, tejido alrededor de un centro vacío. Por él corre un punto
 * brillante, la palabra presente, que deja una estela: el contexto. Cada palabra de la conversación añade
 * un nudo. La forma no cambia nunca; el estado se expresa con el color y la voz, con ondas de luz.
 */
const TRAMOS = 21600;
const NUDOS_MAXIMOS = 1500;

const COMUN = `#version 300 es
precision highp float;
uniform float t, niv, cabeza, fase; uniform vec3 tono;
uniform vec2 centro, escala, res; uniform mat3 vista;
vec3 tinte(float b) {
  vec3 c = mix(tono * tono * .45, tono, smoothstep(0., .6, b));
  return mix(c, vec3(1.), .85 * smoothstep(.7, 1.7, b));
}
mat2 giro(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec4 proyectar(vec3 p) { return vec4(centro + p.xy * escala * 3.2 / max(.4, 3.2 - p.z), 0., 1.); }
`;
const PANTALLA = `#version 300 es
out vec2 uv; void main() { uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;

// El hilo: 144 vueltas pequeñas y 55 grandes; al no tener divisor común, pasa por todas partes antes de cerrarse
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

// Los nudos: una palabra de la conversación cada uno, repartidos por el hilo
const NUDO_V = HILO + `
uniform float px, nudos; out vec4 col;
void main() {
  float n = float(gl_VertexID), s = fract(n * .75487767 + .11);
  vec3 p = hilo(s), q = vista * p;
  float nuevo = exp(-max(0., nudos - n) * .05), nace = clamp(nudos - n, 0., 1.);
  float l = .85 + .7 * nuevo + luz(s, p) * .5;
  gl_Position = proyectar(q);
  gl_PointSize = px * nace * (5.5 + 5. * nuevo) * (.6 + .7 * smoothstep(-.7, .7, q.z));
  col = vec4(tinte(l) * l * (.25 + .75 * smoothstep(-.6, .6, q.z)), 1.);
}`;
const PUNTO_F = `#version 300 es
precision highp float; in vec4 col; out vec4 o;
void main() { float d = length(gl_PointCoord - .5) * 2.; o = col * smoothstep(1., .1, d); }`;


// Polvo en suspensión
const POLVO_V = COMUN + `
uniform float px; out vec4 col;
float h(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  float i = float(gl_VertexID) + 1.;
  vec3 p = vec3(h(i), h(i + 500.3), h(i + 900.7)) * 2. - 1.;
  p.y = fract(p.y * .5 + .5 + t * .008 * (1. + h(i + 33.))) * 2. - 1.;
  vec3 v = vista * vec3(0., 0., 1.);
  gl_Position = vec4(p.xy * 1.05 - v.xy * (p.z + 1.2) * .12, 0., 1.);
  float tam = px * (1. + 5. * pow(h(i + 77.), 6.));
  gl_PointSize = tam; col = vec4(tinte(.4) * .30 * (.6 + .4 * sin(t + i)) / (1. + tam * .12), 1.);
}`;

const REDUCIR_F = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D tex; uniform vec2 paso;
void main() { o = .25 * (texture(tex, uv + paso) + texture(tex, uv - paso) + texture(tex, uv + paso * vec2(1,-1)) + texture(tex, uv - paso * vec2(1,-1))); }`;
const AMPLIAR_F = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D tex; uniform vec2 paso;
void main() { vec4 s = texture(tex, uv) * 4.; vec2 p = paso;
  s += 2. * (texture(tex, uv + vec2(p.x,0)) + texture(tex, uv - vec2(p.x,0)) + texture(tex, uv + vec2(0,p.y)) + texture(tex, uv - vec2(0,p.y)));
  s += texture(tex, uv + p) + texture(tex, uv - p) + texture(tex, uv + p * vec2(1,-1)) + texture(tex, uv - p * vec2(1,-1));
  o = s / 16. * .85; }`;
const FINAL_F = COMUN + `
in vec2 uv; out vec4 o; uniform sampler2D tex, brillo; uniform float destello;
void main() {
  vec2 p = (uv * 2. - 1. - centro) / escala; float r = length(p);
  vec2 ca = (uv - .5) * .0022;
  vec3 c = vec3(texture(tex, uv + ca).r, texture(tex, uv).g, texture(tex, uv - ca).b);
  c += texture(brillo, uv).rgb * .55;
  c += tinte(.55) * destello * (.010 / (r * r + .010) * 1.3 + .16 * exp(-r * 2.6));
  c += tono * destello * exp(-r * r * 260.);
  c += tinte(.15) * .05 * exp(-r * .9);
  c = 1. - exp(-c * 1.75);
  c += vec3(.006,.020,.036) * (1.2 - .5 * length(uv - .5));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453) - .5) / 200.;
  o = vec4(c, 1.);
}`;

const quieto = matchMedia("(prefers-reduced-motion: reduce)");
const lienzo = document.querySelector<HTMLCanvasElement>("#escena")!;
const zonaNucleo = document.querySelector<HTMLElement>("#nucleo")!;
const contexto = lienzo.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
if (!contexto?.getExtension("EXT_color_buffer_float")) throw new Error("La interfaz necesita WebGL 2 con aceleración gráfica");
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
    u[n.replace("[0]", "")] = gl.getUniformLocation(p, n);
  }
  return { p, u };
}
const pHilo = programa(HILO_V, HILO_F), pNudo = programa(NUDO_V, PUNTO_F),  pPolvo = programa(POLVO_V, PUNTO_F), pReducir = programa(PANTALLA, REDUCIR_F), pAmpliar = programa(PANTALLA, AMPLIAR_F), pFinal = programa(PANTALLA, FINAL_F);

gl.bindVertexArray(gl.createVertexArray()); // los puntos se calculan en el shader, sin búferes

/* Texturas intermedias para el resplandor */
type Nivel = { w: number; h: number; tex: WebGLTexture; fb: WebGLFramebuffer };
let niveles: Nivel[] = [];
function redimensionar(w: number, h: number) {
  for (const n of niveles) { gl.deleteTexture(n.tex); gl.deleteFramebuffer(n.fb); }
  niveles = [];
  for (let i = 0; i < 7; i++) {
    const n = { w: Math.max(1, w >> i), h: Math.max(1, h >> i), tex: gl.createTexture(), fb: gl.createFramebuffer() };
    gl.bindTexture(gl.TEXTURE_2D, n.tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, n.w, n.h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, n.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, n.tex, 0);
    niveles.push(n);
  }
}

/* Animación */
export type Estado = "reposo" | "escuchando" | "pensando" | "hablando" | "permiso";
/** Lo que la escena representa; lo cambia principal.ts. «nivel» es el volumen real, de 0 a 1. */
export const escena: { estado: Estado; nivel: number; palabras: number } = { estado: "reposo", nivel: 0, palabras: 0 };
const TONOS: Record<Estado, number[]> = {
  reposo: [.16, .56, 1],
  escuchando: [.08, .95, .62],
  pensando: [.58, .34, 1],
  hablando: [.30, .88, 1],
  permiso: [1, .56, .12],
};
const RITMOS: Record<Estado, number> = { reposo: .035, escuchando: .035, pensando: .17, hablando: .07, permiso: .012 };
const tono = [...TONOS.reposo];
const raton = [0, 0], mira = [0, 0];
let tiempo = 0, antes = 0, nivel = 0, cabeza = 0, fase = 0, ritmo = RITMOS.reposo, nudos = 0;
const mezcla = (a: number, b: number, k: number) => a + (b - a) * k;
addEventListener("pointermove", e => { raton[0] = e.clientX / innerWidth * 2 - 1; raton[1] = e.clientY / innerHeight * 2 - 1; });

type Vista = { centro: number[]; escala: number[]; vista: number[]; px: number };
function comunes({ p, u }: Programa, d: Vista) {
  gl.useProgram(p);
  gl.uniform1f(u.t, tiempo); gl.uniform1f(u.niv, nivel); gl.uniform1f(u.cabeza, cabeza); gl.uniform1f(u.fase, fase);
  gl.uniform3fv(u.tono, tono); gl.uniform2f(u.res, lienzo.width, lienzo.height); gl.uniform2fv(u.centro, d.centro); gl.uniform2fv(u.escala, d.escala);
  gl.uniformMatrix3fv(u.vista, false, d.vista); gl.uniform1f(u.px, d.px);
}
function pasada(prog: Programa, origen: Nivel, destino: Nivel) {
  gl.useProgram(prog.p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, destino.fb); gl.viewport(0, 0, destino.w, destino.h);
  gl.bindTexture(gl.TEXTURE_2D, origen.tex);
  gl.uniform2f(prog.u.paso, .5 / destino.w, .5 / destino.h);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

let pedido = 0;
/** Detiene el dibujo mientras la ventana está oculta: el navegador no lo nota, porque la página sigue trabajando. */
export function animar(si: boolean) {
  if (si) pedido ||= requestAnimationFrame(dibujar);
  else { cancelAnimationFrame(pedido); pedido = 0; }
}
function dibujar(ahora: number) {
  pedido = requestAnimationFrame(dibujar);
  const real = Math.min(.05, (ahora - antes) / 1000 || 0), dt = real * (quieto.matches ? .15 : 1);
  antes = ahora; tiempo += dt;
  const suave = 1 - Math.exp(-real * 3.2);
  TONOS[escena.estado].forEach((c, i) => { tono[i] = mezcla(tono[i], c, suave); });
  ritmo = mezcla(ritmo, RITMOS[escena.estado], suave);
  cabeza = (cabeza + ritmo * dt) % 1;
  fase = (fase + dt * (escena.estado === "escuchando" ? -9 : 9)) % (Math.PI * 2); // al escuchar, las ondas entran
  nudos = mezcla(nudos, Math.min(escena.palabras, NUDOS_MAXIMOS), 1 - Math.exp(-real * 1.5));
  nivel = mezcla(nivel, escena.nivel, 1 - Math.exp(-real * 18));
  for (const i of [0, 1]) mira[i] = mezcla(mira[i], raton[i], 1 - Math.exp(-real * 3));

  const caja = lienzo.getBoundingClientRect(), zona = zonaNucleo.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 1.5), W = Math.round(caja.width * dpr), H = Math.round(caja.height * dpr);
  if (!W || !H) return;
  if (lienzo.width !== W || lienzo.height !== H || !niveles.length) { lienzo.width = W; lienzo.height = H; redimensionar(W, H); }
  const radio = Math.min(zona.width, zona.height) / 2 * .88;
  const ay = mira[0] * .35 + .12 * Math.sin(tiempo * .3), ax = mira[1] * .25;
  const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax);
  const d = {
    centro: [((zona.left + zona.right) / 2 - caja.left) / caja.width * 2 - 1, 1 - ((zona.top + zona.bottom) / 2 - caja.top) / caja.height * 2],
    escala: [radio / caja.width * 2, radio / caja.height * 2],
    vista: [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy],
    px: Math.max(.9, radio * dpr / 330),
  };

  gl.bindFramebuffer(gl.FRAMEBUFFER, niveles[0].fb); gl.viewport(0, 0, W, H);
  gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  comunes(pPolvo, d); gl.drawArrays(gl.POINTS, 0, 260);
  comunes(pHilo, d); gl.drawArrays(gl.TRIANGLES, 0, TRAMOS * 6);
  comunes(pNudo, d); gl.uniform1f(pNudo.u.nudos, nudos); gl.drawArrays(gl.POINTS, 0, Math.ceil(nudos));
  gl.disable(gl.BLEND);
  for (let i = 1; i < niveles.length; i++) pasada(pReducir, niveles[i - 1], niveles[i]);
  gl.enable(gl.BLEND);
  for (let i = niveles.length - 1; i > 1; i--) pasada(pAmpliar, niveles[i], niveles[i - 1]);
  gl.disable(gl.BLEND);

  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
  comunes(pFinal, d);
  gl.uniform1i(pFinal.u.tex, 0); gl.uniform1i(pFinal.u.brillo, 1);
  gl.uniform1f(pFinal.u.destello, .10 * (1 + nivel * 1.6) * (.9 + .1 * Math.sin(tiempo * 1.7)));
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, niveles[1].tex);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, niveles[0].tex);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
animar(true);
