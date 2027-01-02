/**
 * El anillo de Jarvis, común a la interfaz compacta (figura.ts), a la ampliada (escena.ts) y a los hologramas de los
 * subagentes (hologramas.ts).
 *
 * Un único hilo de luz sin principio ni fin, tejido alrededor de un centro vacío. Es un tubo de cristal con volumen, que se
 * tapa a sí mismo. Por él corre un punto brillante que deja una estela. La forma no cambia nunca; el estado se expresa con el
 * color, la voz, con ondas de luz, el consumo de la ventana de 5 horas, con las chispas encendidas, y los subagentes en marcha,
 * con una luz violeta por cada uno, que recorre el anillo y destella al terminar.
 */
import { nivelDeUso } from "./puente.ts";

export type Estado = "reposo" | "escuchando" | "pensando" | "hablando" | "permiso";

const CHISPAS = 100; // una por cada punto de consumo
const LUCES = 6; // subagentes que se distinguen a la vez
const DESTELLO = 1.1; // segundos que tarda en despedirse una luz

export const COMUN = `#version 300 es
precision highp float;
uniform float t, niv, cabeza, fase; uniform vec3 tono;
uniform vec2 centro, escala; uniform mat3 vista;
const vec3 VIOLETA = vec3(.70, .28, 1.); // la luz de los subagentes
// Un solo píxel no válido se extendería con el resplandor a toda la figura.
vec3 limpio(vec3 c) { return vec3(c.r >= 0. ? min(c.r, 8.) : 0., c.g >= 0. ? min(c.g, 8.) : 0., c.b >= 0. ? min(c.b, 8.) : 0.); }
vec3 tinte(float b) {
  vec3 c = mix(tono * tono * .45, tono, smoothstep(0., .6, b));
  return mix(c, vec3(1.), .85 * smoothstep(.7, 1.7, b));
}
// La cámara está a 3,2 radios; la profundidad va de 2 a 4,5.
vec4 proyectar(vec3 p) { float w = 3.2 - p.z; return vec4(centro * w + p.xy * escala * 3.2, (6.5 * w - 18.) / 2.5, w); }
`;
export const PANTALLA = `#version 300 es
out vec2 uv; void main() { uv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;

// Composición final sobre fondo transparente, para la figura compacta y los hologramas: la luz encima de una base oscura que
// sigue la silueta, todo con alfa premultiplicado.
export const TRANSPARENTE_F = COMUN + `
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

