/**
 * Archivos que entran y salen del sandbox (sandbox.ts), en formato tar y por flujo: nunca se monta una carpeta de Windows.
 *
 * Lo que entra se lee de Windows sin lo que suele llevar credenciales. Lo que sale lo ha escrito un programa que puede ser
 * hostil: de ahí solo se aceptan archivos corrientes, con nombres válidos en Windows y dentro de unos topes.
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

const MB = 1024 ** 2;
export const TOPES_ENTRADA = { archivos: 10_000, bytes: 200 * MB };
export const TOPES_SALIDA = { archivos: 2000, bytes: 200 * MB, porArchivo: 50 * MB, entradas: 20_000, flujo: 1024 * MB };
export class Aviso extends Error {}

/* ---------- Lo que entra ---------- */
const PRIVADAS = /^\.(git|ssh|gnupg|aws|azure|gcloud|kube|docker|claude|jarvis)$/i;
const CARPETAS_FUERA = new RegExp(`${PRIVADAS.source}|^(node_modules|\\.?venv|__pycache__)$`, "i"); // las últimas no sirven en Linux
const SECRETOS = new RegExp(["^\\.env", "^\\.git$", "^\\.(npmrc|yarnrc(\\.yml)?|pypirc|netrc|pgpass|htpasswd|dockercfg|git-credentials)$", "^_netrc$", "^id_(rsa|dsa|ecdsa|ed25519)",
  "^(client_)?(credentials?|secrets?|service[-_]?account)([-_.].*)?\\.(json|ya?ml|toml|ini|txt)$", "^credentials$", "\\.(pem|key|p12|pfx|ppk|kdbx?|jks|keystore|tfstate|tfvars)(\\.backup)?$"].join("|"), "i");
/** Algún tramo de la ruta es de los que no entran nunca. La copia de un agente, en .claude\worktrees, sí puede entrar. */
export const esSecreta = (ruta: string) => ruta.replace(/\\\.claude\\worktrees(?=\\[^\\])/i, "").split("\\").some(t => SECRETOS.test(t) || PRIVADAS.test(t));

export type Reunidos = { archivos: { nombre: string; ruta: string }[]; excluidos: string[] };
/**
 * Qué se copia: el contenido de la carpeta, si es lo único que se pide, o cada cosa con su nombre. Los enlaces no se siguen,
 * ni siquiera los de dentro. «vetada» dice qué rutas no se pueden leer.
 */
export function reunir(rutas: string[], vetada: (ruta: string) => boolean): Reunidos {
  const archivos: Reunidos["archivos"] = [], excluidos: string[] = [];
  let bytes = 0;
  const repetida = rutas.map(r => basename(resolve(r))).find((n, i, todas) => todas.indexOf(n) !== i);
  if (repetida) throw new Aviso(`Hay dos entradas que se llaman «${repetida}».`);
  const anadir = (ruta: string, nombre: string) => {
    const datos = lstatSync(ruta), ultimo = basename(ruta);
    const motivo = datos.isSymbolicLink() ? "es un enlace"
      : (datos.isDirectory() || rutas.includes(ruta)) && vetada(ruta) ? "está en una zona excluida"
      : datos.isDirectory() ? CARPETAS_FUERA.test(ultimo) && nombre && "no se copia"
      : !datos.isFile() ? "no es un archivo" : SECRETOS.test(ultimo) && "puede contener credenciales";
    if (motivo) return void excluidos.push(`${nombre || ultimo} (${motivo})`);
    if (datos.isDirectory()) {
      for (const hijo of readdirSync(ruta)) anadir(join(ruta, hijo), nombre ? `${nombre}/${hijo}` : hijo);
      return;
    }
    archivos.push({ nombre, ruta });
    if (archivos.length > TOPES_ENTRADA.archivos) throw new Aviso(`Son más de ${TOPES_ENTRADA.archivos} archivos: indique una carpeta más concreta.`);
    if ((bytes += datos.size) > TOPES_ENTRADA.bytes) throw new Aviso(`Ocupan más de ${TOPES_ENTRADA.bytes / MB} MB: indique una carpeta más concreta.`);
  };
  const unica = rutas.length === 1 && lstatSync(rutas[0]).isDirectory();
  for (const r of rutas) anadir(resolve(r), unica ? "" : basename(resolve(r)));
  return { archivos, excluidos };
}

