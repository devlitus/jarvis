/**
 * Qué dice una ficha de puente.ts y qué hacen sus botones, igual en el panel del escritorio y en el aviso de la interfaz
 * ampliada: lo que se aprueba no puede depender de dónde se mire.
 */
import { tituloDe, type Permiso } from "./cambio.ts";
import type { Ficha, ParaLaPrincipal } from "./puente.ts";

export const PAUSA_MS = 700; // tras cambiar de ficha, para que un clic dirigido a la anterior no conteste a la nueva
// Solo cambia el color: qué se consulta lo decide el servidor.
const BORRA = /\b(remove-item|clear-content|clear-recyclebin|format-volume|rm|rmdir|del|erase|git\b.*\s(clean|reset|restore|rm|drop|clear|-D|--force|--delete))\b/i;
const peligroso = (p: Permiso) => (p.orden && BORRA.test(p.despues)) || p.nota.includes("Se perderá texto");

export function contenidoDe(ficha: Ficha) {
  const permiso = ficha.clase === "permiso" ? ficha.permiso : undefined;
  return {
    permiso,
    pide: ficha.clase !== "aviso",
    peligro: !!permiso && peligroso(permiso),
    titulo: ficha.clase === "permiso" ? "Necesito su permiso" : ficha.titulo,
    texto: ficha.clase === "permiso" ? tituloDe(ficha.permiso) : ficha.texto,
    nota: ficha.clase === "permiso" ? ficha.nota : "",
    /** Vacío: no hay nada que aceptar. */
    si: ficha.clase === "aviso" ? "" : ficha.clase === "permiso" ? "Permitir" : ficha.clase === "sesion" ? "Iniciar sesión" : "Enviar",
    no: ficha.clase === "permiso" ? "Rechazar" : ficha.clase === "revisar" ? "Descartar" : "Entendido",
    /** El botón de aceptar no llega a habilitarse: ya se está haciendo. */
    entrando: ficha.clase === "sesion" && ficha.entrando,
  };
}

/** El mensaje para la página principal al pulsar uno de los dos botones. Un permiso lleva siempre el «id» de lo que se ve. */
export function respuestaDe(ficha: Ficha, si: boolean): ParaLaPrincipal | undefined {
  if (ficha.clase === "permiso") return { tipo: "decidir", id: ficha.permiso.id, permitir: si };
  if (!si) return { tipo: "descartar" };
  if (ficha.clase === "revisar") return { tipo: "enviar" };
  if (ficha.clase === "sesion") return { tipo: "entrar" };
}
