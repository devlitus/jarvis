/** Lo que comparten las pruebas: carpetas de usar y tirar y un sandbox que no toca los datos ni la zona del usuario. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { NOTAS } from "../carpetas.ts";
import { rutaReal } from "../cuentas.ts";
import { Sandbox, type Uso } from "../sandbox.ts";
import { Zona } from "../zona.ts";

export const BASE = rutaReal(mkdtempSync(join(tmpdir(), "jarvis pruebas ñ ")));
after(() => rmSync(BASE, { recursive: true, force: true }));
NOTAS.carpeta = join(BASE, "notas"); // ninguna prueba toca las del usuario

/** Crea los archivos en una carpeta nueva y devuelve su ruta. */
export function carpeta(nombre: string, archivos: Record<string, string | Buffer>) {
  const raiz = join(BASE, nombre);
  mkdirSync(raiz, { recursive: true });
  for (const [ruta, texto] of Object.entries(archivos)) {
    mkdirSync(dirname(join(raiz, ruta)), { recursive: true });
    writeFileSync(join(raiz, ruta), texto);
  }
  return raiz;
}
export const ETIQUETA = `prueba-${process.pid}`;
export const RESULTADOS = join(BASE, "resultados");
/** «excluida» es una carpeta que el usuario ha excluido de su zona; «libre», una que se copia sin consultar. */
export function crear(libre: string, excluida = join(BASE, "excluida"), etiqueta = ETIQUETA, alCambiar?: (usos: Uso[]) => void) {
  const archivo = join(BASE, "zona.json");
  writeFileSync(archivo, JSON.stringify({ raices: [], excluidas: [excluida] }));
  return new Sandbox({ zona: new Zona([], archivo), abierta: () => join(BASE, "abierta"), libres: [libre], etiqueta, resultados: RESULTADOS, alCambiar });
}
