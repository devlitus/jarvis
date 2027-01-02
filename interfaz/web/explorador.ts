/**
 * Explorador de la carpeta de trabajo, en la columna izquierda de la interfaz ampliada. Solo pide: lo que se puede hacer lo
 * decide el servidor (explorador.ts). Las rutas son relativas a la carpeta y llevan la raíz que se está mostrando.
 */
import { traer } from "./archivos.ts";
import { actualizarPapelera, conectar, echar, retenerPapelera, vaciarPapelera, type Saliente } from "./papelera.ts";

type Elemento = { nombre: string; carpeta: boolean; enlace: boolean; fuera: boolean; tamano: number | null; fecha: number | null };
type Accion = "abrir" | "charla" | "copiar" | "mover" | "renombrar" | "borrar" | "nueva" | "archivo" | "pegar";

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const app = $(".app"), panel = $("#explorador"), titulo = $("#titulo-explorador"), migas = $("#explorador .migas");
const subir = $<HTMLButtonElement>("#explorador .subir"), filtro = $<HTMLInputElement>("#explorador input[type=search]");
const barra = $("#explorador .barra"), filas = $("#explorador .lista"), pie = $("#explorador .estado-lista"), motivo = $("#explorador .motivo");
const porPegar = $("#explorador .pegar"), dialogo = $("#explorador .confirma"), aceptar = $<HTMLButtonElement>("#explorador .confirma .si");

/* ---------- Iconos ---------- */
const svg = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONOS = {
  subir: svg("M12 19V5M5 12l7-7 7 7"),
  carpeta: svg("M3 6h6l2 2.5h10V19H3Z"),
  doc: svg("M6 3h8l4 4v14H6ZM14 3v4h4M9 12h6M9 16h6"),
  imagen: svg("M4 5h16v14H4ZM4 16l5-5 4 4 3-3 4 4M15 9h.01"),
  codigo: svg("M9 7l-5 5 5 5M15 7l5 5-5 5"),
  enlace: svg("M10 14l4-4M9 11l-3 3a3.500 3.500 0 0 0 5 5l3-3M15 13l3-3a3.500 3.500 0 0 0-5-5l-3 3"),
  abrir: svg("M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"),
  charla: svg("M4 5h16v11H10l-5 4v-4H4ZM8 10.5h8M13 8l3 2.5-3 2.5"),
  copiar: svg("M9 9h11v11H9ZM5 15H4V4h11v1"),
  mover: svg("M3 6h6l2 2.5h10V19H3ZM9 14h7M13 11l3 3-3 3"),
  renombrar: svg("M4 20l4-1 11-11-3-3L5 16ZM14 7l3 3"),
  borrar: svg("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"),
  nueva: svg("M3 6h6l2 2.5h10V19H3ZM12 11v6M9 14h6"),
  archivo: svg("M6 3h8l4 4v14H6ZM14 3v4h4M12 11v6M9 14h6"),
};
const ACCIONES: [Exclude<Accion, "pegar">, string][] = [["abrir", "Abrir"], ["charla", "Pasar a la conversación"], ["copiar", "Copiar"], ["mover", "Mover"], ["renombrar", "Renombrar"], ["borrar", "Borrar (a la papelera)"], ["nueva", "Carpeta nueva"], ["archivo", "Archivo nuevo"]];
const CREAR = ACCIONES.slice(-2); // lo que se puede hacer sin nada seleccionado

const nodo = <K extends keyof HTMLElementTagNameMap>(etiqueta: K, clase = "", texto = "") => Object.assign(document.createElement(etiqueta), { className: clase, textContent: texto });
const icono = (cual: keyof typeof ICONOS) => { const i = nodo("i", "icono"); i.innerHTML = ICONOS[cual]; return i; }; // solo dibujos fijos
function boton(etiqueta: string, clase = "", hacer?: () => void) {
  const b = nodo("button", clase, etiqueta);
  b.type = "button";
  if (hacer) b.onclick = hacer;
  return b;
}

