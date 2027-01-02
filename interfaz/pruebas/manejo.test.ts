/** El explorador manejado por Claude y qué se consulta, sobre carpetas temporales y una papelera fingida. La de Windows no se toca. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import { Rechazo } from "../adjuntos.ts";
import { atenderMcp } from "../escritorio.ts";
import * as x from "../explorador.ts";
import { describir } from "../mcp.ts";
import * as p from "../papelera.ts";
import { BASE, carpeta } from "./comun.ts";

const raiz = (archivos: Record<string, string> = {}) => carpeta(`manejo-${randomUUID()}`, archivos);
const enlazar = (destino: string, enlace: string) => symlinkSync(destino, enlace, "junction");
const leer = (...partes: string[]) => readFileSync(join(...partes), "utf8");
const BIN = join(BASE, "$Recycle.Bin", "S-1-5-21-1-2-3-1002");
mkdirSync(BIN, { recursive: true });
let numero = 0;
/** Lo que hace borrarRutas, sin Windows: lleva cada ruta a la papelera fingida y deja su ficha. */
const reciclar = async (rutas: string[]) => rutas.map(ruta => {
  const destino = join(BIN, `$R${String(++numero).padStart(6, "0")}`);
  renameSync(ruta, destino);
  const cabecera = Buffer.alloc(28);
  cabecera.writeBigInt64LE(2n, 0);
  cabecera.writeInt32LE(ruta.length + 1, 24);
  writeFileSync(p.fichaDe(destino), Buffer.concat([cabecera, Buffer.from(`${ruta}\0`, "utf16le")]));
  return { destino };
});

/** Maneja una carpeta recogiendo las vistas que se mandan al panel y lo que se abre. */
function montar(archivos: Record<string, string> = {}) {
  const r = raiz(archivos), registro = join(BASE, `registro-${randomUUID()}.json`);
  const vistas: Omit<x.Vista, "raiz">[] = [], abiertos: string[] = [];
  const usar = (entrada: object) => {
    vistas.length = 0;
    return x.manejar(entrada, r, ({ raiz, ...v }) => { assert.equal(raiz, r); vistas.push(v); }, registro, reciclar, async ruta => { abiertos.push(basename(ruta)); });
  };
  return { r, registro, vistas, abiertos, usar };
}

