/**
 * Carpeta en la que trabaja Jarvis. Recuerda la última y las recientes en los datos del usuario, fuera del programa.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

/** Ajustes, registros y modelos: lo que es del usuario y no del programa. */
export const DATOS = process.env.JARVIS_DATOS || join(homedir(), ".jarvis");
/** Donde van las notas del usuario (notas.ts). Las pruebas la sustituyen. */
export const NOTAS = { carpeta: join(DATOS, "notas") };
const ARCHIVO = join(DATOS, "carpetas.json");
const MAXIMO = 8;

const esCarpeta = (ruta: string) => { try { return isAbsolute(ruta) && statSync(ruta).isDirectory(); } catch { return false; } };
const igual = (a: string, b: string) => relative(a, b) === ""; // en Windows no distingue mayúsculas
const dentro = (ruta: string, de: string) => { const r = relative(de, ruta); return !r.startsWith("..") && !isAbsolute(r); };

/** Carpetas que abarcan demasiado para modificar sin preguntar: un disco, la del usuario o las del sistema. */
export function esAmplia(ruta: string) {
  const { SystemRoot, ProgramFiles, ProgramData, "ProgramFiles(x86)": ProgramFiles86 } = process.env;
  return dirname(ruta) === ruta || dentro(homedir(), ruta)
    || [SystemRoot, ProgramFiles, ProgramFiles86, ProgramData, join(homedir(), "AppData")].some(c => c && dentro(ruta, c));
}

export class Carpetas {
  actual: string;
  #recientes: string[] = [];

  constructor(inicial: string) {
    try { this.#recientes = [JSON.parse(readFileSync(ARCHIVO, "utf8")).recientes].flat().filter(r => typeof r === "string"); } catch { /* todavía no hay ninguna */ }
    const ultima = this.#recientes[0];
    this.actual = ultima && esCarpeta(ultima) ? ultima : inicial; // la última puede estar en un disco desconectado
  }
  /** Las últimas abiertas, incluida la actual si se ha llegado a ella abriéndola. */
  get recientes() { return [...this.#recientes]; }
  abrir(ruta: string) {
    if (!esCarpeta(ruta)) throw new Error("No encuentro esa carpeta");
    this.actual = resolve(ruta);
    this.#recientes = [this.actual, ...this.#recientes.filter(r => !igual(r, this.actual))].slice(0, MAXIMO);
    mkdirSync(DATOS, { recursive: true });
    writeFileSync(ARCHIVO, JSON.stringify({ recientes: this.#recientes }, null, 2));
  }
  estado() {
    const describir = (ruta: string) => ({ ruta, nombre: basename(ruta) || ruta });
    return {
      ...describir(this.actual), amplia: esAmplia(this.actual),
      recientes: this.#recientes.filter(r => !igual(r, this.actual) && esCarpeta(r)).map(describir),
    };
  }
}

/** Abre el selector de carpetas de Windows, por delante de la ventana de Jarvis. Devuelve `undefined` si se cancela. */
const SELECTOR = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$delante = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0 }
Add-Type -Namespace Jarvis -Name Ventana -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern System.IntPtr SetWindowLongPtr(System.IntPtr ventana, int indice, System.IntPtr valor);'
# La ventana desde la que se pide pasa a ser la dueña: así el selector no puede quedar detrás de ella.
$origen = [Jarvis.Ventana]::GetForegroundWindow()
$delante.Show()
[void][Jarvis.Ventana]::SetWindowLongPtr($delante.Handle, -8, $origen) # después de Show, que fija su propia dueña
$delante.Activate()
$selector = New-Object Windows.Forms.FolderBrowserDialog -Property @{ Description = 'Carpeta en la que trabajará Jarvis'; SelectedPath = $env:JARVIS_CARPETA }
if ($selector.ShowDialog($delante) -eq 'OK') { $selector.SelectedPath }
$delante.Close()`;
let eligiendo = false;
export async function elegirCarpeta(actual: string) {
  if (eligiendo) throw new Error("El selector ya está abierto");
  eligiendo = true;
  const preguntar = (programa: string) => new Promise<string>((bien, mal) => {
    const p = spawn(programa, ["-NoProfile", "-STA", "-Command", SELECTOR], { env: { ...process.env, JARVIS_CARPETA: actual }, windowsHide: true });
    let salida = "", fallo = "";
    p.stdout.setEncoding("utf8").on("data", d => { salida += d; });
    p.stderr.on("data", d => { fallo += d; });
    p.on("error", mal);
    p.on("close", codigo => codigo ? mal(new Error(fallo.trim() || "No se ha podido abrir el selector")) : bien(salida.trim()));
  });
  try {
    // PowerShell 7 muestra el selector moderno; el que trae Windows, uno antiguo.
    return await preguntar("pwsh").catch(e => { if (e.code !== "ENOENT") throw e; return preguntar("powershell"); }) || undefined;
  } finally { eligiendo = false; }
}
