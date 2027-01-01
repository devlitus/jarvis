/** Aviso de que se ha agotado el límite de uso de Claude. Lo escribe la interfaz, porque Claude ya no puede responder. */

const MESES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NOMBRES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/**
 * Traduce «You've hit your 5-hour limit · resets 4:50pm (Europe/Madrid)». Si el texto es otro error, no devuelve nada;
 * si no se entiende cuándo vuelve, no lo dice.
 */
export function avisoLimite(texto: string) {
  const partes = /^You['’]ve hit your [^·\n]*\blimit\b(.*)/i.exec(texto.trim());
  if (!partes) return;
  const agotado = "Se ha agotado el límite de uso de Claude, señor.";
  const vuelta = /\bresets (?:([a-z]{3})[a-z]* (\d{1,2})(?:,| at)? )?(\d{1,2})(?::(\d\d))? ?([ap])m\b/i.exec(partes[1]);
  if (!vuelta) return agotado;
  const [, mes, dia, hora, minutos = "00", mitad] = vuelta;
  const n = MESES.indexOf(mes?.toLowerCase());
  if (mes && n < 0) return agotado;
  const h = Number(hora) % 12 + (mitad.toLowerCase() === "p" ? 12 : 0);
  return `${agotado} Vuelve ${mes ? `el ${dia} de ${NOMBRES[n]} ` : ""}a ${h === 1 ? "la" : "las"} ${h}:${minutos}.`;
}
