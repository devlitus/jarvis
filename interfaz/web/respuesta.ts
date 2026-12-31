/**
 * Interpreta lo que el usuario contesta a una petición de permiso.
 *
 * Ante la duda no decide: devuelve «confusa» y se le vuelve a preguntar. Un error del dictado no debe
 * aprobar un cambio ni descartarlo.
 */
export type Respuesta = "si" | "todo" | "no" | "correccion" | "confusa" | "comando";

const AFIRMA = /^(si|vale|ok|okey|okay|claro|perfecto|adelante|correcto|exacto|hazlo|de acuerdo|por supuesto|permit\w*|apruebo|aprobado|concedido|acepto|te lo permito|lo permito|(te |le )?doy (el |mi |un |tu )?permiso|tienes (mi |el )?permiso|puedes hacerlo|ejecutalo)\b/;
const EXPLICITA = /\b(permit\w*|permiso|adelante|hazlo|ejecutalo|apruebo|aprobado|concedido)\b/;
const NIEGA = /^(no|cancela\w*|rechaz\w*|deten\w*|para|dejalo)\b/;
const MATIZA = /\b(no|pero|mejor|espera|excepto|menos|salvo|sin|solo|cambia\w*|quita\w*|en vez|en lugar|luego|despues|contrario|nunca|tampoco|si (es|hay|se|esta|tiene))\b/;

export function interpretar(texto: string, esComando = false): Respuesta {
  const t = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(oye )?jarvis /, "");
  const palabras = t.split(" ").length;
  if (NIEGA.test(t)) return palabras <= 3 ? "no" : "correccion";
  if (!AFIRMA.test(t) || MATIZA.test(t) || palabras > 9) return "confusa";
  // Un «sí» suelto se puede colar por el micrófono: ejecutar algo exige decirlo con todas las letras.
  if (esComando) return EXPLICITA.test(t) ? "si" : "comando";
  return /\btod[oa]s?\b/.test(t) ? "todo" : "si";
}