/* ---------- Estado ---------- */
let raiz = "", nombreRaiz = "", ruta = "";
let elementos: Elemento[] = [], total = 0, huella = "", turno = 0;
const elegidos = new Set<string>();
let cursor = "", ancla = ""; // el de las flechas, y desde dónde se extiende con Mayús
let pendiente: { accion: "copiar" | "mover"; rutas: string[] } | undefined;
let ocupado = "", editando: (() => void) | undefined; // la edición en curso se cancela llamándola
let alAceptar: (() => void) | undefined;
let porElegir: { ruta: string; nombres: string[] } | undefined; // lo que Claude ha elegido, a la espera de la lista

const unir = (carpeta: string, nombre: string) => carpeta ? `${carpeta}/${nombre}` : nombre;
const visibles = () => { const t = filtro.value.trim().toLocaleLowerCase("es"); return t ? elementos.filter(e => e.nombre.toLocaleLowerCase("es").includes(t)) : elementos; };
const seleccion = () => visibles().filter(e => elegidos.has(e.nombre));
const cuantos = (n: number) => n === 1 ? "1 elemento" : `${n} elementos`;

async function pedir(accion: string, datos: object): Promise<any> {
  const r = await fetch(`/explorador/${accion}`, { method: "POST", body: JSON.stringify({ raiz, ...datos }) }).catch(() => undefined);
  return await r?.json().catch(() => undefined) ?? { error: "¿Sigue en marcha el servidor de la interfaz?" };
}
function avisar(texto = "") {
  motivo.textContent = texto;
  motivo.hidden = !texto;
}

/* ---------- Carpeta que se ve ---------- */
export function mostrarExplorador(carpeta: { ruta: string; nombre: string }) {
  if (carpeta.ruta === raiz) return void refrescar();
  raiz = carpeta.ruta;
  nombreRaiz = carpeta.nombre;
  pendiente = undefined; // lo marcado era de la otra carpeta
  ocupado = "";
  ir("");
}
function ir(nueva: string) {
  cerrarTodo();
  ruta = nueva;
  elementos = [];
  total = 0;
  huella = cursor = ancla = filtro.value = "";
  elegidos.clear();
  porElegir = undefined;
  avisar();
  pintarCabecera();
  pintarLista();
  filas.scrollTop = 0;
  refrescar();
}
const subirUno = () => { if (ruta) ir(ruta.split("/").slice(0, -1).join("/")); };
const enfocar = () => filas.focus({ preventScroll: true });
/** Vuelve a pedir la carpeta. Conserva la selección y el desplazamiento, y si nada ha cambiado no toca la lista. */
export async function refrescar() {
  if (!raiz) return;
  actualizarPapelera(); // lo borrado puede haber cambiado igual que la carpeta
  if (editando) return;
  const este = ++turno, r = await pedir("listar", { ruta });
  if (este !== turno || editando) return;
  if (r.error) {
    if (ruta) { subirUno(); return avisar(r.error); } // la carpeta que se veía ya no está
    elementos = []; total = 0; huella = "";
    avisar(r.error);
    return pintarLista();
  }
  const nueva = JSON.stringify(r);
  if (nueva !== huella) {
    huella = nueva;
    ({ elementos, total } = r);
    for (const n of elegidos) if (!elementos.some(e => e.nombre === n)) elegidos.delete(n);
    pintarLista();
  }
  elegirPendiente();
}
/** Marca lo que Claude ha elegido, si la lista es de su carpeta. No toca el foco. */
function elegirPendiente() {
  if (porElegir?.ruta !== ruta) return;
  const nombres = porElegir.nombres.filter(n => elementos.some(e => e.nombre === n));
  porElegir = undefined;
  if (nombres.some(n => !visibles().some(e => e.nombre === n))) { // lo oculta el filtro
    filtro.value = "";
    pintarLista();
  }
  elegidos.clear();
  for (const n of nombres) elegidos.add(n);
  cursor = ancla = nombres[0] ?? "";
  marcar();
  filaDe(cursor)?.scrollIntoView({ block: "nearest" });
}
/**
 * El panel sigue lo que Claude hace con el explorador (../explorador.ts, «manejar»). Si se está escribiendo un nombre, no se
 * interrumpe. Lo borrado vuela a la papelera como al borrarlo aquí, y al vaciarla se ve sin tocar la carpeta ni la selección.
 */