const BLOQUE = 512;
const relleno = (n: number) => (BLOQUE - n % BLOQUE) % BLOQUE;
function cabecera(nombre: string, tamano: number, tipo: string) {
  const b = Buffer.alloc(BLOQUE), octal = (n: number, en: number, largo: number) => b.write(n.toString(8).padStart(largo - 1, "0"), en);
  b.write(nombre, 0);
  octal(0o755, 100, 8); // Windows no dice cuáles son ejecutables
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(tamano, 124, 12);
  octal(Math.floor(Date.now() / 1000), 136, 12);
  b.write(" ".repeat(8) + tipo, 148);
  b.write("ustar\x0000", 257);
  octal(b.reduce((n, x) => n + x, 0), 148, 7);
  b[154] = 0;
  return b;
}
function* entrada(nombre: string, datos: Buffer) {
  // El nombre va aparte, en un registro pax, que admite cualquier longitud y las tildes.
  const campo = ` path=${nombre}\n`, base = Buffer.byteLength(campo);
  let largo = base + 1;
  while (largo !== base + String(largo).length) largo = base + String(largo).length;
  const pax = Buffer.from(`${largo}${campo}`);
  yield cabecera("pax", pax.length, "x");
  yield Buffer.concat([pax, Buffer.alloc(relleno(pax.length))]);
  yield cabecera("archivo", datos.length, "0");
  yield datos;
  yield Buffer.alloc(relleno(datos.length));
}
export const huella = (datos: Buffer) => createHash("sha256").update(datos).digest("hex");
/** Anota en «enviados» la huella de cada archivo, para reconocer después los que no han cambiado. */
export async function* empaquetar(archivos: ({ nombre: string } & ({ ruta: string } | { datos: Buffer }))[], enviados?: Map<string, string>) {
  for (const a of archivos) {
    const datos = "datos" in a ? a.datos : await readFile(a.ruta);
    enviados?.set(a.nombre, huella(datos));
    yield* entrada(a.nombre, datos);
  }
  yield Buffer.alloc(BLOQUE * 2);
}

