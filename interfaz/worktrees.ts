/**
 * Copias de trabajo (worktrees de Git) que Claude Code crea para los subagentes en <repositorio>\.claude\worktrees.
 * Ante cualquier error se responde lo más restrictivo: no es una copia, no hay repositorio.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { rutaReal } from "./cuentas.ts";

function git(carpeta: string, ...argumentos: string[]) {
  const r = spawnSync("git", argumentos, { cwd: carpeta, encoding: "utf8", windowsHide: true });
  return r.status === 0 ? r.stdout : undefined;
}
/** La ruta está en esa carpeta o es ella. En Windows no distingue mayúsculas. */
export function contiene(carpeta: string, ruta: string) {
  const r = relative(carpeta, ruta);
  return !isAbsolute(r) && r.split(sep)[0] !== "..";
}

/** Raíz del árbol de Git que contiene la ruta, aunque el archivo todavía no exista. */
export function repositorioDe(ruta: string) {
  let carpeta = dirname(ruta);
  while (!existsSync(carpeta) && dirname(carpeta) !== carpeta) carpeta = dirname(carpeta);
  return git(carpeta, "rev-parse", "--show-toplevel")?.replace(/\r?\n$/, "") || undefined;
}
/** El archivo está confirmado en el repositorio que lo contiene y sin cambios pendientes: lo que se pierda se puede recuperar. */
export function guardado(ruta: string) {
  const real = rutaReal(resolve(ruta)), repositorio = repositorioDe(real);
  if (!repositorio) return false;
  // Sin patrones en la ruta ni programas de vigilancia, que los elige la configuración de un repositorio quizá ajeno.
  const pedir = (...argumentos: string[]) => git(repositorio, "-c", "core.fsmonitor=false", "--literal-pathspecs", ...argumentos, "--", real);
  // «H» es un archivo seguido y vigilado: los marcados con skip-worktree o assume-unchanged parecen siempre sin cambios.
  return pedir("status", "--porcelain", "--ignored", "--untracked-files=all") === "" && /^H [^\n]+\n$/.test(pedir("ls-files", "-v") ?? "");
}

/**
 * Raíz de la copia que contiene la ruta, si Git la tiene registrada en .claude\worktrees. El árbol principal nunca cuenta,
 * y si no se acepta, tampoco sus copias.
 */
export function raizDe(ruta: string, carpeta: string, aceptar: (principal: string) => boolean = () => true): string | undefined {
  try {
    // Un bloque por árbol, con sus datos separados por un nulo; el primero es el principal.
    const [principal, ...copias] = (git(carpeta, "worktree", "list", "--porcelain", "-z") ?? "").split("\0\0").filter(Boolean)
      .map(bloque => bloque.split("\0"));
    if (!principal || principal.includes("bare")) return;
    const raiz = (datos: string[]) => datos[0].slice("worktree ".length);
    const arbol = rutaReal(resolve(raiz(principal)));
    if (!aceptar(arbol)) return;
    // Los dos últimos tramos no se resuelven: si fueran un enlace, no valdría ninguna copia.
    const base = join(arbol, ".claude", "worktrees");
    const real = rutaReal(resolve(carpeta, ruta));
    return copias.filter(datos => !datos.some(d => d.startsWith("prunable")))
      .map(datos => rutaReal(resolve(raiz(datos))))
      .filter(copia => contiene(base, copia) && relative(base, copia) !== "" && contiene(copia, real))
      .sort((a, b) => b.length - a.length)[0]; // si hubiera una dentro de otra, la de dentro
  } catch { return; }
}

/** Hay un repositorio con al menos un commit: se puede sacar una copia. */
export function esRepositorio(carpeta: string) {
  return git(carpeta, "rev-parse", "--is-inside-work-tree")?.trim() === "true" && git(carpeta, "rev-parse", "--verify", "--quiet", "HEAD^{commit}") !== undefined;
}