export function seguir(vista: { raiz: string; ruta: string; elegidos: string[]; borrados?: string[]; vaciada?: boolean }) {
  if (vista.vaciada) { vaciarPapelera(); return void actualizarPapelera(); }
  if (vista.raiz !== raiz || editando) return;
  // Antes de pedir la lista: después, las filas ya no están.
  const idos = (vista.borrados ?? []).filter(r => r.split("/").slice(0, -1).join("/") === ruta).map(r => r.split("/").at(-1)!);
  const salientes = idos.filter(n => filaDe(n)).map(saliente);
  if (salientes.length) echar(salientes);
  const otra = vista.ruta !== ruta;
  if (otra) ir(vista.ruta);
  porElegir = { ruta: vista.ruta, nombres: vista.elegidos };
  if (!otra) refrescar();
}
function pintarCabecera() {
  titulo.textContent = `Explorador · ${ruta.split("/").at(-1) || nombreRaiz}`;
  titulo.title = ruta ? `${raiz}\\${ruta.replaceAll("/", "\\")}` : raiz;
  const partes = ruta ? ruta.split("/") : [];
  migas.replaceChildren(...[nombreRaiz, ...partes].flatMap((n, i) => {
    const b = boton(n, "", () => { ir(partes.slice(0, i).join("/")); enfocar(); });
    if (i === partes.length) b.ariaCurrent = "location";
    return i ? [nodo("i", "", "›"), b] : [b];
  }));
  migas.scrollLeft = migas.scrollWidth;
  subir.disabled = !ruta;
}

/* ---------- Lista ---------- */
function medir(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  const [n, unidad] = bytes < 1024 ** 3 ? [bytes / 1024 ** 2, "MB"] : [bytes / 1024 ** 3, "GB"];
  return `${n.toFixed(1).replace(".", ",")} ${unidad}`;
}
function fechar(ms: number) {
  const d = new Date(ms), este = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("es-ES", este ? { day: "numeric", month: "short" } : { month: "short", year: "numeric" }).replace(".", "");
}
const dibujoDe = (e: Pick<Elemento, "nombre" | "carpeta" | "enlace">) => e.enlace ? "enlace" : e.carpeta ? "carpeta" : /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(e.nombre) ? "imagen"
  : /\.(ts|js|json|html|css|py|rs|ps1|sh|toml|ya?ml|xml)$/i.test(e.nombre) ? "codigo" : "doc";
