/**
 * El editor de texto y código del marco central: CodeMirror 6 (codemirror.js), con el aspecto en estilos.css. Qué archivo es,
 * y si se puede escribir, lo decide el servidor (../editor.ts): aquí solo se conoce su clave.
 *
 * Con cambios sin guardar, el texto no se sustituye ni se retira sin que lo diga el usuario.
 */
import {
  bracketMatching, css, defaultKeymap, drawSelection, EditorState, EditorView, highlightActiveLine, highlightActiveLineGutter,
  highlightSelectionMatches, HighlightStyle, history, historyKeymap, html, indentOnInput, indentUnit, indentWithTab,
  javascript, json, keymap, lineNumbers, markdown, markdownLanguage, openSearchPanel, python, search, searchKeymap,
  syntaxHighlighting, tags as t, type Extension, type Text,
} from "./codemirror.js";

const LENGUAJES: [RegExp, string, () => Extension][] = [
  [/\.jsonc?$/i, "JSON", json],
  [/\.(ts|tsx)$/i, "TypeScript", () => javascript({ typescript: true, jsx: true })],
  [/\.(js|jsx|mjs|cjs)$/i, "JavaScript", () => javascript({ jsx: true })],
  [/\.css$/i, "CSS", css],
  [/\.html?$/i, "HTML", html],
  [/\.(md|markdown)$/i, "Markdown", () => markdown({ base: markdownLanguage })],
  [/\.py$/i, "Python", python],
];

const colores = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.moduleKeyword, t.tagName, t.heading], color: "#b79bff" },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: "#58f0b4" },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color, t.escape], color: "#ffbd5c" },
  { tag: [t.propertyName, t.attributeName, t.function(t.variableName), t.function(t.propertyName), t.link, t.url], color: "#8fdcff" },
  { tag: [t.typeName, t.className, t.namespace], color: "#a5ecff" },
  { tag: [t.comment, t.meta, t.processingInstruction], color: "#8aa9c0", fontStyle: "italic" },
  { tag: [t.punctuation, t.operator, t.bracket], color: "#b4d0e2" },
  { tag: t.heading, fontWeight: "600" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
]);

const FRASES = {
  "Find": "Buscar", "Replace": "Reemplazar", "next": "siguiente", "previous": "anterior", "all": "todo", "match case": "distinguir mayúsculas",
  "regexp": "expresión regular", "by word": "palabra completa", "replace": "reemplazar", "replace all": "reemplazar todo", "close": "cerrar",
  "current match": "coincidencia actual", "replaced $ matches": "$ coincidencias reemplazadas", "replaced match on line $": "reemplazada la coincidencia de la línea $",
  "on line": "en la línea", "Go to line": "Ir a la línea", "go": "ir",
};

/** Distingue esta carga de la página: si se recarga, sus cambios ya no existen. */
export const PAGINA = crypto.randomUUID();
type Documento = { nombre: string; texto: string; version: string; fin: string; mezclados: boolean; soloLectura: boolean };
type Boton = [string, () => void];

/* ---------- Piezas ---------- */
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const nodo = (id: string, etiqueta = "div") => Object.assign(document.createElement(etiqueta), { id });
const caja = nodo("editor"), franja = nodo("editor-franja"), lienzo = nodo("editor-lienzo"), pie = nodo("editor-pie");
const posicion = nodo("editor-posicion", "span"), lenguaje = nodo("editor-lenguaje", "span"), nota = nodo("editor-nota", "span"), estado = nodo("editor-estado", "span");
estado.role = "status";
franja.role = "alert";
franja.hidden = true;
pie.append(posicion, lenguaje, nota, estado);
caja.append(franja, lienzo, pie);
$("#hueco").append(caja);
const marca = Object.assign(document.createElement("i"), { className: "sin-guardar", title: "Cambios sin guardar", role: "img", ariaLabel: "Cambios sin guardar", hidden: true });
$("#marco-nombre").after(marca);
const vista = new EditorView({ parent: lienzo });

/* ---------- Estado ---------- */
let clave = "", nombre = "", base = ""; // «base» es la versión del disco de la que parte el texto
let guardado: Text | undefined, sucio = false, soloLectura = false;
let alSoltar = () => {};
/** Avisa cuando se descartan los cambios, por si había algo esperando para ocupar el marco. */
export const alSoltarEditor = (hacer: () => void) => { alSoltar = hacer; };

