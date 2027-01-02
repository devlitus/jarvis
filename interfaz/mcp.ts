/**
 * Servidores MCP de Jarvis: Blender, ComfyUI y los dos propios, el escritorio (escritorio.ts) y el sandbox (sandbox.ts), y ninguno más.
 *
 * Un servidor MCP es un programa que ofrece herramientas a Claude. Aquí se localizan en el equipo y se decide
 * qué herramientas se usan sin preguntar. Lo que no figure en ACCIONES se consulta siempre: así, una actualización
 * que traiga herramientas nuevas no las autoriza sola.
 */
import { existsSync, globSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, extname, join, relative, resolve } from "node:path";
import { rutaReal } from "./cuentas.ts";
import { leerEntrada, type Peticion } from "./explorador.ts";

export type Servidor = "blender" | "comfyui" | "escritorio" | "sandbox";
export const SERVIDORES: Record<Servidor, string> = { blender: "Blender", comfyui: "ComfyUI", escritorio: "el escritorio", sandbox: "el sandbox" };

/* ---------- Localización ---------- */
// La extensión abre Blender en segundo plano sin darle una entrada propia: en Windows hereda la del servidor y se bloquea
// dos minutos. Se arranca con esa entrada cerrada, sin tocar la extensión, que se sobrescribe al actualizarse.
const ARRANQUE_BLENDER = "import subprocess as s; r = s.run; s.run = lambda *a, **k: r(*a, **({} if 'input' in k else {'stdin': s.DEVNULL}) | k); from blmcp import main; main()";
/** El archivo más reciente que cumple el patrón. */
function buscar(carpeta: string | undefined, patron: string) {
  if (!carpeta || !existsSync(carpeta)) return;
  return globSync(patron, { cwd: carpeta }).map(r => join(carpeta, r)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}
function localizar(servidor: "blender" | "comfyui") {
  const { LOCALAPPDATA, APPDATA, ProgramFiles, PATH = "" } = process.env;
  if (servidor === "blender") {
    // La extensión vive en una carpeta con el identificador del perfil de Claude, que puede cambiar: se busca, no se fija.
    const programa = "Claude Extensions/ant.dir.gh.blender.blender-mcp/.venv/Scripts/blender-mcp.exe";
    const command = process.env.JARVIS_BLENDER_MCP || buscar(LOCALAPPDATA && join(LOCALAPPDATA, "Claude-Data"), `*/${programa}`) || buscar(APPDATA && join(APPDATA, "Claude"), programa);
    const blender = process.env.BLENDER_PATH || buscar(ProgramFiles && join(ProgramFiles, "Blender Foundation"), "Blender */blender.exe");
    const env: Record<string, string> = blender ? { BLENDER_PATH: blender } : {}; // para abrir archivos .blend en segundo plano
    const python = command && join(dirname(command), "python.exe");
    return python && existsSync(python) ? { command: python, args: ["-c", ARRANQUE_BLENDER], env } : { command, args: [], env };
  }
  const command = process.env.JARVIS_COMFY_MCP
    || PATH.split(delimiter).filter(Boolean).map(c => join(c, "comfy-mcp.exe")).find(r => existsSync(r))
    || buscar(LOCALAPPDATA && join(LOCALAPPDATA, "Programs/Python"), "Python3*/Scripts/comfy-mcp.exe");
  const comfy = command && join(dirname(command), "comfy.exe");
  return { command, args: [], env: comfy && existsSync(comfy) ? { COMFY_BIN: comfy } : {} };
}
/** Configuración para `--mcp-config` con los servidores encontrados, y cuáles faltan. Los propios están en «direccion»; el escritorio, si lo hay. */
export function prepararMcp(direccion: string, escritorio: boolean) {
  const mcpServers: Record<string, object> = {}, faltan: Servidor[] = [];
  // Sus herramientas están siempre a la vista: son pocas, y buscarlas retrasaría cada «abre…».
  const propio = (ruta: string) => ({ type: "http", url: direccion + ruta, headers: { Origin: direccion }, alwaysLoad: true });
  if (escritorio) mcpServers.escritorio = propio("/mcp");
  else faltan.push("escritorio");
  mcpServers.sandbox = propio("/mcp/sandbox"); // si falta Ubuntu o Docker, lo dice al usarlo
  for (const s of ["blender", "comfyui"] as const) {
    const { command, args, env } = localizar(s);
    if (command && existsSync(command)) mcpServers[s] = { command, args, env };
    else faltan.push(s);
  }
  return { config: JSON.stringify({ mcpServers }), faltan };
}

/* ---------- Qué hace cada herramienta y cuáles se consultan ---------- */
type Entrada = Record<string, any>;
type Accion = { titulo: string | ((e: Entrada) => string); /** Por qué se consulta; vacío si se usa sin preguntar. */ motivo?: string | ((e: Entrada, c: Contexto) => string) };
type Contexto = { raiz: string; amplia: boolean; /** Carpeta propia de Jarvis para lo que genera ComfyUI. */ salida: string; recuperable: (ruta: string) => boolean; protegido: (ruta: string) => boolean; /** La carpeta tiene dentro algo protegido. */ conProtegidos: (carpeta: string) => boolean; /** Por qué se consulta un uso del sandbox. */ sandbox: (e: Entrada) => string };

const corto = (x: unknown, maximo = 80) => { const t = String(x ?? "").replace(/\s+/g, " ").trim(); return t.length > maximo ? t.slice(0, maximo) + "…" : t; };
const archivo = (x: unknown) => corto(basename(String(x ?? "")));
const con = (accion: string, dato: string) => dato ? `${accion}: ${dato}` : accion;
const ruta = (x: unknown, c: Contexto) => resolve(c.raiz, String(x ?? "").replace(/^~(?=[\\/]|$)/, () => homedir()));
/** Mismo criterio que con Edit y Write: la configuración y lo de fuera del proyecto se consultan. */
function ajeno(r: string, c: Contexto) {
  if (c.protegido(r)) return "Ese archivo decide los permisos de Jarvis.";
  const enSalida = relative(c.salida, r);
  if (!enSalida.startsWith("..") && !/^[a-z]:/i.test(enSalida)) return "";
  if (c.amplia) return "La carpeta abierta es muy amplia.";
  const partes = relative(c.raiz, r).split(/[\\/]/);
  return /^[a-z]:$/i.test(partes[0]) || partes.some(p => p.startsWith(".")) ? "Escribe fuera del proyecto o en su configuración." : "";
}
function sobrescribe(x: unknown, c: Contexto) {
  const r = ruta(x, c);
  return ajeno(r, c) || (existsSync(r) && !c.recuperable(r) ? "Sobrescribe un archivo que no está guardado en Git." : "");
}
const gasta = (e: Entrada) => e.confirm_spend ? "Autoriza a gastar créditos de pago." : ""; // sin esto, comfy-cli rechaza los nodos de pago
const consulta = (titulo: string): Accion => ({ titulo });
const CODIGO = "El código puede modificar o borrar cualquier cosa, también archivos.";

/** Lo que el explorador cambia se mira con las mismas rutas que usará: cada origen, la carpeta de destino y dónde acaba cada cosa. */
function delExplorador(e: Entrada, c: Contexto) {
  let p: Peticion;
  try { p = leerEntrada(e, c.raiz); } catch { return "No entiendo bien la petición al explorador."; }
  const { accion, ruta, elementos, destino, nombre } = p;
  if (accion === "mostrar" || accion === "abrir" || accion === "papelera" || accion === "restaurar") return "";
  if (accion === "borrar") return "Irá a la papelera de Windows.";
  if (accion === "vaciar") return "Se eliminará para siempre: no se podrá restaurar.";
  const unir = (carpeta: string, n: string) => carpeta ? `${carpeta}/${n}` : n;
  const nombreDe = (r: string) => r.split("/").at(-1)!, padre = ruta.split("/").slice(0, -1).join("/");
  // «movidos» son los que dejan de estar donde estaban, o los que acaban en un sitio nuevo: si dentro hay algo protegido, se consulta.
  let rutas: string[], movidos: string[] = [];
  if (accion === "crear_carpeta" || accion === "crear_archivo") rutas = [ruta, unir(ruta, nombre)];
  else if (accion === "renombrar") {
    movidos = [ruta, unir(padre, nombre)];
    rutas = [...movidos, padre];
  } else if (accion === "copiar" || accion === "mover") {
    const finales = elementos.map(r => unir(destino, nombreDe(r)));
    movidos = accion === "mover" ? [...elementos, ...finales] : finales;
    rutas = [...elementos, destino, ...finales];
  } else return "Es una acción que no conozco.";
  // Cada una tal como llega y también resuelta: un enlace o un nombre corto pueden llevar a la configuración.
  const real = { ...c, raiz: rutaReal(c.raiz) };
  for (const r of rutas) {
    const completa = resolve(c.raiz, r), motivo = ajeno(completa, c) || ajeno(rutaReal(completa), real);
    if (motivo) return motivo;
  }
  return movidos.some(r => c.conProtegidos(resolve(c.raiz, r))) ? "Contiene archivos que deciden los permisos de Jarvis." : "";
}
function tituloExplorador(e: Entrada) {
  const texto = (x: unknown) => typeof x === "string" ? x : "";
  const ruta = texto(e.ruta), nombre = texto(e.nombre), elementos = Array.isArray(e.elementos) ? e.elementos.map(texto) : [];
  const cuantos = elementos.length === 1 ? "1 elemento" : `${elementos.length} elementos`, uno = elementos.length === 1 ? corto(elementos[0]) : cuantos;
  const en = (carpeta: unknown) => corto(carpeta) || "la carpeta de trabajo";
  switch (e.accion) {
    case "mostrar": return `Mostrar ${en(ruta)} en el explorador`;
    case "abrir": return con("Abrir", corto(ruta));
    case "crear_carpeta": return `Crear la carpeta ${corto(nombre)} en ${en(ruta)}`;
    case "crear_archivo": return `Crear el archivo ${corto(nombre)} en ${en(ruta)}`;
    case "renombrar": return `Renombrar ${corto(ruta)} a ${corto(nombre)}`;
    case "copiar": return `Copiar ${uno} a ${en(e.destino)}`;
    case "mover": return `Mover ${uno} a ${en(e.destino)}`;
    case "borrar": return con(elementos.length > 3 ? `Borrar ${cuantos}` : "Borrar", corto(elementos.join(", ")));
    case "papelera": return "Consultar lo borrado";
    case "restaurar": return `Restaurar ${cuantos}`;
    case "vaciar": return elementos.length ? `Eliminar para siempre ${cuantos}` : "Vaciar la papelera del explorador";
    default: return "Usar el explorador";
  }
}

const LADOS = (e: Entrada) => e.lado === "izquierda" || e.lado === "derecha" ? `a la ${e.lado}` : "";
const ACCIONES: Record<Servidor, Record<string, Accion>> = {
  // escritorio.ts solo abre programas del menú Inicio, sin argumentos, carpetas y documentos, y solo cierra lo que ha abierto él,
  // como con su botón: si hay algo sin guardar, pregunta el propio programa.
  escritorio: {
    // Solo dentro de la carpeta de trabajo y sin sobrescribir (explorador.ts).
    explorador: { titulo: tituloExplorador, motivo: delExplorador },
    abrir: { titulo: e => `${con("Abrir", corto(e.que))} ${LADOS(e)}`.trim() },
    // Solo crea, sin sobrescribir, en la carpeta de notas (notas.ts).
    nota: { titulo: e => e.accion === "listar" ? "Consultar las notas" : con("Crear una nota", corto(e.nombre)) },
    cerrar: consulta("Cerrar algo que ha abierto Jarvis"),
    audio: { titulo: e => e.accion === "pausar" ? "Pausar el audio" : "Reproducir el audio" },
    ventanas: consulta("Consultar las ventanas abiertas"),
    colocar: { titulo: e => `Colocar una ventana ${LADOS(e)}`.trim() },
    interfaz: { titulo: e => e.forma === "compacta" ? "Cerrar la interfaz ampliada" : "Abrir la interfaz ampliada" },
    dejar_solo: consulta("Minimizar las demás ventanas"),
    // El servidor decide antes si se consulta: a una carpeta reciente se cambia sin preguntar.
    proyecto: { titulo: e => con("Cambiar de proyecto", corto(e.nombre)), motivo: "Podré modificar sus archivos sin preguntar." },
  },
  // Sin red y con archivos del proyecto no se consulta: nada de lo que haga sale del contenedor.
  sandbox: {
    ejecutar: {
      titulo: e => con(e.preparacion ? "Instalar paquetes y ejecutar en el sandbox" : "Ejecutar en el sandbox", corto(e.preparacion ? `${e.preparacion}; ${e.orden}` : e.orden)),
      motivo: (e, c) => c.sandbox(e),
    },
  },
  blender: {
    execute_blender_code: { titulo: "Ejecutar código en Blender", motivo: CODIGO },
    execute_blender_code_for_cli: { titulo: e => con("Ejecutar código en Blender sobre un archivo", archivo(e.blend_file)), motivo: CODIGO },
    get_objects_summary: consulta("Consultar los objetos de la escena de Blender"),
    get_object_detail_summary: { titulo: e => con("Consultar un objeto de Blender", corto(e.name)) },
    ...Object.fromEntries(Object.entries({
      datablocks: "Consultar el contenido del archivo de Blender", missing_files: "Buscar archivos que faltan en Blender",
      of_linked_libraries: "Consultar las bibliotecas enlazadas de Blender", path_info: "Consultar la ruta del archivo de Blender",
      usage_guess: "Consultar el uso del archivo de Blender",
    }).flatMap(([n, titulo]) => [
      [`get_blendfile_summary_${n}`, consulta(titulo)],
      [`get_blendfile_summary_${n}_for_cli`, { titulo: (e: Entrada) => con(titulo, archivo(e.blend_file)) }],
    ])),
    get_python_api_docs: consulta("Consultar la documentación de Blender"),
    search_api_docs: consulta("Consultar la documentación de Blender"),
    search_manual_docs: consulta("Consultar el manual de Blender"),
    get_screenshot_of_area_as_image: consulta("Capturar una zona de Blender"),
    get_screenshot_of_window_as_image: consulta("Capturar la ventana de Blender"),
    get_screenshot_of_window_as_json: consulta("Consultar la ventana de Blender"),
    // Cambian lo que se ve, no la escena; con allow_edits muestran objetos ocultos o duplican un espacio de trabajo.
    jump_to_tab_by_name: { titulo: e => con("Cambiar de pestaña en Blender", corto(e.name)) },
    jump_to_tab_by_space_type: { titulo: e => con("Cambiar de pestaña en Blender", corto(e.space_type)) },
    jump_to_view3d_object_by_name: { titulo: e => con("Enfocar un objeto en Blender", corto(e.name)) },
    jump_to_view3d_object_data_by_name: { titulo: e => con("Enfocar un objeto en Blender", corto(e.name)) },
    // Escriben solo en la carpeta temporal de Blender, sea cual sea la ruta pedida.
    render_thumbnail_to_path: consulta("Renderizar una miniatura en Blender"),
    render_viewport_to_path: consulta("Renderizar la escena de Blender"),
  },
  comfyui: {
    server_info: consulta("Consultar el estado de ComfyUI"),
    system_stats: consulta("Consultar la memoria de ComfyUI"),
    get_logs: consulta("Consultar el registro de ComfyUI"),
    which: consulta("Consultar la instalación de ComfyUI"),
    discover: consulta("Consultar las funciones de ComfyUI"),
    auth_status: consulta("Consultar la cuenta de ComfyUI"),
    auth_login: { titulo: "Iniciar sesión en la cuenta de pago de ComfyUI", motivo: "Con la sesión iniciada se pueden gastar créditos." },
    list_partner_models: consulta("Consultar los modelos de pago de ComfyUI"),
    partner_model_schema: consulta("Consultar un modelo de pago de ComfyUI"),
    partner_generate: { titulo: e => con("Generar con un modelo de pago de ComfyUI", corto(e.model)), motivo: "Gasta créditos de pago." },
    emit_partner_workflow: { titulo: e => con("Preparar un flujo de pago de ComfyUI, sin ejecutarlo", corto(e.model)), motivo: (e, c) => sobrescribe(e.out_path, c) },
    generate_image: { titulo: e => con("Generar una imagen en ComfyUI", corto(e.prompt)) },
    run_workflow: { titulo: e => con("Ejecutar un flujo de ComfyUI", archivo(e.workflow_path)), motivo: gasta },
    run_template: { titulo: e => con("Ejecutar una plantilla de ComfyUI", corto(e.name)), motivo: gasta },
    job: {
      titulo: e => e.action === "cancel" ? "Cancelar un trabajo de ComfyUI" : "Consultar un trabajo de ComfyUI",
      motivo: e => e.action === "cancel" ? "Se perderá lo que lleve hecho." : "",
    },
    fetch_outputs: consulta("Guardar los resultados de ComfyUI"), // comfy-cli cambia el nombre si ya existe
    free_memory: consulta("Liberar la memoria de ComfyUI"),
    launch_comfyui: {
      titulo: "Abrir ComfyUI",
      motivo: e => e.extra_args?.length || e.confirm_network_exposure ? "Lleva opciones de arranque, que pueden abrirlo a la red." : "",
    },
    stop_comfyui: { titulo: "Detener ComfyUI", motivo: "Se perderán los trabajos en curso." },
    restart_comfyui: { titulo: "Reiniciar ComfyUI", motivo: "Se perderán los trabajos en curso." },
    update_comfyui: {
      titulo: e => e.target === "all" ? "Actualizar todos los nodos de ComfyUI" : e.target === "cli" ? "Actualizar comfy-cli" : "Actualizar ComfyUI",
      motivo: "Cambia la instalación y puede romper flujos que ahora funcionan.",
    },
    switch_comfyui_version: { titulo: e => con("Cambiar la versión de ComfyUI", corto(e.version)), motivo: "Cambia la instalación y aparta los cambios sin guardar de su código." },
    install_node: { titulo: e => con("Instalar nodos en ComfyUI", corto([e.names].flat().join(", "))), motivo: "Descarga y ejecuta código de terceros." },
    download_model: { titulo: e => con("Descargar un modelo para ComfyUI", corto(e.filename || String(e.url ?? "").split(/[?#]/)[0].split("/").at(-1))), motivo: "Descarga un archivo de internet, que puede ocupar varios gigas." },
    download: {
      titulo: e => e.action === "cancel" ? "Cancelar una descarga de ComfyUI" : "Consultar una descarga de ComfyUI",
      motivo: e => e.action === "cancel" ? "Se borrará lo descargado hasta ahora." : "",
    },
    upload_file: {
      titulo: e => con("Pasar archivos a ComfyUI", corto([e.paths].flat().map(archivo).join(", "))),
      motivo: e => e.overwrite ? "Sobrescribe los que tengan el mismo nombre." : "",
    },
    project: { titulo: e => e.action === "init" ? "Crear un proyecto de ComfyUI" : "Consultar el proyecto de ComfyUI" },
    search_templates: consulta("Buscar plantillas de ComfyUI"),
    get_template: { titulo: e => con("Consultar una plantilla de ComfyUI", corto(e.name)) },
    fetch_template: { titulo: e => con("Guardar una plantilla de ComfyUI", archivo(e.out_path)), motivo: (e, c) => sobrescribe(e.out_path, c) },
    nodes: consulta("Consultar los nodos de ComfyUI"),
    node_dependencies: consulta("Consultar las dependencias de los nodos de ComfyUI"),
    workflow_deps: { titulo: e => con("Consultar qué nodos necesita un flujo de ComfyUI", archivo(e.workflow_path)) },
    search_models: consulta("Consultar los modelos de ComfyUI"),
    validate_workflow: { titulo: e => con("Comprobar un flujo de ComfyUI", archivo(e.workflow_path)) },
    list_workflow_slots: { titulo: e => con("Consultar los ajustes de un flujo de ComfyUI", archivo(e.workflow_path)) },
    list_workflow_notes: { titulo: e => con("Consultar las notas de un flujo de ComfyUI", archivo(e.workflow_path)) },
    // Cambia valores en el propio archivo: equivale a Edit, que dentro del proyecto no se consulta.
    set_workflow_slot: { titulo: e => con("Ajustar un flujo de ComfyUI", archivo(e.workflow_path)), motivo: (e, c) => e.stdout ? "" : ajeno(ruta(e.workflow_path, c), c) },
    vary_workflow: {
      titulo: e => con("Crear variantes de un flujo de ComfyUI", archivo(e.workflow_path)),
      motivo: (e, c) => {
        if (!e.out_dir) return "";
        const carpeta = ruta(e.out_dir, c), inicio = basename(String(e.workflow_path), extname(String(e.workflow_path))) + "_";
        return ajeno(carpeta, c) || (existsSync(carpeta) && readdirSync(carpeta).some(n => n.startsWith(inicio)) ? "Puede sobrescribir variantes anteriores." : "");
      },
    },
  },
};

const ETIQUETAS: Record<string, string> = {
  blend_file: "Archivo", workflow_path: "Flujo", out_path: "Se guardará en", out_dir: "Se guardará en", names: "Nodos", url: "Dirección", model: "Modelo",
  relative_path: "Carpeta", filename: "Nombre del archivo", version: "Versión", name: "Nombre", prompt: "Petición", params: "Parámetros", target: "Qué se actualiza",
  extra_args: "Opciones de arranque", paths: "Archivos", overwrite: "Sobrescribir", prompt_id: "Trabajo", download_id: "Descarga", overrides: "Valores nuevos",
  confirm_spend: "Gasto autorizado", confirm_network_exposure: "Apertura a la red autorizada", confirm_kill_untracked: "Cierre de otro servidor autorizado",
  entorno: "Entorno", preparacion: "Preparación, con red", orden: "Orden, sin red", rutas: "Se copiará", segundos: "Tiempo máximo, en segundos",
  wait: "Esperar a que termine", timeout_seconds: "Espera máxima, en segundos",
  accion: "Acción", ruta: "Ruta", elementos: "Elementos", destino: "Destino", nombre: "Nombre",
};
/** Todos los datos de la petición, uno por línea y sin omitir ninguno; el código, al final y tal cual. */
function detallar({ code, ...resto }: Entrada) {
  const valor = (v: unknown) => v === true ? "sí" : v === false ? "no" : typeof v === "string" ? v
    : Array.isArray(v) && v.every(x => typeof x === "string") ? v.join(", ") : JSON.stringify(v, null, 2);
  const datos = Object.entries(resto).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${ETIQUETAS[k] ?? k}: ${valor(v)}`).join("\n");
  return [datos, code && String(code)].filter(Boolean).join("\n\n") || "Sin más datos.";
}

export function separar(herramienta: string) {
  const [, servidor, nombre] = /^mcp__(blender|comfyui|escritorio|sandbox)__(.+)$/.exec(herramienta) ?? [];
  return servidor ? { servidor: servidor as Servidor, nombre } : undefined;
}
/** Explica una llamada en español. Con «motivo», hay que consultarla. */
export function describir(herramienta: string, entrada: Entrada, contexto: Contexto) {
  const partes = separar(herramienta);
  const acciones = partes && ACCIONES[partes.servidor], accion = acciones && Object.hasOwn(acciones, partes.nombre) ? acciones[partes.nombre] : undefined;
  const titulo = !accion ? `Usar ${partes ? `«${partes.nombre}» de ${SERVIDORES[partes.servidor]}` : herramienta}`
    : typeof accion.titulo === "string" ? accion.titulo : accion.titulo(entrada);
  const motivo = !accion ? "Es una herramienta que no conozco." : typeof accion.motivo === "function" ? accion.motivo(entrada, contexto) : accion.motivo ?? "";
  // INDICACIONES pide que el código empiece con un comentario que lo explique.
  const explicacion = corto(/^\s*#\s*(.+)/.exec(String(entrada.code ?? ""))?.[1], 160);
  return { titulo, motivo, explicacion, detalle: detallar(entrada) };
}
