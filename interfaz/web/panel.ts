/**
 * Panel junto a la figura: permisos, errores y dictados por revisar. Se retira cuando no queda nada pendiente.
 *
 * La ventana que lo contiene no acepta órdenes de la página: lee en el título la altura que necesita («panel 240»; 0 la
 * oculta) y si hay que abrir la conversación.
 */
import { lineasDe, tituloDe } from "./cambio.ts";
import { decir, oir, type DeLaPrincipal, type Ficha } from "./puente.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const PAUSA_MS = 700; // tras cambiar de ficha, para que un clic dirigido a la anterior no conteste a la nueva
let ficha: Ficha | undefined, anterior = "", reloj = 0;

function medir() {
  const caja = $("ficha");
  caja.style.maxHeight = "none"; // la altura que querría tener; la ventana la limita a lo que quepa
  document.title = `panel ${ficha ? Math.ceil(caja.getBoundingClientRect().height * devicePixelRatio) : 0}`; // en píxeles de la pantalla
  caja.style.maxHeight = "";
}
function mostrar(nueva: Ficha | undefined) {
  const huella = JSON.stringify(nueva ?? "");
  if (huella === anterior) return;
  anterior = huella;
  ficha = nueva;
  $("ficha").hidden = !nueva;
  if (nueva) {
    const permiso = nueva.clase === "permiso" ? nueva.permiso : undefined;
    $("ficha").classList.toggle("pide", nueva.clase !== "aviso");
    $("titulo").textContent = nueva.clase === "permiso" ? "Necesito su permiso" : nueva.titulo;
    $("texto").textContent = nueva.clase === "permiso" ? tituloDe(nueva.permiso) : nueva.texto;
    $("nota").textContent = nueva.clase === "permiso" ? nueva.nota : "";
    $("nota").hidden = $("cambio").hidden = !permiso;
    $("cambio-texto").replaceChildren(...permiso ? lineasDe(permiso) : []);
    $("si").hidden = nueva.clase === "aviso";
    $("si").textContent = permiso ? "Permitir" : nueva.clase === "sesion" ? "Iniciar sesión" : "Enviar";
    $("no").textContent = permiso ? "Rechazar" : nueva.clase === "revisar" ? "Descartar" : "Entendido";
    $<HTMLButtonElement>("si").disabled = true;
    clearTimeout(reloj);
    if (nueva.clase !== "sesion" || !nueva.entrando) reloj = window.setTimeout(() => { $<HTMLButtonElement>("si").disabled = false; }, PAUSA_MS);
  }
  medir();
}
$("si").onclick = () => {
  if (ficha?.clase === "permiso") decir({ tipo: "decidir", id: ficha.permiso.id, permitir: true });
  if (ficha?.clase === "revisar") decir({ tipo: "enviar" });
  if (ficha?.clase === "sesion") decir({ tipo: "entrar" });
};
$("no").onclick = () => {
  if (ficha?.clase === "permiso") decir({ tipo: "decidir", id: ficha.permiso.id, permitir: false });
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
