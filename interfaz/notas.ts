/**
 * Las notas del usuario: archivos de texto en una carpeta de sus datos, común a todos los proyectos, que se editan en el
 * editor de la interfaz (editor.ts). No son la memoria de Jarvis. Aquí nada se sobrescribe ni se borra.
 */
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Rechazo } from "./adjuntos.ts";
import { NOTAS } from "./carpetas.ts";
import { descifrar } from "./editor.ts";

const MAXIMO_LISTA = 50, MAXIMO_NOMBRE = 100;
const AUTOMATICO = /^Nota \d{4}-\d\d-\d\d \d\d\.\d\d( \(\d+\))?\.txt$/;
// Windows los reserva como dispositivos, con cualquier extensión.
const RESERVADO = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³]) *(\.|$)/i;

/** AAAA-MM-DD HH:MM, en hora local. */
function momento(f: Date) {
  const dos = (n: number) => String(n).padStart(2, "0");
  return `${f.getFullYear()}-${dos(f.getMonth() + 1)}-${dos(f.getDate())} ${dos(f.getHours())}:${dos(f.getMinutes())}`;
}

/** El nombre sin extensión y la extensión, válidos en Windows y sin carpetas. Sin nada aprovechable, el automático. */
export function sanear(pedido = "") {
  const limpio = (t: string) => t.replace(/^[. ]+|[. ]+$/g, "");
  const valido = pedido.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, " ").replace(/ +/g, " ").replace(/[. ]+$/, "");
  const propia = /\.(txt|md)$/i.exec(valido)?.[0], extension = propia ?? ".txt";
  let base = limpio(valido.slice(0, valido.length - (propia?.length ?? 0)));
  base = limpio(Array.from(base).slice(0, MAXIMO_NOMBRE).join("")); // por caracteres: no parte ninguno
  if (RESERVADO.test(base)) base = `Nota ${base}`;
  return { base: base || `Nota ${momento(new Date()).replace(":", ".")}`, extension };
}

/** Solo archivos normales .txt y .md, las más recientes primero. */
async function todas() {
  const entradas = await readdir(NOTAS.carpeta, { withFileTypes: true }).catch(e => { if (e.code === "ENOENT") return []; throw e; });
  const notas = await Promise.all(entradas.filter(e => e.isFile() && /\.(txt|md)$/i.test(e.name)).map(async ({ name }) => {
    const ruta = join(NOTAS.carpeta, name), info = await stat(ruta).catch(() => undefined);
    return info && { nombre: name, ruta, cambiada: info.mtime, tamano: info.size };
  }));
  return notas.filter(n => n !== undefined).sort((a, b) => b.cambiada.getTime() - a.cambiada.getTime());
}

export async function listar() {
  return (await todas()).slice(0, MAXIMO_LISTA).map(({ nombre, ruta, cambiada }) => ({ nombre, ruta, fecha: momento(cambiada) }));
}

/** Crea una nota y devuelve su ruta. Sin nombre ni texto, reutiliza una vacía que ya hubiera, para no acumularlas. */
export async function crear(nombre?: string, texto?: string) {
  if (!nombre && !texto) {
    const vacia = (await todas()).find(n => !n.tamano && AUTOMATICO.test(n.nombre));
    if (vacia) return vacia.ruta;
  }
  const datos = Buffer.from((texto ?? "").replace(/\r\n?|\n/g, "\r\n"));
  if (!descifrar(datos)) throw new Rechazo("Ese texto no cabe en una nota: pasa de 2 MB o tiene caracteres nulos.");
  await mkdir(NOTAS.carpeta, { recursive: true });
  const { base, extension } = sanear(nombre);
  for (let n = 1; ; n++) {
    const ruta = join(NOTAS.carpeta, `${base}${n > 1 ? ` (${n})` : ""}${extension}`);
    try {
      await writeFile(ruta, datos, { flag: "wx" });
      return ruta;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || n >= 1000) throw e;
    }
  }
}
