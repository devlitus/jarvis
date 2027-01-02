/**
 * El documento abierto en el editor de la interfaz ampliada: qué se admite, cómo se lee y cuándo se escribe.
 *
 * La página (web/editor.ts) recibe el texto con finales «\n» y nunca envía ni recibe rutas. Al guardar se devuelven el BOM y
 * los finales de línea del archivo, y solo se escribe un archivo que ya exista, que siga dentro de la carpeta de trabajo (o
 * sea una nota) y cuyo contenido sea el que la página tenía, o el que el usuario ha aceptado sobrescribir.
 */
import { createHash } from "node:crypto";
import { open, realpath, stat } from "node:fs/promises";
import { basename } from "node:path";
import { Rechazo } from "./adjuntos.ts";
import { NOTAS } from "./carpetas.ts";

export const MAXIMO = 2 * 1024 * 1024;
export const MAXIMO_PETICION = 6 * MAXIMO + 10_000; // en JSON, un carácter puede ocupar seis bytes
// Texto y código, por extensión, y algunos nombres sin ella. Sin .env ni claves.
const TEXTO = /\.(txt|md|log|csv|json|jsonc|ts|tsx|js|jsx|mjs|cjs|css|html|htm|xml|svg|yaml|yml|toml|ini|py|rs|sql|sh|ps1|bat|cmd)$|(^|[\\/])(\.gitignore|\.gitattributes|\.dockerignore|\.editorconfig|LICENSE|README|CHANGELOG|Makefile|Dockerfile)$/i;
export const esDeEditor = (ruta: string) => TEXTO.test(ruta);

const FINES = { CRLF: "\r\n", LF: "\n", CR: "\r" } as const;
type Formato = { texto: string; bom: boolean; fin: keyof typeof FINES; mezclados: boolean };
const huella = (datos: Buffer) => createHash("sha256").update(datos).digest("hex");

/** El texto y su forma, o nada si no es UTF-8 válido o contiene bytes nulos. */
export function descifrar(datos: Buffer): Formato | undefined {
  if (datos.length > MAXIMO || datos.includes(0)) return;
  const bom = datos.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));
  let texto: string;
  try { texto = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(datos.subarray(bom ? 3 : 0)); } catch { return; }
  const veces = { CRLF: 0, LF: 0, CR: 0 };
  for (const [f] of texto.matchAll(/\r\n?|\n/g)) veces[f === "\r\n" ? "CRLF" : f === "\n" ? "LF" : "CR"]++;
  const usados = (Object.keys(veces) as Formato["fin"][]).filter(f => veces[f]).sort((a, b) => veces[b] - veces[a]);
  return { texto: texto.replace(/\r\n?/g, "\n"), bom, fin: usados[0] ?? "CRLF", mezclados: usados.length > 1 };
}

/** Los bytes de un archivo normal que quepa; si no, nada. */
async function leerBytes(ruta: string) {
  const archivo = await open(ruta, "r");
  try {
    const info = await archivo.stat();
    return info.isFile() && info.size <= MAXIMO ? await archivo.readFile() : undefined;
  } finally { await archivo.close(); }
}
const marca = (ruta: string) => stat(ruta).then(s => `${s.size}:${s.mtimeMs}`, () => "");
/** Con las funciones del explorador. Se cargan al usarlas: él depende de escritorio.ts, y este, de aquí. */
async function estaDentro(real: string, carpeta: string) {
  const { dentro } = await import("./explorador.ts");
  return Boolean(carpeta) && dentro(real, await realpath(carpeta).catch(() => carpeta));
}
/** Dónde se puede escribir: la carpeta de trabajo y, solo para .txt y .md, la de las notas. */
const admitido = async (real: string, carpeta: string) => await estaDentro(real, carpeta) || /\.(txt|md)$/i.test(real) && await estaDentro(real, NOTAS.carpeta);

export type Cambio = { que: "disco"; version: string } | { que: "ausente" | "ilegible" };

export class Documento {
  ruta: string; // la real, resueltos los enlaces
  nombre: string;
  soloLectura: boolean;
  /** La página que ha dicho tener cambios sin guardar. */
  sucio?: string;
  #versiones = new Map<string, Formato>(); // lo leído y escrito, por su huella
  #actual = ""; // la última huella que se ha entregado o escrito
  #aceptada = ""; // una versión del disco que el usuario ha dicho que se puede sobrescribir
  #visto = "";

