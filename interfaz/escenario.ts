/**
 * Lo que Jarvis tiene abierto dentro de la interfaz ampliada: en el marco central, un programa o una imagen, y arriba, un audio.
 *
 * La página (web/escenario.ts) lo dibuja y comunica dónde ha quedado el hueco del programa; qué ventana va en él solo lo sabe
 * este proceso. La imagen y el audio se sirven con un identificador aleatorio: la página nunca elige una ruta.
 */
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, extname } from "node:path";
import { pipeline } from "node:stream";
import { Rechazo } from "./adjuntos.ts";

// Tipo fijo según la extensión. Sin SVG, que puede llevar código.
const IMAGENES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp" };
const AUDIOS: Record<string, string> = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".flac": "audio/flac", ".ogg": "audio/ogg", ".m4a": "audio/mp4" };
const TIPOS = { imagen: IMAGENES, audio: AUDIOS };
const ESPERA_HUECO_MS = 8000;

export type Destino = "imagen" | "audio" | "explorador" | "marco";
/** A dónde va lo que se abre con la interfaz ampliada. «ruta» falta en los programas; «deTrabajo», si es una carpeta de dentro. */
export function destinoDe(ruta: string | undefined, carpeta = false, deTrabajo = false): Destino {
  if (ruta === undefined) return "marco";
  if (carpeta) return deTrabajo ? "explorador" : "marco";
  const extension = extname(ruta).toLowerCase();
  return Object.hasOwn(IMAGENES, extension) ? "imagen" : Object.hasOwn(AUDIOS, extension) ? "audio" : "marco";
}

export type Hueco = { x: number; y: number; ancho: number; alto: number };
/** El hueco que comunica la página, en píxeles de la pantalla respecto a ella, o nada si no es posible. */
export function leerHueco(datos: any): Hueco | undefined {
  const { x, y, ancho, alto } = datos ?? {};
  const entre = (n: unknown, minimo: number, maximo: number) => Number.isInteger(n) && (n as number) >= minimo && (n as number) <= maximo;
  if (entre(x, 0, 16384) && entre(y, 0, 16384) && entre(ancho, 200, 16384) && entre(alto, 150, 16384)) return { x, y, ancho, alto };
}

/** El tramo que pide una cabecera Range: sin ella o si no se entiende, nada; si cae fuera del archivo, «fuera». */
export function tramoDe(cabecera: string | undefined, tamano: number): [number, number] | "fuera" | undefined {
  const [, desde, hasta] = /^bytes=(\d*)-(\d*)$/.exec(cabecera ?? "") ?? [];
  if (!desde && !hasta) return;
  const inicio = desde ? Number(desde) : Math.max(0, tamano - Number(hasta));
  const fin = desde && hasta ? Math.min(Number(hasta), tamano - 1) : tamano - 1;
  return inicio <= fin && inicio < tamano ? [inicio, fin] : "fuera";
}

type Archivo = { clave: string; nombre: string; ruta: string };
type Central = { clase: "programa"; clave: string; nombre: string; ventana: string } | ({ clase: "imagen" } & Archivo);
/** «oculta»: no se ha movido porque la interfaz ampliada está cerrada. */
export type Colocado = { error?: string; sobresale?: boolean; oculta?: boolean };
/** Lo que mueve ventanas: lo pone escritorio.ts. */
type Manos = { encajar: (ventana: string, hueco: Hueco) => Promise<Colocado>; soltar: () => Promise<unknown> };

export class Escenario {
  /** La asigna el servidor, para avisar a la página. */
  alCambiar: () => void = () => {};
  /** La asigna el servidor: pide a la página que reproduzca o pause el audio abierto. */
  alSonar: (orden: { clave: string; sonar: boolean }) => void = () => {};
  #manos: Manos;
  #central?: Central;
  #audio?: Archivo;
  #hueco?: Hueco; // el último que ha comunicado la página
  #espera?: (r: Colocado) => void; // quien aguarda a que el programa quede en el marco
  #enOrden: Promise<unknown> = Promise.resolve();
  #plazo: number;

  constructor(manos: Manos, plazo = ESPERA_HUECO_MS) {
    this.#manos = manos;
    this.#plazo = plazo;
  }

