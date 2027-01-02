/** El editor de la interfaz ampliada: qué va a él, los bytes que se conservan, lo que no se escribe y los cambios sin guardar. */
import assert from "node:assert/strict";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, test } from "node:test";
import { Rechazo } from "../adjuntos.ts";
import { Documento, MAXIMO } from "../editor.ts";
import { aplicacion, atenderMcp, editarDelExplorador, escenario as compartido } from "../escritorio.ts";
import { destinoDe, Escenario, type AvisoEditor } from "../escenario.ts";
import * as explorador from "../explorador.ts";
import { carpeta } from "./comun.ts";

const BOM = "\uFEFF";
const r = carpeta("editor", {
  "crlf.txt": "uno\r\ndos\r\n", "lf.ts": "a\nb\n", "bom.json": `${BOM}{\r\n}\r\n`, "sin-salto.md": "ñandú\nfin", "vacio.txt": "",
  "mezcla.txt": "a\r\nb\r\nc\nd", "latin1.txt": Buffer.from([0x61, 0xf1, 0x6f]), "nulo.txt": "a\0b",
  "justo.log": "a".repeat(MAXIMO), "grande.log": "a".repeat(MAXIMO + 1), "guion.ps1": "Write-Host hola\n", ".env": "CLAVE=1", "foto.png": "x",
});
const fuera = carpeta("editor-fuera", { "ajeno.txt": "ajeno\n" });
const leer = (nombre: string, raiz = r) => readFileSync(join(raiz, nombre), "utf8");
const abrir = async (ruta: string, raiz = r) => (await Documento.abrir(ruta, raiz))!;

describe("qué va al editor", () => {
  test("texto, código y algunos nombres sin extensión; nunca .env ni claves", () => {
    const SI = "txt md log csv json jsonc ts tsx js jsx mjs cjs css html htm xml svg yaml yml toml ini py rs sql sh ps1 bat cmd".split(" ");
    for (const n of [...SI.map(e => `a.${e}`), "A.TS", ".gitignore", "C:\\p\\.editorconfig", "C:\\p\\LICENSE", "Dockerfile"]) assert.equal(destinoDe(n), "editor", n);
    for (const n of [".env", "a.env", "a.pem", "a.key", "a.pfx", "id_rsa", ".npmrc", "a.exe", "a.lnk", "a.docx", "sin"]) assert.equal(destinoDe(n), "marco", n);
    assert.equal(destinoDe("C:\\p\\a.md", true, true), "explorador");
  });
});

describe("fidelidad", () => {
  for (const nombre of ["crlf.txt", "lf.ts", "bom.json", "sin-salto.md", "vacio.txt", "mezcla.txt", "justo.log"]) {
    test(`abrir y guardar sin cambios deja los mismos bytes: ${nombre}`, async () => {
      const d = await abrir(join(r, nombre)), antes = readFileSync(join(r, nombre)), visto = (await d.leer())!;
      assert.ok(!visto.texto.includes("\r") && !visto.texto.startsWith(BOM));
      assert.deepEqual(await d.guardar(visto.texto, visto.version, r), { version: visto.version });
      assert.deepEqual(readFileSync(join(r, nombre)), antes);
    });
  }
  test("al cambiar, se conservan el BOM, los finales y el salto final", async () => {
    const casos = [["crlf.txt", "uno\r\ndos\r\ntres\r\n"], ["lf.ts", "a\nb\ntres\n"], ["bom.json", `${BOM}{\r\n}\r\ntres\r\n`], ["sin-salto.md", "ñandú\nfintres\n"]];
    for (const [nombre, esperado] of casos) {
      const original = readFileSync(join(r, nombre));
      const d = await abrir(join(r, nombre)), visto = (await d.leer())!;
      const { version } = await d.guardar(`${visto.texto}tres\n`, visto.version, r);
      assert.equal(leer(nombre), esperado, nombre);
      await d.guardar(visto.texto, version, r);
      assert.deepEqual(readFileSync(join(r, nombre)), original, nombre); // al acortar no quedan restos
    }
  });
  test("con finales mezclados usa el mayoritario y lo dice", async () => {
    const d = await abrir(join(r, "mezcla.txt")), visto = (await d.leer())!;
    assert.deepEqual([visto.mezclados, visto.fin, visto.texto], [true, "CRLF", "a\nb\nc\nd"]);
    await d.guardar("a\nb\nc\ne", visto.version, r);
    assert.equal(leer("mezcla.txt"), "a\r\nb\r\nc\r\ne");
  });
  test("lo que no es UTF-8, tiene nulos, pasa de 2 MB o no es de su tipo no se abre", async () => {
    for (const nombre of ["latin1.txt", "nulo.txt", "grande.log", ".env", "foto.png"]) assert.equal(await Documento.abrir(join(r, nombre), r), undefined, nombre);
  });
  test("ni crece por encima de 2 MB al guardar", async () => {
    const d = await abrir(join(r, "justo.log")), visto = (await d.leer())!;
    await assert.rejects(d.guardar(`${visto.texto}a`, visto.version, r), /2 MB/);
    assert.equal(readFileSync(join(r, "justo.log")).length, MAXIMO);
  });
});

