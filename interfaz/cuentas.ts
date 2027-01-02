/**
 * Cuenta de Claude que usa Jarvis: la que esté activa en Claude Account Switcher, que cambia la de Claude Desktop.
 *
 * Claude Code guarda la sesión iniciada en su carpeta de configuración, y CLAUDE_CONFIG_DIR la sustituye por otra:
 * https://code.claude.com/docs/en/authentication. «dev» usa la predeterminada, ~/.claude; las demás, una propia en los datos
 * de Jarvis. Del conmutador solo se lee el archivo con el nombre de la cuenta.
 *
 * Lo que no es de una cuenta se comparte con ~/.claude: el CLAUDE.md global, las conversaciones, la memoria de los proyectos
 * y los ajustes de AJUSTES. La sesión iniciada y .claude.json no se copian, ni se enlazan, ni se leen. Tampoco se comparten
 * los plugins ni las skills: Claude Code los sincroniza con cada cuenta y retiraría los de la otra.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { DATOS } from "./carpetas.ts";

const ESTADO = process.env.JARVIS_CONMUTADOR || join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "ClaudeAccountSwitcher", "v2", "state.json");
const COMUN = join(homedir(), ".claude");
const PROPIAS = resolve(DATOS, "cuentas");
/** Las carpetas de configuración de Claude Code. */
export const CONFIGURACION = [COMUN, PROPIAS];
const ULTIMA = join(PROPIAS, "ultima"); // para no cambiar de cuenta si al arrancar no se puede leer la del conmutador
/** Carpeta de configuración de cada cuenta; la primera, sin carpeta, usa la predeterminada. */
const CUENTAS: Record<string, string | undefined> = { dev: undefined, jcpm: join(PROPIAS, "jcpm") };
const PREDETERMINADA = Object.keys(CUENTAS)[0];

const ENLAZADAS = ["projects", "rules", "agents", "commands", "output-styles", "agent-memory"];
const AJUSTES = ["autoMode", "permissions", "hooks", "language", "outputStyle", "modelSettings", "claudeMdExcludes", "autoMemoryEnabled", "autoMemoryDirectory", "attribution", "includeCoAuthoredBy", "includeGitInstructions"];
/** Claude Code borra las conversaciones viejas según los ajustes de su carpeta. Las compartidas solo debe borrarlas la cuenta predeterminada. */
export const SIN_LIMPIEZA = { cleanupPeriodDays: 36_500 };

const leer = (ruta: string) => readFileSync(ruta, "utf8").replace(/^\uFEFF/, ""); // el conmutador lo escribe con marca de orden
const conocida = (nombre: unknown) => typeof nombre === "string" && Object.hasOwn(CUENTAS, nombre) ? nombre : undefined;

/** La cuenta activa en el conmutador. Nada si no existe, está a medio escribir o no se conoce. */
export function elegida() {
  try { return conocida(JSON.parse(leer(ESTADO))?.current); } catch { /* se conserva la que hubiera */ }
}
function inicial() {
  if (!existsSync(dirname(ESTADO))) return PREDETERMINADA; // sin conmutador
  let ultima: string | undefined;
  try { ultima = conocida(leer(ULTIMA).trim()); } catch { /* primera vez */ }
  return elegida() ?? ultima ?? PREDETERMINADA;
}
let activa = inicial();
export const actual = () => activa;
export const otras = () => Object.keys(CUENTAS).filter(c => c !== activa);
/** «cuenta dev»; vacío si no hay conmutador, porque entonces solo hay una. */
export const rotulo = () => existsSync(dirname(ESTADO)) ? `cuenta ${activa}` : "";

export function usar(cuenta: string) {
  activa = cuenta;
  try {
    carpetaPropia(PROPIAS);
    writeFileSync(ULTIMA, cuenta);
  } catch (e) { console.error("No se ha podido anotar la cuenta:", e); }
}
function carpetaPropia(carpeta: string) {
  mkdirSync(carpeta, { recursive: true });
  if (!existsSync(join(PROPIAS, ".gitignore"))) writeFileSync(join(PROPIAS, ".gitignore"), "*\n"); // contiene sesiones iniciadas
}

