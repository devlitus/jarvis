/**
 * Consumo de la ventana de 5 horas de Claude, para el aro de la figura.
 *
 * Sale del informe de «/usage», que Claude Code responde en modo no interactivo sin llamar al modelo ni gastar cuota:
 * https://code.claude.com/docs/en/agent-sdk/typescript (usage_report). Se pide en un proceso aparte para no mezclarlo con
 * la conversación. Aquí no se lee ninguna credencial. Su forma está declarada experimental: si cambia o falta, no hay cifra.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** «porcentaje», de 0 a 100; «hora», a la que se renueva, si se sabe. */
export type Uso = { porcentaje: number; hora: string };
type Lectura = { porcentaje: number; renueva?: Date };

const CADA_MS = 5 * 60_000; // también la gastan otras sesiones de Claude
const MINIMO_MS = 45_000; // entre una consulta y otra, aunque lleguen muchas respuestas seguidas
const CADUCA_MS = 15 * 60_000; // un dato más viejo no se enseña
const LIMITE_MS = 30_000;
const AVISO = 90;
const MISMA_VENTANA_MS = 30 * 60_000; // la hora de renovación puede variar un poco entre consultas

/** Busca la ventana de 5 horas («session») en una línea de la salida de Claude Code. */
export function leerUso(linea: string): Lectura | undefined {
  let m: any;
  try { m = JSON.parse(linea); } catch { return; }
  const filas = m?.usage_report?.rate_limits?.limits;
  const fila = Array.isArray(filas) ? filas.find(f => f?.kind === "session") : undefined;
  if (typeof fila?.percent !== "number" || !Number.isFinite(fila.percent)) return;
  const renueva = new Date(fila.resets_at ?? NaN);
  return { porcentaje: Math.min(100, Math.max(0, Math.round(fila.percent))), renueva: Number.isNaN(renueva.getTime()) ? undefined : renueva };
}
const horaDe = (d?: Date) => d ? d.toLocaleTimeString("es-ES", { hour: "numeric", minute: "2-digit" }) : "";

export class Consumo {
  actual: Uso | undefined;
  #claude: () => { programa: string; env: NodeJS.ProcessEnv };
  #datos: string;
  #alCambiar: () => void;
  #avisar: (texto: string) => void;
  #ultima = 0; // última consulta
  #reloj: NodeJS.Timeout | undefined;
  #caducidad: NodeJS.Timeout | undefined;
  #consultando = false;

  constructor(claude: () => { programa: string; env: NodeJS.ProcessEnv }, datos: string, alCambiar: () => void, avisar: (texto: string) => void) {
    this.#claude = claude;
    this.#datos = datos;
    this.#alCambiar = alCambiar;
    this.#avisar = avisar;
  }
  /** Consulta ahora, o en cuanto pase el mínimo, y después cada cierto tiempo. */
  refrescar() {
    if (!this.#consultando) this.#programar(Math.max(0, this.#ultima + MINIMO_MS - Date.now()));
  }
  #programar(ms: number) {
    clearTimeout(this.#reloj);
    this.#reloj = setTimeout(async () => {
      this.#consultando = true;
      this.#ultima = Date.now();
      const lectura = await this.#consultar();
      this.#consultando = false;
      if (lectura) this.#anotar(lectura);
      const falta = lectura?.renueva ? lectura.renueva.getTime() - Date.now() + 5000 : Infinity;
      this.#programar(Math.max(MINIMO_MS, Math.min(CADA_MS, falta))); // al renovarse, el aro se vacía enseguida
    }, ms);
  }
  #consultar() {
    return new Promise<Lectura | undefined>(r => {
      const { programa, env } = this.#claude();
      // Sin ajustes, hooks, herramientas ni servidores, y sin dejar la sesión guardada.
      const p = spawn(programa, ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
        "--setting-sources", "", "--strict-mcp-config", "--tools", ""], { cwd: this.#datos, env, windowsHide: true, timeout: LIMITE_MS, stdio: ["ignore", "pipe", "ignore"] });
      let lectura: Lectura | undefined;
      createInterface({ input: p.stdout }).on("line", l => { lectura ??= leerUso(l); });
      p.on("error", () => r(undefined));
      p.on("close", () => r(lectura));
    });
  }
  #anotar({ porcentaje, renueva }: Lectura) {
    this.#poner({ porcentaje, hora: horaDe(renueva) });
    clearTimeout(this.#caducidad);
    this.#caducidad = setTimeout(() => this.#poner(undefined), CADUCA_MS);
    if (porcentaje >= AVISO && renueva && !this.#avisada(renueva)) {
      const hora = horaDe(renueva);
      this.#avisar(`Señor, lleva gastado el ${porcentaje} por ciento de la ventana de cinco horas de Claude. Se renueva a ${/^1:/.test(hora) ? "la" : "las"} ${hora}.`);
    }
  }
  #poner(uso: Uso | undefined) {
    if (uso?.porcentaje === this.actual?.porcentaje && uso?.hora === this.actual?.hora) return;
    this.actual = uso;
    this.#alCambiar();
  }
  /** Si ya se avisó en esta ventana, también antes de reiniciar Jarvis. Si no, lo anota. */
  #avisada(renueva: Date) {
    const archivo = join(this.#datos, "uso.json");
    try {
      if (Math.abs(new Date(JSON.parse(readFileSync(archivo, "utf8")).avisada).getTime() - renueva.getTime()) < MISMA_VENTANA_MS) return true;
    } catch { /* todavía no se ha avisado nunca */ }
    try {
      mkdirSync(this.#datos, { recursive: true });
      writeFileSync(archivo, JSON.stringify({ avisada: renueva.toISOString() }));
    } catch (e) { console.error("No se ha podido anotar el aviso de consumo:", e); }
    return false;
  }
}