function fila(e: Elemento, i: number) {
  const li = nodo("li", e.carpeta ? "carpeta" : "");
  li.id = `elemento-${i}`;
  li.role = "option";
  li.dataset.nombre = e.nombre;
  li.title = e.fuera ? `${e.nombre}: enlace que sale de la carpeta de trabajo` : e.enlace ? `${e.nombre}: enlace` : e.nombre;
  li.classList.toggle("fuera", e.fuera);
  li.append(icono(dibujoDe(e)), nodo("b", "", e.nombre), nodo("small", "", e.tamano === null ? "" : medir(e.tamano)), nodo("small", "fecha", e.fecha === null ? "" : fechar(e.fecha)));
  return li;
}
function pintarLista() {
  const arriba = filas.scrollTop;
  filas.replaceChildren(...visibles().map(fila));
  filas.dataset.vacio = !huella ? "" : elementos.length ? "Nada coincide con el filtro." : "Esta carpeta está vacía.";
  filas.scrollTop = arriba;
  marcar();
}
/** La selección, el pie, los botones y lo que está por pegar, sin rehacer la lista: si no, el doble clic no llegaría. */
function marcar() {
  const lista = visibles(), n = seleccion().length;
  filas.removeAttribute("aria-activedescendant");
  for (const li of filas.children as HTMLCollectionOf<HTMLElement>) {
    li.ariaSelected = String(elegidos.has(li.dataset.nombre!));
    li.classList.toggle("cursor", li.dataset.nombre === cursor);
    if (li.dataset.nombre === cursor) filas.setAttribute("aria-activedescendant", li.id);
  }
  const recorte = total > elementos.length ? `Se muestran ${elementos.length} de ${total} elementos` : lista.length < elementos.length ? `${lista.length} de ${cuantos(elementos.length)}` : cuantos(total);
  pie.textContent = ocupado || [recorte, n && `${n} ${n === 1 ? "seleccionado" : "seleccionados"}`].filter(Boolean).join(" · ");
  for (const b of barra.querySelectorAll<HTMLButtonElement>("button")) b.disabled = !puede(b.dataset.accion as Accion);
  porPegar.hidden = !pendiente;
  if (pendiente) {
    const { accion, rutas } = pendiente;
    porPegar.querySelector("span")!.textContent = `${accion === "copiar" ? "Copiar" : "Mover"} ${rutas.length === 1 ? `«${rutas[0].split("/").at(-1)}»` : cuantos(rutas.length)}`;
    porPegar.querySelector<HTMLButtonElement>(".si")!.disabled = Boolean(ocupado);
  }
}
function puede(accion: Accion) {
  const s = seleccion();
  if (ocupado || !raiz) return false;
  if (accion === "nueva" || accion === "archivo") return true;
  if (accion === "pegar") return Boolean(pendiente);
  if (accion === "abrir" || accion === "renombrar") return s.length === 1;
  if (accion === "charla") return s.some(e => !e.carpeta && !e.fuera);
  return s.length > 0;
}
/** Con «Mayús», todo desde el ancla; con «Control», se suma o se quita. */
function elegir(nombre: string, { ctrlKey = false, shiftKey = false } = {}) {
  porElegir = undefined; // manda lo que elige el usuario
  const lista = visibles().map(e => e.nombre);
  cursor = nombre;
  if (shiftKey && lista.includes(ancla)) {
    const [a, b] = [lista.indexOf(ancla), lista.indexOf(nombre)].sort((x, y) => x - y);
    if (!ctrlKey) elegidos.clear();
    for (const n of lista.slice(a, b + 1)) elegidos.add(n);
  } else {
    ancla = nombre;
    if (!ctrlKey) elegidos.clear();
    if (ctrlKey && elegidos.has(nombre)) elegidos.delete(nombre);
    else elegidos.add(nombre);
  }
  marcar();
}
const filaDe = (nombre: string) => [...filas.children as HTMLCollectionOf<HTMLElement>].find(li => li.dataset.nombre === nombre);

