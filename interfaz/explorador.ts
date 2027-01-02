/**
 * Explorador de archivos de la interfaz ampliada: solo ve y cambia lo que hay dentro de la carpeta de trabajo.
 *
 * La página envía rutas relativas, y la raíz que está mostrando. Nada sale de ella, ni por enlaces; nunca se sobrescribe, y
 * borrar es siempre mandar a la papelera de Windows: si algo no cabe en ella o su unidad no la tiene, no se borra. Lo que se
 * borra aquí queda anotado para poder restaurarlo (papelera.ts). Solo «vaciar» elimina para siempre, y únicamente lo anotado.
 *
 * Claude lo maneja con la herramienta «explorador» (escritorio.ts), que acaba en «manejar», con las mismas comprobaciones que la
 * página. Qué se consulta lo decide mcp.ts, que lee las peticiones con «leerEntrada»: la misma lectura que se usa aquí.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { MAXIMO_BYTES, Rechazo, type Adjuntos } from "./adjuntos.ts";
import { ACCIONES_EXPLORADOR, DOCUMENTOS } from "./escritorio.ts";
import * as papelera from "./papelera.ts";

export const MAXIMO_ELEMENTOS = 2000;
const FUERA = "Lleva fuera de la carpeta de trabajo";

/* ---------- Rutas ---------- */
const RESERVADO = /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i;
/** Un solo nombre que Windows admite tal cual: sin separadores, «:» (unidades y flujos alternativos) ni nada que recorte. */
export const nombreValido = (n: string) => n.length > 0 && n.length <= 255 && !/[\\/:*?"<>|\x00-\x1f\x7f-\x9f]/.test(n) && !/[. ]$/.test(n) && !RESERVADO.test(n);

/** Las partes de una ruta relativa; la vacía es la raíz. Las absolutas, UNC y con «..» no pasan. */
function partesDe(relativa: unknown) {
  if (relativa === "") return [];
  const partes = typeof relativa === "string" ? relativa.split(/[\\/]/) : [""];
  if (!partes.every(nombreValido)) throw new Rechazo("Ruta o nombre no válido");
  return partes;
}
export function dentro(ruta: string, de: string) {
  const a = ruta.toLowerCase(), b = de.toLowerCase().replace(/\\+$/, "");
  return a === b || a.startsWith(b + sep);
}
/**
 * Una ruta tal como la escribe Claude, pasada a relativa con «/»: admite absolutas de dentro de la raíz, barras finales y «.»
 * como raíz. Lo demás pasa por las mismas reglas que las de la página; «~» es un nombre como otro cualquiera.
 */
export function relativaDe(texto: string, raiz: string) {
  let t = texto;
  if (/^([a-z]:[\\/]|[\\/]{2})/i.test(t)) {
    const limpia = (r: string) => r.replaceAll("/", "\\").replace(/\\+$/, "");
    const absoluta = limpia(t), base = limpia(raiz);
    if (!dentro(absoluta, base)) throw new Rechazo(FUERA);
    t = absoluta.slice(base.length + 1);
  }
  t = t.replace(/(?<=[^\\/])[\\/]+$/, ""); // una barra sola sigue sin valer
  return t === "." ? "" : partesDe(t).join("/");
}
export type Peticion = { accion: typeof ACCIONES_EXPLORADOR[number]; ruta: string; elementos: string[]; destino: string; nombre: string };
/** La petición de la herramienta «explorador», con las rutas ya normalizadas. Lo que no se entienda, no pasa. */
export function leerEntrada(entrada: any, raiz: string): Peticion {
  const mal = () => new Rechazo("Petición no válida");
  if (!entrada || typeof entrada !== "object") throw mal();
  const { accion, ruta = "", elementos = [], destino, nombre = "" } = entrada;
  if (!ACCIONES_EXPLORADOR.includes(accion)) throw new Rechazo("Acción desconocida");
  if (typeof ruta !== "string" || typeof nombre !== "string" || destino !== undefined && typeof destino !== "string") throw mal();
  if (!Array.isArray(elementos) || elementos.length > MAXIMO_ELEMENTOS || !elementos.every(e => typeof e === "string")) throw mal();
  const traslada = accion === "copiar" || accion === "mover";
  if (traslada && destino === undefined) throw new Rechazo("Falta el destino");
  if ((accion === "crear_carpeta" || accion === "crear_archivo" || accion === "renombrar") && !nombreValido(nombre)) throw new Rechazo("Ese nombre no es válido en Windows");
  return {
    accion, nombre, ruta: relativaDe(ruta, raiz), destino: traslada ? relativaDe(destino!, raiz) : "",
    elementos: accion === "restaurar" || accion === "vaciar" ? elementos : elementos.map(e => relativaDe(e, raiz)), // en esas dos son identificadores
  };
}
/** La carpeta real, resueltos los enlaces, si sigue dentro de la raíz. */
async function carpetaReal(raiz: string, relativa: unknown) {
  const real = await realpath(join(raiz, ...partesDe(relativa)));
  if (!dentro(real, await realpath(raiz))) throw new Rechazo(FUERA);
  if (!(await stat(real)).isDirectory()) throw new Rechazo("No es una carpeta");
  return real;
}
/** Un elemento de la carpeta, nunca la propia raíz. Si es un enlace, se actúa sobre él, no sobre su destino. */
async function elemento(raiz: string, relativa: unknown) {
  const partes = partesDe(relativa), nombre = partes.pop();
  if (!nombre) throw new Rechazo("La carpeta de trabajo no se puede cambiar");
  const padre = await carpetaReal(raiz, partes.join("/")), ruta = join(padre, nombre);
  return { ruta, padre, nombre, info: await lstat(ruta) };
}
type Elemento = Awaited<ReturnType<typeof elemento>>;
export const existe = (ruta: string) => lstat(ruta, { bigint: true }).catch(e => { if (e.code === "ENOENT") return undefined; throw e; });
const yaExiste = (nombre: string) => new Rechazo(`Ya existe «${nombre}»: no lo sobrescribo`);

/** El error, dicho en español. */
export function motivo(e: unknown) {
  if (e instanceof Rechazo) return e.message;
  const { code, message } = e as NodeJS.ErrnoException;
  const MOTIVOS: Record<string, string> = {
    ENOENT: "Ya no existe", ENOTDIR: "Ya no es una carpeta", EEXIST: "Ya existe", EBUSY: "Está en uso", EPERM: "Está en uso o no hay permiso", EACCES: "No hay permiso",
    ENOTEMPTY: "La carpeta no está vacía", ENOSPC: "No queda espacio en el disco", ENAMETOOLONG: "La ruta es demasiado larga",
  };
  return MOTIVOS[code ?? ""] ?? message;
}

/* ---------- Listado ---------- */
/** De varios en varios, para no abrir miles de consultas a la vez. */
async function porTandas<A, B>(lista: A[], hacer: (a: A) => Promise<B>) {
  const hechos: B[] = [];
  for (let i = 0; i < lista.length; i += 64) hechos.push(...await Promise.all(lista.slice(i, i + 64).map(hacer)));
  return hechos;
}
export async function listar(raiz: string, relativa: unknown) {
  const carpeta = await carpetaReal(raiz, relativa), base = await realpath(raiz);
  const entradas = await porTandas(await readdir(carpeta, { withFileTypes: true }), async d => {
    const enlace = d.isSymbolicLink();
    let esCarpeta = d.isDirectory(), fuera = false;
    if (enlace) try { // si no lleva a ningún sitio, cuenta como de fuera: tampoco se abre
      const real = await realpath(join(carpeta, d.name));
      fuera = !dentro(real, base);
      esCarpeta = (await stat(real)).isDirectory();
    } catch { fuera = true; }
    return { nombre: d.name, carpeta: esCarpeta, enlace, fuera };
  });
  entradas.sort((a, b) => Number(b.carpeta) - Number(a.carpeta) || a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
  const elementos = await porTandas(entradas.slice(0, MAXIMO_ELEMENTOS), async x => {
    const info = await lstat(join(carpeta, x.nombre)).catch(() => undefined); // puede haber desaparecido mientras tanto
    return { ...x, tamano: x.carpeta || x.enlace ? null : info?.size ?? null, fecha: info?.mtimeMs ?? null };
  });
  return { ruta: partesDe(relativa).join("/"), elementos, total: entradas.length };
}

/* ---------- Carpeta y archivo nuevos, renombrar, copiar y mover ---------- */
async function rutaNueva(raiz: string, relativa: unknown, nombre: string) {
  if (!nombreValido(nombre)) throw new Rechazo("Ese nombre no es válido en Windows");
  const ruta = join(await carpetaReal(raiz, relativa), nombre);
  if (await existe(ruta)) throw yaExiste(nombre);
  return ruta;
}
export async function crearCarpeta(raiz: string, relativa: unknown, nombre: string) {
  await mkdir(await rutaNueva(raiz, relativa, nombre));
}
/** Vacío. «wx» falla si ha aparecido otro con ese nombre mientras tanto. */
export async function crearArchivo(raiz: string, relativa: unknown, nombre: string) {
  await writeFile(await rutaNueva(raiz, relativa, nombre), "", { flag: "wx" });
}
export async function renombrar(raiz: string, relativa: unknown, nombre: string) {
  const origen = await elemento(raiz, relativa);
  if (!nombreValido(nombre)) throw new Rechazo("Ese nombre no es válido en Windows");
  if (nombre === origen.nombre) return;
  const destino = join(origen.padre, nombre), otro = await existe(destino);
  // Si solo cambian las mayúsculas, lo que «ya existe» es él mismo.
  if (otro && !(nombre.toLowerCase() === origen.nombre.toLowerCase() && otro.ino === (await existe(origen.ruta))?.ino)) throw yaExiste(nombre);
  await rename(origen.ruta, destino);
}
/** «nombre - copia», «nombre - copia (2)»… */
async function nombreLibre(carpeta: string, nombre: string, esCarpeta: boolean) {
  const extension = esCarpeta ? "" : extname(nombre), base = nombre.slice(0, nombre.length - extension.length);
  for (let n = 1; ; n++) {
    const candidato = `${base} - copia${n > 1 ? ` (${n})` : ""}${extension}`;
    if (!await existe(join(carpeta, candidato))) return candidato;
  }
}
/** Lo que ocupa, redondeado a bloques de 4 KB, y los enlaces que contiene, sin recorrerlos. */
async function medir(ruta: string): Promise<{ bytes: number; enlaces: number }> {
  const info = await lstat(ruta);
  if (info.isSymbolicLink()) return { bytes: 4096, enlaces: 1 };
  if (!info.isDirectory()) return { bytes: Math.ceil(info.size / 4096) * 4096, enlaces: 0 };
  const dentroDe = await porTandas(await readdir(ruta), n => medir(join(ruta, n)));
  return dentroDe.reduce((a, b) => ({ bytes: a.bytes + b.bytes, enlaces: a.enlaces + b.enlaces }), { bytes: 4096, enlaces: 0 });
}
/** Copia sin sobrescribir; devuelve cuántos enlaces ha dejado fuera. */
async function volcar(origen: string, destino: string): Promise<number> {
  const info = await lstat(origen);
  if (info.isSymbolicLink()) return 1;
  if (!info.isDirectory()) { await copyFile(origen, destino, constants.COPYFILE_EXCL); return 0; }
  await mkdir(destino);
  let enlaces = 0;
  for (const n of await readdir(origen)) enlaces += await volcar(join(origen, n), join(destino, n));
  return enlaces;
}
/** Como volcar, pero si falla a medias no deja la copia incompleta. */
async function duplicar(origen: string, destino: string) {
  if (await existe(destino)) throw yaExiste(destino.slice(destino.lastIndexOf(sep) + 1)); // así, lo que se retire es nuestro
  try { return await volcar(origen, destino); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") await rm(destino, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}
/** Lo común a copiar y mover: valida todo antes de tocar nada y hace cada elemento por separado. */
async function trasladar(raiz: string, rutas: unknown, destino: unknown, hacer: (e: Elemento, carpeta: string) => Promise<string | void>) {
  const origenes = await Promise.all(lista(rutas).map(r => elemento(raiz, r))), carpeta = await carpetaReal(raiz, destino);
  return porElemento(origenes, async origen => {
    if (!origen.info.isSymbolicLink() && origen.info.isDirectory() && dentro(carpeta, await realpath(origen.ruta)))
      throw new Rechazo("No se puede meter una carpeta dentro de sí misma");
    return hacer(origen, carpeta);
  });
}
function lista(rutas: unknown) {
  if (!Array.isArray(rutas) || !rutas.length || rutas.length > MAXIMO_ELEMENTOS) throw new Rechazo("No hay nada seleccionado, o es demasiado");
  return [...new Set(rutas)] as unknown[];
}
export async function porElemento<E extends { nombre: string }>(origenes: E[], hacer: (e: E) => Promise<string | void>) {
  let hechos = 0;
  const errores: string[] = [], avisos: string[] = [];
  for (const origen of origenes) {
    try {
      const aviso = await hacer(origen);
      if (aviso) avisos.push(`«${origen.nombre}»: ${aviso}`);
      hechos++;
    } catch (e) { errores.push(`«${origen.nombre}»: ${motivo(e)}`); }
  }
  return { hechos, errores, avisos };
}
/** «creado» recibe el nombre con el que queda cada uno en el destino. */
export function copiar(raiz: string, rutas: unknown, destino: unknown, creado?: (nombre: string) => void) {
  return trasladar(raiz, rutas, destino, async ({ ruta, padre, nombre, info }, carpeta) => {
    if (info.isSymbolicLink()) throw new Rechazo("Es un enlace: no se copia");
    const misma = padre.toLowerCase() === carpeta.toLowerCase();
    const final = misma ? await nombreLibre(carpeta, nombre, info.isDirectory()) : nombre;
    const enlaces = await duplicar(ruta, join(carpeta, final));
    creado?.(final);
    if (enlaces) return `copiado sin ${enlaces === 1 ? "un enlace" : `${enlaces} enlaces`} que contiene`;
  });
}
/** «cambiar» y «retirar» se sustituyen en las pruebas, para simular otro volumen y fallos a medias. */
export function mover(raiz: string, rutas: unknown, destino: unknown, cambiar = rename, retirar = borrarRutas, creado?: (nombre: string) => void) {
  return trasladar(raiz, rutas, destino, async ({ ruta, padre, nombre, info }, carpeta) => {
    if (padre.toLowerCase() === carpeta.toLowerCase()) throw new Rechazo("Ya está en esa carpeta");
    const final = join(carpeta, nombre);
    if (await existe(final)) throw yaExiste(nombre);
    try { await cambiar(ruta, final); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
      // A otro volumen: primero la copia entera, y solo entonces el original, a la papelera.
      if (info.isSymbolicLink() || (await medir(ruta)).enlaces) throw new Rechazo("Contiene enlaces: no se puede mover a otro volumen");
      await duplicar(ruta, final);
      creado?.(nombre);
      const [fallo] = await retirar([ruta]).then(r => r.map(x => x.error), f => [motivo(f)]);
      if (fallo) return `copiado, pero el original sigue en su sitio (${fallo})`;
      return;
    }
    creado?.(nombre);
  });
}

/* ---------- Windows ---------- */
const POWERSHELL = join(process.env.SystemRoot ?? "C:\\Windows", "System32\\WindowsPowerShell\\v1.0\\powershell.exe");
/** Ejecuta un guion fijo, sin ventana. Los datos llegan por la entrada o por el entorno, nunca dentro del guion. */
function powershell(guion: string, entrada = "", entorno: Record<string, string> = {}) {
  const env = { ...process.env, ...entorno };
  delete env.PSModulePath; // el de PowerShell 7, si se ha arrancado desde él, no le sirve
  return new Promise<string>((bien, mal) => {
    const p = spawn(POWERSHELL, ["-NoProfile", "-NonInteractive", "-STA", "-Command", guion], { env, windowsHide: true, timeout: 600_000 });
    let salida = "", fallo = "";
    p.stdout.setEncoding("utf8").on("data", d => { salida += d; });
    p.stderr.on("data", d => { fallo = (fallo + d).slice(-1000); });
    p.stdin.on("error", () => {});
    p.on("error", mal);
    p.on("close", codigo => codigo === 0 ? bien(salida) : mal(new Error(fallo.trim().split("\n")[0] || "Windows no ha podido hacerlo")));
    p.stdin.end(entrada);
  });
}

/*
 * IFileOperation con FOFX_RECYCLEONDELETE, con dos defensas contra el borrado definitivo, que hacen falta las dos:
 * - Antes, se rechaza lo que está en una unidad sin papelera o no cabe en ella. Con lo que no cabe, Windows anuncia que lo
 *   reciclará y lo destruye sin avisar (comprobado), así que esto solo se puede saber comparando con su tamaño máximo.
 *   Se cuenta todo lo de una misma petición junto, para que lo último no expulse a lo primero, y se deja un margen.
 * - Durante, Windows dice si cada elemento irá a la papelera; si no, se cancela (PreDeleteItem).
 */
const RECICLAR = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices; using Microsoft.Win32;
namespace Jarvis {
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItem { void BindToHandler(); void GetParent(); [PreserveSig] int GetDisplayName(uint tipo, [MarshalAs(UnmanagedType.LPWStr)] out string nombre); }
  [ComImport, Guid("04b0f1a7-9490-44bc-96e1-4296a31252e2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface ISumidero {
    [PreserveSig] int StartOperations(); [PreserveSig] int FinishOperations(int hr);
    [PreserveSig] int PreRenameItem(uint f, IntPtr a, IntPtr b); [PreserveSig] int PostRenameItem(uint f, IntPtr a, IntPtr b, int hr, IntPtr c);
    [PreserveSig] int PreMoveItem(uint f, IntPtr a, IntPtr b, IntPtr c); [PreserveSig] int PostMoveItem(uint f, IntPtr a, IntPtr b, IntPtr c, int hr, IntPtr d);
    [PreserveSig] int PreCopyItem(uint f, IntPtr a, IntPtr b, IntPtr c); [PreserveSig] int PostCopyItem(uint f, IntPtr a, IntPtr b, IntPtr c, int hr, IntPtr d);
    [PreserveSig] int PreDeleteItem(uint f, IShellItem item); [PreserveSig] int PostDeleteItem(uint f, IShellItem item, int hr, IShellItem nuevo);
    [PreserveSig] int PreNewItem(uint f, IntPtr a, IntPtr b); [PreserveSig] int PostNewItem(uint f, IntPtr a, IntPtr b, IntPtr c, uint at, int hr, IntPtr d);
    [PreserveSig] int UpdateProgress(uint total, uint hecho); [PreserveSig] int ResetTimer(); [PreserveSig] int PauseTimer(); [PreserveSig] int ResumeTimer();
  }
  [ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IFileOperation {
    void Advise(ISumidero s, out uint c); void Unadvise(uint c); void SetOperationFlags(uint f);
    void SetProgressMessage(); void SetProgressDialog(); void SetProperties(); void SetOwnerWindow(); void ApplyPropertiesToItem(); void ApplyPropertiesToItems();
    void RenameItem(); void RenameItems(); void MoveItem(); void MoveItems(); void CopyItem(); void CopyItems();
    void DeleteItem(IShellItem item, ISumidero s); void DeleteItems(); void NewItem();
    [PreserveSig] int PerformOperations(); void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)] out bool abortado);
  }
  public class Sumidero : ISumidero {
    public bool SinPapelera; public int Resultado = -1; public string Destino;
    public int PreDeleteItem(uint f, IShellItem item) { if ((f & 0x80) != 0) return 0; SinPapelera = true; return unchecked((int)0x80004004); }
    public int PostDeleteItem(uint f, IShellItem item, int hr, IShellItem nuevo) { Resultado = hr; if (nuevo != null) nuevo.GetDisplayName(0x80058000, out Destino); return 0; }
    public int StartOperations() { return 0; } public int FinishOperations(int hr) { return 0; }
    public int PreRenameItem(uint f, IntPtr a, IntPtr b) { return 0; } public int PostRenameItem(uint f, IntPtr a, IntPtr b, int hr, IntPtr c) { return 0; }
    public int PreMoveItem(uint f, IntPtr a, IntPtr b, IntPtr c) { return 0; } public int PostMoveItem(uint f, IntPtr a, IntPtr b, IntPtr c, int hr, IntPtr d) { return 0; }
    public int PreCopyItem(uint f, IntPtr a, IntPtr b, IntPtr c) { return 0; } public int PostCopyItem(uint f, IntPtr a, IntPtr b, IntPtr c, int hr, IntPtr d) { return 0; }
    public int PreNewItem(uint f, IntPtr a, IntPtr b) { return 0; } public int PostNewItem(uint f, IntPtr a, IntPtr b, IntPtr c, uint at, int hr, IntPtr d) { return 0; }
    public int UpdateProgress(uint total, uint hecho) { return 0; } public int ResetTimer() { return 0; } public int PauseTimer() { return 0; } public int ResumeTimer() { return 0; }
  }
  public static class Papelera {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHCreateItemFromParsingName(string ruta, IntPtr contexto, ref Guid iid, out IShellItem item);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool GetVolumePathName(string ruta, StringBuilder raiz, int largo);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool GetVolumeNameForVolumeMountPoint(string raiz, StringBuilder volumen, int largo);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint GetDriveType(string raiz);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool GetDiskFreeSpaceEx(string raiz, out ulong libres, out ulong total, out ulong todos);
    const string EXPLORER = @"Software\\Microsoft\\Windows\\CurrentVersion\\";
    static int Valor(RegistryKey raiz, string clave, string nombre) {
      using (var k = raiz.OpenSubKey(EXPLORER + clave)) { object v = k == null ? null : k.GetValue(nombre); return v is int ? (int)v : -1; }
    }
    static string Impedimento(string ruta, long bytes) {
      var raiz = new StringBuilder(1024); var volumen = new StringBuilder(64);
      if (!GetVolumePathName(ruta, raiz, 1024) || GetDriveType(raiz.ToString()) != 3 || !GetVolumeNameForVolumeMountPoint(raiz.ToString(), volumen, 64)) return "sin";
      string id = volumen.ToString(); id = id.Substring(id.IndexOf('{')).TrimEnd('\\\\');
      string clave = @"Explorer\\BitBucket\\Volume\\" + id;
      if (Valor(Registry.CurrentUser, @"Policies\\Explorer", "NoRecycleFiles") == 1 || Valor(Registry.LocalMachine, @"Policies\\Explorer", "NoRecycleFiles") == 1
        || Valor(Registry.CurrentUser, clave, "NukeOnDelete") == 1) return "desactivada";
      long maximo = Valor(Registry.CurrentUser, clave, "MaxCapacity") * 1048576L;
      if (maximo < 0) { ulong libres, total, todos; if (!GetDiskFreeSpaceEx(raiz.ToString(), out libres, out total, out todos)) return "sin"; maximo = (long)(total / 20); } // menos de lo que Windows reserva
      return mandado + bytes > maximo / 10 * 9 ? "grande" : null;
    }
    static long mandado; // lo ya enviado en esta petición
    public static string Borrar(string ruta, long bytes) {
      string impedimento = Impedimento(ruta, bytes);
      if (impedimento != null) return "no " + impedimento;
      Guid iid = typeof(IShellItem).GUID; IShellItem item;
      int hr = SHCreateItemFromParsingName(ruta, IntPtr.Zero, ref iid, out item);
      if (hr < 0) return "no " + hr.ToString("X8");
      var op = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3ad05575-8857-4850-9277-11b85bdb8e09")));
      var sumidero = new Sumidero(); bool abortado;
      op.SetOperationFlags(0x180454); // sin ventanas ni preguntas, RECYCLEONDELETE y parar al primer fallo
      op.DeleteItem(item, sumidero);
      hr = op.PerformOperations(); op.GetAnyOperationsAborted(out abortado);
      if (sumidero.SinPapelera) return "no sin";
      if (sumidero.Resultado < 0 || hr < 0 || abortado) return "no " + (sumidero.Resultado < 0 ? sumidero.Resultado : hr).ToString("X8");
      if (sumidero.Destino == null) return "no definitivo";
      mandado += bytes;
      return "ok " + Convert.ToBase64String(Encoding.UTF8.GetBytes(sumidero.Destino));
    }
  }
}
'@
while ($null -ne ($linea = [Console]::In.ReadLine())) {
  $bytes, $ruta = $linea.Split(' ')
  [Console]::WriteLine([Jarvis.Papelera]::Borrar([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ruta)), [long]$bytes))
}`;
const IMPEDIMENTOS: Record<string, string> = {
  sin: "Windows no puede mandarlo a la papelera (la unidad no la tiene o hay rutas demasiado largas): no lo borro", desactivada: "la papelera está desactivada: no lo borro", grande: "no cabe en la papelera: no lo borro",
  definitivo: "Windows lo ha borrado sin pasar por la papelera", "80070005": "no hay permiso", "80070020": "está en uso", "80070002": "ya no existe", "80270000": "está en uso o no hay permiso",
};
/** Manda cada ruta a la papelera. «destino» es donde ha quedado dentro de ella. */
export async function borrarRutas(rutas: string[]): Promise<{ error?: string; destino?: string }[]> {
  const b64 = (t: string) => Buffer.from(t, "utf8").toString("base64");
  const lineas = await porTandas(rutas, async r => `${(await medir(r)).bytes} ${b64(r)}`);
  const salida = (await powershell(RECICLAR, lineas.join("\n") + "\n")).trim().split(/\r?\n/);
  return rutas.map((_, i) => {
    const [estado, dato = ""] = (salida[i] ?? "").split(" ");
    return estado === "ok" ? { destino: Buffer.from(dato, "base64").toString("utf8") } : { error: IMPEDIMENTOS[dato] ?? `Windows no ha podido borrarlo (${dato || "sin respuesta"})` };
  });
}
/**
 * «borrados» son las rutas, como las ha pedido la página, de lo que de verdad se ha ido. «reciclar» se sustituye en las pruebas.
 */
export async function borrar(raiz: string, rutas: unknown, registro = papelera.REGISTRO, reciclar = borrarRutas) {
  const pedidas = lista(rutas);
  const origenes = await Promise.all(pedidas.map(r => elemento(raiz, r)));
  const resultados = await reciclar(origenes.map(o => o.ruta));
  const borrados: string[] = [], anotados: papelera.Borrado[] = [];
  let i = 0;
  const resultado = await porElemento(origenes, async ({ ruta, nombre, info }) => {
    const n = i++, { error, destino } = resultados[n];
    if (error) throw new Rechazo(error);
    if (await existe(ruta)) throw new Rechazo("Sigue en su sitio");
    borrados.push(pedidas[n] as string);
    const carpeta = info.isDirectory();
    if (destino) anotados.push({ id: randomUUID(), nombre, original: ruta, destino, carpeta, tamano: carpeta ? null : info.size, fecha: Date.now() });
  });
  if (anotados.length) try { await papelera.anotar(registro, anotados); }
  catch { resultado.avisos.push(...anotados.map(a => `«${a.nombre}»: borrado, pero no podré restaurarlo desde aquí`)); }
  return { ...resultado, borrados };
}

/* ---------- Abrir y pasar a la conversación ---------- */
/** Programas, guiones y archivos que pueden ejecutar algo al abrirlos: se confirman antes. */
const EJECUTABLE = /\.(exe|com|scr|pif|bat|cmd|ps1|ps1xml|psm1|psd1|vb|vbs|vbe|js|jse|ws|wsf|wsh|sct|hta|msi|msp|mst|msu|msix|msixbundle|appx|appxbundle|appinstaller|application|appref-ms|lnk|url|website|reg|inf|scf|shb|shs|cpl|msc|jar|jnlp|py|pyw|pyz|pyc|rb|pl|sh|ahk|au3|gadget|settingcontent-ms|library-ms|search-ms|searchconnector-ms|theme|themepack|deskthemepack|diagcab|chm|hlp|iso|img|vhd|vhdx|xll|wll|docm|dotm|xlsm|xlsb|xltm|xlam|pptm|potm|ppam|ppsm|accde|mde|ade|adp|dll|sys|drv|ocx)$/i;
/** El archivo real al que apunta, si lo es y está dentro de la raíz. */
async function archivo(raiz: string, relativa: unknown) {
  const { ruta, nombre } = await elemento(raiz, relativa), real = await realpath(ruta);
  if (!dentro(real, await realpath(raiz))) throw new Rechazo(FUERA);
  const info = await stat(real);
  if (!info.isFile()) throw new Rechazo("No es un archivo");
  return { nombre, real, tamano: info.size };
}
/** Con su aplicación predeterminada, como un doble clic. */
const ABRIR = `
$ErrorActionPreference = 'Stop'
$inicio = New-Object Diagnostics.ProcessStartInfo
$inicio.FileName = $env:JARVIS_RUTA
$inicio.WorkingDirectory = [IO.Path]::GetDirectoryName($env:JARVIS_RUTA)
$inicio.UseShellExecute = $true
[void][Diagnostics.Process]::Start($inicio)`;
export async function lanzar(ruta: string) { await powershell(ABRIR, "", { JARVIS_RUTA: ruta }); }
/**
 * Cómo se abre un archivo: «lanzar» o, desde el servidor, dentro de la interfaz ampliada. Con aviso, si no ha quedado donde
 * debía. «editar» lo pone en el editor, que no ejecuta nada, si se puede: entonces no hace falta confirmar ni vetar.
 */
export type Abridor = ((ruta: string) => Promise<{ aviso?: string } | void>) & { editar?: (ruta: string) => Promise<boolean> };
export async function abrir(raiz: string, relativa: unknown, confirmado: boolean, con: Abridor = lanzar): Promise<{ confirmar?: true; aviso?: string }> {
  const { nombre, real } = await archivo(raiz, relativa);
  if (!confirmado && await con.editar?.(real)) return {};
  if (!confirmado && (EJECUTABLE.test(nombre) || EJECUTABLE.test(real))) return { confirmar: true };
  return { ...await con(real) };
}
export async function adjuntar(raiz: string, relativa: unknown, adjuntos: Adjuntos) {
  const { nombre, real, tamano } = await archivo(raiz, relativa);
  if (tamano > MAXIMO_BYTES) throw new Rechazo("Pasa de 20 MB");
  return adjuntos.guardar(nombre, await readFile(real));
}

/* ---------- Manejo por Claude ---------- */
/**
 * Lo que el panel debe enseñar: la carpeta, relativa; lo elegido en ella, y las rutas de lo que se acaba de borrar. Con
 * «vaciada», solo que se ha vaciado la papelera: ni la carpeta ni la selección cambian.
 */
export type Vista = { raiz: string; ruta: string; elegidos: string[]; borrados?: string[]; vaciada?: boolean };
const MAXIMO_CONTADOS = 200;
const padreDe = (r: string) => r.split("/").slice(0, -1).join("/");
const nombreDe = (r: string) => r.split("/").at(-1)!;
/** La ruta con las mayúsculas que tiene en el disco: el panel compara los nombres tal cual. Ya debe estar comprobada. */
async function comoEsta(raiz: string, relativa: string) {
  const reales: string[] = [];
  for (const parte of relativa ? relativa.split("/") : []) {
    const nombres = await readdir(join(raiz, ...reales)).catch(() => [] as string[]);
    reales.push(nombres.find(n => n === parte) ?? nombres.find(n => n.toLowerCase() === parte.toLowerCase()) ?? parte);
  }
  return reales.join("/");
}
/** Si no se ha hecho nada y hay motivos, es un error. */
function contar(que: string, { hechos, errores, avisos }: { hechos: number; errores: string[]; avisos: string[] }) {
  if (!hechos && errores.length) throw new Rechazo(errores.join(" · "));
  return [`${que}: ${hechos}.`, errores.length && `Errores: ${errores.join(" · ")}`, avisos.length && `Avisos: ${avisos.join(" · ")}`].filter(Boolean).join("\n");
}
/** Entra en una carpeta, o en la de un archivo y lo elige, y cuenta lo que hay. */
async function mostrar(raiz: string, ruta: string, pedidos: string[], seguir: (vista: Vista) => void) {
  let carpeta = ruta, suyo: string | undefined;
  if (ruta) {
    const { ruta: completa, info } = await elemento(raiz, ruta);
    const esCarpeta = info.isSymbolicLink() ? await stat(completa).then(s => s.isDirectory(), () => false) : info.isDirectory();
    if (!esCarpeta) [carpeta, suyo] = [padreDe(ruta), nombreDe(ruta)];
  }
  const { elementos, total } = await listar(raiz, carpeta);
  carpeta = await comoEsta(raiz, carpeta);
  const elegidos = new Set<string>(), faltan: string[] = [];
  for (const pedido of [...suyo === undefined ? [] : [suyo], ...pedidos]) {
    // Un nombre suelto es de la carpeta que se muestra; una ruta, solo si lleva a ella.
    const nombre = !pedido.includes("/") || padreDe(pedido).toLowerCase() === carpeta.toLowerCase() ? nombreDe(pedido) : undefined;
    const hallado = elementos.find(e => e.nombre === nombre) ?? elementos.find(e => e.nombre.toLowerCase() === nombre?.toLowerCase());
    if (hallado) elegidos.add(hallado.nombre);
    else faltan.push(pedido);
  }
  seguir({ raiz, ruta: carpeta, elegidos: [...elegidos] });
  return JSON.stringify({
    carpeta, total, elementos: elementos.slice(0, MAXIMO_CONTADOS).map(({ nombre, carpeta, tamano }) => ({ nombre, carpeta, tamano })),
    ...faltan.length && { no_estan: faltan },
  });
}
async function abrirDocumento(raiz: string, ruta: string, seguir: (vista: Vista) => void, con: Abridor) {
  if (!ruta) return mostrar(raiz, ruta, [], seguir);
  const { ruta: completa, info } = await elemento(raiz, ruta);
  if (info.isDirectory() || info.isSymbolicLink() && await stat(completa).then(s => s.isDirectory(), () => false)) return mostrar(raiz, ruta, [], seguir);
  const real = con.editar && await archivo(raiz, ruta).then(a => a.real, () => undefined);
  if (real && await con.editar!(real)) {
    const final = await comoEsta(raiz, ruta);
    seguir({ raiz, ruta: padreDe(final), elegidos: [nombreDe(final)] });
    return `Abierto en el editor: «${nombreDe(final)}».`;
  }
  const vetado = () => new Rechazo("Ese tipo puede ejecutar algo: que lo abra el usuario con doble clic en el explorador");
  const admitido = (r: string) => DOCUMENTOS.test(extname(r));
  if (!admitido(completa)) throw vetado();
  // Si es un enlace, cuenta también lo que de verdad se abre.
  const r = await abrir(raiz, ruta, false, async real => { if (!admitido(real)) throw vetado(); return con(real); });
  if (r.confirmar) throw vetado();
  const final = await comoEsta(raiz, ruta);
  seguir({ raiz, ruta: padreDe(final), elegidos: [nombreDe(final)] });
  return [`Abierto: «${nombreDe(final)}».`, r.aviso].filter(Boolean).join(" ");
}
/** Se elige antes lo que se va a borrar, para que se vea; al terminar se avisa de lo que se ha ido. */
async function borrarViendo(raiz: string, elementos: string[], seguir: (vista: Vista) => void, registro: string, reciclar: typeof borrarRutas) {
  const halladas: string[] = [];
  for (const r of lista(elementos) as string[]) {
    await elemento(raiz, r); // si alguno no vale, no se toca ni la selección
    halladas.push(await comoEsta(raiz, r));
  }
  const rutas = [...new Set(halladas)], carpeta = padreDe(rutas[0]), suyas = rutas.filter(r => padreDe(r) === carpeta);
  seguir({ raiz, ruta: carpeta, elegidos: suyas.map(nombreDe) });
  const resultado = await borrar(raiz, rutas, registro, reciclar), { borrados } = resultado;
  if (borrados.length) seguir({ raiz, ruta: carpeta, elegidos: suyas.filter(r => !borrados.includes(r)).map(nombreDe), borrados });
  return contar("Borrados (a la papelera)", resultado);
}
/** Estaba dentro de la carpeta de trabajo: solo eso restaura o elimina Claude. «base» es la ruta real de la carpeta. */
const estabaDentro = (base: string, { original }: papelera.Borrado) => dentro(original, base) && relative(base, original) !== "";
/** Solo lo que estaba dentro de la carpeta de trabajo. */
async function papeleraDe(raiz: string, registro: string) {
  const base = await realpath(raiz);
  const suyos = (await papelera.listar(registro)).elementos.filter(e => dentro(e.lugar, base));
  return JSON.stringify({
    total: suyos.length, elementos: suyos.slice(0, MAXIMO_CONTADOS).map(({ id, nombre, lugar, fecha }) =>
      ({ id, nombre, lugar: relative(base, lugar).replaceAll("\\", "/"), fecha: new Date(fecha).toISOString() })),
  });
}
/** La configuración (lo que empieza por «.») la restaura el usuario desde la papelera. */
async function restaurarDe(raiz: string, ids: string[], seguir: (vista: Vista) => void, registro: string) {
  const base = await realpath(raiz), anotados = await papelera.leer(registro);
  const aceptados: papelera.Borrado[] = [], errores: string[] = [];
  for (const id of lista(ids)) {
    const suyos = anotados.filter(e => e.id === id);
    if (!suyos.length) errores.push("Ya no está en la lista de lo borrado");
    else if (!suyos.every(e => estabaDentro(base, e))) errores.push("No estaba dentro de la carpeta de trabajo");
    else if (suyos.some(e => relative(base, e.original).split(sep).some(p => p.startsWith("."))))
      errores.push(`«${suyos[0].nombre}»: es configuración, que lo restaure el usuario desde la papelera`);
    else aceptados.push(...suyos);
  }
  if (!aceptados.length) throw new Rechazo(errores.join(" · "));
  const resultado = await papelera.restaurar(registro, aceptados.map(e => e.id));
  const vueltos: string[] = [];
  for (const e of aceptados) if (await existe(e.original) && !await existe(e.destino)) vueltos.push(relative(base, e.original).replaceAll("\\", "/"));
  if (vueltos.length) {
    const carpeta = padreDe(vueltos[0]);
    seguir({ raiz, ruta: carpeta, elegidos: vueltos.filter(r => padreDe(r) === carpeta).map(nombreDe) });
  }
  return contar("Restaurados", { ...resultado, errores: [...errores, ...resultado.errores] });
}
/** Sin identificadores, todo lo que enseña «papeleraDe»; con ellos, solo esos. */
async function vaciarDe(raiz: string, pedidos: string[], seguir: (vista: Vista) => void, registro: string) {
  const base = await realpath(raiz);
  if (!pedidos.length) await papelera.listar(registro); // quita antes lo que ya no está en la papelera
  const anotados = await papelera.leer(registro), errores: string[] = [], avisos: string[] = [];
  const ids = !pedidos.length ? anotados.filter(e => estabaDentro(base, e)).map(e => e.id) : [...new Set(pedidos)].filter(id => {
    const suyos = anotados.filter(e => e.id === id);
    if (!suyos.length) errores.push("Ya no está en la lista de lo borrado");
    else if (!suyos.every(e => estabaDentro(base, e))) errores.push("No estaba dentro de la carpeta de trabajo");
    else return true;
    return false;
  });
  if (!ids.length && !errores.length) return "La papelera ya está vacía.";
  let hechos = 0;
  for (let i = 0; i < ids.length; i += MAXIMO_ELEMENTOS) {
    const r = await papelera.vaciar(registro, ids.slice(i, i + MAXIMO_ELEMENTOS));
    hechos += r.hechos;
    errores.push(...r.errores);
    avisos.push(...r.avisos);
  }
  if (hechos) seguir({ raiz, ruta: "", elegidos: [], vaciada: true });
  return contar("Eliminados para siempre", { hechos, errores, avisos });
}
async function actuar(
  { accion, ruta, elementos, destino, nombre }: Peticion, raiz: string, seguir: (vista: Vista) => void,
  registro: string, reciclar: typeof borrarRutas, con: Abridor,
) {
  if (accion === "mostrar") return mostrar(raiz, ruta, elementos, seguir);
  if (accion === "abrir") return abrirDocumento(raiz, ruta, seguir, con);
  if (accion === "borrar") return borrarViendo(raiz, elementos, seguir, registro, reciclar);
  if (accion === "papelera") return papeleraDe(raiz, registro);
  if (accion === "restaurar") return restaurarDe(raiz, elementos, seguir, registro);
  if (accion === "vaciar") return vaciarDe(raiz, elementos, seguir, registro);
  if (accion === "crear_carpeta" || accion === "crear_archivo") {
    await (accion === "crear_carpeta" ? crearCarpeta : crearArchivo)(raiz, ruta, nombre);
    seguir({ raiz, ruta: await comoEsta(raiz, ruta), elegidos: [nombre] });
    return `${accion === "crear_carpeta" ? "Carpeta creada" : "Archivo creado"}: «${nombre}».`;
  }
  if (accion === "renombrar") {
    const antes = await comoEsta(raiz, ruta);
    await renombrar(raiz, ruta, nombre);
    if (nombreDe(antes) === nombre) return "Ya se llama así: no he cambiado nada.";
    seguir({ raiz, ruta: padreDe(antes), elegidos: [nombre] });
    return `Renombrado: «${nombreDe(antes)}» es ahora «${nombre}».`;
  }
  const creados: string[] = [], creado = (n: string) => { creados.push(n); };
  const resultado = accion === "copiar" ? await copiar(raiz, elementos, destino, creado) : await mover(raiz, elementos, destino, rename, reciclar, creado);
  if (resultado.hechos) seguir({ raiz, ruta: await comoEsta(raiz, destino), elegidos: creados });
  return contar(accion === "copiar" ? "Copiados" : "Movidos", resultado);
}
/** Lo que hace la herramienta «explorador»; «seguir» lleva al panel. «con» se sustituye en las pruebas. */
export async function manejar(
  entrada: any, raiz: string, seguir: (vista: Vista) => void,
  registro = papelera.REGISTRO, reciclar = borrarRutas, con: Abridor = lanzar,
): Promise<string> {
  try { return await actuar(leerEntrada(entrada, raiz), raiz, seguir, registro, reciclar, con); }
  catch (e) { throw new Rechazo(motivo(e)); }
}

/* ---------- Peticiones de la página ---------- */
/** «actual» es la carpeta de trabajo: si ya no es la que la página está mostrando, no se hace nada. */
export async function atender(accion: string, datos: any, actual: string, adjuntos: Adjuntos, registro = papelera.REGISTRO, con: Abridor = lanzar): Promise<object> {
  if (typeof datos.raiz !== "string" || !isAbsolute(datos.raiz) || relative(datos.raiz, actual) !== "") throw new Rechazo("La carpeta de trabajo ha cambiado: no he hecho nada");
  try {
    if (accion === "listar") return await listar(actual, datos.ruta);
    // Lo que se confirma es lo que puede ejecutar algo: se lanza en Windows, desde su propia carpeta.
    if (accion === "abrir") return await (datos.confirmado === true ? abrir(actual, datos.ruta, true) : abrir(actual, datos.ruta, false, con));
    if (accion === "adjuntar") return await adjuntar(actual, datos.ruta, adjuntos);
    if (accion === "carpeta") return await crearCarpeta(actual, datos.ruta, String(datos.nombre)) ?? {};
    if (accion === "archivo") return await crearArchivo(actual, datos.ruta, String(datos.nombre)) ?? {};
    if (accion === "renombrar") return await renombrar(actual, datos.ruta, String(datos.nombre)) ?? {};
    if (accion === "copiar") return await copiar(actual, datos.rutas, datos.destino);
    if (accion === "mover") return await mover(actual, datos.rutas, datos.destino);
    if (accion === "borrar") return await borrar(actual, datos.rutas, registro);
    // Lo borrado no depende de la carpeta abierta: se ve, se restaura y se elimina desde cualquiera.
    if (accion === "papelera") return await papelera.listar(registro);
    if (accion === "restaurar") return await papelera.restaurar(registro, datos.ids);
    if (accion === "vaciar") return await papelera.vaciar(registro, datos.ids); // solo los que la página tenía a la vista
  } catch (e) { throw new Rechazo(motivo(e)); }
  throw new Rechazo("Acción desconocida");
}
