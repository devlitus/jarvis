/**
 * Proyectos: a qué carpeta se refiere el usuario cuando pide cambiar de palabra, y qué conversación tuvo en cada una.
 * No guarda estado: todo se lee del disco cada vez.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from "node:path";
import { DATOS, esAmplia } from "./carpetas.ts";
import { rutaReal } from "./cuentas.ts";

const MAXIMO_LISTA = 8;
const LOCAL = /^[a-z]:[\\/]/i; // ni rutas de red ni \\?\
const dentro = (ruta: string, de: string) => { const r = relative(de, ruta); return !r.startsWith("..") && !isAbsolute(r); };
const esCarpeta = (ruta: string) => { try { return statSync(ruta).isDirectory(); } catch { return false; } };

/** Por qué no se puede trabajar en esa ruta, o nada. No toca el disco salvo para resolver la de los datos. */
function reparo(ruta: string) {
  if (!LOCAL.test(ruta)) return "Solo cambio a carpetas de los discos de este equipo.";
  if (ruta.slice(2).includes(":")) return "Esa ruta no es válida.";
  const r = resolve(ruta);
  if (r.split(/[\\/]/).slice(1).some(t => /^[.$]/.test(t))) return "No cambio a carpetas ocultas, de configuración o del sistema.";
  if (esAmplia(r)) return "Esa carpeta abarca demasiado: un disco, la del usuario o las del sistema.";
  if ([resolve(DATOS), rutaReal(DATOS)].some(d => dentro(r, d) || dentro(d, r))) return "Esa carpeta guarda o contiene los datos de Jarvis.";
  return "";
}
/** La ruta verdadera de una carpeta en la que se puede trabajar. Las reglas valen para la pedida y para la real. */
function validar(ruta: string) {
  let motivo = reparo(ruta);
  if (motivo) throw new Error(motivo);
  if (!esCarpeta(ruta)) throw new Error("No encuentro esa carpeta.");
  const real = rutaReal(resolve(ruta));
  motivo = reparo(real);
  if (motivo) throw new Error(motivo);
  return real;
}

/* ---------- Nombres ---------- */
/** «Mis proyectos», «miProyecto» y «mi-proyecto» dan las mismas palabras, sin tildes, mayúsculas ni la «s» final, que al dictar baila. */
const palabras = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "")
  .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2").replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
  .toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(p => p.replace(/(?<=.)s$/, ""));
/** Las que se llaman así y las que empiezan igual o contienen todas las palabras. */
function coincidentes(pedido: string, carpetas: string[]) {
  const buscadas = palabras(pedido), junto = buscadas.join("");
  if (!junto) return { iguales: [], parecidas: [] };
  const con = carpetas.map(ruta => ({ ruta, suyas: palabras(basename(ruta)) }));
  return {
    iguales: con.filter(c => c.suyas.join("") === junto).map(c => c.ruta),
    parecidas: con.filter(c => c.suyas.join("").startsWith(junto) || buscadas.every(b => c.suyas.some(s => s.startsWith(b)))).map(c => c.ruta),
  };
}
function subcarpetas(de: string) {
  try { return readdirSync(de, { withFileTypes: true }).filter(e => e.isDirectory() || e.isSymbolicLink()).map(e => join(de, e.name)).filter(esCarpeta); }
  catch { return []; } // sin permiso, o el disco no está
}
/** Las válidas, por su ruta real y sin repetir; si ninguna lo es, dice por qué. */
function validas(rutas: string[]) {
  const reales = new Map<string, string>();
  let motivo: unknown;
  for (const r of rutas) {
    try { const real = validar(r); reales.set(real.toLowerCase(), real); }
    catch (e) { motivo = e; }
  }
  if (rutas.length && !reales.size) throw motivo;
  return [...reales.values()];
}

/** La carpeta que se pide, por su ruta real, y si está entre las recientes. No crea nada. */
export function resolverProyecto(pedido: string, recientes: string[]) {
  const p = pedido.trim();
  let halladas: string[];
  if (isAbsolute(p)) halladas = [validar(p)];
  else {
    const locales = recientes.filter(r => LOCAL.test(r));
    const conocidas = coincidentes(p, locales.filter(esCarpeta));
    let candidatas = conocidas.iguales;
    if (!candidatas.length) {
      // Junto a las recientes y en la raíz de sus discos. Un nombre exacto gana a una reciente que solo se parezca.
      const madres = new Set(locales.flatMap(r => [dirname(resolve(r)), parse(resolve(r)).root]));
      const demas = coincidentes(p, [...new Set([...madres].flatMap(subcarpetas))]);
      candidatas = [demas.iguales, conocidas.parecidas, demas.parecidas].find(l => l.length) ?? [];
    }
    halladas = validas(candidatas);
  }
  if (!halladas.length) throw new Error(`No encuentro ningún proyecto llamado «${p}». Pregunte al usuario en qué carpeta está.`);
  if (halladas.length > 1)
    throw new Error(`Hay varias: ${halladas.slice(0, MAXIMO_LISTA).map(r => `«${r}»`).join(", ")}. Pregunte al usuario cuál quiere y repita con la ruta completa.`);
  const ruta = halladas[0];
  return { ruta, reciente: recientes.some(r => LOCAL.test(r) && rutaReal(resolve(r)).toLowerCase() === ruta.toLowerCase()) };
}

/* ---------- Conversaciones ---------- */
const ARCHIVO = join(DATOS, "conversaciones.json");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clave = (carpeta: string) => rutaReal(resolve(carpeta)).toLowerCase();
function sesiones(): Record<string, unknown> {
  try {
    const datos = JSON.parse(readFileSync(ARCHIVO, "utf8"));
    return datos && typeof datos === "object" && !Array.isArray(datos) ? datos : {};
  } catch { return {}; } // todavía no hay ninguna, o no se entiende
}
/** La última conversación de esa carpeta; vacío si no hay. */
export function sesionDe(carpeta: string) {
  const s = sesiones()[clave(carpeta)];
  return typeof s === "string" && UUID.test(s) ? s : "";
}
/** Un fallo al guardar no debe interrumpir la conversación. */
export function guardarSesion(carpeta: string, sesion: string) {
  if (!UUID.test(sesion) || sesionDe(carpeta) === sesion) return;
  try {
    mkdirSync(DATOS, { recursive: true });
    writeFileSync(`${ARCHIVO}.parcial`, JSON.stringify({ ...sesiones(), [clave(carpeta)]: sesion }, null, 2));
    renameSync(`${ARCHIVO}.parcial`, ARCHIVO);
  } catch (e) { console.error("No se ha podido anotar la conversación de la carpeta:", e); }
}
