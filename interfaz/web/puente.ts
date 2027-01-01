/**
 * Lo que se dicen la página principal y las dos ventanas del escritorio, la figura y el panel.
 *
 * La principal dicta, escucha y decide aunque esté oculta; las otras solo muestran su estado y le pasan los clics.
 * Es un canal del propio navegador: no sale del equipo y solo lo ven las páginas de Jarvis.
 */
import type { Permiso } from "./cambio.ts";
import type { Estado } from "./escena.ts";

/** Ventana de 5 horas de Claude; sin dato, no hay aro. */
export type Uso = { porcentaje: number; hora: string } | null;
export type Ficha =
  | { clase: "permiso"; permiso: Permiso; nota: string }
  | { clase: "aviso"; titulo: string; texto: string }
  /** Falta iniciar sesión en la cuenta de Claude que se usa. */
  | { clase: "sesion"; titulo: string; texto: string; entrando: boolean }
  /** Un dictado que no se ha enviado solo: el usuario decide. */
  | { clase: "revisar"; titulo: string; texto: string };
export type Vista = { estado: Estado; uso: Uso; ficha?: Ficha };

export type DeLaPrincipal = { tipo: "vista"; vista: Vista } | { tipo: "nivel"; nivel: number };
export type ParaLaPrincipal = { tipo: "hola" } | { tipo: "decidir"; id: string; permitir: boolean } | { tipo: "enviar" } | { tipo: "entrar" } | { tipo: "descartar" };

const canal = new BroadcastChannel("jarvis");
export const decir = (mensaje: DeLaPrincipal | ParaLaPrincipal) => canal.postMessage(mensaje);
export function oir<T extends DeLaPrincipal | ParaLaPrincipal>(atender: (mensaje: T) => void) {
  canal.addEventListener("message", e => atender(e.data));
}