let cola: Promise<unknown> = Promise.resolve();
/** De una en una, para que el servidor reciba en orden si hay cambios y qué se guarda. */
function pedir(datos: object): Promise<any> {
  const hecho = cola.then(async () => {
    const r = await fetch("/escenario", { method: "POST", body: JSON.stringify(datos) }).catch(() => undefined);
    return await r?.json().catch(() => undefined) ?? { error: "¿Sigue en marcha el servidor de la interfaz?" };
  });
  cola = hecho;
  return hecho;
}
const traer = (de: string): Promise<Documento | undefined> => fetch(`/escenario/${de}`).then(r => r.ok ? r.json() : undefined).catch(() => undefined);

function pintar() {
  const cabeza = vista.state.selection.main.head, linea = vista.state.doc.lineAt(cabeza);
  posicion.textContent = `Línea ${linea.number}, columna ${cabeza - linea.from + 1}`;
  const cambiado = Boolean(guardado) && !vista.state.doc.eq(guardado!);
  const texto = cambiado ? "Sin guardar" : soloLectura ? "Solo lectura" : "Guardado";
  if (estado.textContent !== texto) estado.textContent = texto;
  estado.classList.toggle("sucio", cambiado);
  marca.hidden = !cambiado;
  if (cambiado === sucio) return;
  sucio = cambiado;
  pedir({ accion: "sucio", clave, pagina: PAGINA, sucio });
}

/* ---------- Franja ---------- */
function avisar(texto = "", botones: Boton[] = [["Entendido", () => avisar()]]) {
  franja.hidden = !texto;
  franja.replaceChildren(Object.assign(document.createElement("p"), { textContent: texto }), ...botones.map(([rotulo, hacer]) =>
    Object.assign(document.createElement("button"), { type: "button", textContent: rotulo, onclick: hacer })));
  vista.requestMeasure();
}
const conflicto = (version: string): void => avisar("El archivo ha cambiado en el disco.", [
  ["Recargar", () => recargar(true)],
  ["Conservar lo mío", () => { pedir({ accion: "conservar", clave, version }); avisar(); vista.focus(); }],
]);
const preguntar = () => avisar(`«${nombre}» tiene cambios sin guardar.`, [
  ...soloLectura ? [] : [["Guardar", async () => { if (await guardar()) cerrar(false); }] as Boton],
  ["Descartar", () => cerrar(true)],
  ["Cancelar", () => { avisar(); vista.focus(); }],
]);

/* ---------- Documento ---------- */
function extensiones(idioma: Extension, prosa: boolean): Extension {
  return [
    lineNumbers(), history(), drawSelection(), indentOnInput(), indentUnit.of("  "), bracketMatching(),
    highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), search({ top: true }),
    syntaxHighlighting(colores), EditorState.phrases.of(FRASES), EditorView.theme({}, { dark: true }), idioma,
    prosa ? EditorView.lineWrapping : [], EditorState.readOnly.of(soloLectura),
    EditorView.contentAttributes.of({ "aria-label": "Texto del archivo", spellcheck: "false" }),
    keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
    // Un archivo soltado encima va a «Archivos», como en el resto de la ventana: no se vuelca en el texto.
    EditorView.domEventHandlers({ drop: e => Boolean(e.dataTransfer?.files.length) }),
    EditorView.updateListener.of(u => { if (u.docChanged || u.selectionSet) pintar(); }),
  ];
}
/** Con «conservar», la línea, la columna y el desplazamiento se quedan como estaban. */
function mostrar(d: Documento, conservar = false) {
  const cabeza = vista.state.selection.main.head, antes = vista.state.doc.lineAt(cabeza);
  const arriba = vista.scrollDOM.scrollTop, columna = cabeza - antes.from;
  const [, rotulo, idioma] = LENGUAJES.find(([patron]) => patron.test(d.nombre)) ?? [/./, "Texto sin formato", () => [] as Extension];
  const prosa = rotulo === "Markdown" || rotulo === "Texto sin formato";
  soloLectura = d.soloLectura;
  const nuevo = EditorState.create({ doc: d.texto, extensions: extensiones(idioma(), prosa) });
  const linea = nuevo.doc.line(conservar ? Math.min(antes.number, nuevo.doc.lines) : 1);
  base = d.version;
  guardado = nuevo.doc;
  vista.setState(nuevo);
  vista.dispatch({ selection: { anchor: conservar ? Math.min(linea.from + columna, linea.to) : 0 } });
  vista.dom.classList.toggle("prosa", prosa);
  vista.dom.classList.remove("desplazado");
  vista.scrollDOM.scrollTop = conservar ? arriba : 0;
  lenguaje.textContent = rotulo;
  nota.textContent = d.soloLectura ? "Fuera de la carpeta de trabajo" : d.mezclados ? `Finales de línea mezclados: se guardará con ${d.fin}` : "";
  avisar();
  pintar();
}
async function cargar(nueva: { clave: string; nombre: string }) {
  // Quien lo abre desde el explorador sigue en él; si lo abre Jarvis, el foco no se mueve y el espaciador sirve para hablar.
  const pedido = Boolean(document.activeElement?.closest("#explorador, .menu-explorador"));
  ({ clave, nombre } = nueva);
  base = "";
  guardado = undefined;
  vista.setState(EditorState.create({ extensions: EditorState.readOnly.of(true) }));
  posicion.textContent = lenguaje.textContent = nota.textContent = estado.textContent = "";
  marca.hidden = true;
  avisar();
  const d = await traer(nueva.clave);
  if (clave !== nueva.clave) return;
  if (!d) return avisar("No se puede leer el archivo.", []);
  mostrar(d);
  if (pedido) setTimeout(() => vista.focus(), 60); // con el marco todavía oculto, el foco no entraría
}
async function recargar(descartando = false): Promise<void> {
  const de = clave, d = await traer(de);
  if (de !== clave) return;
  if (!d) return avisar("El archivo ya no se puede leer como texto. Conservo lo que hay en pantalla.");
  if (!descartando && sucio) return conflicto(d.version); // se ha escrito mientras llegaba
  mostrar(d, true);
}
/** Si se ha guardado todo lo que hay escrito. */
async function guardar() {
  if (!base || soloLectura) return false;
  const de = clave, texto = vista.state.doc;
  const r = await pedir({ accion: "guardar", clave, texto: texto.toString(), base });
  if (de !== clave) return false;
  if (r.error) { avisar(r.error); return false; }
  if (r.conflicto) { conflicto(r.version); return false; }
  if (r.version !== base) nota.textContent = ""; // al escribirlo, los finales quedan igualados
  base = r.version;
  guardado = texto;
  avisar();
  pintar();
  return !sucio;
}
function cerrar(descartar: boolean) {
  if (descartar) {
    guardado = vista.state.doc;
    avisar();
    pintar();
  }
  pedir({ accion: "cerrar", que: "editor", clave, descartar });
  alSoltar();
}
/** El botón de cerrar del marco. */
export const pedirCierre = () => sucio ? preguntar() : cerrar(false);

