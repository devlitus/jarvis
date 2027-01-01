/**
 * La figura de Jarvis en el escritorio y el consumo de la ventana de 5 horas, que marcan sus chispas.
 *
 * Es el mismo anillo que escena.ts, pero con volumen: el hilo es un tubo de cristal que se tapa a sí mismo. Tiene el fondo
 * transparente y los fotogramas limitados: está siempre a la vista y comparte la tarjeta gráfica con ComfyUI y Blender.
 * Solo muestra lo que dice la página principal (puente.ts).
 */
import type { Estado } from "./escena.ts";
import { decir, nivelDeUso, oir, renovacion, type DeLaPrincipal, type Uso } from "./puente.ts";

const TRAMOS = 14400, LADOS = 6; // el tubo, a lo largo y alrededor
const FPS: Record<Estado, number> = { reposo: 12, escuchando: 30, pensando: 24, hablando: 30, permiso: 12 };
const NIVELES = 5, CHISPAS = 100; // una chispa por cada punto de consumo

const COMUN = `#version 300 es
precision highp float;
uniform float t, niv, cabeza, fase; uniform vec3 tono;
uniform vec2 escala, res; uniform mat3 vista;
// Un solo píxel no válido se extendería con el resplandor a toda la figura.
vec3 limpio(vec3 c) { return vec3(c.r >= 0. ? min(c.r, 8.) : 0., c.g >= 0. ? min(c.g, 8.) : 0., c.b >= 0. ? min(c.b, 8.) : 0.); }
vec3 tinte(float b) {
  vec3 c = mix(tono * tono * .45, tono, smoothstep(0., .6, b));
  return mix(c, vec3(1.), .85 * smoothstep(.7, 1.7, b));
}
// La cámara está a 3,2 radios; la profundidad va de 2 a 4,5.
vec4 proyectar(vec3 p) { float w = 3.2 - p.z; return vec4(p.xy * escala * 3.2, (6.5 * w - 18.) / 2.5, w); }
`;
const PANTALLA = `#version 300 es
out vec2 uv; void main() { uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;

const HILO = COMUN + `
vec3 hilo(float s, out vec3 fuera) {
  float b = 6.2831853 * 55. * s, a = 6.2831853 * 144. * s + t * .16;
  float grosor = .375 + .008 * sin(b * 3. + t * .35) + .005 * sin(b * 5. - t * .23);
  grosor += niv * .014 * sin(b * 4. + a * 2. - fase);
  fuera = vec3(cos(b) * cos(a), sin(b) * cos(a), sin(a) * .9);
  return vec3(cos(b) * .565, sin(b) * .565, 0.) + fuera * grosor;
}
float luz(float s, vec3 p) {
  float estela = exp(-fract(cabeza - s) * 11.);
  float onda = pow(max(0., .5 + .5 * sin(length(p) * 11. - fase)), 3.) * niv;
  return .20 + .95 * estela + .9 * onda;
}
`;
const TUBO_V = HILO + `
out vec3 n, v, f; out float l, prof;
void main() {
  float s = float(gl_VertexID / ${LADOS}) / ${TRAMOS}., g = float(gl_VertexID % ${LADOS}) * 6.2831853 / ${LADOS}.;
  vec3 fuera, otro, p = hilo(s, fuera), sig = hilo(s + .00004, otro);
  l = luz(s, p);
  vec3 tang = normalize(sig - p), lado = normalize(cross(tang, fuera)), arriba = cross(lado, tang);
  vec3 normal = cos(g) * arriba + sin(g) * lado;
  vec3 q = vista * (p + normal * (.0046 + .0042 * smoothstep(.5, 1.2, l)));
  n = vista * normal; f = vista * fuera; v = vec3(0., 0., 3.2) - q; prof = smoothstep(-.75, .75, q.z);
  gl_Position = proyectar(q);
}`;
const TUBO_F = COMUN + `
in vec3 n, v, f; in float l, prof; out vec4 o;
// Lo que refleja el cristal: dos ventanas de luz y un borde inferior.
float estudio(vec3 r) {
  float alta = smoothstep(.80, .97, dot(r, normalize(vec3(-.55, .75, .5))));
  float lateral = smoothstep(.90, .99, dot(r, normalize(vec3(.85, .15, .45))));
  return alta * 1.1 + lateral * .6 + .10 * (1. - smoothstep(-.9, -.2, r.y));
}
void main() {
  vec3 N = normalize(n), V = normalize(v), F = normalize(f);
  float canto = clamp(1. - abs(dot(N, V)), 0., 1.), fres = .06 + .94 * pow(canto, 4.);
  float frente = smoothstep(-.35, .6, dot(F, V)); // la cara interior del anillo queda en penumbra
  float sombra = mix(.22, 1., prof) * mix(.55, 1., frente);
  vec3 alma = tinte(l) * l / (1. + .5 * l * l) * (1.1 + .9 * (1. - canto)); // la luz que recorre el hilo por dentro
  float bulto = estudio(reflect(-V, normalize(mix(N, F, .78)))); // brillo ancho: sigue la forma del anillo, no la de cada hilo
  float fino = estudio(reflect(-V, N));
  vec3 reflejo = mix(tono, vec3(1.), .6) * (bulto * .55 + fino * (.15 + fres)) + tono * fres * .22;
  o = vec4(limpio((alma + reflejo * frente) * sombra), 1.);
}`;

const CHISPA_V = HILO + `
uniform float px, uso; uniform vec3 aviso; out vec4 col;
void main() {
  float i = float(gl_VertexID);
  vec3 fuera, p = hilo(fract(i * .75487767 + .11), fuera), q = vista * (p + fuera * .018);
  float prof = smoothstep(-.7, .7, q.z), si = smoothstep(0., 1., uso - i);
  gl_Position = proyectar(q);
  gl_PointSize = px * mix(3., 9., si) * (.6 + .6 * prof);
  col = vec4(mix(aviso * .10, mix(aviso, vec3(1.), .25) * 2.2, si) * (.25 + .75 * prof), si);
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
const pTubo = programa(TUBO_V, TUBO_F), pChispa = programa(CHISPA_V, PUNTO_F), pReducir = programa(PANTALLA, REDUCIR_F), pAmpliar = programa(PANTALLA, AMPLIAR_F), pFinal = programa(PANTALLA, FINAL_F);
// Los puntos se calculan en el shader; solo hace falta el orden en que se unen.
const orden = new Uint32Array(TRAMOS * LADOS * 6);
for (let i = 0, n = 0; i < TRAMOS; i++) for (let j = 0; j < LADOS; j++) {
  const a = i * LADOS + j, b = i * LADOS + (j + 1) % LADOS;
  for (const v of [a, a + LADOS, b, b, a + LADOS, b + LADOS]) orden[n++] = v;
}
gl.bindVertexArray(gl.createVertexArray());
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, orden, gl.STATIC_DRAW);

