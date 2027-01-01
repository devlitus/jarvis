/**
 * Programas que usa Jarvis y, cuando está instalado, su preparación: lo que no cabe en el instalador se descarga la primera vez.
 *
 * En cada arranque se comprueba qué hay. Lo que ya exista y esté completo (en los datos del usuario o en la caché de
 * Hugging Face) se usa tal cual, sin modificarlo; lo que falte se crea en carpetas propias:
 *   <datos>/python       Python, gestionado por uv
 *   <datos>/entornos     bibliotecas del oído y de la voz, según sus uv.lock
 *   <datos>/modelos      los de modelos.ts
 * Una descarga interrumpida deja un archivo «.parcial» y continúa por donde iba.
 *
 * Desde el repositorio no se prepara nada: se usan los entornos del propio repositorio.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, parse } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DATOS } from "./carpetas.ts";
import * as cuentas from "./cuentas.ts";
import { MODELOS, type Modelo } from "./modelos.ts";

const AQUI = import.meta.dirname;
const UV = join(AQUI, "../bin/uv.exe");
/** El programa instalado lleva su propio uv; el repositorio, no. */
export const INSTALADO = existsSync(UV);

/** Ejecutables que lanza el servidor. Instalado, los rellena la comprobación. */
export const programas = INSTALADO ? { oido: "", hooks: "", claude: "", opciones: ["-B"] } // -B: sin archivos sueltos en la carpeta del programa
  : { oido: join(AQUI, "oido/.venv/Scripts/python.exe"), hooks: join(AQUI, "../voz/.venv/Scripts/python.exe"), claude: "claude", opciones: [] };

/** Entorno para Claude: usa la suscripción iniciada en Claude Code con esa cuenta, nunca una clave de API de pago. */
export const entornoDeClaude = (cuenta = cuentas.actual()): NodeJS.ProcessEnv =>
  ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k))), ...cuentas.entorno(cuenta) });

/* ---------- Utilidades ---------- */
/** Error cuyo mensaje ya está escrito para el usuario. */
class Aviso extends Error {}
type Ver = (detalle: string, avance?: number) => void;

