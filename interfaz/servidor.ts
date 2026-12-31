/**
 * Servidor local de la interfaz. Une cuatro piezas: la página, el dictado, Claude Code y la voz.
 *
 * GET  /            página
 * GET  /eventos     SSE con todo lo que ocurre
 * POST /transcribir audio float32 mono a 16 kHz -> {"texto": "..."}
 * POST /mensaje     {"texto": "..."} para Claude
 * POST /permiso     {"id": "...", "permitir": true|false, "mensaje": "...", "todo": true|false}: decide sobre algo pendiente;
 *                   con «todo», también los demás cambios de archivos del proyecto hasta que Claude termine de responder
 * POST /repetir     {"id": "...", "comando": true|false}: vuelve a preguntar en voz alta
 * POST /callar      detiene la voz e interrumpe a Claude; con {"soloVoz": true}, solo la voz
 * POST /ajustes     {"modo": "auto|resumen|completo", "voz": true|false}
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

const AQUI = import.meta.dirname;
const RAIZ = join(AQUI, "..");
const VOZ = join(RAIZ, "voz");
const PUERTO = Number(process.env.JARVIS_PUERTO ?? 8770);
const URL_VOZ = "http://127.0.0.1:8765";
const MODELO = process.env.JARVIS_MODELO ?? "sonnet";
const MODOS = ["auto", "resumen", "completo"];
const INDICACIONES = `Está hablando con el usuario por una interfaz de voz: él dicta y su respuesta se lee en alto.
Responda en una a tres frases, sin listas, tablas ni código, salvo que le pida detalle.
Puede haber errores de transcripción: deduzca lo evidente y pregunte si cambia el sentido.
Puede leer y modificar archivos del proyecto y ejecutar comandos de PowerShell.
Cada modificación y cada comando se le muestran al usuario para que los apruebe: no pida permiso de palabra antes.
Si la rechaza con una indicación, sígala. Si la rechaza sin más, no insista y pregunte qué prefiere.`;

type Pieza = "oido" | "claude" | "voz";
type Situacion = "cargando" | "lista" | "error";
const piezas: Record<Pieza, { situacion: Situacion; detalle: string }> = {
  oido: { situacion: "cargando", detalle: "Cargando Whisper" },
  claude: { situacion: "cargando", detalle: "Se inicia con el primer mensaje" },
  voz: { situacion: "cargando", detalle: "Buscando el servidor de voz" },
};

/* ---------- Eventos hacia la página ---------- */
const paginas = new Set<ServerResponse>();
function emitir(evento: object) {
  for (const p of paginas) p.write(`data: ${JSON.stringify(evento)}\n\n`);
}
function situar(pieza: Pieza, situacion: Situacion, detalle: string) {
  if (piezas[pieza].situacion === situacion && piezas[pieza].detalle === detalle) return;
  piezas[pieza] = { situacion, detalle };
  emitir({ tipo: "pieza", pieza, situacion, detalle });
}
function ajustes() {
  const archivo = join(VOZ, "MODO");
  const modo = existsSync(archivo) ? readFileSync(archivo, "utf8").trim().toLowerCase() : "auto";
  return { modo: MODOS.includes(modo) ? modo : "auto", voz: !existsSync(join(VOZ, "SILENCIO")) };
}

