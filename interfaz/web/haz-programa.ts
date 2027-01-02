/**
 * El haz de luz entre la figura apartada y el marco central: nace en un punto, en el centro de la figura, y se abre hasta el
 * borde del marco, con humo que avanza, motas de polvo iluminadas y un resplandor donde llega. «haz.html» es otro: el del
 * panel del escritorio.
 */
import { quieto } from "./anillo.ts";

const FOTOGRAMA_MS = 1000 / 30;
const HALO = 70; // píxeles a la derecha del origen, para el resplandor del punto

const VERTICES = `attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }`;
const FRAGMENTO = `precision highp float;
uniform vec2 caja;    // ancho y alto en píxeles CSS
uniform float escala; // píxeles reales por píxel CSS
uniform vec2 origen;  // el punto del que sale la luz
uniform vec2 destino; // y del borde del marco que ilumina: arriba y abajo
uniform float t;

float azar(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float ruido(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(azar(i), azar(i + vec2(1, 0)), f.x), mix(azar(i + vec2(0, 1)), azar(i + vec2(1, 1)), f.x), f.y);
}
float humo(vec2 p) { return ruido(p) * .55 + ruido(p * 2.1 + 7.) * .3 + ruido(p * 4.3 + 19.) * .15; }

// Motas que viajan con la luz, hacia el marco.
float motas(vec2 p, float lado, float paso, float semilla) {
  vec2 q = vec2(p.x + t * paso, p.y + sin(t * .5 + p.x * .01 + semilla) * 7.) / lado;
  vec2 i = floor(q), f = fract(q) - .5;
  float r = azar(i + semilla);
  vec2 sitio = (vec2(azar(i + semilla + 3.1), azar(i + semilla + 8.7)) - .5) * .7;
  float d = length(f - sitio) * lado, brillo = .55 + .45 * sin(t * (1. + r * 2.) + r * 40.);
  return step(.5, r) * brillo * exp(-d * d / (.7 + r * 1.6));
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, caja.y * escala - gl_FragCoord.y) / escala;
  float s = (origen.x - p.x) / origen.x; // 0 en el punto, 1 en el marco
  float luz = 0., polvo = 0., llegada = 0.;
  if (s > 0.) {
    float centro = mix(origen.y, (destino.x + destino.y) * .5, s);
    float medio = max(1.2, (destino.y - destino.x) * .5 * s);
    float v = (p.y - centro) / medio;
    float borde = (exp(-pow(abs(v), 3.) * 1.5) * .8 + exp(-v * v * 9.) * .35) * smoothstep(1.25, .7, abs(v));
    float n = humo(vec2(p.x / 95. + t * .42, p.y / 60. + t * .05));
    float rayos = .6 + .4 * ruido(vec2(v * 5. + 20., t * .22)) + .28 * (ruido(vec2(v * 15. + 60., t * .35)) - .5);
    float onda = 1. + .16 * pow(.5 + .5 * sin(6.2832 * (s * 1.2 - t * .32)), 5.);
    float pulso = 1. + .035 * sin(t * 7.3) * sin(t * 3.1);
    float alcance = .3 + .22 / (.28 + s * 1.8);
    luz = borde * alcance * rayos * (.4 + 1.05 * n) * onda * pulso;
    polvo = borde * smoothstep(.1, .35, s) * (motas(p, 30., 22., 1.) * .8 + motas(p, 47., 36., 5.) + motas(p, 21., 13., 9.) * .5);
    llegada = borde * (exp(-p.x / 3.) * .5 + exp(-p.x / 26.) * .2) * (.75 + .5 * n);
  }
  float d = distance(p, origen);
  float punto = (exp(-d * d / 14.) + .42 * exp(-d / 11.)) * smoothstep(${HALO}., 30., d) * (1. + .07 * sin(t * 4.7));
  vec3 color = vec3(.36, .74, 1.) * luz + vec3(.8, .95, 1.) * (polvo * .8 + llegada) + vec3(.82, .95, 1.) * punto;
  color += (azar(gl_FragCoord.xy + fract(t)) - .5) / 255. * step(.002, luz); // evita las bandas del degradado
  color = clamp(color, 0., 1.);
  gl_FragColor = vec4(color, max(color.r, max(color.g, color.b)) * .35); // casi aditivo: suma luz sin tapar el fondo
}`;

export type Trazado = { borde: number; x: number; y: number; arriba: number; abajo: number };

export function crearHaz(lienzo: HTMLCanvasElement) {
  const gl = lienzo.getContext("webgl", { premultipliedAlpha: true, antialias: false });
  if (!gl) return { trazar(_: Trazado) {}, animar(_: boolean) {} };
  const programa = gl.createProgram()!;
  for (const [tipo, codigo] of [[gl.VERTEX_SHADER, VERTICES], [gl.FRAGMENT_SHADER, FRAGMENTO]] as const) {
    const s = gl.createShader(tipo)!;
    gl.shaderSource(s, codigo);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "sombreador");
    gl.attachShader(programa, s);
  }
  gl.linkProgram(programa);
  gl.useProgram(programa);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.bindAttribLocation(programa, 0, "a");
  const a = gl.getAttribLocation(programa, "a");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(programa, n);
  const uCaja = u("caja"), uEscala = u("escala"), uOrigen = u("origen"), uDestino = u("destino"), uT = u("t");

  let activo = false, cuadro = 0, ultimo = 0;
  const pintar = (ms: number) => {
    gl.uniform1f(uT, quieto.matches ? 4 : ms / 1000 % 3600);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const paso = (ms: number) => {
    cuadro = requestAnimationFrame(paso);
    if (ms - ultimo < FOTOGRAMA_MS - 2) return;
    ultimo = ms;
    pintar(ms);
  };
  return {
    trazar({ borde, x, y, arriba, abajo }: Trazado) {
      const alto = abajo - arriba + 2 * HALO, ancho = x - borde + HALO, escala = Math.min(devicePixelRatio, 1.5);
      Object.assign(lienzo.style, { left: `${borde}px`, top: `${arriba - HALO}px`, width: `${ancho}px`, height: `${alto}px` });
      lienzo.width = Math.round(ancho * escala);
      lienzo.height = Math.round(alto * escala);
      gl.viewport(0, 0, lienzo.width, lienzo.height);
      gl.uniform2f(uCaja, ancho, alto);
      gl.uniform1f(uEscala, escala);
      gl.uniform2f(uOrigen, x - borde, y - arriba + HALO);
      gl.uniform2f(uDestino, HALO, abajo - arriba + HALO);
      pintar(performance.now());
    },
    animar(si: boolean) {
      if (si === activo) return;
      activo = si;
      cancelAnimationFrame(cuadro);
      if (si && !quieto.matches) cuadro = requestAnimationFrame(paso);
    },
  };
}