/* ---------- Acciones ---------- */
function hacer(accion: Accion) {
  cerrarTodo();
  if (!puede(accion)) return;
  porElegir = undefined;
  enfocar(); // las teclas siguen valiendo después de pulsar un botón
  avisar();
  const s = seleccion(), rutas = s.map(e => unir(ruta, e.nombre));
  if (accion === "abrir") abrir(s[0]);
  else if (accion === "charla") pasar(s.filter(e => !e.carpeta && !e.fuera));
  else if (accion === "copiar" || accion === "mover") { pendiente = { accion, rutas }; marcar(); }
  else if (accion === "pegar") pegar();
  else if (accion === "renombrar") renombrar(s[0].nombre);
  else if (accion === "nueva") crear("carpeta", "Carpeta nueva");
  else if (accion === "archivo") crear("archivo", "Archivo nuevo", ".txt");
  else preguntar(`¿Enviar ${s.length === 1 ? `«${s[0].nombre}»` : cuantos(s.length)} a la papelera?`, "Borrar", () => borrar(s, rutas));
}
/** De dónde sale volando una fila: hay que medirla mientras está en la lista. */
function saliente(nombre: string): Saliente {
  const li = filaDe(nombre)!, r = li.getBoundingClientRect(), lista = filas.getBoundingClientRect();
  const y = Math.max(lista.top, Math.min(r.y, lista.bottom - r.height)); // si está fuera de la vista, desde el borde
  return { nombre, icono: li.querySelector("path")?.getAttribute("d") ?? "", caja: { x: r.x, y, width: r.width, height: r.height } };
}
/** Lo que el servidor confirma que se ha borrado vuela de su fila a la papelera (papelera.ts). */
async function borrar(s: Elemento[], rutas: string[]) {
  // Antes de pedirlo: al volver, las filas ya no están.
  const salientes = s.map(e => saliente(e.nombre));
  const de = raiz, soltar = retenerPapelera();
  try {
    const r = await ejecutar("borrar", { rutas }, "Enviando a la papelera…");
    if (de === raiz) echar(salientes.filter((_, i) => r.borrados?.includes(rutas[i])));
  } finally { soltar(); }
}
/** Una petición que cambia archivos: mientras dura no se admite otra, y al acabar se cuenta lo que no ha ido bien. */
async function ejecutar(accion: string, datos: object, mientras: string) {
  const de = raiz;
  ocupado = mientras;
  marcar();
  const r = await pedir(accion, datos);
  if (de !== raiz) return r;
  ocupado = "";
  marcar();
  await refrescar();
  avisar(r.error ?? [...r.errores ?? [], ...r.avisos ?? []].join(" · "));
  return r;
}
async function abrir(e: Elemento, confirmado = false, destino = unir(ruta, e.nombre)) {
  if (e.fuera) return avisar("Ese enlace sale de la carpeta de trabajo.");
  if (e.carpeta) return ir(destino);
  const de = raiz, en = ruta, r = await pedir("abrir", { ruta: destino, confirmado });
  if (de !== raiz || en !== ruta) return; // ya se está mirando otra cosa
  if (r.error || r.aviso) return avisar(r.error ?? r.aviso);
  if (r.confirmar) preguntar(`«${e.nombre}» puede ejecutar código. ¿Abrirlo?`, "Abrir", () => abrir(e, true, destino));
}
/** Aparecen en «Archivos» como si se hubieran arrastrado, con su mismo límite. */
function pasar(archivos: Elemento[]) {
  const de = raiz;
  const r = filaDe(archivos[0].nombre)?.getBoundingClientRect() ?? panel.getBoundingClientRect();
  traer(archivos.map(e => {
    const origen = unir(ruta, e.nombre);
    return { nombre: e.nombre, tamano: e.tamano ?? 0, subir: () => fetch("/explorador/adjuntar", { method: "POST", body: JSON.stringify({ raiz: de, ruta: origen }) }) };
  }), r.x + r.width / 2, r.y + r.height / 2);
}
async function pegar() {
  const { accion, rutas } = pendiente!;
  const r = await ejecutar(accion, { rutas, destino: ruta }, accion === "copiar" ? "Copiando…" : "Moviendo…");
  if (r.hechos) pendiente = undefined; // si no se ha podido con nada, se puede probar en otra carpeta
  marcar();
}

/* ---------- Nombres ---------- */
/**
 * Un cuadro de texto en la propia fila: Intro lo acepta; Esc o salir de él, lo descartan. Dejar el «anterior» es no cambiar nada.
 */