const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));
const tamano = (ruta: string) => { try { return statSync(ruta).size; } catch { return -1; } };
const legible = (bytes: number) => bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1).replace(".", ",")} GB`;

const hijos = new Set<ChildProcess>();
process.on("exit", () => { for (const h of hijos) h.kill(); }); // al cerrar la ventana no queda nada descargando
/** Ejecuta un programa sin ventana. No falla si termina con error: devuelve su código y lo que ha escrito. */
function lanzar(programa: string, argumentos: string[], env: NodeJS.ProcessEnv, alLeer?: (linea: string) => void, timeout?: number) {
  return new Promise<{ codigo: number | null; salida: string }>((bien, mal) => {
    const p = spawn(programa, argumentos, { env, timeout, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let salida = "";
    hijos.add(p);
    for (const s of [p.stdout, p.stderr]) {
      s.setEncoding("utf8").on("data", (d: string) => { salida = (salida + d).slice(-20_000); });
      if (alLeer) createInterface({ input: s }).on("line", alLeer);
    }
    p.on("error", e => { hijos.delete(p); mal(e); });
    p.on("close", codigo => { hijos.delete(p); bien({ codigo, salida }); });
  });
}
async function ejecutar(...datos: Parameters<typeof lanzar>) {
  const { codigo, salida } = await lanzar(...datos);
  if (codigo) throw new Error(salida.trim() || `El programa ha terminado con el código ${codigo}`);
}
function explicar(e: unknown) {
  if (e instanceof Aviso) return e.message;
  const { message = String(e), code = "", cause } = e as { message?: string; code?: string; cause?: { code?: string } };
  const texto = `${message} ${code} ${cause?.code ?? ""}`;
  if (/ENOSPC|os error 112|not enough space/i.test(texto)) return "Se ha llenado el disco. Libere espacio y reintente: lo descargado se conserva.";
  if (/ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH|UND_ERR|fetch failed|terminated|aborted|dns error|error sending request|failed to (fetch|download)|request failed|could not be resolved|unable to connect/i.test(texto))
    return "No hay conexión a internet o se ha cortado. Lo descargado se conserva: reintente cuando vuelva.";
  return `${message.trim().split("\n").at(-1)!.trim().slice(0, 300)} (detalles en ${join(DATOS, "jarvis.log")})`;
}

/* ---------- Descargas ---------- */
const SIN_DATOS_MS = 30_000, REINTENTOS = 5;
async function huella(ruta: string) {
  const suma = createHash("sha256");
  await pipeline(createReadStream(ruta), suma);
  return suma.digest("hex");
}
async function tramo(url: string, parcial: string, ver: (hecho: number, total: number) => void) {
  const previo = Math.max(0, tamano(parcial)), corte = new AbortController();
  let reloj = setTimeout(() => corte.abort(), SIN_DATOS_MS);
  try {
    const r = await fetch(url, { headers: { "Accept-Encoding": "identity", ...(previo ? { Range: `bytes=${previo}-` } : {}) }, signal: corte.signal });
    if (r.status === 416) return; // ya estaba entero; lo confirma el hash
    if (!r.ok || !r.body) throw new Error(`El servidor de descargas ha respondido ${r.status}`);
    const sigue = r.status === 206;
    let hecho = sigue ? previo : 0;
    const total = hecho + Number(r.headers.get("content-length"));
    await pipeline(Readable.fromWeb(r.body as any), async function* (trozos: AsyncIterable<Buffer>) {
      for await (const t of trozos) {
        clearTimeout(reloj);
        reloj = setTimeout(() => corte.abort(), SIN_DATOS_MS);
        hecho += t.length;
        ver(hecho, total);
        yield t;
      }
    }, createWriteStream(parcial, { flags: sigue ? "a" : "w" }));
  } finally { clearTimeout(reloj); }
}
/** Descarga un archivo, continuando lo que hubiera. Solo queda con su nombre si su contenido es el esperado. */
async function descargar(url: string, destino: string, sha256: string, ver: (hecho: number, total: number) => void) {
  const parcial = `${destino}.parcial`;
  mkdirSync(dirname(destino), { recursive: true });
  for (let fallos = 0; ;) {
    const previo = tamano(parcial);
    try { await tramo(url, parcial, ver); break; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOSPC") throw e;
      fallos = tamano(parcial) > previo ? 1 : fallos + 1;
      if (fallos > REINTENTOS) throw e;
      console.error(`Descarga cortada, se reintenta: ${url}:`, e);
      await esperar(fallos * 2000);
    }
  }
  if (await huella(parcial) !== sha256) {
    rmSync(parcial);
    throw new Aviso("Un archivo ha llegado dañado y se ha descartado. Reintente.");
  }
  renameSync(parcial, destino);
}

/* ---------- Modelos ---------- */
const CACHE_HF = process.env.HF_HUB_CACHE || join(process.env.HF_HOME || join(homedir(), ".cache", "huggingface"), "hub");
const enCache = ({ repositorio, revision }: Modelo) => join(CACHE_HF, `models--${repositorio.replace("/", "--")}`, "snapshots", revision);
const completo = (carpeta: string, { archivos }: Modelo) => archivos.every(([ruta, bytes]) => tamano(join(carpeta, ruta)) === bytes);

function pasoModelo(nombre: string, id: keyof typeof MODELOS, variable: string, existentes: string[] = []): Paso {
  const modelo: Modelo = MODELOS[id], propio = join(DATOS, "modelos", id);
  const total = modelo.archivos.reduce((s, [, bytes]) => s + bytes, 0);
  const hecho = () => modelo.archivos.reduce((s, [ruta]) => s + Math.max(0, tamano(join(propio, ruta)), tamano(join(propio, `${ruta}.parcial`))), 0);
  return {
    nombre, situacion: "pendiente", detalle: "",
    disco: () => total - hecho(),
    buscar: async () => [propio, ...existentes, enCache(modelo)].find(c => completo(c, modelo)),
    usar: carpeta => { process.env[variable] = carpeta; },
    hacer: async ver => {
      let previos = 0; // de los archivos ya terminados
      for (const [ruta, bytes, sha256] of modelo.archivos) {
        const destino = join(propio, ruta);
        if (tamano(destino) !== bytes) await descargar(`https://huggingface.co/${modelo.repositorio}/resolve/${modelo.revision}/${ruta}`, destino, sha256,
          n => ver(`Descargando: ${legible(previos + n)} de ${legible(total)}`, (previos + n) / total));
        previos += bytes;
      }
    },
  };
}