  /** La ventana que está en el marco. */
  get ventana() { return this.#central?.clase === "programa" ? this.#central.ventana : undefined; }
  get imagen() { return this.#central?.clase === "imagen" ? this.#central.nombre : undefined; }
  get audio() { return this.#audio?.nombre; }
  /** Lo que ve la página: nunca rutas. */
  estado() {
    const c = this.#central, a = this.#audio, url = (x: Archivo) => `/escenario/${x.clave}`;
    return {
      central: c && (c.clase === "programa" ? { clase: c.clase, clave: c.clave, nombre: c.nombre, ventana: c.ventana } : { clase: c.clase, clave: c.clave, nombre: c.nombre, url: url(c) }),
      audio: a && { clave: a.clave, nombre: a.nombre, url: url(a) },
    };
  }
  #poner(central: Central | undefined) {
    this.#responder({ error: central ? "se ha abierto otra cosa" : "su ventana se ha cerrado o minimizado" });
    this.#central = central;
    this.alCambiar();
  }
  #responder(r: Colocado) {
    this.#espera?.(r);
    this.#espera = undefined;
  }

  /** Abre el marco y espera a que la página diga dónde está su hueco para llevar allí la ventana. */
  async ponerPrograma(ventana: string, nombre: string): Promise<Colocado> {
    if (this.ventana === ventana && this.#hueco) return this.#manos.encajar(ventana, this.#hueco);
    const clave = randomUUID();
    this.#poner({ clase: "programa", clave, nombre, ventana });
    return new Promise<Colocado>(bien => {
      const reloj = setTimeout(() => {
        if (this.#central?.clave !== clave) return;
        this.#espera = undefined;
        this.#poner(undefined);
        bien({ error: "la interfaz no ha respondido" });
      }, this.#plazo);
      this.#espera = r => { clearTimeout(reloj); bien(r); };
    });
  }
  async #archivo(clase: "imagen" | "audio", pedida: string): Promise<Archivo> {
    const ruta = await realpath(pedida);
    if (!Object.hasOwn(TIPOS[clase], extname(ruta).toLowerCase())) throw new Rechazo("Ese archivo no es del tipo que indica su nombre");
    return { clave: randomUUID(), nombre: basename(pedida), ruta };
  }
  /** La imagen ocupa el marco: el programa que hubiera se minimiza. */
  async ponerImagen(ruta: string) {
    const imagen = await this.#archivo("imagen", ruta), habia = this.ventana;
    this.#poner({ clase: "imagen", ...imagen });
    if (habia) await this.#manos.soltar();
  }
  async ponerAudio(ruta: string) {
    this.#audio = await this.#archivo("audio", ruta);
    this.alCambiar();
  }
  /** Reproduce o pausa el audio abierto. Sin ninguno, no hace nada y lo dice. */
  sonar(sonar: boolean) {
    if (!this.#audio) return false;
    this.alSonar({ clave: this.#audio.clave, sonar });
    return true;
  }
  quitar(que: "imagen" | "audio") {
    if (que === "imagen" && this.#central?.clase === "imagen") this.#poner(undefined);
    if (que === "audio" && this.#audio) {
      this.#audio = undefined;
      this.alCambiar();
    }
  }
  /** La ventana del marco se ha cerrado o minimizado. */
  perdido(ventana: string) {
    if (this.ventana === ventana) this.#poner(undefined);
  }

  /** Lo que comunica la página. */
  async atender(datos: any) {
    if (datos.accion === "cerrar" && (datos.que === "imagen" || datos.que === "audio")) {
      // Solo lo que la página está viendo: lo que se haya abierto después sigue.
      if ((datos.que === "imagen" ? this.#central?.clave : this.#audio?.clave) === datos.clave) this.quitar(datos.que);
      return;
    }
    if (datos.accion === "perdido") return this.perdido(String(datos.ventana));
    const hueco = datos.accion === "hueco" ? leerHueco(datos) : undefined;
    if (!hueco) throw new Rechazo("Petición no válida");
    // De una en una: al cambiar de tamaño llegan varias seguidas.
    await (this.#enOrden = this.#enOrden.then(async () => {
      const c = this.#central;
      if (c?.clase !== "programa" || c.clave !== datos.clave) return;
      this.#hueco = hueco;
      const r = await this.#manos.encajar(c.ventana, hueco).catch((e): Colocado => ({ error: (e as Error).message }));
      // El marco y el huésped de la aplicación van siempre a la par: si no, habría dos sitios, o ninguno, donde decidir.
      if (this.#central !== c) {
        if (!this.ventana && !r.error) await this.#manos.soltar(); // se ha recogido mientras se movía
        return;
      }
      this.#responder(r);
      if (r.error && !r.oculta) { // oculta la interfaz, la ventana volverá a su hueco al mostrarla
        this.#poner(undefined);
        await this.#manos.soltar();
      }
    }).catch(e => console.error("escenario:", e)));
  }

  /** Entrega la imagen o el audio abiertos en este momento, y nada más. */
  async servir(req: IncomingMessage, res: ServerResponse, clave: string) {
    const clase = this.#central?.clase === "imagen" && this.#central.clave === clave ? "imagen" as const : this.#audio?.clave === clave ? "audio" as const : undefined;
    const abierto = clase === "imagen" ? this.#central as Archivo : this.#audio;
    // Si la ruta se ha convertido en un enlace a otro sitio, ya no es lo que se abrió.
    const info = clase && await realpath(abierto!.ruta).then(real => real === abierto!.ruta ? stat(real) : undefined).catch(() => undefined);
    if (!info?.isFile()) return void res.writeHead(404).end();
    const tramo = tramoDe(req.headers.range, info.size);
    const cabeceras = { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin", "Accept-Ranges": "bytes" };
    if (tramo === "fuera") return void res.writeHead(416, { ...cabeceras, "Content-Range": `bytes */${info.size}` }).end();
    const [inicio, fin] = tramo ?? [0, info.size - 1];
    res.writeHead(tramo ? 206 : 200, {
      ...cabeceras, "Content-Type": TIPOS[clase!][extname(abierto!.ruta).toLowerCase()], "Content-Length": fin - inicio + 1,
      ...tramo && { "Content-Range": `bytes ${inicio}-${fin}/${info.size}` },
    });
    if (!info.size) return void res.end();
    pipeline(createReadStream(abierto!.ruta, { start: inicio, end: fin }), res, () => {});
  }
}