function editar(li: HTMLElement, valor: string, hasta: number, anterior: string, alTerminar: (nombre: string) => void, alCancelar: () => void) {
  const cuadro = nodo("input");
  cuadro.value = valor;
  cuadro.ariaLabel = "Nombre";
  cuadro.spellcheck = false;
  li.querySelector("b")!.replaceWith(cuadro);
  const cerrar = (aceptado: boolean) => {
    if (editando !== cancelar) return;
    editando = undefined;
    const nombre = cuadro.value;
    filas.focus({ preventScroll: true });
    if (aceptado && nombre && nombre !== anterior) alTerminar(nombre);
    else alCancelar();
  };
  const cancelar = () => cerrar(false);
  editando = cancelar;
  cuadro.onkeydown = e => {
    e.stopPropagation(); // las teclas de la lista no valen aquí dentro
    if (e.key === "Enter") cerrar(true);
  };
  cuadro.onblur = cancelar;
  cuadro.focus();
  cuadro.setSelectionRange(0, hasta);
}
function renombrar(nombre: string) {
  const li = filaDe(nombre);
  if (!li) return;
  const punto = li.classList.contains("carpeta") ? -1 : nombre.lastIndexOf(".");
  editar(li, nombre, punto > 0 ? punto : nombre.length, nombre, async otro => {
    const r = await ejecutar("renombrar", { ruta: unir(ruta, nombre), nombre: otro }, "Renombrando…");
    if (r.error) return pintarLista();
    elegidos.clear();
    elegidos.add(cursor = ancla = otro);
    marcar();
  }, () => { pintarLista(); refrescar(); });
}
function crear(accion: "carpeta" | "archivo", propuesto: string, extension = "") {
  filtro.value = "";
  pintarLista();
  const li = fila({ nombre: propuesto + extension, carpeta: accion === "carpeta", enlace: false, fuera: false, tamano: null, fecha: null }, -1);
  delete li.dataset.nombre;
  filas.prepend(li);
  filas.scrollTop = 0;
  editar(li, propuesto + extension, propuesto.length, "", async nombre => { // aquí, aceptar el nombre propuesto también crea
    const r = await ejecutar(accion,{ ruta, nombre }, "Creando…");
    if (r.error) return pintarLista();
    elegidos.clear();
    elegidos.add(cursor = ancla = nombre);
    marcar();
    filaDe(nombre)?.scrollIntoView({ block: "nearest" });
  }, () => { pintarLista(); refrescar(); });
}

/* ---------- Confirmación y menú ---------- */
function preguntar(texto: string, si: string, alSi: () => void) {
  cerrarTodo();
  dialogo.querySelector("p")!.textContent = texto;
  aceptar.textContent = si;
  alAceptar = alSi;
  dialogo.hidden = false;
  dialogo.querySelector<HTMLButtonElement>(".no")!.focus({ preventScroll: true });
}
function cerrarDialogo() {
  if (dialogo.hidden) return;
  const dentro = dialogo.contains(document.activeElement);
  dialogo.hidden = true;
  alAceptar = undefined;
  if (dentro) filas.focus({ preventScroll: true });
}
dialogo.querySelector<HTMLButtonElement>(".no")!.onclick = cerrarDialogo;
aceptar.onclick = () => { const si = alAceptar; cerrarDialogo(); si?.(); };

const menu = nodo("div", "menu-explorador");
menu.role = "menu";
menu.ariaLabel = "Acciones";
menu.hidden = true;
app.append(menu); // fuera del panel: girado, no se podría asegurar que cabe en la pantalla
function abrirMenu(x: number, y: number) {
  cerrarTodo();
  const acciones: [Accion, string][] = seleccion().length ? ACCIONES : CREAR;
  menu.replaceChildren(...[...acciones, ...pendiente ? [["pegar", "Pegar aquí"] as [Accion, string]] : []].map(([accion, nombre]) => {
    const b = boton("", accion === "nueva" ? "aparte" : "", () => hacer(accion));
    b.role = "menuitem";
    b.disabled = !puede(accion);
    b.append(icono(accion === "pegar" ? "copiar" : accion), nombre);
    return b;
  }));
  menu.hidden = false;
  const base = app.getBoundingClientRect(), { offsetWidth: w, offsetHeight: h } = menu;
  const encajar = (p: number, medida: number, tope: number) => Math.max(8, Math.min(p, tope - medida - 8));
  // No entra en el marco central: la ventana de un programa lo taparía.
  const borde = app.classList.contains("ocupado") ? $("#marco").getBoundingClientRect().left : innerWidth;
  menu.style.left = `${encajar(x, w, borde) - base.x}px`;
  menu.style.top = `${encajar(y, h, innerHeight) - base.y}px`;
  menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
}
function cerrarMenu() {
  if (menu.hidden) return;
  const dentro = menu.contains(document.activeElement);
  menu.hidden = true;
  if (dentro) filas.focus({ preventScroll: true });
}
menu.onkeydown = e => {
  if (!["ArrowUp", "ArrowDown", "Tab"].includes(e.key)) return;
  e.preventDefault();
  const botones = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")], i = botones.indexOf(document.activeElement as HTMLButtonElement);
  botones.at((i + (e.key === "ArrowUp" || e.shiftKey ? -1 : 1)) % botones.length)?.focus();
};
function cerrarTodo() {
  cerrarMenu();
  cerrarDialogo();
  editando?.();
}