/* ---------- Lo que llega de fuera ---------- */
/**
 * Lo que debe haber en el editor, o nada. Devuelve si lo que hay se queda a pesar de ello: con cambios sin guardar no se
 * sustituye, aunque el servidor ya enseñe otra cosa (se ha reiniciado, o se ha cruzado con lo que se escribía).
 */
export function ponerEditor(nuevo?: { clave: string; nombre: string }) {
  if (nuevo?.clave === clave) return false;
  if (sucio) {
    avisar("El servidor ya no tiene abierto este documento: copie lo que quiera conservar.", [["Descartar", () => cerrar(true)]]);
    return true;
  }
  if (nuevo) cargar(nuevo);
  else {
    clave = ""; // el texto sigue a la vista mientras el marco se apaga
    if (caja.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }
  return false;
}
export function eventoEditor(e: { clave: string; que: string; version?: string }) {
  if (e.clave !== clave) return;
  if (e.que === "pendiente") return sucio ? preguntar() : void pedir({ accion: "sucio", clave, sucio: false });
  if (e.que === "ausente") return avisar("El archivo ya no existe. Conservo lo que hay en pantalla.");
  if (e.que === "ilegible") return avisar("El archivo ya no se puede leer como texto. Conservo lo que hay en pantalla.");
  if (e.version === base) return;
  if (sucio) conflicto(e.version!);
  else recargar();
}
/** Al volver a conectar con el servidor, que puede haber olvidado que hay cambios. */
export function reconectado() {
  if (sucio) pedir({ accion: "sucio", clave, pagina: PAGINA, sucio });
}

// Con el código desplazado en horizontal, la columna de números necesita fondo para que no se mezclen.
vista.scrollDOM.addEventListener("scroll", () => vista.dom.classList.toggle("desplazado", vista.scrollDOM.scrollLeft > 0));
// El marco llega a su tamaño con una transición.
$("#marco").addEventListener("transitionend", () => vista.requestMeasure());
// En captura: Ctrl+S no debe abrir el diálogo del navegador, ni Ctrl+F su búsqueda, tenga quien tenga el foco.
addEventListener("keydown", e => {
  const tecla = e.key.toLowerCase();
  if (!clave || !e.ctrlKey || e.altKey || e.metaKey || (tecla !== "s" && tecla !== "f")) return;
  if (tecla === "f" && (e.target as HTMLElement).closest(".cm-editor")) return; // es suya
  e.preventDefault();
  if (tecla === "s") guardar();
  else openSearchPanel(vista);
}, true);
addEventListener("beforeunload", e => { if (sucio) e.preventDefault(); });
