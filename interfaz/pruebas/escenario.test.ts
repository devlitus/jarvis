/** Lo que se abre dentro de la interfaz ampliada: a dónde va cada cosa, el hueco, la entrega de archivos y las herramientas, sin tocar ventanas. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { Rechazo } from "../adjuntos.ts";
import { abrirDelExplorador, alAbrirCarpeta, aplicacion, atenderMcp, escenario as compartido } from "../escritorio.ts";
import { destinoDe, Escenario, leerHueco, tramoDe } from "../escenario.ts";
import { carpeta } from "./comun.ts";

const r = carpeta("escenario", {
  "foto.PNG": "0123456789", "cancion.mp3": "abcdefghij", "dibujo.svg": "<svg/>", "nota.txt": "n", "falsa.png": "", "sub/x.txt": "x",
});
const HUECO = { x: 900, y: 200, ancho: 1000, alto: 700 };

test("qué va a cada sitio", () => {
  assert.equal(destinoDe(undefined), "marco"); // un programa
  for (const n of ["a.png", "a.JPG", "a.jpeg", "a.gif", "a.webp", "a.bmp"]) assert.equal(destinoDe(n), "imagen", n);
  for (const n of ["a.mp3", "a.wav", "a.flac", "a.ogg", "a.M4A"]) assert.equal(destinoDe(n), "audio", n);
  for (const n of ["a.svg", "a.pdf", "a.mp4", "a.txt", "a", "a.constructor"]) assert.equal(destinoDe(n), "marco", n);
  assert.equal(destinoDe("C:\\p\\a.png", true, true), "explorador"); // una carpeta, aunque se llame así
  assert.equal(destinoDe("C:\\fuera", true, false), "marco");
});

test("el hueco: enteros y posibles", () => {
  assert.deepEqual(leerHueco({ ...HUECO, clave: "k", otro: 1 }), HUECO);
  for (const malo of [{ x: -1 }, { y: 1.5 }, { ancho: 199 }, { alto: 149 }, { ancho: 20000 }, { x: "900" }, { y: Number.NaN }, { x: undefined }])
    assert.equal(leerHueco({ ...HUECO, ...malo }), undefined, JSON.stringify(malo));
  assert.equal(leerHueco(null), undefined);
});

test("los tramos de un archivo", () => {
  assert.deepEqual(tramoDe("bytes=0-", 10), [0, 9]);
  assert.deepEqual(tramoDe("bytes=2-4", 10), [2, 4]);
  assert.deepEqual(tramoDe("bytes=5-99", 10), [5, 9]);
  assert.deepEqual(tramoDe("bytes=-3", 10), [7, 9]);
  assert.deepEqual(tramoDe("bytes=-99", 10), [0, 9]);
  for (const c of ["bytes=10-", "bytes=5-2", "bytes=-0"]) assert.equal(tramoDe(c, 10), "fuera", c);
  assert.equal(tramoDe("bytes=0-", 0), "fuera");
  for (const c of [undefined, "", "bytes=-", "bytes=0-1,3-4", "items=0-1", "bytes=a-b"]) assert.equal(tramoDe(c, 10), undefined, String(c));
});

describe("entrega de la imagen y el audio", () => {
  const e = new Escenario({ encajar: async () => ({}), soltar: async () => {} });
  const servidor = createServer((req, res) => void e.servir(req, res, req.url!.slice(11)));
  let base = "";
  before(() => new Promise<void>(bien => servidor.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`; bien(); })));
  after(() => { servidor.close(); servidor.closeAllConnections(); });
  const pedir = (url: string, range?: string) => fetch(base + url, { headers: range ? { Range: range } : {} });

  test("solo lo abierto, con su tipo y por tramos", async () => {
    await e.ponerImagen(join(r, "foto.PNG"));
    await e.ponerAudio(join(r, "cancion.mp3"));
    const { central, audio } = e.estado() as any;
    assert.match(central.url, /^\/escenario\/[0-9a-f-]{36}$/);
    assert.ok(!JSON.stringify([central, audio]).includes("escenario-")); // ninguna ruta
    const foto = await pedir(central.url);
    assert.deepEqual([foto.status, foto.headers.get("content-type"), foto.headers.get("x-content-type-options"), await foto.text()], [200, "image/png", "nosniff", "0123456789"]);
    const tramo = await pedir(audio.url, "bytes=2-4");
    assert.deepEqual([tramo.status, tramo.headers.get("content-type"), tramo.headers.get("content-range"), tramo.headers.get("content-length"), await tramo.text()], [206, "audio/mpeg", "bytes 2-4/10", "3", "cde"]);
    const fuera = await pedir(audio.url, "bytes=50-");
    assert.deepEqual([fuera.status, fuera.headers.get("content-range")], [416, "bytes */10"]);
    for (const url of ["/escenario/", "/escenario/00000000-0000-0000-0000-000000000000", `${central.url}x`, "/escenario/..%2Fnota.txt", `/escenario/${join(r, "nota.txt")}`])
      assert.equal((await pedir(url)).status, 404, url);
    e.quitar("imagen");
    assert.equal((await pedir(central.url)).status, 404); // ya no está abierta
    assert.equal((await pedir(audio.url)).status, 200);
  });
  test("un archivo vacío y lo que no es de su tipo", async () => {
    await e.ponerImagen(join(r, "falsa.png"));
    assert.equal(await (await pedir((e.estado() as any).central.url)).text(), "");
    await assert.rejects(e.ponerImagen(join(r, "dibujo.svg")), Rechazo);
  });
});

