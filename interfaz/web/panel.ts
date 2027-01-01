/**
 * Panel junto a la figura: permisos, errores y dictados por revisar. Se retira cuando no queda nada pendiente.
 *
 * La ventana que lo contiene no acepta órdenes de la página: lee en el título la altura que necesita («panel 240»; 0 la
 * oculta) y si hay que abrir la conversación. Al colocarla, llama a «situar» con el sitio en el que ha quedado la figura.
 */
import { lineasDe, tituloDe, type Permiso } from "./cambio.ts";
import { decir, oir, type DeLaPrincipal, type Ficha } from "./puente.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const PAUSA_MS = 700; // tras cambiar de ficha, para que un clic dirigido a la anterior no conteste a la nueva
const SALIDA_MS = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280; // lo que tarda en recogerse
// Solo cambia el color: qué se consulta lo decide el servidor.
const BORRA = /\b(remove-item|clear-content|clear-recyclebin|format-volume|rm|rmdir|del|erase|git\b.*\s(clean|reset|restore|rm|drop|clear|-D|--force|--delete))\b/i;
const peligroso = (p: Permiso) => (p.orden && BORRA.test(p.despues)) || p.nota.includes("Se perderá texto");
const marco = $("marco");
let ficha: Ficha | undefined, anterior = "", reloj = 0, salida = 0;
let porEntrar = false; // la ficha acaba de aparecer y su ventana todavía no está colocada

function medir() {
  marco.style.maxHeight = "none"; // la altura que querría tener; la ventana la limita a lo que quepa
  document.title = `panel ${ficha ? Math.ceil(marco.offsetHeight * devicePixelRatio) : 0}`; // en píxeles de la pantalla
  marco.style.maxHeight = "";
}
/**
 * La llama la ventana al colocarse. «lado»: dónde está la figura, encima o lejos, en la esquina; vacío, sin haz.
 * «x»: si está encima, su centro, en píxeles de la pantalla.
 */
function situar(lado: "arriba" | "lejos" | "", x: number) {
  marco.classList.toggle("arriba", lado === "arriba");
  marco.classList.toggle("lejos", lado === "lejos");
  marco.style.setProperty("--x", lado === "arriba" ? `${x / devicePixelRatio}px` : "50%");
  if (porEntrar) marco.classList.add("entra");
  porEntrar = false;
}
Object.assign(window, { situar });
// El haz largo está en otra ventana (haz.html): sigue el color, la entrada y la salida de la ficha.
const haz = new BroadcastChannel("jarvis-haz");
new MutationObserver(() => haz.postMessage(marco.hidden ? "" : marco.className)).observe(marco, { attributeFilter: ["class", "hidden"] });

function mostrar(nueva: Ficha | undefined) {
  const huella = JSON.stringify(nueva ?? "");
  if (huella === anterior) return;
  anterior = huella;
  ficha = nueva;
  clearTimeout(reloj);
  clearTimeout(salida);
  marco.classList.remove("sale");
  if (!nueva) { // se recoge y después se oculta la ventana
    marco.classList.remove("entra");
    marco.classList.add("sale");
    salida = window.setTimeout(() => { marco.hidden = true; marco.classList.remove("sale"); medir(); }, SALIDA_MS);
    return;
  }
  if (marco.hidden) { porEntrar = true; marco.classList.remove("entra"); }
  marco.hidden = false;
  const permiso = nueva.clase === "permiso" ? nueva.permiso : undefined;
  marco.classList.toggle("pide", nueva.clase !== "aviso");
  marco.classList.toggle("peligro", !!permiso && peligroso(permiso));
  $("titulo").textContent = nueva.clase === "permiso" ? "Necesito su permiso" : nueva.titulo;
  $("texto").textContent = nueva.clase === "permiso" ? tituloDe(nueva.permiso) : nueva.texto;
  $("nota").textContent = nueva.clase === "permiso" ? nueva.nota : "";
  $("nota").hidden = $("cambio").hidden = !permiso;
  $("cambio-texto").replaceChildren(...permiso ? lineasDe(permiso) : []);
  $("si").hidden = nueva.clase === "aviso";
  $("si").textContent = permiso ? "Permitir" : nueva.clase === "sesion" ? "Iniciar sesión" : "Enviar";
  $("no").textContent = permiso ? "Rechazar" : nueva.clase === "revisar" ? "Descartar" : "Entendido";
  $<HTMLButtonElement>("si").disabled = true;
  if (nueva.clase !== "sesion" || !nueva.entrando) reloj = window.setTimeout(() => { $<HTMLButtonElement>("si").disabled = false; }, PAUSA_MS);
  medir();
}
$("si").onclick = () => {
  if (ficha?.clase === "permiso") decir({ tipo: "decidir", id: ficha.permiso.id, permitir: true });
  if (ficha?.clase === "revisar") decir({ tipo: "enviar" });
  if (ficha?.clase === "sesion") decir({ tipo: "entrar" });
};
$("no").onclick = () => {
  if (!ficha) return; // se está recogiendo
  if (ficha.clase === "permiso") decir({ tipo: "decidir", id: ficha.permiso.id, permitir: false });
  else decir({ tipo: "descartar" });
};
$("abrir").onclick = () => {
  document.title = "conversacion";
  setTimeout(medir, 300);
};
oir<DeLaPrincipal>(m => { if (m.tipo === "vista") mostrar(m.vista.ficha); });
decir({ tipo: "hola" });
document.fonts.ready.then(medir);
let ancho = innerWidth;
addEventListener("resize", () => { if (innerWidth !== ancho) { ancho = innerWidth; medir(); } }); // con otro ancho, el texto ocupa otra altura