/* ---------- Controles ---------- */
conectar({ pedir, medir, fechar, icono: e => icono(dibujoDe({ ...e, enlace: false })), alRestaurar: refrescar });
subir.innerHTML = ICONOS.subir;
subir.onclick = () => { subirUno(); enfocar(); };
barra.append(...ACCIONES.map(([accion, nombre]) => {
  const b = boton("", accion === "nueva" ? "aparte" : "", () => hacer(accion));
  b.dataset.accion = accion;
  b.title = b.ariaLabel = nombre;
  b.append(icono(accion));
  return b;
}));
porPegar.querySelector<HTMLButtonElement>(".si")!.onclick = () => hacer("pegar");
porPegar.querySelector<HTMLButtonElement>(".no")!.onclick = () => { pendiente = undefined; marcar(); enfocar(); };
filtro.oninput = () => { cerrarDialogo(); pintarLista(); };

const filaEn = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>("li[data-nombre]");
filas.onclick = e => {
  if ((e.target as HTMLElement).closest("input")) return;
  cerrarDialogo();
  porElegir = undefined;
  const li = filaEn(e);
  if (li) return elegir(li.dataset.nombre!, e);
  if (e.target !== filas) return;
  elegidos.clear();
  marcar();
};
filas.ondblclick = e => {
  const li = filaEn(e);
  if (li && !e.ctrlKey && !e.shiftKey && !(e.target as HTMLElement).closest("input")) hacer("abrir");
};
filas.oncontextmenu = e => {
  if ((e.target as HTMLElement).closest("input")) return;
  e.preventDefault();
  porElegir = undefined;
  let li = filaEn(e), { clientX: x, clientY: y } = e;
  if (!li && e.button !== 2) { // con la tecla de menú: junto a la fila del cursor
    li = filaDe(cursor) ?? null;
    const r = (li ?? filas).getBoundingClientRect();
    x = r.x + r.width * .3;
    y = r.bottom;
  }
  if (!li) elegidos.clear();
  else if (!elegidos.has(li.dataset.nombre!)) elegir(li.dataset.nombre!);
  marcar();
  abrirMenu(x, y);
};
filas.onkeydown = e => {
  const lista = visibles().map(x => x.nombre), i = lista.indexOf(cursor);
  const salto = { ArrowUp: i - 1, ArrowDown: i < 0 ? 0 : i + 1, Home: 0, End: lista.length - 1 }[e.key];
  if (salto !== undefined) {
    const nombre = lista[Math.max(0, Math.min(lista.length - 1, salto))];
    if (nombre !== undefined) { elegir(nombre, { shiftKey: e.shiftKey }); filaDe(nombre)?.scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "Enter") hacer("abrir");
  else if (e.key === "F2") hacer("renombrar");
  else if (e.key === "Delete") hacer("borrar");
  else if (e.key === "Backspace") subirUno();
  else if (e.key === "a" && e.ctrlKey) { porElegir = undefined; for (const n of lista) elegidos.add(n); marcar(); }
  else return;
  e.preventDefault();
};

// En la fase de captura: Esc cierra antes lo que esté abierto aquí, y no llega a callar la voz ni a rechazar un permiso.
addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  if (!menu.hidden) cerrarMenu();
  else if (editando) editando();
  else if (!dialogo.hidden) cerrarDialogo();
  else return;
  e.preventDefault();
  e.stopPropagation();
}, true);
addEventListener("pointerdown", e => { if (!menu.contains(e.target as Node)) cerrarMenu(); }, true);
filas.addEventListener("scroll", cerrarMenu);
addEventListener("resize", cerrarMenu);
addEventListener("blur", cerrarMenu);
addEventListener("focus", () => refrescar()); // al volver a la ventana, puede haber cambiado