describe("el programa en el marco", () => {
  function montar(respuesta: object = { sobresale: false }, plazo = 2000) {
    const hechos: unknown[] = [];
    const e = new Escenario({ encajar: async (ventana, hueco) => { hechos.push(["encajar", ventana, hueco]); return respuesta; }, soltar: async () => { hechos.push("soltar"); } }, plazo);
    const clave = () => (e.estado().central as any)?.clave as string;
    return { e, hechos, clave };
  }
  test("espera a que la página diga dónde está el hueco, y lo repite si cambia", async () => {
    const { e, hechos, clave } = montar();
    const puesto = e.ponerPrograma("1-2", "Bloc");
    await e.atender({ accion: "hueco", clave: "otra", ...HUECO });
    assert.deepEqual(hechos, []);
    await e.atender({ accion: "hueco", clave: clave(), ...HUECO });
    assert.deepEqual([await puesto, e.ventana], [{ sobresale: false }, "1-2"]);
    await e.atender({ accion: "hueco", clave: clave(), ...HUECO, ancho: 800 });
    assert.deepEqual(hechos, [["encajar", "1-2", HUECO], ["encajar", "1-2", { ...HUECO, ancho: 800 }]]);
    e.perdido("9-9");
    assert.equal(e.ventana, "1-2");
    await e.atender({ accion: "perdido", ventana: "1-2" });
    assert.equal(e.estado().central, undefined);
  });
  test("si no se puede mover o la página no responde, se recoge el marco", async () => {
    const admin = montar({ error: "es de administrador" });
    const puesto = admin.e.ponerPrograma("1-2", "x");
    await admin.e.atender({ accion: "hueco", clave: admin.clave(), ...HUECO });
    assert.deepEqual([await puesto, admin.e.estado().central], [{ error: "es de administrador" }, undefined]);
    const muda = montar({}, 20);
    assert.deepEqual([await muda.e.ponerPrograma("1-2", "x"), muda.e.ventana], [{ error: "la interfaz no ha respondido" }, undefined]);
  });
  test("una imagen aparta el programa, y la página no cierra lo que no ve", async () => {
    const { e, hechos, clave } = montar();
    const puesto = e.ponerPrograma("1-2", "x");
    await e.atender({ accion: "hueco", clave: clave(), ...HUECO });
    await puesto;
    await e.ponerImagen(join(r, "foto.PNG"));
    assert.equal(hechos.at(-1), "soltar");
    await e.atender({ accion: "cerrar", que: "imagen", clave: "vieja" });
    assert.equal(e.imagen, "foto.PNG");
    await e.atender({ accion: "cerrar", que: "imagen", clave: clave() });
    assert.equal(e.imagen, undefined);
  });
  test("el marco y el huésped van a la par: al fallar un reajuste o recogerse mientras se mueve", async () => {
    let respuesta: object = {};
    const hechos: string[] = [];
    let alMover = () => {};
    const e = new Escenario({ encajar: async () => { alMover(); return respuesta; }, soltar: async () => { hechos.push("soltar"); } });
    const clave = () => (e.estado().central as any).clave as string;
    const mover = async (ancho: number) => e.atender({ accion: "hueco", clave: clave(), ...HUECO, ancho });
    const puesto = e.ponerPrograma("1-2", "x");
    await mover(900);
    await puesto;
    respuesta = { error: "la interfaz ampliada está cerrada", oculta: true };
    await mover(800);
    assert.deepEqual([e.ventana, hechos], ["1-2", []]);
    respuesta = { error: "esa ventana ya no está abierta" };
    await mover(700);
    assert.deepEqual([e.ventana, hechos], [undefined, ["soltar"]]);
    respuesta = {};
    alMover = () => e.perdido("1-2");
    const otra = e.ponerPrograma("1-2", "x");
    await mover(900);
    assert.deepEqual([(await otra).error, hechos], ["su ventana se ha cerrado o minimizado", ["soltar", "soltar"]]);
  });
  test("peticiones que no valen", async () => {
    const { e } = montar();
    for (const datos of [{}, { accion: "cerrar", que: "programa" }, { accion: "hueco", clave: "x" }, { accion: "hueco", ...HUECO, x: -5 }, { accion: "mover", ...HUECO }])
      await assert.rejects(e.atender(datos), Rechazo, JSON.stringify(datos));
  });
});

