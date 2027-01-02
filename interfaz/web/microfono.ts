/**
 * Micrófono: queda abierto entre un dictado y otro para que la grabación empiece en el instante de pulsar.
 *
 * Abierto no significa grabando: sin un dictado en curso, lo que llega no se guarda ni se analiza en ninguna parte.
 * Uno Bluetooth solo se abre para hablar: mientras está abierto, los auriculares suenan peor.
 */
const OPCIONES: MediaStreamConstraints = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
const BLUETOOTH = /bluetooth|hands-?free|manos libres/i; // Chrome añade «(Bluetooth)» al nombre del dispositivo
const ESPERA_CAMBIO_MS = 500; // al conectar o quitar un dispositivo llegan varios avisos seguidos
const medios = navigator.mediaDevices;

let abierto: MediaStream | undefined; // a la espera del próximo dictado
let enUso = false, cambiado = false; // «cambiado»: los dispositivos han variado durante un dictado
let version = 0; // descarta las aperturas que ya no hacen falta
let reloj = 0;

const pista = (flujo: MediaStream) => flujo.getAudioTracks()[0];
const sirve = (flujo: MediaStream) => pista(flujo).readyState === "live" && !pista(flujo).muted;
const cerrar = (flujo?: MediaStream) => flujo?.getTracks().forEach(t => t.stop());

function conservar(flujo: MediaStream) {
  abierto = flujo;
  pista(flujo).onended = () => { if (abierto === flujo) programar(); };
}
function programar() {
  clearTimeout(reloj);
  reloj = window.setTimeout(preparar, ESPERA_CAMBIO_MS);
}
/** Nombre del micrófono del sistema, sin abrirlo; vacío si no hay permiso. */
export async function nombreDelSistema() {
  const permiso = await navigator.permissions.query({ name: "microphone" as PermissionName });
  if (permiso.state !== "granted") return ""; // no se pide permiso sin que el usuario haya hecho nada
  const entradas = (await medios.enumerateDevices()).filter(d => d.kind === "audioinput");
  return (entradas.find(d => d.deviceId === "default") ?? entradas[0])?.label ?? "";
}
/** El mismo nombre, o nada si no conviene tenerlo abierto. */
async function candidato() {
  const nombre = await nombreDelSistema();
  return BLUETOOTH.test(nombre) ? "" : nombre;
}

/** Abre el micrófono por adelantado, si ya hay permiso y no es Bluetooth. Si no puede, se abrirá al hablar. */
export async function preparar() {
  if (enUso) { cambiado = true; return; }
  const esta = ++version;
  try {
    const nombre = await candidato();
    if (esta !== version || (nombre && abierto && sirve(abierto) && pista(abierto).label === nombre)) return;
    cerrar(abierto);
    abierto = undefined;
    if (!nombre) return;
    const flujo = await medios.getUserMedia(OPCIONES);
    if (esta !== version || BLUETOOTH.test(pista(flujo).label)) return cerrar(flujo);
    conservar(flujo);
  } catch { /* el fallo se explica al intentar hablar */ }
}
/** Si `tomar` lo entregaría en el acto. */
export const listo = () => abierto !== undefined && sirve(abierto);
/** Entrega el micrófono para un dictado: en el acto si estaba abierto y, si no, cuando se abra. */
export function tomar(): MediaStream | Promise<MediaStream> {
  const flujo = abierto;
  version++;
  abierto = undefined;
  enUso = true;
  cambiado = false;
  if (flujo && sirve(flujo)) return flujo;
  cerrar(flujo);
  return medios.getUserMedia(OPCIONES);
}
/** Termina un dictado. Si no ha llegado ningún sonido, el micrófono se vuelve a abrir por si se había quedado mudo. */
export function devolver(flujo: MediaStream | undefined, haSonado: boolean) {
  enUso = false;
  if (flujo && haSonado && !cambiado && sirve(flujo) && !BLUETOOTH.test(pista(flujo).label)) return conservar(flujo);
  cerrar(flujo);
  preparar();
}

medios.addEventListener("devicechange", programar);
