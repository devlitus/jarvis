/**
 * Consumo de la ventana de 5 horas de Claude, para las chispas de la figura.
 *
 * Sale del informe de «/usage», que Claude Code responde en modo no interactivo sin llamar al modelo ni gastar cuota:
 * https://code.claude.com/docs/en/agent-sdk/typescript (usage_report). Se pide en un proceso aparte para no mezclarlo con
 * la conversación. Aquí no se lee ninguna credencial. Su forma está declarada experimental: si cambia o falta, no hay cifra.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { SIN_LIMPIEZA } from "./cuentas.ts";

/** «porcentaje», de 0 a 100; «hora», a la que se renueva, si se sabe. */
export type Uso = { porcentaje: number; hora: string };
type Lectura = { porcentaje: number; renueva?: Date };
/** Con qué se consulta. «rotulo» es la cuenta como se le dice al usuario, si hay varias. */
type Origen = { programa: string; env: NodeJS.ProcessEnv; cuenta: string; rotulo: string };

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
  #claude: () => Origen;
  #datos: string;
  #alCambiar: () => void;
  #avisar: (texto: string) => void;
  #ultima = 0; // última consulta
  #reloj: NodeJS.Timeout | undefined;
  #caducidad: NodeJS.Timeout | undefined;
  #consulta: ChildProcess | undefined; // la que está en curso

  constructor(claude: () => Origen, datos: string, alCambiar: () => void, avisar: (texto: string) => void) {
    this.#claude = claude;
    this.#datos = datos;
    this.#alCambiar = alCambiar;
    this.#avisar = avisar;
  }
  /** Al arrancar: enseña la última cifra guardada de la cuenta, si su ventana no se ha renovado, hasta que llegue la nueva. */
  recordar() {
    const ultima = this.#leer().ultimas?.[this.#claude().cuenta], renueva = new Date(ultima?.renueva ?? NaN);
    if (typeof ultima?.porcentaje !== "number" || !(renueva.getTime() > Date.now())) return;
    this.#mostrar({ porcentaje: ultima.porcentaje, renueva });
  }
  /** Consulta ahora, o en cuanto pase el mínimo, y después cada cierto tiempo. */
  refrescar() {
    if (!this.#consulta) this.#programar(Math.max(0, this.#ultima + MINIMO_MS - Date.now()));
  }
  /** Se usa otra cuenta: la cifra de la anterior deja de valer, también la que esté por llegar. */
  reiniciar() {
    clearTimeout(this.#caducidad);
    const anterior = this.#consulta;
    this.#consulta = undefined; // así su resultado no se anota
    anterior?.kill();
    this.#ultima = 0;
    this.#poner(undefined);
    this.refrescar();
  }
  #programar(ms: number) {
    clearTimeout(this.#reloj);
    this.#reloj = setTimeout(() => {
      this.#ultima = Date.now();
      const { programa, env, cuenta, rotulo } = this.#claude();
      this.#consultar(programa, env, lectura => {
        if (lectura) this.#anotar(lectura, cuenta, rotulo);
        const falta = lectura?.renueva ? lectura.renueva.getTime() - Date.now() + 5000 : Infinity;
        this.#programar(Math.max(MINIMO_MS, Math.min(CADA_MS, falta))); // al renovarse, las chispas se apagan enseguida
      });
    }, ms);
  }
  #consultar(programa: string, env: NodeJS.ProcessEnv, alTerminar: (lectura?: Lectura) => void) {
    // Sin ajustes, hooks, herramientas ni servidores, sin dejar la sesión guardada y sin borrar las antiguas.
    const p = spawn(programa, ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
      "--setting-sources", "", "--settings", JSON.stringify(SIN_LIMPIEZA), "--strict-mcp-config", "--tools", ""], { cwd: this.#datos, env, windowsHide: true, timeout: LIMITE_MS, stdio: ["ignore", "pipe", "ignore"] });
    this.#consulta = p;
    let lectura: Lectura | undefined;
    createInterface({ input: p.stdout }).on("line", l => { lectura ??= leerUso(l); });
    const acabar = (l?: Lectura) => {
      if (this.#consulta !== p) return; // ya ha acabado, o era de otra cuenta
      this.#consulta = undefined;
      alTerminar(l);
    };
    p.on("error", () => acabar());
    p.on("close", () => acabar(lectura));
  }
  #mostrar({ porcentaje, renueva }: Lectura) {
    this.#poner({ porcentaje, hora: horaDe(renueva) });
    clearTimeout(this.#caducidad);
    this.#caducidad = setTimeout(() => this.#poner(undefined), CADUCA_MS).unref();
  }
  #anotar({ porcentaje, renueva }: Lectura, cuenta: string, rotulo: string) {
    this.#mostrar({ porcentaje, renueva });
    this.#guardar({ ultimas: { ...this.#leer().ultimas, [cuenta]: { porcentaje, renueva: renueva?.toISOString() } } });
    if (porcentaje >= AVISO && renueva && !this.#avisada(renueva, cuenta)) {
      const hora = horaDe(renueva);
      this.#avisar(`Señor, lleva gastado el ${porcentaje} por ciento de la ventana de cinco horas de Claude${rotulo && `, ${rotulo}`}. Se renueva a ${/^1:/.test(hora) ? "la" : "las"} ${hora}.`);
    }
  }
  #poner(uso: Uso | undefined) {
    if (uso?.porcentaje === this.actual?.porcentaje && uso?.hora === this.actual?.hora) return;
    this.actual = uso;
    this.#alCambiar();
  }
  /** Si ya se avisó en esta ventana de esa cuenta, también antes de reiniciar Jarvis. Si no, lo anota. */
  #avisada(renueva: Date, cuenta: string) {
    const { avisada, avisadas = { dev: avisada } } = this.#leer(); // antes solo se usaba la predeterminada
    if (Math.abs(new Date(avisadas[cuenta]).getTime() - renueva.getTime()) < MISMA_VENTANA_MS) return true;
    this.#guardar({ avisadas: { ...avisadas, [cuenta]: renueva.toISOString() } });
    return false;
  }
  /** Lo guardado en uso.json: «avisadas» y «ultimas», por cuenta. Vacío si no existe o no se entiende. */
  #leer(): any {
    try { return JSON.parse(readFileSync(join(this.#datos, "uso.json"), "utf8")) ?? {}; } catch { return {}; }
  }
  #guardar(cambios: object) {
    try {
      mkdirSync(this.#datos, { recursive: true });
      writeFileSync(join(this.#datos, "uso.json"), JSON.stringify({ ...this.#leer(), ...cambios }));
    } catch (e) { console.error("No se ha podido guardar el consumo:", e); }
  }
}