describe("herramientas", () => {
  const ordenes: any[] = [], relevos: string[][] = [];
  let respuestas: Record<string, object> = {};
  const VENTANA = { id: "11-22", titulo: "nota - Bloc", programa: "notepad", minimizada: false, activa: true, administrador: false };
  aplicacion.ordenar = async (orden: any) => { ordenes.push(orden); return respuestas[orden.orden] ?? { error: "orden desconocida" }; };
  aplicacion.relevar = async argumentos => { relevos.push(argumentos); };
  compartido.alCambiar = () => {
    const c = compartido.estado().central;
    if (c?.clase === "programa") setImmediate(() => void compartido.atender({ accion: "hueco", clave: c.clave, ...HUECO }));
  };
  alAbrirCarpeta(async ruta => ruta.startsWith(r));
  beforeEach(() => {
    ordenes.length = relevos.length = 0;
    respuestas = { consulta: { ampliada: true }, abrir: { ventana: VENTANA }, encajar: { sobresale: false }, ventanas: { ventanas: [VENTANA] }, colocar: { ventanas: [] } };
  });
  const usar = async (name: string, args: object) => ((await atenderMcp({ id: 1, method: "tools/call", params: { name, arguments: args } })) as any).result.content[0].text as string;

  test("con la ampliada abierta, imagen, audio y carpeta del proyecto no abren ningún programa", async () => {
    assert.match(await usar("abrir", { que: join(r, "foto.PNG") }), /visor/);
    const sonados: boolean[] = [];
    compartido.alSonar = o => { assert.equal(o.clave, compartido.estado().audio?.clave); sonados.push(o.sonar); };
    assert.match(await usar("audio", { accion: "reproducir" }), /No hay ningún audio/);
    assert.match(await usar("abrir", { que: join(r, "cancion.mp3") }), /en pausa/);
    assert.deepEqual(sonados, []); // abrir no lo reproduce
    assert.match(await usar("audio", { accion: "reproducir" }), /sonará/);
    assert.match(await usar("audio", { accion: "pausar" }), /en pausa/);
    assert.match(await usar("audio", { accion: "otra" }), /La acción es/);
    assert.deepEqual(sonados, [true, false]);
    assert.match(await usar("abrir", { que: join(r, "sub") }), /explorador/);
    assert.deepEqual(ordenes.map(o => o.orden), ["consulta", "consulta", "consulta"]);
    assert.match(await usar("cerrar", { que: "audio" }), /cancion\.mp3/);
    assert.match(await usar("cerrar", {}), /foto\.PNG/);
    assert.match(await usar("cerrar", { que: "imagen" }), /No hay ninguna imagen/);
  });
  test("un documento va al marco, y solo se cierra lo que ha abierto Jarvis", async () => {
    assert.match(await usar("cerrar", { ventana: "11-22" }), /Solo cierro lo que he abierto/);
    assert.match(await usar("abrir", { que: join(r, "nota.txt") }), /marco central/);
    assert.deepEqual(relevos, [["--huesped", "11-22", "900", "200", "1000", "700"]]);
    assert.match(await usar("colocar", { lado: "izquierda" }), /va en el marco/);
    assert.match(await usar("ventanas", {}), /"colocada_por_jarvis":"marco"/);
    respuestas.cerrar = { cerrada: false };
    assert.match(await usar("cerrar", {}), /sigue abierta/);
    assert.equal(compartido.ventana, "11-22");
    respuestas.cerrar = { cerrada: true };
    assert.match(await usar("cerrar", { que: "programa" }), /está cerrada/);
    assert.equal(compartido.ventana, undefined);
    assert.match(await usar("cerrar", { ventana: "11-22" }), /Solo cierro/);
  });
  test("lo que no se puede mover o sobresale se cuenta tal cual", async () => {
    respuestas.abrir = { ventana: { ...VENTANA, id: "3-4", administrador: true } };
    assert.match(await usar("abrir", { que: join(r, "nota.txt") }), /administrador/);
    assert.deepEqual([relevos, compartido.ventana], [[], undefined]);
    respuestas.abrir = { ventana: VENTANA };
    respuestas.encajar = { sobresale: true };
    assert.match(await usar("abrir", { que: join(r, "nota.txt") }), /sobresale/);
    compartido.perdido("11-22");
  });
  test("lo del explorador va dentro, también una ventana que ya tuviera el usuario; cerrada la ampliada, no abre nada", async () => {
    assert.deepEqual(await abrirDelExplorador(join(r, "foto.PNG")), {});
    assert.equal(compartido.imagen, "foto.PNG");
    respuestas.abrir = { existente: { ...VENTANA, id: "5-6" } };
    assert.deepEqual([await abrirDelExplorador(join(r, "nota.txt")), compartido.ventana], [{}, "5-6"]);
    assert.deepEqual(ordenes.find(o => o.orden === "abrir"), { orden: "abrir", destino: join(r, "nota.txt"), nombre: "nota" });
    assert.match(await usar("cerrar", {}), /Solo cierro lo que he abierto/); // sigue siendo del usuario
    compartido.perdido("5-6");
    respuestas.abrir = { ventana: { ...VENTANA, id: "7-8", administrador: true } };
    assert.match((await abrirDelExplorador(join(r, "nota.txt")))!.aviso!, /fuera de la interfaz: .*administrador/);
    respuestas.abrir = { sin_ventana: true };
    assert.match((await abrirDelExplorador(join(r, "nota.txt")))!.aviso!, /ninguna ventana/);
    respuestas.abrir = { error: "no hay programa" };
    await assert.rejects(abrirDelExplorador(join(r, "nota.txt")), Rechazo);
    respuestas.consulta = { ampliada: false };
    ordenes.length = 0;
    assert.deepEqual([await abrirDelExplorador(join(r, "nota.txt")), ordenes], [undefined, [{ orden: "consulta" }]]);
  });
  test("cerrada la ampliada, o con una aplicación anterior, todo sigue como antes", async () => {
    for (const consulta of [{ ampliada: false }, { error: "orden desconocida" }]) {
      respuestas = { consulta, abrir: { ventana: VENTANA }, ventanas: { ventanas: [VENTANA] }, colocar: { ventanas: [{ id: "11-22" }] } };
      ordenes.length = 0;
      assert.match(await usar("abrir", { que: join(r, "foto.PNG") }), /está a la derecha/);
      assert.deepEqual(ordenes.map(o => o.orden), ["consulta", "abrir", "ventanas", "colocar"]);
    }
    assert.deepEqual([relevos, compartido.estado()], [[], { central: undefined, audio: undefined }]);
  });
});