// El tubo se dibuja aquí, con profundidad y bordes suavizados, y después se copia al primer nivel.
const MUESTRAS = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)?.[0] ?? 0);
const escenario = gl.createFramebuffer(), pintura = gl.createRenderbuffer(), fondo = gl.createRenderbuffer();

type Nivel = { w: number; h: number; tex: WebGLTexture; fb: WebGLFramebuffer };
let niveles: Nivel[] = [];
function redimensionar(w: number, h: number) {
  for (const n of niveles) { gl.deleteTexture(n.tex); gl.deleteFramebuffer(n.fb); }
  niveles = [];
  gl.bindFramebuffer(gl.FRAMEBUFFER, escenario);
  for (const [b, formato, sitio] of [[pintura, gl.RGBA16F, gl.COLOR_ATTACHMENT0], [fondo, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]] as const) {
    gl.bindRenderbuffer(gl.RENDERBUFFER, b);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, MUESTRAS, formato, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, sitio, gl.RENDERBUFFER, b);
  }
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
  hablando: [.20, .68, 1],
  permiso: [1, .56, .12],
};
const RITMOS: Record<Estado, number> = { reposo: .035, escuchando: .035, pensando: .17, hablando: .07, permiso: .012 };
let estado: Estado = "reposo", volumen = 0; // lo que dice la página principal
const tono = [...TONOS.reposo];
const AVISOS = { "": [.56, .86, 1], ambar: [1, .62, .18], rojo: [1, .20, .14] };
let uso = 0; // porcentaje; sin dato, ninguna chispa encendida
let usoVisto = 0;
const aviso = [...AVISOS[""]];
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
  AVISOS[nivelDeUso(uso)].forEach((c, i) => { aviso[i] = mezcla(aviso[i], c, suave); });
  usoVisto = mezcla(usoVisto, uso, suave);
  ritmo = mezcla(ritmo, RITMOS[estado], suave);
  cabeza = (cabeza + ritmo * dt) % 1;
  fase = (fase + dt * (estado === "escuchando" ? -9 : 9)) % (Math.PI * 2); // al escuchar, las ondas entran
  nivel = mezcla(nivel, quieto.matches ? 0 : volumen, 1 - Math.exp(-real * 18));

  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  const W = Math.round(lienzo.clientWidth * dpr), H = Math.round(lienzo.clientHeight * dpr);
  if (!W || !H) return;
  if (lienzo.width !== W || lienzo.height !== H || !niveles.length) { lienzo.width = W; lienzo.height = H; redimensionar(W, H); }
  const radio = lienzo.clientWidth / 1.4 / 2;
  // Giros alrededor de los tres ejes, en este orden: z, y, x.
  const [a, b, c, d1, e, f] = [.52 + .16 * Math.sin(tiempo * .31), .55 * Math.sin(tiempo * .42 + .6), tiempo * .06].flatMap(g => [Math.cos(g), Math.sin(g)]);
  const d = {
    escala: [radio / lienzo.clientWidth * 2, radio / lienzo.clientHeight * 2],
    vista: [c * e, a * f + b * e * d1, b * f - a * e * d1, -c * f, a * e - b * f * d1, b * e + a * f * d1, d1, -b * c, a * c],
    px: Math.max(.5, radio * dpr / 145),
  };

  gl.activeTexture(gl.TEXTURE0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, escenario); gl.viewport(0, 0, W, H);
  gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  comunes(pTubo, d); gl.drawElements(gl.TRIANGLES, orden.length, gl.UNSIGNED_INT, 0);
  gl.depthMask(false);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  comunes(pChispa, d); gl.uniform1f(pChispa.u.uso, usoVisto); gl.uniform3fv(pChispa.u.aviso, aviso); gl.drawArrays(gl.POINTS, 0, CHISPAS);
  gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, niveles[0].fb);
  gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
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
  if (m.vista.estado === estado) return;
  estado = m.vista.estado;
  volumen = 0;
  pedirFotograma(); // el color cambia en el acto, sin esperar al ritmo de reposo
});
decir({ tipo: "hola" });