// 144 vueltas pequeñas y 55 grandes; al no tener divisor común, pasa por todas partes antes de cerrarse.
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
// Las luces encendidas, juntas al principio: dónde va cada una, en vueltas, y con cuánta fuerza. Sin ninguna, no se recorren.
uniform float ag[${LUCES}], af[${LUCES}]; uniform int luces;
`;
const tuboV = (tramos: number, lados: number) => HILO + `
out vec3 n, v, f; out float l, prof, vi;
// Tinte de las luces en un punto del tubo: una cabeza con estela, solo en los hilos de la cara que se mira.
float violeta(vec3 p, vec3 fuera) {
  if (luces == 0) return 0.;
  float aqui = atan(p.y, p.x) / 6.2831853, suma = 0.;
  vec3 cara = vec3(cos(aqui * 6.2831853) * .62, sin(aqui * 6.2831853) * .62, .78);
  float enfrente = exp(-(1. - dot(normalize(fuera), cara)) * 9.);
  for (int i = 0; i < luces; i++) {
    float atras = fract(ag[i] - aqui);
    suma += af[i] * (exp(-atras * 11.) + exp(-(1. - atras) * 60.));
  }
  return suma * enfrente;
}
void main() {
  float s = float(gl_VertexID / ${lados}) / ${tramos}., g = float(gl_VertexID % ${lados}) * 6.2831853 / ${lados}.;
  vec3 fuera, otro, p = hilo(s, fuera), sig = hilo(s + .00004, otro);
  l = luz(s, p);
  vi = violeta(p, fuera);
  vec3 tang = normalize(sig - p), lado = normalize(cross(tang, fuera)), arriba = cross(lado, tang);
  vec3 normal = cos(g) * arriba + sin(g) * lado;
  vec3 q = vista * (p + normal * (.0046 + .0042 * smoothstep(.5, 1.2, l) + .012 * min(vi, 1.5)));
  n = vista * normal; f = vista * fuera; v = vec3(0., 0., 3.2) - q; prof = smoothstep(-.75, .75, q.z);
  gl_Position = proyectar(q);
}`;
const TUBO_F = COMUN + `
in vec3 n, v, f; in float l, prof, vi; out vec4 o;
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
  if (vi > 0.) alma = mix(alma, VIOLETA * 2.6, clamp(vi * 1.3, 0., 1.)) + vec3(.5, .4, .6) * pow(min(vi, 2.), 3.); // en el destello, casi blanco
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
// El punto de cada luz, sobre la cara del anillo.
const AGENTE_V = HILO + `
uniform float px; out vec4 col;
void main() {
  float g = ag[gl_VertexID] * 6.2831853, fuerza = af[gl_VertexID];
  vec3 fuera = vec3(cos(g) * .62, sin(g) * .62, .78), q = vista * (vec3(cos(g), sin(g), 0.) * .565 + fuera * .385);
  float prof = smoothstep(-.7, .7, q.z);
  gl_Position = proyectar(q);
  gl_PointSize = max(px * 26., 9.) * (.7 + .5 * prof) * sqrt(fuerza);
  col = vec4(mix(VIOLETA, vec3(1.), .35) * 2.6 * (.35 + .65 * prof), 1.) * min(fuerza, 1.5);
}`;
export const PUNTO_F = `#version 300 es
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

const TONOS: Record<Estado, number[]> = {
  reposo: [.16, .56, 1],
  escuchando: [.08, .95, .62],
  pensando: [.58, .34, 1],
  hablando: [.20, .68, 1],
  permiso: [1, .56, .12],
};
const RITMOS: Record<Estado, number> = { reposo: .035, escuchando: .035, pensando: .17, hablando: .07, permiso: .012 };
const AVISOS = { "": [.56, .86, 1], ambar: [1, .62, .18], rojo: [1, .20, .14] };

export const quieto = matchMedia("(prefers-reduced-motion: reduce)");
export const mezcla = (a: number, b: number, k: number) => a + (b - a) * k;

export type Programa = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };
/** Dónde se dibuja, en coordenadas del lienzo (de -1 a 1), cuánto se inclina (0, de frente) y la amplitud de su vaivén, de 0 a 1. */
export type Encuadre = { centro: number[]; escala: number[]; px: number; inclinacion: number; vaiven: number };
/** Lo que el anillo representa. «nivel» es el volumen real, de 0 a 1; «uso», el porcentaje consumido; «agentes», los subagentes. */
export type Situacion = { estado: Estado; nivel: number; uso: number; agentes: number };
/** La luz de un subagente. «destello», lo que le queda para despedirse. */
type Luz = { posicion: number; fuerza: number; encendida: boolean; destello: number };
type Nivel = { w: number; h: number; tex: WebGLTexture; fb: WebGLFramebuffer };

export class Anillo {
  readonly #gl: WebGL2RenderingContext;
  readonly #cuantos: number; // niveles del resplandor: cuantos más, más se extiende
  readonly #indices: number;
  readonly #tubo: Programa;
  readonly #chispa: Programa;
  readonly #agente: Programa;
  readonly #reducir: Programa;
  readonly #ampliar: Programa;
  // El tubo se dibuja aquí, con profundidad y bordes suavizados, y después se copia al primer nivel.
  readonly #muestras: number;
  #escenario: WebGLFramebuffer | null = null;
  #memorias: WebGLRenderbuffer[] = [];
  #niveles: Nivel[] = [];
  #ancho = 0;
  #alto = 0;

  readonly #tono = [...TONOS.reposo];
  readonly #aviso = [...AVISOS[""]];
  #tiempo = 0;
  #nivel = 0;
  #uso = 0;
  #cabeza = .3;
  #fase = 0;
  #ritmo = RITMOS.reposo;
  // Repartidas por el anillo, para que al encenderse varias no salgan juntas.
  readonly #luces: Luz[] = Array.from({ length: LUCES }, (_, i) => ({ posicion: (i * .3371 + .55) % 1, fuerza: 0, encendida: false, destello: 0 }));
  // Lo que se pasa a los shaders: las que se ven.
  readonly #posiciones = new Float32Array(LUCES);
  readonly #fuerzas = new Float32Array(LUCES);
  #cuantasLuces = 0;

  constructor(gl: WebGL2RenderingContext, { tramos, lados, niveles }: { tramos: number; lados: number; niveles: number }) {
    this.#gl = gl;
    this.#cuantos = niveles;
    this.#tubo = this.programa(tuboV(tramos, lados), TUBO_F);
    this.#chispa = this.programa(CHISPA_V, PUNTO_F);
    this.#agente = this.programa(AGENTE_V, PUNTO_F);
    this.#reducir = this.programa(PANTALLA, REDUCIR_F);
    this.#ampliar = this.programa(PANTALLA, AMPLIAR_F);
    // Los puntos se calculan en el shader; solo hace falta el orden en que se unen.
    const orden = new Uint32Array(tramos * lados * 6);
    for (let i = 0, n = 0; i < tramos; i++) for (let j = 0; j < lados; j++) {
      const a = i * lados + j, b = i * lados + (j + 1) % lados;
      for (const v of [a, a + lados, b, b, a + lados, b + lados]) orden[n++] = v;
    }
    this.#indices = orden.length;
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, orden, gl.STATIC_DRAW);
    this.#muestras = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)?.[0] ?? 0);
  }

  programa(vs: string, fs: string): Programa {
    const gl = this.#gl, p = gl.createProgram();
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

  /** Devuelve la memoria gráfica de las texturas; se vuelve a pedir al dibujar. */
  soltar() {
    const gl = this.#gl;
    for (const n of this.#niveles) { gl.deleteTexture(n.tex); gl.deleteFramebuffer(n.fb); }
    for (const m of this.#memorias) gl.deleteRenderbuffer(m);
    gl.deleteFramebuffer(this.#escenario);
    this.#niveles = []; this.#memorias = []; this.#escenario = null;
  }
  #redimensionar(w: number, h: number) {
    const gl = this.#gl;
    this.soltar();
    this.#ancho = w; this.#alto = h;
    this.#escenario = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#escenario);
    for (const [formato, sitio] of [[gl.RGBA16F, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]] as const) {
      const m = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, m);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.#muestras, formato, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, sitio, gl.RENDERBUFFER, m);
      this.#memorias.push(m);
    }
    for (let i = 0; i < this.#cuantos; i++) {
      const n = { w: Math.max(1, w >> i), h: Math.max(1, h >> i), tex: gl.createTexture(), fb: gl.createFramebuffer() };
      gl.bindTexture(gl.TEXTURE_2D, n.tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, n.w, n.h);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, n.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, n.tex, 0);
      this.#niveles.push(n);
    }
  }

  /** Hay alguna luz de subagente a la vista, encendida o despidiéndose. */
  get conLuces() { return this.#cuantasLuces > 0; }

  /** Enciende o despide luces hasta que haya una por subagente, y las mueve. */
  #alumbrar(real: number, dt: number, agentes: number) {
    const quiere = Math.min(agentes, LUCES);
    let encendidas = this.#luces.filter(l => l.encendida).length;
    for (const l of this.#luces) {
      if (encendidas >= quiere) break;
      if (!l.encendida && !l.destello) { l.encendida = true; encendidas++; }
    }
    for (const l of this.#luces.toReversed()) {
      if (encendidas <= quiere) break;
      if (l.encendida) { l.encendida = false; l.destello = DESTELLO; encendidas--; }
    }
    // Si se despiden varias a la vez, se reparten el brillo: sumado, dejaría la figura en blanco.
    const cima = 1 + 4 / Math.max(1, this.#luces.filter(l => l.destello).length);
    let n = 0;
    this.#luces.forEach((l, i) => {
      l.posicion = (l.posicion + dt * (.11 + i * .004)) % 1; // cada una a su paso
      if (l.destello) { // crece deprisa y se apaga
        l.destello = Math.max(0, l.destello - real);
        const t = 1 - l.destello / DESTELLO;
        l.fuerza = t < .3 ? 1 + t / .3 * (cima - 1) : cima * ((1 - t) / .7) ** 2;
      } else l.fuerza = mezcla(l.fuerza, l.encendida ? 1 : 0, 1 - Math.exp(-real * 3));
      if (!l.encendida && !l.destello) { l.fuerza = 0; return; }
      this.#posiciones[n] = l.posicion;
      this.#fuerzas[n++] = l.fuerza;
    });
    this.#cuantasLuces = n;
  }

  /** Avanza la animación los segundos transcurridos. */
  avanzar(real: number, { estado, nivel, uso, agentes }: Situacion) {
    const dt = real * (quieto.matches ? .15 : 1), suave = 1 - Math.exp(-real * 3.2);
    this.#tiempo += dt;
    TONOS[estado].forEach((c, i) => { this.#tono[i] = mezcla(this.#tono[i], c, suave); });
    AVISOS[nivelDeUso(uso)].forEach((c, i) => { this.#aviso[i] = mezcla(this.#aviso[i], c, suave); });
    this.#uso = mezcla(this.#uso, uso, suave);
    this.#ritmo = mezcla(this.#ritmo, RITMOS[estado], suave);
    this.#cabeza = (this.#cabeza + this.#ritmo * dt) % 1;
    this.#fase = (this.#fase + dt * (estado === "escuchando" ? -9 : 9)) % (Math.PI * 2); // al escuchar, las ondas entran
    this.#nivel = mezcla(this.#nivel, quieto.matches ? 0 : nivel, 1 - Math.exp(-real * 18));
    this.#alumbrar(real, dt, agentes);
  }

  #comunes({ p, u }: Programa, d: Encuadre) {
    const gl = this.#gl, t = this.#tiempo;
    // Giros alrededor de los tres ejes, en este orden: z, y, x.
    const [a, b, c, d1, e, f] = [d.inclinacion + d.vaiven * .16 * Math.sin(t * .31), d.vaiven * .55 * Math.sin(t * .42 + .6), t * .06].flatMap(g => [Math.cos(g), Math.sin(g)]);
    gl.useProgram(p);
    gl.uniform1f(u.t, t); gl.uniform1f(u.niv, this.#nivel); gl.uniform1f(u.cabeza, this.#cabeza); gl.uniform1f(u.fase, this.#fase);
    gl.uniform3fv(u.tono, this.#tono); gl.uniform2fv(u.centro, d.centro); gl.uniform2fv(u.escala, d.escala); gl.uniform1f(u.px, d.px);
    gl.uniform1i(u.luces, this.#cuantasLuces); gl.uniform1fv(u["ag[0]"], this.#posiciones); gl.uniform1fv(u["af[0]"], this.#fuerzas);
    gl.uniformMatrix3fv(u.vista, false, [c * e, a * f + b * e * d1, b * f - a * e * d1, -c * f, a * e - b * f * d1, b * e + a * f * d1, d1, -b * c, a * c]);
  }
  #pasada(prog: Programa, origen: Nivel, destino: Nivel) {
    const gl = this.#gl;
    gl.useProgram(prog.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, destino.fb); gl.viewport(0, 0, destino.w, destino.h);
    gl.bindTexture(gl.TEXTURE_2D, origen.tex);
    gl.uniform2f(prog.u.paso, .5 / destino.w, .5 / destino.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Dibuja en el lienzo. «final» compone la imagen; recibe en «texturas» los primeros niveles, del más nítido al más difuso.
   * «detras», si lo hay, son puntos sueltos que el anillo tapa.
   */
  pintar(d: Encuadre, final: Programa, texturas: string[], detras?: { programa: Programa; puntos: number }) {
    const gl = this.#gl, W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    if (this.#ancho !== W || this.#alto !== H || !this.#niveles.length) this.#redimensionar(W, H);
    const niveles = this.#niveles;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#escenario); gl.viewport(0, 0, W, H);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (detras) {
      gl.enable(gl.BLEND);
      this.#comunes(detras.programa, d); gl.drawArrays(gl.POINTS, 0, detras.puntos);
      gl.disable(gl.BLEND);
    }
    gl.enable(gl.DEPTH_TEST);
    this.#comunes(this.#tubo, d); gl.drawElements(gl.TRIANGLES, this.#indices, gl.UNSIGNED_INT, 0);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    this.#comunes(this.#chispa, d);
    gl.uniform1f(this.#chispa.u.uso, this.#uso); gl.uniform3fv(this.#chispa.u.aviso, this.#aviso);
    gl.drawArrays(gl.POINTS, 0, CHISPAS);
    if (this.#cuantasLuces) { this.#comunes(this.#agente, d); gl.drawArrays(gl.POINTS, 0, this.#cuantasLuces); }
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);

    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, niveles[0].fb);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    for (let i = 1; i < niveles.length; i++) this.#pasada(this.#reducir, niveles[i - 1], niveles[i]);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); // el resplandor suma color; el alfa de cada nivel se conserva
    for (let i = niveles.length - 1; i > 1; i--) this.#pasada(this.#ampliar, niveles[i], niveles[i - 1]);
    gl.disable(gl.BLEND);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    this.#comunes(final, d);
    gl.uniform1f(final.u.destello, .10 * (1 + this.#nivel * 1.6) * (.9 + .1 * Math.sin(this.#tiempo * 1.7)));
    texturas.forEach((nombre, n) => {
      gl.uniform1i(final.u[nombre], n);
      gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, niveles[n].tex);
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