describe("manejar", () => {
  test("mostrar una carpeta o un archivo, con lo que hay", async () => {
    const { r, vistas, usar } = montar({ "a.txt": "aa", "Sub/B.txt": "b", "Sub/c.txt": "c" });
    assert.deepEqual(JSON.parse(await usar({ accion: "mostrar" })), { carpeta: "", total: 2, elementos: [{ nombre: "Sub", carpeta: true, tamano: null }, { nombre: "a.txt", carpeta: false, tamano: 2 }] });
    assert.deepEqual(vistas, [{ ruta: "", elegidos: [] }]);
    await usar({ accion: "mostrar", ruta: "sub/b.TXT" });
    assert.deepEqual(vistas, [{ ruta: "Sub", elegidos: ["B.txt"] }]);
    const dicho = JSON.parse(await usar({ accion: "mostrar", ruta: join(r, "Sub") + "\\", elementos: ["c.txt", "Sub/B.txt", "a/otro"] }));
    assert.deepEqual(vistas, [{ ruta: "Sub", elegidos: ["c.txt", "B.txt"] }]);
    assert.deepEqual(dicho.no_estan, ["a/otro"]);
  });
  test("mostrar cuenta 200 como máximo, y el total", async () => {
    const { usar } = montar(Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`${i}.txt`, ""])));
    const dicho = JSON.parse(await usar({ accion: "mostrar", ruta: "." }));
    assert.deepEqual([dicho.total, dicho.elementos.length], [205, 200]);
  });
  test("rutas absolutas dentro y fuera, «..», «~» y formas raras", async () => {
    const { r, vistas, usar } = montar({ "sub/a.txt": "a" });
    assert.equal(x.relativaDe(join(r.toUpperCase(), "sub", "a.txt"), r), "sub/a.txt");
    assert.equal(x.relativaDe(r.replaceAll("\\", "/") + "/", r), "");
    assert.equal(x.relativaDe("sub\\", r), "sub");
    for (const ruta of ["..", "sub/../..", `${r}-2`, `${r}\\..\\x`, BASE, "C:\\Windows", "C:", "c:sub", "/", "\\sub", "\\\\servidor\\x", "./sub", "sub//a.txt"])
      await assert.rejects(usar({ accion: "mostrar", ruta }), Rechazo, ruta);
    await assert.rejects(usar({ accion: "mostrar", ruta: "~" }), /Ya no existe/); // no es la carpeta del usuario
    await assert.rejects(usar({ accion: "borrar", elementos: ["sub/a.txt", "../fuera"] }), Rechazo);
    assert.deepEqual([vistas, leer(r, "sub/a.txt")], [[], "a"]);
  });
  test("acciones y entradas que no se entienden", async () => {
    const { usar, vistas } = montar({ "a.txt": "a" });
    for (const entrada of [{}, { accion: "formatear" }, { accion: "constructor" }, { accion: "mostrar", ruta: 5 }, { accion: "mover", elementos: ["a.txt"] },
      { accion: "borrar", elementos: "a.txt" }, { accion: "borrar", elementos: [1] }, { accion: "borrar" }, { accion: "renombrar", ruta: "a.txt" }])
      await assert.rejects(usar(entrada), Rechazo, JSON.stringify(entrada));
    assert.deepEqual(vistas, []);
  });
  test("un enlace hacia fuera no se recorre ni se usa", async () => {
    const { r, usar, vistas, abiertos } = montar({ "a.txt": "a" });
    const fuera = raiz({ "secreto.txt": "no" });
    enlazar(fuera, join(r, "fuera"));
    for (const entrada of [{ accion: "mostrar", ruta: "fuera" }, { accion: "abrir", ruta: "fuera" }, { accion: "abrir", ruta: "fuera/secreto.txt" },
      { accion: "crear_archivo", ruta: "fuera", nombre: "n.txt" }, { accion: "copiar", elementos: ["a.txt"], destino: "fuera" },
      { accion: "mover", elementos: ["fuera/secreto.txt"], destino: "" }, { accion: "borrar", elementos: ["fuera/secreto.txt"] }])
      await assert.rejects(usar(entrada), /fuera de la carpeta/, JSON.stringify(entrada));
    assert.deepEqual([vistas, abiertos, readdirSync(fuera)], [[], [], ["secreto.txt"]]);
  });
  test("abre documentos, y nada que pueda ejecutar algo", async () => {
    const { r, usar, vistas, abiertos } = montar({ "a.TXT": "a", "b.exe": "b", "c.ps1": "c", "d.html": "d", "e.lnk": "e", "sin": "f", "g.docm": "g", "sub/x": "x" });
    await usar({ accion: "abrir", ruta: "a.txt" });
    assert.deepEqual(vistas, [{ ruta: "", elegidos: ["a.TXT"] }]);
    for (const ruta of ["b.exe", "c.ps1", "d.html", "e.lnk", "sin", "g.docm"]) await assert.rejects(usar({ accion: "abrir", ruta }), /doble clic/, ruta);
    enlazar(join(r, "sub"), join(r, "atajo.txt")); // con nombre de documento, pero es una carpeta
    await usar({ accion: "abrir", ruta: "atajo.txt" });
    assert.deepEqual(vistas, [{ ruta: "atajo.txt", elegidos: [] }]);
    assert.deepEqual(abiertos, ["a.TXT"]);
  });
  test("crear y renombrar, sin sobrescribir", async () => {
    const { r, usar, vistas } = montar({ "a.txt": "a", "Sub/b.txt": "b" });
    await usar({ accion: "crear_carpeta", ruta: "sub", nombre: "nueva" });
    assert.deepEqual(vistas, [{ ruta: "Sub", elegidos: ["nueva"] }]);
    await usar({ accion: "crear_archivo", nombre: "n.md" });
    assert.deepEqual([vistas, leer(r, "n.md")], [[{ ruta: "", elegidos: ["n.md"] }], ""]);
    await usar({ accion: "renombrar", ruta: "sub/b.txt", nombre: "c.txt" });
    assert.deepEqual([vistas, leer(r, "Sub/c.txt")], [[{ ruta: "Sub", elegidos: ["c.txt"] }], "b"]);
    assert.match(await usar({ accion: "renombrar", ruta: "A.TXT", nombre: "a.txt" }), /no he cambiado nada/);
    await assert.rejects(usar({ accion: "crear_archivo", nombre: "A.txt" }), /Ya existe/);
    await assert.rejects(usar({ accion: "renombrar", ruta: "n.md", nombre: "a.txt" }), /Ya existe/);
    await assert.rejects(usar({ accion: "renombrar", ruta: "", nombre: "otra" }), /no se puede cambiar/);
    assert.deepEqual([vistas, leer(r, "a.txt")], [[], "a"]);
  });
  test("copiar y mover eligen lo que de verdad ha quedado", async () => {
    const { r, usar, vistas } = montar({ "a.txt": "a", "b.txt": "b", "d/b.txt": "otro" });
    assert.equal(await usar({ accion: "copiar", elementos: ["a.txt"], destino: "" }), "Copiados: 1.");
    assert.deepEqual(vistas, [{ ruta: "", elegidos: ["a - copia.txt"] }]);
    assert.match(await usar({ accion: "mover", elementos: ["a.txt", "b.txt"], destino: join(r, "d") }), /^Movidos: 1\.\nErrores: «b\.txt»: Ya existe/);
    assert.deepEqual(vistas, [{ ruta: "d", elegidos: ["a.txt"] }]);
    await assert.rejects(usar({ accion: "copiar", elementos: ["b.txt"], destino: "d" }), /Ya existe/);
    assert.deepEqual([vistas, leer(r, "b.txt"), leer(r, "d/b.txt")], [[], "b", "otro"]);
  });
  test("borrar se ve antes y avisa después", async () => {
    const { r, usar, vistas } = montar({ "sub/A.txt": "a", "sub/b.txt": "b", "c.txt": "c" });
    assert.equal(await usar({ accion: "borrar", elementos: ["sub/a.txt", "c.txt"] }), "Borrados (a la papelera): 2.");
    assert.deepEqual(vistas, [{ ruta: "sub", elegidos: ["A.txt"] }, { ruta: "sub", elegidos: [], borrados: ["sub/A.txt", "c.txt"] }]);
    assert.deepEqual([readdirSync(r), readdirSync(join(r, "sub"))], [["sub"], ["b.txt"]]);
    const fallo = x.manejar({ accion: "borrar", elementos: ["sub/b.txt"] }, r, v => { assert.equal(v.borrados, undefined); }, join(BASE, "nada.json"), async () => [{ error: "está en uso" }]);
    await assert.rejects(fallo, /está en uso/);
  });
  test("la papelera y restaurar, solo lo de la carpeta de trabajo y sin configuración", async () => {
    const { r, registro, usar, vistas } = montar({ "sub/a.txt": "a", ".config/b.txt": "b", ".env": "e" });
    const otra = raiz({ "ajeno.txt": "no" });
    await x.borrar(otra, ["ajeno.txt"], registro, reciclar);
    await usar({ accion: "borrar", elementos: ["sub/a.txt", ".config/b.txt", ".env"] });
    const { elementos, total } = JSON.parse(await usar({ accion: "papelera" }));
    assert.deepEqual([total, elementos.map((e: any) => `${e.lugar}/${e.nombre}`).sort()], [3, [".config/b.txt", "/.env", "sub/a.txt"]]);
    const anotados: p.Borrado[] = JSON.parse(leer(registro));
    const id = (nombre: string) => anotados.find(e => e.nombre === nombre)!.id;
    for (const [nombre, motivo] of [["ajeno.txt", /dentro de la carpeta/], ["b.txt", /configuración/], [".env", /configuración/]] as const)
      await assert.rejects(usar({ accion: "restaurar", elementos: [id(nombre)] }), motivo, nombre);
    await assert.rejects(usar({ accion: "restaurar", elementos: ["inventado"] }), /lista de lo borrado/);
    assert.deepEqual([vistas, existsSync(join(otra, "ajeno.txt")), existsSync(join(r, ".env"))], [[], false, false]);
    assert.match(await usar({ accion: "restaurar", elementos: [id("a.txt"), id("ajeno.txt")] }), /^Restaurados: 1\.\nErrores: No estaba dentro/);
    assert.deepEqual([vistas, leer(r, "sub/a.txt")], [[{ ruta: "sub", elegidos: ["a.txt"] }], "a"]);
  });
  test("vaciar elimina solo lo de la carpeta de trabajo, y avisa sin mover el panel", async () => {
    const { r, registro, usar, vistas } = montar({ "sub/a.txt": "a", "c/x": "x", ".env": "e" });
    const otra = raiz({ "ajeno.txt": "no" });
    await x.borrar(otra, ["ajeno.txt"], registro, reciclar);
    assert.equal(await usar({ accion: "vaciar" }), "La papelera ya está vacía."); // lo ajeno no cuenta
    await usar({ accion: "borrar", elementos: ["sub/a.txt", "c", ".env"] });
    const anotados: p.Borrado[] = JSON.parse(leer(registro));
    const de = (nombre: string) => anotados.find(e => e.nombre === nombre)!;
    for (const [id, motivo] of [[de("ajeno.txt").id, /dentro de la carpeta/], ["inventado", /lista de lo borrado/]] as const)
      await assert.rejects(usar({ accion: "vaciar", elementos: [id] }), motivo);
    assert.deepEqual([vistas, anotados.map(e => existsSync(e.destino))], [[], [true, true, true, true]]);
    const vaciada = [{ ruta: "", elegidos: [], vaciada: true }];
    assert.match(await usar({ accion: "vaciar", elementos: [de("a.txt").id, de("ajeno.txt").id] }), /^Eliminados para siempre: 1\.\nErrores: No estaba dentro/);
    assert.deepEqual([vistas, existsSync(de("a.txt").destino), existsSync(de("c").destino)], [vaciada, false, true]);
    assert.equal(await usar({ accion: "vaciar" }), "Eliminados para siempre: 2.");
    assert.deepEqual([vistas, ["c", ".env", "ajeno.txt"].map(n => existsSync(de(n).destino))], [vaciada, [false, false, true]]);
    assert.deepEqual(JSON.parse(leer(registro)).map((e: p.Borrado) => e.nombre), ["ajeno.txt"]);
    assert.equal(await usar({ accion: "vaciar", elementos: [] }), "La papelera ya está vacía.");
    assert.deepEqual(vistas, []);
    assert.equal(existsSync(join(r, "sub")), true);
  });
});

