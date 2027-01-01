/** Pantalla de la primera apertura: muestra lo que se descarga y, al terminar, deja paso a Jarvis. */
type Paso = { nombre: string; situacion: "pendiente" | "haciendo" | "lista" | "error"; detalle: string; avance?: number };
type Estado = { fase: "comprobando" | "preparando" | "error" | "sesion" | "lista"; aviso: string; entrando: boolean; pasos: Paso[] };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const FRASES: Record<Estado["fase"], string> = {
  comprobando: "Comprobando qué hace falta",
  preparando: "Preparando Jarvis por primera vez",
  error: "No he podido terminar",
  sesion: "Falta iniciar sesión en Claude",
  lista: "Todo listo",
};
const NOTAS: Record<Estado["fase"], string> = {
  comprobando: "",
  preparando: "Se descargan varios gigas: puede tardar bastante. Puede cerrar la ventana: sigue en segundo plano. Si sale de Jarvis, continuará al volver a abrirlo.",
  error: "",
  sesion: "Se abrirán una ventana y el navegador. Use su cuenta con suscripción: solo hay que hacerlo una vez.",
  lista: "",
};

// Cada paso conserva sus elementos: si se rehicieran, el lector de pantalla los repetiría cada segundo.
const filas: { li: HTMLLIElement; detalle: HTMLSpanElement; barra: HTMLProgressElement }[] = [];
function pintar(e: Estado) {
  if (e.fase === "lista") return location.reload();
  $("frase").textContent = FRASES[e.fase];
  $("nota").textContent = e.entrando ? "Termine en la ventana y en el navegador que se han abierto." : e.aviso || NOTAS[e.fase];
  e.pasos.forEach((p, i) => {
    if (!filas[i]) {
      const li = document.createElement("li"), detalle = document.createElement("span"), barra = document.createElement("progress");
      li.append(p.nombre, detalle, barra);
      $("pasos").append(li);
      filas[i] = { li, detalle, barra };
    }
    const { li, detalle, barra } = filas[i];
    li.className = p.situacion;
    detalle.textContent = p.detalle || { pendiente: "Pendiente", haciendo: "En curso", lista: "Listo", error: "Ha fallado" }[p.situacion];
    barra.hidden = p.avance === undefined;
    barra.value = p.avance ?? 0;
  });
  $("sesion").hidden = e.fase !== "sesion";
  $<HTMLButtonElement>("sesion").disabled = e.entrando;
  $("reintentar").hidden = e.fase !== "error" && e.fase !== "sesion";
  $("reintentar").textContent = e.fase === "sesion" ? "Comprobar de nuevo" : "Reintentar";
}
async function mirar() {
  try { pintar(await (await fetch("/preparacion")).json()); }
  catch { $("nota").textContent = "Se ha perdido la conexión con el programa. Cierre Jarvis y vuelva a abrirlo."; }
}
const pedir = (ruta: string) => async () => { await fetch(ruta, { method: "POST" }).catch(() => {}); await mirar(); };
$("sesion").onclick = pedir("/sesion");
$("reintentar").onclick = pedir("/preparar");
for (;;) {
  await mirar();
  await new Promise(r => setTimeout(r, 700));
}