describe("solo dentro de la carpeta de trabajo", () => {
  test("lo de fuera es de solo lectura, también por un enlace de dentro", async () => {
    symlinkSync(fuera, join(r, "union"), "junction");
    for (const ruta of [join(fuera, "ajeno.txt"), join(r, "union", "ajeno.txt")]) {
      const d = await abrir(ruta), visto = (await d.leer())!;
      assert.equal(visto.soloLectura, true);
      await assert.rejects(d.guardar("cambiado", visto.version, r), /solo lectura/);
    }
    assert.equal(leer("ajeno.txt", fuera), "ajeno\n");
    const sin = await abrir(join(r, "lf.ts"), "");
    assert.equal(sin.soloLectura, true);
  });
  test("si entre abrir y guardar pasa a llevar fuera, no se escribe", async () => {
    mkdirSync(join(r, "muda"));
    writeFileSync(join(r, "muda", "ajeno.txt"), "ajeno\n"); // mismo contenido: la huella no lo delata
    const d = await abrir(join(r, "muda", "ajeno.txt")), visto = (await d.leer())!;
    assert.equal(visto.soloLectura, false);
    renameSync(join(r, "muda"), join(r, "apartada"));
    symlinkSync(fuera, join(r, "muda"), "junction");
    await assert.rejects(d.guardar("cambiado", visto.version, r), /fuera de la carpeta/);
    assert.equal(await d.leer(), undefined);
    assert.equal(leer("ajeno.txt", fuera), "ajeno\n");
  });
  test("ni si la carpeta de trabajo ya es otra", async () => {
    const d = await abrir(join(r, "lf.ts")), visto = (await d.leer())!;
    await assert.rejects(d.guardar("x", visto.version, fuera), /fuera de la carpeta/);
  });
  test("no crea lo que ya no existe", async () => {
    writeFileSync(join(r, "efimero.txt"), "x");
    const d = await abrir(join(r, "efimero.txt")), visto = (await d.leer())!;
    rmSync(join(r, "efimero.txt"));
    assert.deepEqual(await d.vigilar(), { que: "ausente" });
    await assert.rejects(d.guardar("y", visto.version, r), /ya no existe/);
    assert.throws(() => readFileSync(join(r, "efimero.txt")), /ENOENT/);
  });
  test("una clave de versión inventada no vale", async () => {
    const d = await abrir(join(r, "lf.ts"));
    await assert.rejects(d.guardar("x", "0".repeat(64), r), Rechazo);
  });
  test("un enlace duro se escribe sin romperlo", async () => {
    writeFileSync(join(r, "original.txt"), "a");
    linkSync(join(r, "original.txt"), join(r, "gemelo.txt"));
    const d = await abrir(join(r, "gemelo.txt")), visto = (await d.leer())!;
    await d.guardar("b", visto.version, r);
    assert.equal(leer("original.txt"), "b");
  });
});