/* De quién es la sesión de cada cuenta, para reconocer una iniciada en la carpeta equivocada. Solo se guarda una huella del correo. */
const TITULARES = join(PROPIAS, "titulares.json");
const huella = (correo: string) => createHash("sha256").update(correo.toLowerCase()).digest("hex");
function titulares(): Record<string, unknown> {
  try { return JSON.parse(leer(TITULARES)) ?? {}; } catch { return {}; } // todavía no hay ninguno
}
/** La otra cuenta a la que pertenece ese correo, si se sabe. */
export const duenaDe = (correo: string) => otras().find(c => titulares()[c] === huella(correo));
export function anotarTitular(cuenta: string, correo: string) {
  const antes = titulares();
  if (antes[cuenta] === huella(correo)) return;
  try {
    carpetaPropia(PROPIAS);
    writeFileSync(TITULARES, JSON.stringify({ ...antes, [cuenta]: huella(correo) }, null, 2));
  } catch (e) { console.error("No se ha podido anotar de quién es la cuenta:", e); }
}

/** Lo que hay que añadir al entorno de Claude Code para que use esa cuenta. */
export function entorno(cuenta = activa): Record<string, string> {
  const carpeta = CUENTAS[cuenta];
  if (!carpeta) return {};
  carpetaPropia(carpeta);
  // Si algo no se puede compartir, la cuenta funciona igual, sin ello.
  for (const paso of [enlazar, importar, ajustar])
    try { paso(carpeta); } catch (e) { console.error(`No se ha podido preparar la cuenta ${cuenta}:`, e); }
  return { CLAUDE_CONFIG_DIR: carpeta };
}
function enlazar(carpeta: string) {
  mkdirSync(join(COMUN, "projects"), { recursive: true });
  for (const nombre of ENLAZADAS) {
    const enlace = join(carpeta, nombre);
    if (existsSync(join(COMUN, nombre)) && !lstatSync(enlace, { throwIfNoEntry: false })) symlinkSync(join(COMUN, nombre), enlace, "junction"); // no necesita administrador
  }
}
function importar(carpeta: string) {
  const archivo = join(carpeta, "CLAUDE.md");
  if (existsSync(join(COMUN, "CLAUDE.md")) && !existsSync(archivo)) writeFileSync(archivo, "@~/.claude/CLAUDE.md\n");
}
/** Repite en la cuenta los ajustes comunes, también cuando cambian. Los demás que tenga se respetan. */
function ajustar(carpeta: string) {
  const objeto = (ruta: string) => existsSync(ruta) ? JSON.parse(leer(ruta)) : {};
  const archivo = join(carpeta, "settings.json"), comunes = objeto(join(COMUN, "settings.json")), propios = objeto(archivo), antes = JSON.stringify(propios);
  for (const clave of AJUSTES) if (Object.hasOwn(comunes, clave)) propios[clave] = comunes[clave]; else delete propios[clave];
  Object.assign(propios, SIN_LIMPIEZA);
  if (JSON.stringify(propios) === antes) return;
  writeFileSync(`${archivo}.parcial`, JSON.stringify(propios, null, 2));
  renameSync(`${archivo}.parcial`, archivo);
}

/** La cuenta activa puede continuar esa conversación. */
export function tieneConversacion(sesion: string) {
  const proyectos = join(CUENTAS[activa] ?? COMUN, "projects");
  try { return readdirSync(proyectos).some(p => existsSync(join(proyectos, p, `${sesion}.jsonl`))); } catch { return false; }
}

/** Ruta verdadera, siguiendo los enlaces, aunque el archivo todavía no exista. */
export function rutaReal(ruta: string): string {
  try { return realpathSync.native(ruta); }
  catch { return dirname(ruta) === ruta ? ruta : join(rutaReal(dirname(ruta)), basename(ruta)); }
}
/** Está en la configuración de Claude Code de alguna cuenta. */
export function esConfiguracion(ruta: string) {
  return [COMUN, PROPIAS].some(c => [ruta, rutaReal(ruta)].some(r => {
    const dentro = relative(rutaReal(c), r);
    return !dentro.startsWith("..") && !isAbsolute(dentro);
  }));
}