/* ---------- Lo que sale ---------- */
const RESERVADO = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i;
// El Explorador carga cosas de estos con solo mostrar la carpeta, y Claude Code y Git toman órdenes de los demás.
const PELIGROSO = /^(desktop\.ini|autorun\.inf|\.git|\.claude|\.mcp\.json|claude(\.local)?\.md|agents\.md)$|\.(lnk|url|scf|library-ms|search-ms|searchconnector-ms|theme|pif)$/i;
/** Por qué no se acepta un nombre; nada si vale. */
export function nombreRechazado(nombre: string) {
  if (nombre.startsWith("/")) return "ruta absoluta";
  const tramos = nombre.split("/");
  if (tramos.includes("..")) return "sale de su carpeta";
  if (nombre.length > 200) return "nombre demasiado largo";
  if (tramos.some(t => !t || t === "." || /[<>:"|?*\\\uFFFD]|\p{C}/u.test(t) || /[. ]$/.test(t) || RESERVADO.test(t))) return "nombre no válido en Windows";
  if (tramos.some(t => PELIGROSO.test(t))) return "Windows, Git o Claude podrían ejecutarlo u obedecerlo";
}

/** Lee un flujo por trozos del tamaño que se pida, sin pasar del tope. */
class Lector {
  #trozos: Buffer[] = [];
  #hay = 0;
  #total = 0;
  readonly #origen: AsyncIterator<Buffer>;
  readonly #tope: number;
  constructor(flujo: AsyncIterable<Buffer>, tope: number) { this.#origen = flujo[Symbol.asyncIterator](); this.#tope = tope; }
  async #traer() {
    const { value, done } = await this.#origen.next();
    if (done) throw new Aviso("El resultado ha llegado incompleto.");
    if ((this.#total += value.length) > this.#tope) throw new Aviso("El resultado ocupa demasiado.");
    this.#trozos.push(value);
    this.#hay += value.length;
  }
  async leer(n: number) {
    while (this.#hay < n) await this.#traer();
    const todo = this.#trozos.length === 1 ? this.#trozos[0] : Buffer.concat(this.#trozos);
    this.#trozos = [todo.subarray(n)];
    this.#hay -= n;
    return todo.subarray(0, n);
  }
  async saltar(n: number) {
    while (n > this.#hay) {
      n -= this.#hay;
      this.#trozos = [];
      this.#hay = 0;
      await this.#traer();
    }
    await this.leer(n);
  }
}
const texto = (b: Buffer) => { const fin = b.indexOf(0); return b.subarray(0, fin < 0 ? b.length : fin).toString("utf8"); };
function numero(b: Buffer) {
  const t = texto(b).trim();
  if (!/^[0-7]+$/.test(t)) throw new Aviso("El resultado no es un tar válido."); // también los tamaños en binario, de más de 8 GB
  return parseInt(t, 8);
}
function pax(datos: Buffer) {
  const campos: Record<string, string> = {};
  for (let i = 0; i < datos.length;) {
    const espacio = datos.indexOf(32, i), largo = Number(datos.subarray(i, espacio).toString("latin1"));
    if (espacio < 0 || !Number.isInteger(largo) || largo < 5 || i + largo > datos.length) throw new Aviso("El resultado no es un tar válido.");
    const [, clave, valor] = /^([^=]*)=([\s\S]*)\n$/.exec(datos.subarray(espacio + 1, i + largo).toString("utf8")) ?? [];
    if (clave) campos[clave] = valor;
    i += largo;
  }
  return campos;
}

const CLASES: Record<string, string> = { 1: "es un enlace", 2: "es un enlace", 3: "es un dispositivo", 4: "es un dispositivo", 6: "es una tubería" };
export type Extraidos = { guardados: string[]; rechazados: string[]; iguales: number; error?: string };
/** Guarda en «destino», que no debe existir, los archivos nuevos o distintos de los enviados. Si algo falla, queda lo ya guardado. */
export async function extraer(flujo: AsyncIterable<Buffer>, destino: string, enviados = new Map<string, string>(), topes = TOPES_SALIDA): Promise<Extraidos> {
  const r: Extraidos = { guardados: [], rechazados: [], iguales: 0 }, lector = new Lector(flujo, topes.flujo);
  let bytes = 0, largo: string | undefined;
  const rechazar = (nombre: string, motivo: string) => { r.rechazados.push(`${nombre} (${motivo})`); };
  try {
    for (let entradas = 0; ; entradas++) {
      const c = await lector.leer(BLOQUE);
      if (c.every(x => x === 0)) return r;
      if (entradas > topes.entradas) throw new Aviso("El resultado tiene demasiadas entradas.");
      const suma = c.reduce((n, x, i) => n + (i >= 148 && i < 156 ? 32 : x), 0);
      if (suma !== numero(c.subarray(148, 156))) throw new Aviso("El resultado no es un tar válido.");
      const tamano = numero(c.subarray(124, 136)), tipo = String.fromCharCode(c[156] || 48), resto = relleno(tamano);
      if (tipo === "x" || tipo === "L" || tipo === "g" || tipo === "K") {
        if (tamano > 64 * 1024) throw new Aviso("El resultado no es un tar válido.");
        const datos = await lector.leer(tamano);
        if (tipo === "L") largo = texto(datos);
        if (tipo === "x") {
          const campos = pax(datos);
          if ("size" in campos) throw new Aviso("El resultado no es un tar válido.");
          largo = campos.path ?? largo;
        }
        await lector.saltar(resto);
        continue;
      }
      const prefijo = texto(c.subarray(345, 500));
      const completo = largo ?? (prefijo && c.toString("latin1", 257, 263) === "ustar\0" ? `${prefijo}/` : "") + texto(c.subarray(0, 100));
      largo = undefined;
      const nombre = completo.replace(/^(\.\/)+/, ""), corriente = tipo === "0" || tipo === "7";
      if (!corriente || tamano > topes.porArchivo) {
        // Las carpetas se crean al guardar algo en ellas.
        if (tipo !== "5") rechazar(completo, corriente ? "ocupa demasiado" : CLASES[tipo] ?? "no es un archivo corriente");
        await lector.saltar(tamano + resto);
        continue;
      }
      const datos = await lector.leer(tamano);
      await lector.saltar(resto);
      if (enviados.get(nombre) === huella(datos)) { r.iguales++; continue; }
      const motivo = nombreRechazado(nombre);
      if (motivo) { rechazar(completo, motivo); continue; }
      if (r.guardados.length >= topes.archivos) throw new Aviso(`El resultado tiene más de ${topes.archivos} archivos.`);
      if ((bytes += tamano) > topes.bytes) throw new Aviso(`El resultado ocupa más de ${topes.bytes / MB} MB.`);
      const ruta = join(destino, ...nombre.split("/"));
      try {
        mkdirSync(dirname(ruta), { recursive: true });
        writeFileSync(ruta, datos, { flag: "wx" }); // en Windows, «a» y «A» son el mismo archivo
      } catch { rechazar(nombre, "choca con otro o no se ha podido guardar"); continue; }
      r.guardados.push(nombre);
      // Para Windows, descargado de internet: avisa antes de abrirlo.
      try { writeFileSync(`${ruta}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n"); } catch { /* el disco no lo admite */ }
    }
  } catch (e) {
    if (!(e instanceof Aviso)) throw e;
    r.error = e.message;
    return r;
  }
}
