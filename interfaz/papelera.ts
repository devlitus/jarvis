/**
 * Lo que el explorador ha mandado a la papelera de Windows: un registro para enseñarlo, devolverlo a su sitio o eliminarlo.
 *
 * La página solo envía identificadores; las rutas salen del registro. Antes de restaurar o de eliminar se comprueba que lo que
 * hay en la papelera sigue siendo lo anotado, y restaurar nunca sobrescribe. Al vaciar se elimina para siempre solo lo anotado
 * aquí: el resto de la papelera de Windows no se toca.
 */
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, parse } from "node:path";
import { Rechazo } from "./adjuntos.ts";
import { DATOS } from "./carpetas.ts";
import { existe, MAXIMO_ELEMENTOS, motivo, porElemento } from "./explorador.ts"; // se importan entre sí: solo se usan al llamarlos

export const REGISTRO = join(DATOS, "papelera.json");

/** «original» es donde estaba y «destino», donde ha quedado dentro de la papelera ($R…). */
export type Borrado = { id: string; nombre: string; original: string; destino: string; carpeta: boolean; tamano: number | null; fecha: number };

/* ---------- Registro ---------- */
let cola: Promise<unknown> = Promise.resolve();
/** Una operación detrás de otra: si no, dos a la vez se pisarían el registro. */
function enSerie<T>(hacer: () => Promise<T>) {
  const resultado = cola.then(hacer);
  cola = resultado.catch(() => {});
  return resultado;
}
const valida = (e: any): e is Borrado => ["id", "nombre", "original", "destino"].every(k => typeof e?.[k] === "string") && typeof e.fecha === "number";
/** Si no existe o no se entiende, vacío. Si no se puede leer, falla: así no se reescribe encima. */
export async function leer(registro: string): Promise<Borrado[]> {
  try {
    const datos: unknown = JSON.parse(await readFile(registro, "utf8"));
    return Array.isArray(datos) ? datos.filter(valida) : [];
  } catch (e) {
    if (e instanceof SyntaxError || (e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
async function escribir(registro: string, entradas: Borrado[]) {
  const temporal = `${registro}.${process.pid}.tmp`;
  await mkdir(dirname(registro), { recursive: true });
  await writeFile(temporal, JSON.stringify(entradas, null, 2));
  await rename(temporal, registro);
}
export const anotar = (registro: string, nuevas: Borrado[]) => enSerie(async () => escribir(registro, [...await leer(registro), ...nuevas]));

/* ---------- La papelera de Windows ---------- */
const DENTRO = /\\\$Recycle\.Bin\\S-[\d-]+\\\$R[A-Z0-9]{6}(\.[^\\/.]*)?$/i;
/** La pareja $I de un $R: la ficha en la que Windows guarda de dónde vino. */
export const fichaDe = (destino: string) => join(dirname(destino), `$I${basename(destino).slice(2)}`);
/** La ruta original que guarda una ficha $I: versión y tamaño (int64), fecha (FILETIME) y la ruta en UTF-16LE. */
export function leerFicha(datos: Buffer) {
  if (datos.length < 28) return undefined;
  const version = datos.readBigInt64LE(0);
  let fin: number, inicio: number;
  if (version === 2n) { // antes de la ruta, cuántos caracteres tiene, con el nulo
    inicio = 28;
    fin = inicio + datos.readInt32LE(24) * 2;
  } else if (version === 1n) { // 520 bytes fijos
    inicio = 24;
    fin = inicio + 520;
  } else return undefined;
  if (fin <= inicio || fin > datos.length) return undefined;
  return datos.toString("utf16le", inicio, fin).split("\0")[0] || undefined;
}
/** Solo si falta de verdad: que una unidad no responda no significa que se haya vaciado. */
async function desaparecido(destino: string) {
  try { await lstat(destino); return false; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" && await lstat(parse(destino).root).then(() => true, () => false); }
}

/* ---------- Listar, restaurar y vaciar ---------- */
/** De lo más reciente a lo más antiguo. Lo vaciado o restaurado desde Windows sale del registro. */
export function listar(registro: string) {
  return enSerie(async () => {
    const entradas = await leer(registro).catch(() => [] as Borrado[]);
    const faltan = await Promise.all(entradas.map(e => desaparecido(e.destino)));
    const quedan = entradas.filter((_, i) => !faltan[i]);
    if (quedan.length < entradas.length) await escribir(registro, quedan).catch(() => {});
    return {
      elementos: quedan.reverse().sort((a, b) => b.fecha - a.fecha)
        .map(({ id, nombre, carpeta, tamano, fecha, original }) => ({ id, nombre, carpeta, tamano, fecha, lugar: dirname(original) })),
    };
  });
}
/** Que lo que hay en la papelera es lo anotado. «accion» completa el motivo: «no lo restauro», «no lo elimino». */
async function identificar({ original, destino }: Borrado, accion: string) {
  if (!DENTRO.test(destino)) throw new Rechazo(`El registro no señala a la papelera de Windows: no lo ${accion}`);
  if (!await existe(destino)) throw new Rechazo("Ya no está en la papelera");
  const datos = await readFile(fichaDe(destino)).catch(e => { if (e.code === "ENOENT") throw new Rechazo(`Falta su ficha en la papelera: no lo ${accion}`); throw e; });
  // Windows puede reutilizar el nombre $R: la ficha dice si sigue siendo lo mismo.
  if (leerFicha(datos)?.toLowerCase() !== original.toLowerCase()) throw new Rechazo(`Lo que hay en la papelera con ese nombre es otra cosa: no lo ${accion}`);
}
/** Todo lo que tiene que cumplirse antes de mover nada. */
async function comprobar(entrada: Borrado) {
  await identificar(entrada, "restauro");
  const { nombre, original } = entrada, carpeta = dirname(original);
  const real = await realpath(carpeta).catch(e => { if (e.code === "ENOENT" || e.code === "ENOTDIR") throw new Rechazo("Su carpeta ya no existe"); throw e; });
  if (real.toLowerCase() !== carpeta.toLowerCase()) throw new Rechazo("Su carpeta lleva ahora a otro sitio: no lo restauro");
  if (!(await lstat(real)).isDirectory()) throw new Rechazo("Su carpeta ya no existe");
  // Justo antes de mover: «rename» sobrescribe archivos sin avisar.
  if (await existe(original)) throw new Rechazo(`Ya existe «${nombre}»: no lo sobrescribo`);
}
/** Los identificadores de una petición, sin repetir. */
function identificadores(ids: unknown, accion: string) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAXIMO_ELEMENTOS || !ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 64))
    throw new Rechazo(`No hay nada que ${accion}, o la petición no es válida`);
  return [...new Set<string>(ids)];
}
const borrarFicha = (ficha: string) => rm(ficha, { force: true });
/** «retirar» se sustituye en las pruebas, para simular una ficha que no se deja borrar. */
export async function restaurar(registro: string, ids: unknown, retirar = borrarFicha) {
  const pedidos = identificadores(ids, "restaurar");
  return enSerie(async () => {
    const entradas = await leer(registro);
    const halladas = pedidos.flatMap(id => entradas.filter(e => e.id === id));
    const restauradas = new Set<string>();
    const resultado = await porElemento(halladas, async entrada => {
      await comprobar(entrada);
      await rename(entrada.destino, entrada.original).catch(e => { if (e.code === "EXDEV") throw new Rechazo("Su sitio está ahora en otra unidad: no lo restauro"); throw e; });
      restauradas.add(entrada.id);
      try { await retirar(fichaDe(entrada.destino)); }
      catch (e) { return `restaurado, pero su ficha sigue en la papelera (${motivo(e)})`; }
    });
    if (halladas.length < pedidos.length) resultado.errores.push("Ya no está en la lista de lo borrado");
    // Si no se puede escribir, el siguiente listado lo quitará: ya no está en la papelera.
    if (restauradas.size) await escribir(registro, entradas.filter(e => !restauradas.has(e.id))).catch(() => {});
    return resultado;
  });
}
/**
 * Elimina para siempre: primero el contenido ($R) y solo después su ficha. «rm» no sigue los enlaces ni las uniones: los quita.
 * Lo que ya no está en la papelera sale del registro sin contarse. «retirar» y «eliminar» se sustituyen en las pruebas.
 */
export async function vaciar(registro: string, ids: unknown, retirar = borrarFicha, eliminar = (destino: string) => rm(destino, { recursive: true, force: true })) {
  const pedidos = identificadores(ids, "eliminar");
  return enSerie(async () => {
    const entradas = await leer(registro);
    const halladas = pedidos.flatMap(id => entradas.filter(e => e.id === id));
    const fuera = new Set<Borrado>();
    let idos = 0;
    const resultado = await porElemento(halladas, async entrada => {
      if (await desaparecido(entrada.destino)) { idos++; fuera.add(entrada); return; }
      await identificar(entrada, "elimino");
      await eliminar(entrada.destino).catch(e => { throw entrada.carpeta ? new Rechazo(`${motivo(e)}: puede haberse eliminado en parte`) : e; });
      fuera.add(entrada);
      try { await retirar(fichaDe(entrada.destino)); }
      catch (e) { return `eliminado, pero su ficha sigue en la papelera (${motivo(e)})`; }
    });
    if (fuera.size) await escribir(registro, entradas.filter(e => !fuera.has(e))).catch(() => {});
    return { ...resultado, hechos: resultado.hechos - idos };
  });
}
