/**
 * Genera el instalador de Windows: pnpm -C interfaz instalador
 *
 * Reúne la ventana, los archivos del programa, Node y uv. Node y uv se descargan de sus sitios oficiales y se comprueba
 * su hash. Lo pesado no va dentro: lo descarga Jarvis la primera vez que se abre (preparacion.ts).
 *
 * Con --prueba genera otra aplicación, «Jarvis Prueba», que puede convivir con la instalada.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

const AQUI = import.meta.dirname, INTERFAZ = join(AQUI, ".."), RAIZ = join(INTERFAZ, "..");
const DESCARGAS = join(AQUI, "descargas"), DESTINO = join(INTERFAZ, "src-tauri/target/instalador");
const PRUEBA = process.argv.includes("--prueba");

// Al cambiar de versión hay que copiar aquí el hash que publica cada proyecto.
const NODE = { version: "26.15.1", sha256: "b1ace379282a421fdd144e7b4b6870bec23daba268f8919e3405b307d7c5500e" }; // win-x64/node.exe, en SHASUMS256.txt
const UV = { version: "0.12.5", sha256: "4c4d49d8738847d9b71ba319e49a5688c93eac0fe6204b1df24e98528dddf39a" }; // el .zip, en su .sha256

/** Lo que se instala, y nada más: ni entornos, ni modelos, ni registros, ni ajustes. */
const ARCHIVOS = [
  ...["package.json", "servidor.ts", "adjuntos.ts", "agentes.ts", "carpetas.ts", "cuentas.ts", "escritorio.ts", "escenario.ts", "editor.ts", "notas.ts", "explorador.ts", "limite.ts", "mcp.ts", "memoria.ts", "modelos.ts", "papelera.ts","preparacion.ts", "proyectos.ts", "sandbox.ts", "sandbox-tar.ts", "uso.ts", "worktrees.ts", "zona.ts", "personalidad.md",
    "web/figura.html", "web/panel.html", "web/haz.html","web/figura.ts", "web/panel.ts", "web/puente.ts", "web/cambio.ts", "web/placa.ts", "web/placas.ts", "web/ficha.ts",
    "web/index.html", "web/preparacion.html", "web/estilos.css", "web/principal.ts", "web/archivos.ts", "web/explorador.ts", "web/papelera.ts","web/anillo.ts", "web/escena.ts", "web/hologramas.ts", "web/capsula.ts", "web/microfono.ts", "web/respuesta.ts", "web/preparacion.ts", "web/escenario.ts", "web/haz-programa.ts", "web/editor.ts", "web/codemirror.js",
    "oido/transcriptor.py", "oido/pyproject.toml", "oido/uv.lock"].map(a => `interfaz/${a}`),
  ...["datos.py", "hook_stop.py", "hook_callar.py", "servidor.py", "pronunciacion.json", "rapido/motor.py", "rapido/pyproject.toml", "rapido/uv.lock", "ref/referencia.mp3"].map(a => `voz/${a}`),
];

function fallar(mensaje: string): never {
  console.error(mensaje);
  process.exit(1);
}
function comprobarArchivos() {
  const faltan = ARCHIVOS.filter(a => !existsSync(join(RAIZ, a)));
  if (faltan.length) fallar(`Faltan archivos: ${faltan.join(", ")}`);
  // Un módulo nuevo que no esté en la lista dejaría el programa instalado sin arrancar.
  for (const a of ARCHIVOS.filter(a => a.endsWith(".ts")))
    for (const [, modulo] of readFileSync(join(RAIZ, a), "utf8").matchAll(/from "(\.[^"]+)"/g)) {
      const ruta = posix.join(posix.dirname(a), modulo);
      if (!ARCHIVOS.includes(ruta)) fallar(`${a} usa ${ruta}, que no está en la lista de archivos del instalador.`);
    }
}
async function descargar(url: string, nombre: string, sha256: string) {
  const destino = join(DESCARGAS, nombre), huella = (datos: Buffer) => createHash("sha256").update(datos).digest("hex");
  if (existsSync(destino) && huella(readFileSync(destino)) === sha256) return destino;
  console.log(`Descargando ${url}`);
  const r = await fetch(url);
  if (!r.ok) fallar(`No se ha podido descargar: respuesta ${r.status}`);
  const datos = Buffer.from(await r.arrayBuffer());
  if (huella(datos) !== sha256) fallar(`El hash de ${url} no es el esperado: no se usa.`);
  mkdirSync(DESCARGAS, { recursive: true });
  writeFileSync(`${destino}.parcial`, datos);
  renameSync(`${destino}.parcial`, destino);
  return destino;
}

comprobarArchivos();
const node = await descargar(`https://nodejs.org/dist/v${NODE.version}/win-x64/node.exe`, `node-${NODE.version}.exe`, NODE.sha256);
const zip = await descargar(`https://github.com/astral-sh/uv/releases/download/${UV.version}/uv-x86_64-pc-windows-msvc.zip`, `uv-${UV.version}.zip`, UV.sha256);
const carpetaUv = join(DESCARGAS, `uv-${UV.version}`);
mkdirSync(carpetaUv, { recursive: true });
// El tar que trae Windows abre archivos .zip.
if (spawnSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32\\tar.exe"), ["-xf", zip, "-C", carpetaUv, "uv.exe"], { stdio: "inherit" }).status) fallar("No se ha podido abrir el archivo de uv.");

const barras = (ruta: string) => ruta.replaceAll("\\", "/");
const configuracion = {
  ...(PRUEBA ? { productName: "Jarvis Prueba", mainBinaryName: "jarvis-prueba", identifier: "local.jarvis.prueba" } : {}),
  bundle: {
    active: true,
    targets: ["nsis"],
    resources: {
      ...Object.fromEntries(ARCHIVOS.map(a => [barras(join(RAIZ, a)), `programa/${a}`])),
      [barras(node)]: "programa/bin/node.exe",
      [barras(join(carpetaUv, "uv.exe"))]: "programa/bin/uv.exe",
    },
    windows: { nsis: { installMode: "currentUser", languages: ["Spanish"], installerIcon: "icons/icon.ico", installerHooks: barras(join(AQUI, "ganchos.nsh")) } },
  },
};
// Carpeta de compilación propia: así no se toca el ejecutable que se usa desde el repositorio, que puede estar abierto.
const { status } = spawnSync(process.execPath, [join(INTERFAZ, "node_modules/@tauri-apps/cli/tauri.js"), "build", "--config", JSON.stringify(configuracion)],
  { cwd: INTERFAZ, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: PRUEBA ? `${DESTINO}-prueba` : DESTINO } });
if (status) process.exit(status);
console.log(`\nInstalador en ${join(PRUEBA ? `${DESTINO}-prueba` : DESTINO, "release/bundle/nsis")}`);