  private constructor(ruta: string, nombre: string, soloLectura: boolean) {
    this.ruta = ruta;
    this.nombre = nombre;
    this.soloLectura = soloLectura;
  }
  /** Nada si ese archivo no se puede editar: tipo, tamaño o codificación. */
  static async abrir(pedida: string, carpeta: string) {
    const ruta = await realpath(pedida);
    if (!esDeEditor(pedida) || !esDeEditor(ruta)) return;
    const documento = new Documento(ruta, basename(pedida), !await admitido(ruta, carpeta));
    documento.#visto = await marca(ruta);
    return await documento.leer() && documento;
  }
  #recordar(datos: Buffer, formato: Formato) {
    const version = huella(datos);
    this.#versiones.set(version, formato);
    for (const vieja of [...this.#versiones.keys()].slice(0, -4)) this.#versiones.delete(vieja); // cada una puede ocupar 2 MB
    return this.#actual = version;
  }
  /** Lo que hay ahora en el disco, para la página. Nada si ya no se puede leer como texto o lleva a otro sitio. */
  async leer() {
    const datos = await realpath(this.ruta).then(real => real === this.ruta ? leerBytes(real) : undefined).catch(() => undefined);
    const formato = datos && descifrar(datos);
    if (!datos || !formato) return;
    const version = this.#recordar(datos, formato);
    const { texto, fin, mezclados } = formato;
    return { nombre: this.nombre, texto, version, fin, mezclados, soloLectura: this.soloLectura };
  }
  /** «base» es la versión sobre la que se ha escrito. Con conflicto no se toca el archivo. */
  async guardar(texto: unknown, base: unknown, carpeta: string): Promise<{ version: string; conflicto?: true }> {
    if (this.soloLectura) throw new Rechazo("Está fuera de la carpeta de trabajo y no es una nota: es de solo lectura.");
    const formato = typeof base === "string" ? this.#versiones.get(base) : undefined;
    if (typeof texto !== "string" || !formato) throw new Rechazo("Petición no válida");
    const ausente = "El archivo ya no existe: no lo creo. Conservo su texto.";
    const real = await realpath(this.ruta).catch(() => { throw new Rechazo(ausente); });
    if (real !== this.ruta || !await admitido(real, carpeta)) throw new Rechazo("El archivo lleva ahora fuera de la carpeta de trabajo: no lo escribo.");
    try {
      const archivo = await open(real, "r+"); // nunca crea
      try {
        const antes = await archivo.readFile(), version = huella(antes);
        if (version !== base && version !== this.#aceptada) return { conflicto: true, version };
        if (version === base && texto === formato.texto) return { version }; // sin cambios, los mismos bytes
        const datos = Buffer.from((formato.bom ? "\uFEFF" : "") + texto.replace(/\r\n?|\n/g, FINES[formato.fin]));
        if (datos.length > MAXIMO) throw new Rechazo("Pasa de 2 MB: no lo guardo.");
        // Primero se escribe y después se recorta: el archivo no queda vacío ni un momento.
        for (let hecho = 0; hecho < datos.length;) hecho += (await archivo.write(datos, hecho, datos.length - hecho, hecho)).bytesWritten;
        await archivo.truncate(datos.length);
        this.#aceptada = "";
        return { version: this.#recordar(datos, { texto, bom: formato.bom, fin: formato.fin, mezclados: false }) };
      } finally {
        await archivo.close();
        this.#visto = await marca(real);
      }
    } catch (e) {
      if (e instanceof Rechazo) throw e;
      const { motivo } = await import("./explorador.ts");
      throw new Rechazo(`No se ha guardado: ${motivo(e)}.`);
    }
  }
  /** «Conservar lo mío»: permite sobrescribir esa versión, no otras posteriores. */
  conservar(version: unknown) {
    this.#aceptada = String(version);
  }
  /** Lo que ha pasado en el disco desde la última vez: solo mira fecha y tamaño, y lee si han cambiado. */
  async vigilar(): Promise<Cambio | undefined> {
    const ahora = await marca(this.ruta);
    if (ahora === this.#visto) return;
    this.#visto = ahora;
    if (!ahora) return { que: "ausente" };
    const datos = await leerBytes(this.ruta).catch(() => undefined);
    if (!datos || !descifrar(datos)) return { que: "ilegible" };
    const version = huella(datos);
    if (version !== this.#actual) return { que: "disco", version };
  }
}