describe("herramienta", () => {
  test("se ofrece con sus acciones, y un rechazo es un error previsto", async t => {
    const { tools } = (await atenderMcp({ id: 1, method: "tools/list" }) as any).result;
    const explorador = tools.find((h: any) => h.name === "explorador");
    assert.deepEqual(explorador.inputSchema.properties.accion.enum, ["mostrar", "abrir", "crear_carpeta", "crear_archivo", "renombrar", "copiar", "mover", "borrar", "papelera", "restaurar", "vaciar"]);
    const consola = t.mock.method(console, "error", () => {});
    const { alUsarExplorador } = await import("../escritorio.ts");
    alUsarExplorador(entrada => x.manejar(entrada, raiz(), () => {}));
    const { result } = await atenderMcp({ id: 2, method: "tools/call", params: { name: "explorador", arguments: { accion: "nada" } } }) as any;
    assert.deepEqual([result.isError, result.content[0].text, consola.mock.callCount()], [true, "Acción desconocida", 0]);
  });
});

describe("qué se consulta", () => {
  const r = raiz({ "claude/x": "x", "a.txt": "a", "interfaz/mcp.ts": "m", "interfaz/otro.ts": "o", ".git/config": "g", "docs/d.txt": "d" });
  enlazar(join(r, ".git"), join(r, "atajo"));
  const protegido = join(r, "interfaz", "mcp.ts");
  const contexto = {
    raiz: r, amplia: false, salida: join(BASE, "salida"), recuperable: () => true, sandbox: () => "",
    protegido: (ruta: string) => relative(protegido, ruta) === "",
    conProtegidos: (c: string) => { const d = relative(c, protegido); return d !== "" && !d.startsWith(".."); },
  };
  const motivo = (entrada: object, c = contexto) => describir("mcp__escritorio__explorador", entrada, c).motivo;
  const consulta = (entradas: object[], c = contexto) => { for (const e of entradas) assert.notEqual(motivo(e, c), "", JSON.stringify(e)); };
  const sola = (entradas: object[]) => { for (const e of entradas) assert.equal(motivo(e), "", JSON.stringify(e)); };

  test("lo corriente, no", () => sola([
    { accion: "mostrar" }, { accion: "abrir", ruta: "a.txt" }, { accion: "papelera" }, { accion: "restaurar", elementos: ["id"] },
    { accion: "crear_carpeta", nombre: "nueva" }, { accion: "crear_archivo", ruta: "docs", nombre: "n.txt" },
    { accion: "renombrar", ruta: "a.txt", nombre: "b.txt" }, { accion: "copiar", elementos: ["a.txt", "interfaz/otro.ts"], destino: "docs" },
    { accion: "mover", elementos: [join(r, "a.txt")], destino: "docs" },
  ]));
  test("borrar, siempre", () => {
    consulta([{ accion: "borrar", elementos: ["a.txt"] }, { accion: "borrar", elementos: [] }, { accion: "borrar" }]);
    const { titulo, detalle } = describir("mcp__escritorio__explorador", { accion: "borrar", elementos: ["a.txt", "docs"] }, contexto);
    assert.deepEqual([titulo, detalle], ["Borrar: a.txt, docs", "Acción: borrar\nElementos: a.txt, docs"]);
    assert.equal(describir("mcp__escritorio__explorador", { accion: "mover", elementos: ["1", "2", "3"], destino: "docs" }, contexto).titulo, "Mover 3 elementos a docs");
  });
  test("vaciar, siempre, y dice que no tiene vuelta", () => {
    for (const c of [contexto, { ...contexto, amplia: true }])
      for (const entrada of [{ accion: "vaciar" }, { accion: "vaciar", elementos: [] }, { accion: "vaciar", elementos: ["id"] }])
        assert.equal(motivo(entrada, c), "Se eliminará para siempre: no se podrá restaurar.", JSON.stringify(entrada));
    consulta([{ accion: "vaciar", elementos: "id" }, { accion: "vaciar", elementos: [1] }]);
    const titulo = (entrada: object) => describir("mcp__escritorio__explorador", entrada, contexto).titulo;
    assert.deepEqual([titulo({ accion: "vaciar" }), titulo({ accion: "vaciar", elementos: ["a", "b"] }), titulo({ accion: "vaciar", elementos: ["a"] })],
      ["Vaciar la papelera del explorador", "Eliminar para siempre 2 elementos", "Eliminar para siempre 1 elemento"]);
  });
  test("la configuración", () => consulta([
    { accion: "renombrar", ruta: "claude", nombre: ".claude" }, { accion: "crear_archivo", nombre: ".mcp.json" }, { accion: "crear_carpeta", ruta: ".git", nombre: "x" },
    { accion: "mover", elementos: ["a.txt"], destino: ".git" }, { accion: "copiar", elementos: [".git/config"], destino: "docs" },
    { accion: "mover", elementos: ["a.txt"], destino: join(r, ".git") },
    { accion: "mover", elementos: ["a.txt"], destino: "atajo" }, { accion: "crear_archivo", ruta: "atajo", nombre: "n" }, // enlace hacia .git
  ]));
  test("lo protegido y las carpetas que lo contienen", () => consulta([
    { accion: "renombrar", ruta: "interfaz/mcp.ts", nombre: "m.ts" }, { accion: "mover", elementos: ["interfaz/mcp.ts"], destino: "docs" },
    { accion: "renombrar", ruta: "interfaz/otro.ts", nombre: "MCP.ts" }, { accion: "mover", elementos: ["interfaz"], destino: "docs" },
    { accion: "renombrar", ruta: "interfaz", nombre: "otra" },
  ]));
  test("una carpeta de trabajo muy amplia", () => consulta([{ accion: "crear_carpeta", nombre: "n" }, { accion: "renombrar", ruta: "a.txt", nombre: "b" }], { ...contexto, amplia: true }));
  test("lo desconocido o mal formado", () => {
    consulta([
      {}, { accion: "formatear" }, { accion: "toString" }, { accion: 3 }, { accion: "mover", elementos: "a.txt", destino: "" }, { accion: "mover", elementos: ["a.txt"] },
      { accion: "copiar", elementos: [null], destino: "" }, { accion: "renombrar", ruta: {}, nombre: "b" }, { accion: "renombrar", ruta: "a.txt", nombre: "../b" },
      { accion: "crear_archivo", nombre: ["x"] }, { accion: "mover", elementos: ["../x"], destino: "" }, { accion: "mostrar", ruta: "C:\\Windows" },
    ]);
  });
});
