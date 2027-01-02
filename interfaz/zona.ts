/**
 * Zona de trabajo: discos o carpetas donde Jarvis crea y edita archivos sin preguntar, sea cual sea la carpeta abierta.
 * Se define en <datos>/zona.json, que se lee al arrancar: { "raices": ["X:\\"], "excluidas": ["X:\\privado"] }
 *
 * Solo amplía lo que ya se permite en la carpeta abierta. Ante cualquier duda o error la respuesta es que no está en la zona,
 * y entonces se consulta.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, parse, relative, resolve, sep } from "node:path";
import { DATOS, esAmplia } from "./carpetas.ts";
import { esConfiguracion, rutaReal } from "./cuentas.ts";
import { contiene, raizDe, repositorioDe } from "./worktrees.ts";

export const ARCHIVO_ZONA = resolve(DATOS, "zona.json");

/** Carpetas de Windows y de sus programas en la raíz de un disco: nunca son parte de la zona. */
const RESERVADAS = /^[a-z]:\\(\$recycle\.bin|system volume information|program files( \(x86\))?|windowsapps|wpsystem|xboxgames|\.pnpm-store)(\\|$)/i;
/** Con letra de disco (ni de red ni \\?\) y sin lo que Windows entiende de otra forma: flujos (archivo:flujo) y puntos o espacios al final. */
const clara = (ruta: string) => /^[a-z]:[\\/]/i.test(ruta) && !ruta.slice(2).includes(":") && !resolve(ruta).split(sep).some(t => /[. ]$/.test(t));
const oculta = (ruta: string) => ruta.split(sep).some(t => t.startsWith(".")); // también «..»
/** Quita los flujos y los finales que Windows ignora: «a.json.» y «a.json::$DATA» son a.json. */
export const sinAdornos = (ruta: string) => ruta.slice(0, 2) + ruta.slice(2).replace(/:[^\\/]*/g, "").replace(/[. ]+(?=[\\/]|$)/g, "");

/** Es zona.json, aunque se llegue por un enlace, otro nombre o la red. */
export function esArchivoZona(ruta: string) {
  const limpia = sinAdornos(ruta);
  if ([ruta, limpia].some(r => relative(rutaReal(ARCHIVO_ZONA), rutaReal(r)) === "")) return true;
  if (!clara(ruta) && basename(limpia).toLowerCase() === basename(ARCHIVO_ZONA)) return true;
  const identidad = (r: string) => { try { return statSync(r, { bigint: true }).ino; } catch { return; } };
  const suya = identidad(ARCHIVO_ZONA);
  return suya !== undefined && suya === identidad(ruta);
}

/** Lo que dice el archivo. Si falta o algo no es válido, aunque sea una sola ruta, no hay zona. */
function leer(archivo: string) {
  const nada = { raices: [] as string[], excluidas: [] as string[] };
  let texto: string;
  try { texto = readFileSync(archivo, "utf8"); } catch { return nada; }
  try {
    const { raices, excluidas, ...resto } = JSON.parse(texto.replace(/^\uFEFF/, ""));
    const validas = (x: unknown): x is string[] => Array.isArray(x) && x.every(r => typeof r === "string" && clara(r));
    // Una clave mal escrita dejaría sin excluir lo que el usuario cree excluido.
    if (!validas(raices) || !validas(excluidas) || Object.keys(resto).length) throw new Error("se esperan «raices» y «excluidas», con rutas absolutas");
    return { raices: raices.map(r => resolve(r)), excluidas: excluidas.map(r => resolve(r)) };
  } catch (e) {
    console.error(`No se usa la zona de trabajo: ${archivo} no es válido:`, e);
    return nada;
  }
}

export class Zona {
  readonly raices: string[];
  /** Las excluidas por el usuario, como las escribe Claude Code en sus permisos (//x/carpeta/**): leerlas también se consulta. */
  readonly reservadas: string[];
  readonly #excluidas: string[];

