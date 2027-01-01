/** Cómo se muestra una petición de permiso, igual en la conversación y en el panel: lo que se aprueba debe verse entero en los dos. */
export type Permiso = { id: string; herramienta: string; archivo: string; antes: string; despues: string; nota: string; orden: boolean; titulo?: string };

export function tituloDe(p: Permiso) {
  if (p.titulo) return p.titulo;
  const accion = p.orden ? "Ejecutar" : p.herramienta === "Edit" || p.antes ? "Modificar" : p.herramienta === "Write" ? "Crear" : p.herramienta;
  return `${accion} ${p.archivo}`;
}
const linea = (clase: string, texto: string) => Object.assign(document.createElement("span"), { className: clase, textContent: texto });
/** Las líneas que cambian, con tres de contexto a cada lado. Un comando, entero y con ajuste de línea: nada queda oculto a un lado. */
export function lineasDe({ orden, antes, despues }: Permiso) {
  if (orden) return [linea("orden", despues)];
  const a = antes ? antes.split(/\r?\n/) : [], b = despues ? despues.split(/\r?\n/) : [];
  let i = 0, j = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return [
    ...(i > 3 ? [linea("salto", `  … ${i - 3} líneas sin cambios`)] : []),
    ...a.slice(Math.max(0, i - 3), i).map(x => linea("", "  " + x)),
    ...a.slice(i, a.length - j).map(x => linea("quita", "- " + x)),
    ...b.slice(i, b.length - j).map(x => linea("pone", "+ " + x)),
    ...a.slice(a.length - j).slice(0, 3).map(x => linea("", "  " + x)),
    ...(j > 3 ? [linea("salto", `  … ${j - 3} líneas sin cambios`)] : []),
  ];
}
