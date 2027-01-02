/**
 * Espacio de los archivos: los recibe al soltarlos o pegarlos, los sube al servidor y muestra en qué punto está cada uno.
 *
 * Nada llega a Claude hasta el siguiente mensaje, que se lleva todos los que estén listos.
 */
type Situacion = "subiendo" | "listo" | "enviando" | "enviado" | "rechazado";
type Archivo = { id: string; nombre: string; situacion: Situacion; tamano: string; ficha: HTMLLIElement; subida: Promise<void> };

const MAXIMO_BYTES = 20 * 1024 * 1024, MAXIMO_POR_MENSAJE = 5; // los mismos límites que el servidor
const PISTA = "Arrastre un archivo a cualquier parte de la ventana o péguelo con Ctrl+V.";
const panel = document.getElementById("archivos")!, pista = document.getElementById("pista")!, lista = document.getElementById("lista")!;
const quieto = matchMedia("(prefers-reduced-motion: reduce)");
let archivos: Archivo[] = [];

const crear = (etiqueta: string, clase: string, texto: string) => Object.assign(document.createElement(etiqueta), { className: clase, textContent: texto });
const pedir = (ruta: string, datos: object) => fetch(ruta, { method: "POST", body: JSON.stringify(datos) });
const pendiente = (a: Archivo) => a.situacion === "subiendo" || a.situacion === "listo";
function medir(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

function situar(a: Archivo, situacion: Situacion, motivo = "") {
  a.situacion = situacion;
  a.ficha.className = `ficha ${situacion}`;
  a.ficha.querySelector("small")!.textContent = motivo || { subiendo: "Preparando", listo: `${a.tamano}, listo para enviar`, enviando: "Enviando", enviado: "Enviado", rechazado: "" }[situacion];
  a.ficha.querySelector("button")!.hidden = situacion === "enviando"; // hasta saber si ha llegado
}
/** Quita la ficha. De uno ya enviado solo desaparece de la lista: Claude conserva su copia. */
function retirar(a: Archivo) {
  archivos = archivos.filter(x => x !== a);
  a.ficha.remove();
  panel.classList.toggle("con", archivos.length > 0);
  if (a.id && a.situacion === "listo") pedir("/quitar", { id: a.id }).catch(() => {});
}
/** De dónde sale: del contenido que ha llegado a la página, o del explorador, que lo guarda desde la carpeta. */
export type Entrante = { nombre: string; tamano: number; subir: () => Promise<Response> };
const soltado = (f: File): Entrante => ({ nombre: f.name, tamano: f.size, subir: () => fetch("/adjunto", { method: "POST", body: f, headers: { "X-Nombre": encodeURIComponent(f.name) } }) });

async function subir(a: Archivo, pedirSubida: Entrante["subir"]) {
  try {
    const r = await pedirSubida();
    const datos = await r.json();
    if (!r.ok) return situar(a, "rechazado", datos.error);
    a.id = datos.id;
    situar(a, "listo");
    if (!archivos.includes(a)) retirar(a); // se quitó mientras subía
  } catch {
    situar(a, "rechazado", "No he podido leerlo"); // una carpeta, un archivo bloqueado o el servidor cerrado
  }
}

/** Lleva una copia de la ficha desde donde se soltó hasta su sitio. */
function volar(ficha: HTMLElement, x: number, y: number) {
  if (quieto.matches) return;
  const r = ficha.getBoundingClientRect(), copia = ficha.cloneNode(true) as HTMLElement;
  copia.classList.add("vuelo");
  copia.setAttribute("aria-hidden", "true");
  Object.assign(copia.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px` });
  document.body.append(copia);
  ficha.style.opacity = "0";
  const salida = `translate(${x - r.left - r.width / 2}px, ${y - r.top - r.height / 2}px)`;
  copia.animate([
    { transform: `${salida} scale(.7)`, opacity: .2 },
    { transform: `${salida} scale(1.1)`, opacity: 1, offset: .25, easing: "cubic-bezier(.5, 0, .15, 1)" },
    { transform: "none", opacity: 1 },
  ], 800).finished.finally(() => { copia.remove(); ficha.style.opacity = ""; });
}

export function traer(entrantes: Entrante[], x: number, y: number) {
  let huecos = MAXIMO_POR_MENSAJE - archivos.filter(pendiente).length;
  const nuevos = entrantes.map(archivo => {
    const nombre = archivo.nombre, extension = nombre.includes(".") ? nombre.split(".").at(-1)!.toUpperCase().slice(0, 5) : "?";
    const ficha = document.createElement("li"), datos = document.createElement("div"), quitar = crear("button", "", "✕") as HTMLButtonElement;
    const titulo = crear("span", "nombre", nombre);
    titulo.title = nombre;
    datos.append(titulo, document.createElement("small"));
    quitar.type = "button";
    quitar.setAttribute("aria-label", `Quitar ${nombre}`);
    ficha.append(crear("span", "tipo", extension), datos, quitar);
    const a: Archivo = { id: "", nombre, situacion: "subiendo", tamano: medir(archivo.tamano), ficha, subida: Promise.resolve() };
    quitar.onclick = () => retirar(a);
    if (archivo.tamano > MAXIMO_BYTES) situar(a, "rechazado", "Pasa de 20 MB");
    else if (huecos <= 0) situar(a, "rechazado", `Caben ${MAXIMO_POR_MENSAJE} archivos por mensaje`);
    else { huecos--; situar(a, "subiendo"); a.subida = subir(a, archivo.subir); }
    return a;
  });
  archivos.unshift(...nuevos);
  lista.prepend(...nuevos.map(a => a.ficha));
  lista.scrollTop = 0;
  panel.classList.add("con");
  nuevos.slice(0, MAXIMO_POR_MENSAJE).forEach((a, i) => volar(a.ficha, x, y + i * 14));
}

/* ---------- Para el mensaje ---------- */
export const hayArchivos = () => archivos.some(pendiente);

/** Reserva los archivos pendientes para un mensaje, cuando han terminado de subir. */
export async function tomarArchivos() {
  await Promise.all(archivos.map(a => a.subida));
  const tomados = archivos.filter(a => a.situacion === "listo");
  for (const a of tomados) situar(a, "enviando");
  return tomados.map(a => a.id);
}
/** Anota el resultado: con «perdidos», el servidor ya no los tiene y hay que volver a añadirlos. */
export function resolverArchivos(ids: string[], resultado: "enviados" | "pendientes" | "perdidos") {
  for (const a of archivos.filter(a => ids.includes(a.id))) {
    if (resultado === "perdidos") situar(a, "rechazado", "Ya no está disponible: añádalo otra vez");
    else situar(a, resultado === "enviados" ? "enviado" : "listo");
  }
  if (resultado === "enviados") for (const a of archivos.filter(a => a.situacion === "rechazado")) retirar(a);
}

/* ---------- Arrastrar y pegar ---------- */
function marcar(encima: boolean) {
  document.body.classList.toggle("arrastrando", encima);
  pista.textContent = encima ? "Suelte el archivo." : PISTA;
}
const traeArchivos = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
addEventListener("dragenter", e => { if (traeArchivos(e)) { e.preventDefault(); marcar(true); } });
addEventListener("dragover", e => { if (traeArchivos(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; } });
addEventListener("dragleave", e => { if (!e.relatedTarget) marcar(false); }); // ha salido de la ventana
addEventListener("drop", e => {
  if (!traeArchivos(e)) return;
  e.preventDefault(); // sin esto, el navegador abriría el archivo en lugar de la interfaz
  marcar(false);
  window.focus(); // el espaciador debe servir para hablar justo después
  traer([...e.dataTransfer!.files].map(soltado), e.clientX, e.clientY);
});
addEventListener("paste", e => {
  const datos = e.clipboardData;
  if (!datos?.files.length || datos.types.includes("text/plain")) return; // Office copia el texto también como imagen
  e.preventDefault();
  const pegados = [...datos.files].map(f => f.name === "image.png" ? new File([f], "Imagen pegada.png", { type: f.type }) : f);
  traer(pegados.map(soltado), innerWidth / 2, innerHeight / 2);
});
marcar(false);