  /** «propias»: carpetas de Jarvis que se excluyen siempre, además de sus datos. */
  constructor(propias: string[], archivo = ARCHIVO_ZONA) {
    const { raices, excluidas } = leer(archivo);
    this.raices = raices;
    this.reservadas = excluidas.map(r => `//${r[0].toLowerCase()}/${r.slice(3).replaceAll("\\", "/")}/**`);
    this.#excluidas = [...excluidas, ...[DATOS, ...propias].map(r => resolve(r))];
  }
  /** La ruta, seguidos sus enlaces, está en la zona y no en algo excluido. Un archivo suelto en la raíz de un disco no cuenta. */
  enZona(ruta: string, esCarpeta = false) {
    try {
      if (!this.raices.length || !clara(ruta)) return false;
      const nominal = resolve(ruta);
      // rutaReal toma por inexistente un enlace roto, pero escribir en él crearía su destino: lo primero que exista debe resolverse.
      let existe = nominal;
      while (!lstatSync(existe, { throwIfNoEntry: false })) {
        if (dirname(existe) === existe) return false;
        existe = dirname(existe);
      }
      realpathSync.native(existe);
      const real = rutaReal(nominal);
      if (!clara(real) || !this.raices.some(r => contiene(rutaReal(r), real))) return false;
      if (!esCarpeta && existe === nominal && statSync(real).nlink > 1) return false; // el mismo archivo puede estar también fuera
      return ![nominal, real].some(r => RESERVADAS.test(r) || esAmplia(esCarpeta ? r : dirname(r))
        || this.#excluidas.some(e => contiene(e, r) || contiene(rutaReal(e), r)));
    } catch { return false; }
  }
  /** Se puede escribir ahí sin consultar, si no se pierde nada: está en la zona y no es configuración (.git, .claude, .env…). */
  admite(ruta: string) {
    try {
      if (!this.enZona(ruta) || esConfiguracion(resolve(ruta))) return false;
      const real = rutaReal(resolve(ruta)), base = this.#copiaDe(real) ?? parse(real).root;
      return ![resolve(ruta), real].some(r => oculta(relative(base, r)));
    } catch { return false; }
  }
  /** Está en algo excluido o reservado, aunque no haya zona: no se copia al sandbox. Ante la duda, lo está. */
  vetada(ruta: string) {
    try {
      const nominal = resolve(ruta), real = rutaReal(nominal);
      return [nominal, real].some(r => !clara(r) || RESERVADAS.test(r) || this.#excluidas.some(e => contiene(e, r) || contiene(rutaReal(e), r)));
    } catch { return true; }
  }
  /** Raíz de la copia de un agente que la contiene, si su repositorio está en la zona: sus tramos se cuentan desde ella. */
  #copiaDe(real: string) {
    const repositorio = /\\\.claude\\worktrees\\/i.test(real) ? repositorioDe(real) : undefined;
    return repositorio && raizDe(real, repositorio, principal => this.enZona(principal, true) && !oculta(principal));
  }
  /** Dónde guardar su copia de seguridad, dentro de la carpeta de copias: zona\<letra del disco>\<resto de la ruta>. */
  paraCopia(ruta: string) {
    const real = rutaReal(resolve(ruta));
    return join("zona", real[0], real.slice(3));
  }
  /**
   * Carpetas que Claude puede leer sin preguntar: las de primer nivel de cada raíz. La que contenga algo excluido se sustituye
   * por las suyas. No cuentan los enlaces, las ocultas, las de sistema ni las que no se pueden leer.
   */
  legibles() {
    const halladas: string[] = [];
    const hijas = (carpeta: string) => { try { return readdirSync(carpeta, { withFileTypes: true }); } catch { return; } };
    const recorrer = (carpeta: string) => {
      for (const h of hijas(carpeta) ?? []) {
        const ruta = join(carpeta, h.name);
        if (!h.isDirectory() || /^[.$]/.test(h.name) || !this.enZona(ruta, true)) continue;
        if (this.#excluidas.some(e => contiene(ruta, e) || contiene(ruta, rutaReal(e)))) recorrer(ruta);
        else if (hijas(ruta)) halladas.push(ruta);
      }
    };
    this.raices.forEach(recorrer);
    const caben: string[] = [];
    let largo = 0;
    for (const r of visibles(halladas)) if ((largo += r.length + 3) <= MAXIMO_LEGIBLES) caben.push(r);
    return caben;
  }
}

/** Viajan en la línea de órdenes de Claude, que en Windows admite unos 32 000 caracteres en total. */
const MAXIMO_LEGIBLES = 4000;
// Node no dice si una carpeta es oculta (2) o de sistema (4). Responde con posiciones para no depender de la codificación.
const VISIBLES = `$i = 0
foreach ($r in (ConvertFrom-Json $env:JARVIS_RUTAS)) { try { if (-not ([int][IO.File]::GetAttributes($r) -band 6)) { $i } } catch {}; $i++ }`;
function visibles(rutas: string[]) {
  if (!rutas.length) return [];
  const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", VISIBLES],
    { env: { ...process.env, JARVIS_RUTAS: JSON.stringify(rutas) }, encoding: "utf8", windowsHide: true, timeout: 10_000 });
  return r.status === 0 ? r.stdout.split(/\s+/).filter(Boolean).map(i => rutas[Number(i)]) : [];
}