/* ---------- Oído ---------- */
let oido: ChildProcessWithoutNullStreams | undefined;
const esperas: ((r: { texto?: string; error?: string }) => void)[] = [];
function arrancarOido() {
  const python = join(AQUI, "oido/.venv/Scripts/python.exe");
  if (!existsSync(python)) return situar("oido", "error", "Falta el entorno: uv sync --project interfaz/oido");
  const p = spawn(python, [join(AQUI, "oido/transcriptor.py")], { windowsHide: true });
  oido = p;
  let fallo = "";
  p.stderr.on("data", d => { fallo = (fallo + d).slice(-2000); });
  p.stdin.on("error", () => {});
  createInterface({ input: p.stdout }).on("line", linea => {
    const r = JSON.parse(linea);
    if (r.listo) situar("oido", "lista", "Whisper, en este equipo");
    else esperas.shift()?.(r);
  });
  p.on("close", () => {
    oido = undefined;
    console.error(fallo);
    situar("oido", "error", "La transcripción se ha detenido");
    for (const r of esperas.splice(0)) r({ error: "La transcripción se ha detenido" });
  });
}
function transcribir(audio: Buffer) {
  return new Promise<{ texto?: string; error?: string }>(r => {
    if (!oido) return r({ error: "La transcripción no está disponible" });
    const tamano = Buffer.alloc(4);
    tamano.writeUInt32LE(audio.length);
    esperas.push(r);
    oido.stdin.write(tamano);
    oido.stdin.write(audio);
  });
}

/* ---------- Permisos ---------- */
function pedirPermiso(id: string, herramienta: string, entrada: any) {
  const ruta = resolve(RAIZ, String(entrada.file_path ?? entrada.path ?? "."));
  const relativa = relative(RAIZ, ruta);
  const fuera = relativa.startsWith("..") || /^[a-z]:/i.test(relativa);
  let antes = "", despues = "", nota = "";
  if (herramienta === "Edit") {
    antes = String(entrada.old_string ?? "");
    despues = String(entrada.new_string ?? "");
    if (entrada.replace_all) nota = "Se cambiarán todas las apariciones de este texto en el archivo.";
  } else if (herramienta === "Write") {
    const existe = existsSync(ruta);
    if (existe) antes = readFileSync(ruta, "utf8");
    despues = String(entrada.content ?? "");
    nota = existe ? "Se reescribirá el archivo entero." : "Es un archivo nuevo.";
  } else if (herramienta === "PowerShell") {
    despues = String(entrada.command ?? "");
    if (entrada.description) nota = `Según Claude: ${entrada.description}`;
    if (entrada.run_in_background) nota = `Se ejecutará en segundo plano. ${nota}`.trim();
  } else despues = JSON.stringify(entrada, null, 2);
  if (fuera) nota = `Está fuera del proyecto. ${nota}`.trim();
  const archivo = herramienta === "PowerShell" ? "un comando" : fuera ? ruta : relativa.replaceAll("\\", "/");
  // La configuración (.git, .claude, .mcp.json…) y los comandos se consultan siempre.
  const corriente = (herramienta === "Edit" || herramienta === "Write") && !fuera && !relativa.split(/[\\/]/).some(p => p.startsWith("."));
  if (todoPermitido && corriente) {
    emitir({ tipo: "permitido", archivo });
    return responderPermiso(id, { behavior: "allow", updatedInput: entrada });
  }
  const permiso = { id, herramienta, archivo, antes, despues, nota, entrada };
  permisos.set(id, permiso);
  emitir({ tipo: "permiso", permiso: paraLaPagina(permiso) });
  const nombre = archivo.split(/[\\/]/).at(-1);
  if (herramienta === "PowerShell") hablar(`Quiero ejecutar un comando. ${entrada.description ?? ""}. Si está de acuerdo, diga: permítelo.`);
  else hablar(`Quiero ${herramienta === "Edit" ? "modificar" : herramienta === "Write" ? "escribir" : "usar"} ${nombre}. ¿Me lo permite?${explicado ? "" : " Diga sí, no, o sí a todo."}`);
  explicado = true;
}
function responderPermiso(id: string, response: object) {
  escribirAClaude({ type: "control_response", response: { subtype: "success", request_id: id, response } });
}
function decidir(id: string, permitir: boolean, mensaje: string, todo = false) {
  const permiso = permisos.get(id);
  if (!permiso) return false;
  retirarPermiso(id);
  if (permitir && todo) todoPermitido = true;
  responderPermiso(id, permitir
    ? { behavior: "allow", updatedInput: permiso.entrada }
    : { behavior: "deny", message: mensaje ? `El usuario ha rechazado esta acción y dice: ${mensaje}` : "El usuario ha rechazado esta acción." });
  return true;
}
function retirarPermiso(id: string) {
  if (permisos.delete(id)) emitir({ tipo: "permiso-resuelto", id });
}

