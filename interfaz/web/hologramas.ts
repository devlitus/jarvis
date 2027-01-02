/**
 * Un pequeño holograma de Jarvis por cada subagente en marcha, con su nombre, su modelo y su tarea.
 *
 * Todos son copias del mismo anillo, dibujado una sola vez en un lienzo fuera del documento: el trabajo de la tarjeta gráfica
 * no depende de cuántos haya. Sin subagentes no se dibuja nada ni queda nada programado.
 */
import { Anillo, PANTALLA, TRANSPARENTE_F, quieto, type Situacion } from "./anillo.ts";

export type Agente = { id: string; agente?: string; modelo?: string; tarea: string };

const NOMBRES: Record<string, string> = { rapido: "Rápido", tecnico: "Técnico", experto: "Experto" };
const SITUACION: Situacion = { estado: "pensando", nivel: 0, uso: 0, agentes: 0 };
const FPS = 20;
const SALIDA_MS = 600; // lo que dura la despedida en estilos.css
const LADO_MAXIMO = 384;

// La pirámide, de arriba abajo: la fila y la columna de cada puesto, contada desde el centro. El límite de subagentes está en
// agentes.ts.
const PUESTOS = [[0, 0], [1, -1], [1, 1], [2, -2], [2, 0], [2, 2]];

const grupo = document.querySelector<HTMLElement>("#hologramas")!;
type Holograma = { li: HTMLLIElement; lienzo: HTMLCanvasElement; adios: number; puesto: number };
const hologramas = new Map<string, Holograma>();

/** Da al holograma el primer puesto libre, que conserva hasta el final; si no queda ninguno, el de uno que se esté despidiendo. */
function colocar(li: HTMLElement) {
  const todos = [...hologramas.values()], libre = (otros: Holograma[]) => PUESTOS.findIndex((_, i) => !otros.some(h => h.puesto === i));
  let puesto = libre(todos);
  if (puesto < 0) puesto = Math.max(0, libre(todos.filter(h => !h.adios)));
  const [fila, columna] = PUESTOS[puesto];
  li.style.setProperty("--fila", String(fila));
  li.style.setProperty("--columna", String(columna));
  li.style.setProperty("--puesto", String(puesto)); // en fila, con algo en el marco central
  return puesto;
}

/** El anillo común. Se prepara con el primer subagente; sin aceleración gráfica, quedan los rótulos. */
function preparar() {
  const fuente = document.createElement("canvas");
  const gl = fuente.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true, depth: false, powerPreference: "low-power" });
  if (!gl?.getExtension("EXT_color_buffer_float")) return null;
  const anillo = new Anillo(gl, { tramos: 5040, lados: 5, niveles: 4 });
  const final = anillo.programa(PANTALLA, TRANSPARENTE_F);
  for (let i = 0; i < 100; i++) anillo.avanzar(.05, SITUACION); // que aparezca ya con su color
  return { fuente, anillo, final };
}
let figura: ReturnType<typeof preparar> | undefined;

function pintar(real: number) {
  if (figura === undefined) figura = preparar();
  if (!figura) return;
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  const copias = [...hologramas.values()].map(({ lienzo }) => ({ lienzo, lado: Math.round(lienzo.clientWidth * dpr) }));
  const lado = Math.min(LADO_MAXIMO, Math.max(0, ...copias.map(c => c.lado))); // el mayor; los demás lo reducen
  if (!lado) return;
  const { fuente, anillo, final } = figura;
  if (fuente.width !== lado) fuente.width = fuente.height = lado;
  anillo.avanzar(real, SITUACION);
  anillo.pintar({
    centro: [0, 0],
    escala: [1 / 1.4, 1 / 1.4],
    px: Math.max(.5, lado / 2.8 / 145),
    inclinacion: 0,
    vaiven: .5,
  }, final, ["tex", "brillo", "cerca", "ancha"]);
  for (const { lienzo, lado: propio } of copias) {
    if (lienzo.width !== propio) lienzo.width = lienzo.height = propio;
    const pincel = lienzo.getContext("2d")!;
    pincel.imageSmoothingQuality = "high";
    pincel.clearRect(0, 0, propio, propio);
    pincel.drawImage(fuente, 0, 0, propio, propio);
  }
}

let espera = 0, pedido = 0, antes = 0, visible = true;
function dibujar(ahora: number) {
  pedido = 0;
  pintar(Math.min(.1, (ahora - antes) / 1000 || 0));
  antes = ahora;
  espera = window.setTimeout(pedirFotograma, 1000 / (quieto.matches ? 6 : FPS) - 4);
}
function pedirFotograma() {
  clearTimeout(espera);
  if (visible && hologramas.size) pedido ||= requestAnimationFrame(dibujar);
}
function parar() {
  clearTimeout(espera);
  cancelAnimationFrame(pedido);
  pedido = 0;
  figura?.anillo.soltar();
}
/** La llama principal.ts al ocultar y al mostrar la ventana. */
export function animarHologramas(si: boolean) {
  visible = si;
  if (si) pedirFotograma();
  else parar();
}

function crear(): Holograma {
  const li = document.createElement("li"), proyeccion = document.createElement("div"), lienzo = document.createElement("canvas");
  li.className = "holograma";
  proyeccion.className = "proyeccion";
  lienzo.ariaHidden = "true";
  proyeccion.append(lienzo);
  li.append(proyeccion, Object.assign(document.createElement("b"), { className: "quien" }), Object.assign(document.createElement("span"), { className: "tarea" }));
  const puesto = colocar(li);
  grupo.append(li);
  return { li, lienzo, adios: 0, puesto };
}
/** Deja un holograma por cada subagente de la lista. Los que siguen no se rehacen; los que han terminado se despiden. */
export function mostrarAgentes(todos: Agente[]) {
  const lista = todos.slice(0, PUESTOS.length), siguen = new Set(lista.map(a => a.id));
  for (const [id, h] of hologramas) { // antes de colocar a los nuevos, que pueden necesitar su puesto
    if (siguen.has(id) || h.adios) continue;
    h.li.classList.add("saliendo");
    h.adios = window.setTimeout(() => {
      h.li.remove();
      hologramas.delete(id);
      if (!hologramas.size) parar();
    }, quieto.matches ? 0 : SALIDA_MS);
  }
  for (const { id, agente = "", modelo = "", tarea } of lista) {
    const h = hologramas.get(id) ?? crear();
    hologramas.set(id, h);
    clearTimeout(h.adios);
    h.adios = 0;
    h.li.classList.remove("saliendo");
    const quien = [NOMBRES[agente] ?? (agente || "Subagente"), modelo && modelo[0].toUpperCase() + modelo.slice(1)].filter(Boolean).join(" · ");
    h.li.querySelector(".quien")!.textContent = quien;
    h.li.querySelector(".tarea")!.textContent = tarea;
    h.li.title = `${quien}: ${tarea}`;
  }
  pedirFotograma();
}