describe("cambios en el disco", () => {
  test("se avisan, no se pisan, y «conservar» solo vale para la versión vista", async () => {
    writeFileSync(join(r, "vivo.txt"), "uno\n");
    const d = await abrir(join(r, "vivo.txt")), visto = (await d.leer())!;
    assert.equal(await d.vigilar(), undefined);
    writeFileSync(join(r, "vivo.txt"), "otro programa\n");
    const cambio = await d.vigilar() as { que: string; version: string };
    assert.equal(cambio.que, "disco");
    assert.equal(await d.vigilar(), undefined); // una vez
    assert.deepEqual(await d.guardar("lo mío\n", visto.version, r), { conflicto: true, version: cambio.version });
    assert.equal(leer("vivo.txt"), "otro programa\n");
    d.conservar(cambio.version);
    writeFileSync(join(r, "vivo.txt"), "y otra vez\n");
    assert.equal((await d.guardar("lo mío\n", visto.version, r)).conflicto, true);
    assert.equal(leer("vivo.txt"), "y otra vez\n");
    writeFileSync(join(r, "vivo.txt"), "otro programa\n");
    assert.equal((await d.guardar("lo mío\n", visto.version, r)).conflicto, undefined);
    assert.equal(leer("vivo.txt"), "lo mío\n");
    assert.equal(await d.vigilar(), undefined); // lo escrito por el editor no es un cambio ajeno
    writeFileSync(join(r, "vivo.txt"), "a\0");
    assert.deepEqual(await d.vigilar(), { que: "ilegible" });
  });
});