/* ---------- Claude ---------- */
let claude: ChildProcessWithoutNullStreams | undefined;
type Permiso = { id: string; herramienta: string; archivo: string; antes: string; despues: string; nota: string; entrada: any };
const permisos = new Map<string, Permiso>(); // cambios a la espera de la decisión del usuario
let todoPermitido = false; // «sí a todo»: vale para la petición en curso y solo para archivos del proyecto
let explicado = false; // ya se ha dicho en voz alta qué se puede contestar
const paraLaPagina = ({ entrada, ...p }: Permiso) => p;
let sesion = "";
const turnos: { descartado: boolean }[] = []; // mensajes sin respuesta todavía
function arrancarClaude() {
  // Entorno limpio: usa la suscripción iniciada en Claude Code, nunca una clave de API de pago.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/.test(k)));
  const p = spawn("claude", [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--model", MODELO, "--tools", "Read,Glob,Grep,Edit,Write,PowerShell", "--strict-mcp-config",
    // Sin esta regla, los comandos de solo lectura o ya permitidos en los ajustes no se consultarían.
    "--settings", JSON.stringify({ permissions: { ask: ["PowerShell"] } }),
    // Cada cambio y cada comando se consultan con el usuario a través de pedirPermiso.
    "--permission-mode", "manual", "--permission-prompt-tool", "stdio",
    "--append-system-prompt", INDICACIONES,
    ...(sesion ? ["--resume", sesion] : []),
  ], { cwd: RAIZ, env, windowsHide: true });
  claude = p;
  let fallo = "";
  p.stderr.on("data", d => { fallo = (fallo + d).slice(-2000); });
  p.stdin.on("error", () => {});
  p.on("error", () => situar("claude", "error", "No se encuentra el programa claude"));
  createInterface({ input: p.stdout }).on("line", linea => {
    let m: any;
    try { m = JSON.parse(linea); } catch { return; }
    if (m.type === "system" && m.subtype === "init") {
      sesion = m.session_id;
      situar("claude", "lista", m.model);
    } else if (m.type === "assistant") {
      for (const b of m.message.content) if (b.type === "tool_use") emitir({ tipo: "actividad", herramienta: b.name });
    } else if (m.type === "control_request" && m.request.subtype === "can_use_tool") {
      try { pedirPermiso(m.request_id, m.request.tool_name, m.request.input); } catch (e) {
        // Si no se puede mostrar el cambio, no se permite.
        permisos.delete(m.request_id);
        responderPermiso(m.request_id, { behavior: "deny", message: `No se ha podido mostrar el cambio: ${e}` });
      }
    } else if (m.type === "control_cancel_request") {
      retirarPermiso(m.request_id);
    } else if (m.type === "result") {
      todoPermitido = explicado = false;
      const bien = m.subtype === "success" && !m.is_error;
      if (!turnos.shift()?.descartado) emitir({ tipo: "respuesta", bien, texto: String(m.result ?? m.errors?.join(" ") ?? "Claude no ha podido responder") });
    }
  });
  p.on("close", codigo => {
    if (claude !== p) return;
    claude = undefined;
    turnos.length = 0;
    todoPermitido = explicado = false;
    for (const id of [...permisos.keys()]) retirarPermiso(id);
    if (codigo) {
      console.error(fallo);
      situar("claude", "error", "Claude se ha detenido");
      emitir({ tipo: "respuesta", bien: false, texto: "Claude se ha detenido. " + fallo.trim().split("\n").at(-1) });
    }
  });
}
function escribirAClaude(mensaje: object) {
  claude?.stdin.write(JSON.stringify(mensaje) + "\n");
}
function preguntar(texto: string) {
  if (!claude) arrancarClaude();
  turnos.push({ descartado: false });
  escribirAClaude({ type: "user", message: { role: "user", content: [{ type: "text", text: texto }] } });
}
async function callar(soloVoz: boolean) {
  if (!soloVoz) todoPermitido = false;
  if (turnos.length && !soloVoz) {
    for (const id of [...permisos.keys()]) decidir(id, false, "");
    for (const t of turnos) t.descartado = true;
    escribirAClaude({ type: "control_request", request_id: `parar-${Date.now()}`, request: { subtype: "interrupt" } });
  }
  await fetch(`${URL_VOZ}/callar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
}

// Las respuestas las leen los hooks; esto es para los avisos de la propia interfaz.
// Callan a las demás voces: una pregunta no puede quedarse esperando detrás de otra respuesta.
async function hablar(texto: string) {
  if (!ajustes().voz) return;
  const pedir = (ruta: string, datos: object) => fetch(URL_VOZ + ruta, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) });
  try { await pedir("/callar", {}); await pedir("/hablar", { texto, sesion }); } catch { /* sin voz, la petición sigue en pantalla */ }
}

/* ---------- Voz: la reproducen los hooks y el servidor de voz; aquí solo se escucha qué suena ---------- */
// Se adelanta al hook: así el modelo se carga mientras el usuario habla.
async function despertarVoz() {
  if (!ajustes().voz || await fetch(`${URL_VOZ}/estado`).then(() => true, () => false)) return;
  spawn(join(VOZ, ".venv/Scripts/python.exe"), ["-c", "import hook_stop; hook_stop.arrancar()"], { cwd: VOZ, windowsHide: true, stdio: "ignore" })
    .on("error", () => situar("voz", "error", "Falta el entorno: uv sync --project voz"));
}
async function seguirVoz() {
  for (;;) {
    try {
      const { listo } = await (await fetch(`${URL_VOZ}/estado`)).json() as { listo: boolean };
      if (!listo) situar("voz", "cargando", "Cargando el modelo de voz");
      else {
        const r = await fetch(`${URL_VOZ}/sonido`);
        if (!r.ok || !r.headers.get("content-type")?.startsWith("text/event-stream")) situar("voz", "error", "El servidor de voz es antiguo: reinícielo");
        else {
          situar("voz", "lista", "Qwen3-TTS, en este equipo");
          for await (const linea of createInterface({ input: Readable.fromWeb(r.body as any) }))
            if (linea.startsWith("data: ")) {
              const e = JSON.parse(linea.slice(6));
              emitir({ ...e, tipo: "voz", fase: e.tipo, propia: e.sesion === sesion });
            }
        }
      }
    } catch { /* se vuelve a intentar */ }
    if (piezas.voz.situacion === "lista" || piezas.voz.detalle.startsWith("Buscando")) situar("voz", "cargando", "Dormida: despierta con el próximo mensaje");
    await new Promise(r => setTimeout(r, 1000));
  }
}

/* ---------- Página ---------- */
const WEB: Record<string, [string, string]> = {
  "/": ["index.html", "text/html"],
  "/estilos.css": ["estilos.css", "text/css"],
  "/escena.ts": ["escena.ts", "text/javascript"],
  "/respuesta.ts": ["respuesta.ts", "text/javascript"],
  "/principal.ts": ["principal.ts", "text/javascript"],
};
async function cuerpo(req: IncomingMessage, maximo: number) {
  const partes: Buffer[] = [];
  let total = 0;
  for await (const p of req) {
    total += p.length;
    if (total > maximo) throw new Error("Petición demasiado grande");
    partes.push(p);
  }
  return Buffer.concat(partes);
}
function responder(res: ServerResponse, codigo: number, datos: object) {
  res.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(datos));
}

const servidor = createServer(async (req, res) => {
  // Impide que otra página abierta en el navegador hable con Claude o lea la conversación.
  const origen = req.headers.origin;
  if (req.headers.host !== `127.0.0.1:${PUERTO}` || (origen && origen !== `http://127.0.0.1:${PUERTO}`) || (req.method === "POST" && !origen))
    return responder(res, 403, { error: "Origen no permitido" });
  const ruta = (req.url ?? "/").split("?")[0];
  try {
    if (req.method === "GET" && WEB[ruta]) {
      const [archivo, tipo] = WEB[ruta];
      const texto = readFileSync(join(AQUI, "web", archivo), "utf8");
      res.writeHead(200, { "Content-Type": `${tipo}; charset=utf-8`, "Cache-Control": "no-store" });
      return res.end(archivo.endsWith(".ts") ? stripTypeScriptTypes(texto) : texto);
    }
    if (req.method === "GET" && ruta === "/eventos") {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" });
      paginas.add(res);
      req.on("close", () => paginas.delete(res));
      return res.write(`data: ${JSON.stringify({ tipo: "inicio", piezas, ajustes: ajustes(), permisos: [...permisos.values()].map(paraLaPagina) })}\n\n`);
    }
    if (req.method !== "POST") return responder(res, 404, { error: "Ruta desconocida" });
    if (ruta === "/transcribir") {
      despertarVoz();
      const audio = await cuerpo(req, 16000 * 4 * 180); // tres minutos
      if (audio.length % 4) return responder(res, 400, { error: "Audio no válido" });
      return responder(res, 200, await transcribir(audio));
    }
    const datos = JSON.parse((await cuerpo(req, 100_000)).toString() || "{}");
    if (ruta === "/mensaje") {
      const texto = String(datos.texto ?? "").trim();
      if (!texto) return responder(res, 400, { error: "Mensaje vacío" });
      preguntar(texto);
      return responder(res, 202, { ok: true });
    }
    if (ruta === "/callar") { await callar(datos.soloVoz === true); return responder(res, 200, { ok: true }); }
    if (ruta === "/permiso") {
      const hecho = decidir(String(datos.id), datos.permitir === true, String(datos.mensaje ?? "").trim(), datos.todo === true);
      return responder(res, hecho ? 200 : 409, hecho ? { ok: true } : { error: "Ese permiso ya no está pendiente" });
    }
    if (ruta === "/repetir") {
      if (!permisos.has(String(datos.id))) return responder(res, 409, { error: "Ese permiso ya no está pendiente" });
      hablar(datos.comando === true ? "Para ejecutarlo, diga: permítelo. Si no, diga: no." : "No le he entendido. ¿Lo hago, sí o no?");
      return responder(res, 200, { ok: true });
    }
    if (ruta === "/ajustes") {
      if (MODOS.includes(datos.modo)) writeFileSync(join(VOZ, "MODO"), datos.modo);
      if (datos.voz === true) rmSync(join(VOZ, "SILENCIO"), { force: true });
      if (datos.voz === false) writeFileSync(join(VOZ, "SILENCIO"), "");
      return responder(res, 200, ajustes());
    }
    responder(res, 404, { error: "Ruta desconocida" });
  } catch (e) {
    if (!res.headersSent) responder(res, 400, { error: String(e) });
  }
});
servidor.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? "La interfaz ya está en marcha." : e);
  process.exit(1);
});
// Abierto desde la ventana de escritorio, termina con ella.
if (process.env.JARVIS_VENTANA) process.stdin.resume().on("close", () => process.exit(0));
servidor.listen(PUERTO, "127.0.0.1", () => {
  console.log(`Jarvis está en http://127.0.0.1:${PUERTO}`);
  arrancarOido();
  despertarVoz();
  seguirVoz();
});