/* ---------- Entornos de Python ---------- */
const PYTHON = "3.12";
const python = (entorno: string) => join(entorno, "Scripts", "python.exe");
/** El Python en el que se apoya un entorno puede haberse desinstalado. */
function vivo(entorno: string) {
  try {
    const base = /^home\s*=\s*(.+)$/m.exec(readFileSync(join(entorno, "pyvenv.cfg"), "utf8"))?.[1].trim();
    return existsSync(python(entorno)) && base !== undefined && existsSync(join(base, "python.exe"));
  } catch { return false; }
}
function pasoEntorno(nombre: string, id: string, proyecto: string, disco: number, usar: (python: string) => void, existentes: string[] = []): Paso {
  const propio = join(DATOS, "entornos", id), marca = join(propio, ".jarvis-completo");
  const bloqueo = () => readFileSync(join(proyecto, "uv.lock"), "utf8");
  // La marca se escribe al final: sin ella, o con la de otra versión, el entorno se vuelve a crear.
  const sello = () => createHash("sha256").update(readFileSync(join(proyecto, "pyproject.toml"))).update(bloqueo()).digest("hex");
  const uv = (argumentos: string[], ver?: Ver) => {
    const bajando = new Map<string, string>(); // por paquete, con su tamaño
    return ejecutar(UV, argumentos, {
      ...process.env, UV_PROJECT_ENVIRONMENT: propio, UV_PYTHON_INSTALL_DIR: join(DATOS, "python"), UV_PYTHON_PREFERENCE: "only-managed",
      UV_COMPILE_BYTECODE: "1", UV_LINK_MODE: "hardlink", UV_HTTP_TIMEOUT: "120", // enlaces: la caché de uv no ocupa el doble
    }, linea => {
      const [, accion, paquete, cuanto] = /^\s*(Downloading|Downloaded) (\S+)(?: .*\((.+)\))?/.exec(linea) ?? [];
      if (accion === "Downloading") bajando.set(paquete, cuanto);
      else if (accion === "Downloaded") bajando.delete(paquete);
      else return;
      const nombres = [...bajando].map(([p, c]) => c ? `${p} (${c})` : p);
      if (nombres.length) ver?.(`Descargando ${nombres.slice(0, 3).join(", ")}${nombres.length > 3 ? ` y ${nombres.length - 3} más` : ""}`);
      else ver?.("Instalando");
    });
  };
  return {
    nombre, situacion: "pendiente", detalle: "",
    disco: () => disco,
    buscar: async () => {
      try { if (vivo(propio) && readFileSync(marca, "utf8") === sello()) return propio; } catch { /* sin terminar */ }
      for (const c of existentes) if (vivo(c)) {
        // Solo consulta: ni modifica el entorno ni se conecta.
        const { codigo } = await lanzar(UV, ["sync", "--check", "--frozen", "--offline", "--project", proyecto], { ...process.env, UV_PROJECT_ENVIRONMENT: c, UV_PYTHON_DOWNLOADS: "never" });
        if (codigo === 0) return c;
      }
    },
    usar: entorno => usar(python(entorno)),
    hacer: async ver => {
      ver("Preparando Python");
      await uv(["python", "install", PYTHON, "--no-bin", "--no-registry"], ver);
      await uv(["venv", "--clear", "--python", PYTHON, propio]);
      const sincronizar = (...mas: string[]) => uv(["sync", "--frozen", "--no-dev", "--project", proyecto, ...mas], ver);
      ver("Buscando lo ya descargado");
      const rueda = /url = "([^"]+\/(torch-[^"/]+-win_amd64\.whl))", hash = "sha256:(\w+)"/.exec(bloqueo());
      try { await sincronizar("--offline"); }
      catch {
        ver("Descargando las bibliotecas");
        await sincronizar(...(rueda ? ["--no-install-package", "torch"] : []));
        // uv no continúa una descarga a medias: PyTorch, que pasa de 2 GB, se baja aparte y se instala la misma versión.
        if (rueda) {
          const archivo = join(DATOS, "descargas", decodeURIComponent(rueda[2]));
          if (!existsSync(archivo)) await descargar(rueda[1], archivo, rueda[3], (n, total) => ver(`Descargando PyTorch: ${legible(n)} de ${legible(total)}`, n / total));
          ver("Instalando PyTorch");
          await uv(["pip", "install", "--no-deps", "--python", propio, archivo]);
        }
      }
      writeFileSync(marca, sello());
      if (rueda) rmSync(join(DATOS, "descargas", decodeURIComponent(rueda[2])), { force: true });
    },
  };
}

/* ---------- Claude Code ---------- */
const POWERSHELL = join(process.env.SystemRoot ?? "C:\\Windows", "System32\\WindowsPowerShell\\v1.0\\powershell.exe");
const powershell = (orden: string, env: NodeJS.ProcessEnv) =>
  // Los módulos de PowerShell 7, si se heredan, estorban al que trae Windows.
  ejecutar(POWERSHELL, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", orden], { ...env, PSModulePath: undefined });

/** Si una cuenta tiene la sesión iniciada y, cuando se sabe, de quién es. Lo dice Claude Code: aquí no se lee ninguna credencial. */
export async function sesionDe(cuenta = cuentas.actual()) {
  try {
    const { salida } = await lanzar(programas.claude, ["auth", "status"], entornoDeClaude(cuenta), undefined, 15_000);
    const { loggedIn, email, orgId } = JSON.parse(salida);
    return { iniciada: loggedIn !== false, titular: loggedIn && email ? `${email} ${orgId}` : "", correo: loggedIn && email ? String(email) : "" };
  } catch { return { iniciada: true, titular: "", correo: "" }; } // si no se puede saber, no se impide la entrada: Claude dirá qué ocurre
}
/** Abre el inicio de sesión de Claude en una ventana propia, para la cuenta activa, y espera a que se cierre. */
export async function abrirSesion() {
  try {
    await powershell("Start-Process -FilePath $env:JARVIS_PROGRAMA -ArgumentList auth, login, --claudeai -Wait", { ...entornoDeClaude(), JARVIS_PROGRAMA: programas.claude });
  } catch (e) { console.error("No se ha podido abrir el inicio de sesión:", e); }
}

/* ---------- Pasos ---------- */
type Paso = {
  nombre: string; situacion: "pendiente" | "haciendo" | "lista" | "error"; detalle: string; avance?: number;
  /** Espacio que necesita todavía, en bytes. */
  disco: () => number;
  /** Lo que ya está completo, sea propio o anterior a la instalación. */
  buscar: () => Promise<string | undefined>;
  usar: (ruta: string) => void;
  hacer: (ver: Ver) => Promise<void>;
};
const PASOS: Paso[] = INSTALADO ? [
  pasoEntorno("Programas del oído", "oido", join(AQUI, "oido"), 0.5e9, p => { programas.oido = p; }),
  pasoModelo("Modelo del oído", "oidoGpu", "JARVIS_WHISPER"),
  pasoModelo("Modelo del oído de reserva, sin tarjeta gráfica", "oidoCpu", "JARVIS_WHISPER_CPU"),
  pasoEntorno("Programas de la voz", "voz", join(AQUI, "../voz/rapido"), 8e9, p => { programas.hooks = process.env.JARVIS_PYTHON_VOZ = p; }, [join(DATOS, "voz", "entorno")]),
  pasoModelo("Modelo de la voz", "voz", "JARVIS_MODELO_VOZ", [join(DATOS, "voz", "modelo")]),
  {
    nombre: "Claude Code", situacion: "pendiente", detalle: "",
    disco: () => 0.6e9,
    // Recién instalado no está en el PATH de este proceso: se busca también en su carpeta.
    buscar: async () => [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), join(homedir(), ".local", "bin")].map(c => join(c, "claude.exe")).find(r => existsSync(r)),
    usar: ruta => { programas.claude = ruta; },
    hacer: async ver => {
      ver("Descargando el instalador oficial");
      await powershell("$ErrorActionPreference = 'Stop'; irm https://claude.ai/install.ps1 | iex", entornoDeClaude());
    },
  },
] : [];

type Fase = "comprobando" | "preparando" | "error" | "sesion" | "lista";
let fase: Fase = "comprobando", aviso = "", ocupada = false, entrando = false;
const comprobacion = Promise.withResolvers<void>();
/** Se cumple cuando ya se sabe si falta algo. */
export const comprobada = comprobacion.promise;
function pasarA(nueva: Fase, mensaje = "") {
  fase = nueva;
  aviso = mensaje;
  if (nueva !== "comprobando") comprobacion.resolve();
}
export function estado() {
  return {
    fase, aviso, entrando,
    pasos: [
      ...PASOS.map(({ nombre, situacion, detalle, avance }) => ({ nombre, situacion, detalle, avance })),
      { nombre: ["Sesión de Claude", cuentas.rotulo()].filter(Boolean).join(", "), situacion: fase === "lista" ? "lista" : fase === "sesion" ? "haciendo" : "pendiente", detalle: "", avance: undefined },
    ],
  };
}
function comprobarEspacio(faltan: Paso[]) {
  mkdirSync(DATOS, { recursive: true });
  const { bavail, bsize } = statfsSync(DATOS), necesario = faltan.reduce((s, p) => s + p.disco(), 0) + 1e9; // con un margen
  if (bavail * bsize < necesario) throw new Aviso(`Hacen falta ${legible(necesario)} libres en ${parse(DATOS).root} y hay ${legible(bavail * bsize)}. Libere espacio y reintente.`);
}

/** Comprueba qué hay y prepara lo que falte. Al completarse llama a `alTerminar`. También sirve para reintentar. */
export async function preparar(alTerminar: () => void) {
  if (ocupada || fase === "lista") return;
  ocupada = true;
  try {
    await Promise.all(PASOS.map(async p => {
      const ruta = await p.buscar();
      Object.assign(p, { situacion: ruta ? "lista" : "pendiente", detalle: "", avance: undefined });
      if (ruta) p.usar(ruta);
    }));
    const faltan = PASOS.filter(p => p.situacion !== "lista");
    if (faltan.length) {
      pasarA("preparando");
      comprobarEspacio(faltan);
    }
    for (const p of faltan) {
      p.situacion = "haciendo";
      try {
        await p.hacer((detalle, avance) => Object.assign(p, { detalle, avance }));
        const ruta = await p.buscar();
        if (!ruta) throw new Aviso("No ha quedado completo. Reintente.");
        p.usar(ruta);
        Object.assign(p, { situacion: "lista", detalle: "", avance: undefined });
      } catch (e) {
        Object.assign(p, { situacion: "error", detalle: explicar(e), avance: undefined });
        throw e;
      }
    }
    if (!(await sesionDe()).iniciada) return pasarA("sesion");
    pasarA("lista");
    alTerminar();
  } catch (e) {
    console.error("No se ha podido preparar Jarvis:", e);
    pasarA("error", explicar(e));
  } finally { ocupada = false; }
}
/** Durante la preparación: inicia la sesión y vuelve a comprobar. */
export async function iniciarSesion(alTerminar: () => void) {
  if (fase !== "sesion" || entrando) return;
  entrando = true;
  aviso = "";
  await abrirSesion();
  entrando = false;
  await preparar(alTerminar);
  if (fase === "sesion") aviso = "Todavía no hay una sesión iniciada.";
}