describe("el marco", () => {
  const ordenes: any[] = [], relevos: string[][] = [];
  let ampliada = true;
  const VENTANA = { id: "11-22", titulo: "nota - Bloc", programa: "notepad", minimizada: false, activa: true, administrador: false };
  aplicacion.ordenar = async (orden: any) => {
    ordenes.push(orden);
    return { consulta: { ampliada }, abrir: { ventana: VENTANA }, encajar: {}, ventanas: { ventanas: [VENTANA] }, colocar: { ventanas: [{ id: "11-22" }] } }[orden.orden as string] ?? { error: "x" };
  };
  aplicacion.relevar = async argumentos => { relevos.push(argumentos); };
  const avisos: AvisoEditor[] = [];
  compartido.alEditar = a => { avisos.push(a); };
  compartido.carpeta = () => r;
  compartido.alCambiar = () => {
    const c = compartido.estado().central;
    if (c?.clase === "programa") setImmediate(() => void compartido.atender({ accion: "hueco", clave: c.clave, x: 0, y: 0, ancho: 500, alto: 500 }));
  };
  const usar = async (name: string, args: object) => ((await atenderMcp({ id: 1, method: "tools/call", params: { name, arguments: args } })) as any).result.content[0].text as string;
  const clave = () => (compartido.estado().central as any)?.clave as string;
  const ensuciar = (sucio = true) => compartido.atender({ accion: "sucio", clave: clave(), pagina: "p1", sucio });

  beforeEach(async () => {
    if (clave()) {
      if (compartido.editor) await compartido.atender({ accion: "cerrar", que: "editor", clave: clave(), descartar: true });
      else if (compartido.ventana) compartido.perdido(compartido.ventana);
      else compartido.quitar("imagen");
    }
    ampliada = true;
    compartido.vigente = () => true;
    ordenes.length = relevos.length = avisos.length = 0;
  });

  test("con la ampliada abierta va al editor, sin lanzar nada ni dar la ruta", async () => {
    for (const nombre of ["lf.ts", "guion.ps1"]) assert.match(await usar("abrir", { que: join(r, nombre) }), /editor del marco/);
    assert.equal(compartido.editor, "guion.ps1");
    assert.deepEqual(ordenes.map(o => o.orden), ["consulta", "consulta"]);
    assert.ok(!JSON.stringify(compartido.estado()).includes("jarvis pruebas"));
    assert.match(await usar("cerrar", {}), /guion\.ps1/);
    assert.match(await usar("cerrar", { que: "editor" }), /No hay ningún documento/);
  });
  test("pidiendo el programa, o si no se puede editar, sigue el camino de antes con sus vetos", async () => {
    assert.match(await usar("abrir", { que: join(r, "lf.ts"), con: "programa" }), /puede ejecutar algo/);
    assert.match(await usar("abrir", { que: join(r, "crlf.txt"), con: "programa" }), /marco central/);
    assert.match(await usar("abrir", { que: join(r, "latin1.txt") }), /marco central/);
    assert.equal(compartido.editor, undefined);
  });
  test("con la compacta no cambia nada", async () => {
    ampliada = false;
    assert.match(await usar("abrir", { que: join(r, "lf.ts") }), /puede ejecutar algo/);
    assert.match(await usar("abrir", { que: join(r, "crlf.txt") }), /a la derecha/);
    assert.equal(await editarDelExplorador(join(r, "lf.ts")), false);
    assert.deepEqual([compartido.estado().central, relevos], [undefined, []]);
  });
  test("el explorador no confirma ni veta lo que va al editor, y sí lo demás", async () => {
    const lanzado: string[] = [];
    const con: explorador.Abridor = Object.assign(async (ruta: string) => { lanzado.push(ruta); }, { editar: editarDelExplorador });
    assert.deepEqual(await explorador.abrir(r, "guion.ps1", false, con), {});
    assert.match(await explorador.manejar({ accion: "abrir", ruta: "lf.ts" }, r, () => {}, undefined, undefined, con), /en el editor/);
    assert.equal(compartido.editor, "lf.ts");
    ampliada = false;
    assert.deepEqual(await explorador.abrir(r, "guion.ps1", false, con), { confirmar: true });
    await assert.rejects(explorador.manejar({ accion: "abrir", ruta: "lf.ts" }, r, () => {}, undefined, undefined, con), /doble clic/);
    assert.deepEqual(lanzado, []);
  });
  test("al poner el editor, el programa del marco se minimiza", async () => {
    await usar("abrir", { que: join(r, "crlf.txt"), con: "programa" });
    relevos.length = 0;
    await usar("abrir", { que: join(r, "lf.ts") });
    assert.deepEqual(relevos, [["--sin-huesped"]]);
  });
  test("con cambios sin guardar nada sustituye ni cierra el marco", async () => {
    await usar("abrir", { que: join(r, "lf.ts") });
    const antes = clave();
    await ensuciar();
    ordenes.length = 0;
    for (const [herramienta, args] of [["abrir", { que: join(r, "crlf.txt") }], ["abrir", { que: join(r, "foto.png") }], ["abrir", { que: join(r, "crlf.txt"), con: "programa" }],
      ["cerrar", {}], ["cerrar", { que: "editor" }], ["colocar", { ventana: "11-22" }]] as const)
      assert.match(await usar(herramienta, args), /«lf\.ts» tiene cambios sin guardar/, herramienta + JSON.stringify(args));
    assert.ok(!ordenes.some(o => o.orden === "abrir")); // no se lanza nada que luego no quepa
    assert.deepEqual(avisos.at(-1), { clave: antes, que: "pendiente" });
    await assert.rejects(editarDelExplorador(join(r, "crlf.txt")), /sin guardar/);
    await assert.rejects(async () => compartido.exigirLibre(), Rechazo); // lo que usa el cambio de proyecto
    await assert.rejects(compartido.atender({ accion: "cerrar", que: "editor", clave: antes }), /sin guardar/);
    assert.match(await usar("abrir", { que: join(r, "lf.ts") }), /editor/); // el mismo no se recarga
    assert.equal(clave(), antes);
  });
  test("una página recargada ya no cuenta, y al guardar o descartar se libera", async () => {
    await usar("abrir", { que: join(r, "lf.ts") });
    await ensuciar();
    compartido.vigente = pagina => pagina !== "p1";
    assert.equal(compartido.pendiente(), undefined);
    compartido.vigente = () => true;
    assert.match(compartido.pendiente()!, /sin guardar/);
    await ensuciar(false);
    assert.equal(compartido.pendiente(), undefined);
    await ensuciar();
    await compartido.atender({ accion: "cerrar", que: "editor", clave: clave(), descartar: true });
    assert.equal(compartido.editor, undefined);
  });
  test("una clave antigua no lee, guarda ni cierra", async () => {
    const e = new Escenario({ encajar: async () => ({}), soltar: async () => {} });
    e.carpeta = () => r;
    await e.ponerEditor(join(r, "lf.ts"));
    const vieja = (e.estado().central as any).clave;
    await e.ponerEditor(join(r, "crlf.txt"));
    for (const accion of ["sucio", "guardar", "conservar"]) await assert.rejects(e.atender({ accion, clave: vieja, texto: "x", base: "x", sucio: true }), /ya no está abierto/, accion);
    await e.atender({ accion: "cerrar", que: "editor", clave: vieja, descartar: true });
    assert.equal(e.editor, "crlf.txt");
    e.quitar("editor");
  });
});
