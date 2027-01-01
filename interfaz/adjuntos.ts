/**
 * Ficheros que el usuario adjunta a un mensaje.
 *
 * La página solo conoce su contenido, no su ruta: se guarda una copia temporal y Claude la abre con Read.
 * Se aceptan los mismos tipos que Read, y el tipo se decide por el contenido, no por la extensión.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";

export const MAXIMO_BYTES = 20 * 1024 * 1024;
export const MAXIMO_POR_MENSAJE = 5;

type Clase = "imagen" | "pdf" | "notebook" | "texto";
type Adjunto = { id: string; nombre: string; clase: Clase; ruta: string };
export class Rechazo extends Error {}

/** Devuelve el tipo, la extensión y lo que hay que guardar, o `undefined` si Read no podría abrirlo. */
function reconocer(nombre: string, datos: Buffer): { clase: Clase; extension: string; contenido: Buffer | string } | undefined {
  const firma = datos.toString("latin1", 0, 12);
  const imagen = firma.startsWith("\x89PNG\r\n\x1a\n") ? ".png" : firma.startsWith("\xff\xd8\xff") ? ".jpg"
    : /^GIF8[79]a/.test(firma) ? ".gif" : /^RIFF[^]{4}WEBP/.test(firma) ? ".webp" : "";
  if (imagen) return { clase: "imagen", extension: imagen, contenido: datos };
  if (firma.startsWith("%PDF-")) return { clase: "pdf", extension: ".pdf", contenido: datos };

  let texto: string;
  try { texto = new TextDecoder(firma.startsWith("\xff\xfe") ? "utf-16le" : "utf-8", { fatal: true }).decode(datos); }
  catch { texto = new TextDecoder("windows-1252").decode(datos); } // textos antiguos de Windows
  if (/[\x00-\x08\x0e-\x1a\x1c-\x1f]/.test(texto)) return undefined; // caracteres que solo hay en un binario
  const extension = extname(nombre).toLowerCase();
  if (extension === ".ipynb") return { clase: "notebook", extension, contenido: texto };
  // Read decide por la extensión: una que no sea de texto le haría fallar.
  const fiable = /^\.[a-z0-9]{1,10}$/.test(extension) && !/^\.(png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|zip|exe|dll|bin)$/.test(extension);
  return { clase: "texto", extension: fiable ? extension : ".txt", contenido: texto };
}

export class Adjuntos {
  readonly carpeta: string;
  #pendientes = new Map<string, Adjunto>(); // guardados, pero todavía sin enviar

  constructor(carpeta: string) { this.carpeta = carpeta; }

  /** Borra las copias de la ejecución anterior. */
  vaciar() {
    rmSync(this.carpeta, { recursive: true, force: true });
    mkdirSync(this.carpeta, { recursive: true });
  }
  guardar(nombreOriginal: string, datos: Buffer) {
    // El nombre acaba en el mensaje a Claude: una sola línea y sin comillas.
    const nombre = nombreOriginal.replace(/[\x00-\x1f\x7f"«»]/g, " ").trim().slice(0, 200) || "sin nombre";
    if (!datos.length) throw new Rechazo("El archivo está vacío");
    const tipo = reconocer(nombre, datos);
    if (!tipo) throw new Rechazo("No puedo leer este tipo de archivo");
    const id = randomUUID();
    const ruta = join(this.carpeta, id + tipo.extension);
    writeFileSync(ruta, tipo.contenido);
    this.#pendientes.set(id, { id, nombre, clase: tipo.clase, ruta });
    return { id, nombre, clase: tipo.clase };
  }
  quitar(id: string) {
    const adjunto = this.#pendientes.get(id);
    if (!adjunto) return false;
    this.#pendientes.delete(id);
    rmSync(adjunto.ruta, { force: true });
    return true;
  }
  /** Nombres de los adjuntos pendientes, para la memoria: de ellos no se guarda copia. */
  nombres(ids: string[]) {
    return [...new Set(ids)].flatMap(id => this.#pendientes.get(id)?.nombre ?? []);
  }
  /** Añade al mensaje las rutas de sus adjuntos. Las copias se conservan: el usuario puede seguir preguntando por ellas. */
  acompanar(texto: string, ids: string[]) {
    if (!ids.length) return texto;
    if (ids.length > MAXIMO_POR_MENSAJE) throw new Rechazo(`Caben ${MAXIMO_POR_MENSAJE} archivos por mensaje`);
    const lista = [...new Set(ids)].map(id => this.#pendientes.get(id));
    if (lista.some(a => !a)) throw new Rechazo("Algún archivo adjunto ya no está disponible");
    for (const a of lista) this.#pendientes.delete(a!.id);
    return [
      texto || "El usuario ha adjuntado esto sin decir nada más. Dígale en una frase qué es y pregunte qué quiere hacer.",
      "",
      "Archivos adjuntos a este mensaje:",
      ...lista.map(a => `- «${a!.nombre}»: ${a!.ruta}`),
    ].join("\n");
  }
}
