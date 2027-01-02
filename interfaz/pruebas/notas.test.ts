/** Las notas: nombres, que no se sobrescriba, dónde se puede guardar y cuándo van al editor. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { beforeEach, describe, test } from "node:test";
import { Rechazo } from "../adjuntos.ts";
import { NOTAS } from "../carpetas.ts";
import { Documento, MAXIMO } from "../editor.ts";
import { aplicacion, atenderMcp, escenario } from "../escritorio.ts";
import { describir } from "../mcp.ts";
import { crear, listar, sanear } from "../notas.ts";
import { BASE, carpeta } from "./comun.ts";

const trabajo = carpeta("notas-trabajo", { "a.txt": "a\n" });
const fuera = carpeta("notas-fuera", { "ajeno.txt": "ajeno\n" });
const limpiar = () => rmSync(NOTAS.carpeta, { recursive: true, force: true });
const hay = () => existsSync(NOTAS.carpeta) ? readdirSync(NOTAS.carpeta) : [];

test("las pruebas no usan la carpeta del usuario", () => assert.equal(dirname(NOTAS.carpeta), BASE));

describe("crear", () => {
  beforeEach(limpiar);

  test("los nombres se sanean y nunca salen de la carpeta", async () => {
    const casos: [string, string][] = [
      ["Compra", "Compra.txt"], ["ideas.md", "ideas.md"], ["IDEAS.TXT", "IDEAS.TXT"], ["guion.ps1", "guion.ps1.txt"],
      ["..\\..\\fuera", "fuera.txt"], ["../../etc/passwd", "etc passwd.txt"], ["C:\\Windows\\x", "C Windows x.txt"],
      ['a<b>c:d"e|f?g*h\u0001', "a b c d e f g h.txt"], ["final. . ", "final.txt"], ["  .oculta", "oculta.txt"],
      ["CON", "Nota CON.txt"], ["nul.md", "Nota nul.md"], ["com1.log", "Nota com1.log.txt"], ["consola", "consola.txt"],
    ];
    for (const [pedido, esperado] of casos) {
      const { base, extension } = sanear(pedido);
      assert.equal(base + extension, esperado, pedido);
    }
    for (const pedido of ["..", "...", " / \\ ", ".txt", ""]) assert.match(sanear(pedido).base, /^Nota \d{4}-\d\d-\d\d \d\d\.\d\d$/, pedido);
    assert.equal(sanear("x".repeat(500)).base.length, 100);
    for (const pedido of ["..\\..\\fuera", "../escape", "CON", "x".repeat(500)]) assert.equal(dirname(await crear(pedido, "t")), NOTAS.carpeta, pedido);
  });
  test("no sobrescribe", async () => {
    const una = await crear("igual", "primera"), otra = await crear("igual", "segunda\nlínea"), tercera = await crear("igual.txt");
    assert.deepEqual([una, otra, tercera].map(r => basename(r)), ["igual.txt", "igual (2).txt", "igual (3).txt"]);
    assert.equal(readFileSync(una, "utf8"), "primera");
    assert.equal(readFileSync(otra, "utf8"), "segunda\r\nlínea");
  });
  test("sin nombre ni texto reutiliza la vacía con nombre automático, y solo esa", async () => {
    const vacia = await crear();
    assert.match(basename(vacia), /^Nota \d{4}-\d\d-\d\d \d\d\.\d\d\.txt$/);
    assert.equal(await crear(), vacia);
    assert.notEqual(await crear(undefined, "con texto"), vacia);
    writeFileSync(vacia, "ya no está vacía");
    const nueva = await crear();
    assert.notEqual(nueva, vacia);
    assert.equal(readFileSync(vacia, "utf8"), "ya no está vacía");
    limpiar();
    const suya = await crear("apartada"); // vacía, pero con nombre propio
    assert.notEqual(await crear(), suya);
  });
  test("lo que el editor no podría abrir no se crea", async () => {
    for (const texto of ["a\0b", "a".repeat(MAXIMO + 1)]) await assert.rejects(crear("mala", texto), Rechazo);
    assert.deepEqual(hay(), []);
  });
  test("listar: solo .txt y .md, las recientes primero y como mucho 50", async () => {
    assert.deepEqual(await listar(), []);
    assert.equal(existsSync(NOTAS.carpeta), false); // consultar no la crea
    for (let i = 0; i < 52; i++) {
      const ruta = await crear(`n${i}`, "x");
      utimesSync(ruta, new Date(2026, 0, 1, 10, i), new Date(2026, 0, 1, 10, i));
    }
    writeFileSync(join(NOTAS.carpeta, "otra.log"), "x");
    mkdirSync(join(NOTAS.carpeta, "sub.txt"));
    const lista = await listar();
    assert.equal(lista.length, 50);
    assert.deepEqual(lista[0], { nombre: "n51.txt", ruta: join(NOTAS.carpeta, "n51.txt"), fecha: "2026-01-01 10:51" });
    assert.equal(lista.at(-1)!.nombre, "n2.txt");
  });
});

describe("guardar desde el editor", () => {
  beforeEach(limpiar);
  const abrir = async (ruta: string) => (await Documento.abrir(ruta, trabajo))!;

  test("una nota se guarda aunque esté fuera de la carpeta de trabajo; lo ajeno, no", async () => {
    const ruta = await crear("guardable"), d = await abrir(ruta), visto = (await d.leer())!;
    assert.equal(visto.soloLectura, false);
    await d.guardar("escrito\n", visto.version, trabajo);
    assert.equal(readFileSync(ruta, "utf8"), "escrito\r\n");
    const ajeno = await abrir(join(fuera, "ajeno.txt")), suyo = (await ajeno.leer())!;
    assert.equal(suyo.soloLectura, true);
    await assert.rejects(ajeno.guardar("x", suyo.version, trabajo), /solo lectura/);
    writeFileSync(join(NOTAS.carpeta, "guion.ps1"), "x"); // en la carpeta de notas, pero no es una nota
    assert.equal((await abrir(join(NOTAS.carpeta, "guion.ps1"))).soloLectura, true);
  });
  test("un enlace desde la carpeta de notas hacia fuera no se escribe", async () => {
    mkdirSync(NOTAS.carpeta);
    symlinkSync(fuera, join(NOTAS.carpeta, "union"), "junction");
    const d = await abrir(join(NOTAS.carpeta, "union", "ajeno.txt")), visto = (await d.leer())!;
    assert.equal(visto.soloLectura, true);
    await assert.rejects(d.guardar("x", visto.version, trabajo), /solo lectura/);
    // Y si una carpeta de las notas pasa a ser un enlace después de abrir, tampoco.
    mkdirSync(join(NOTAS.carpeta, "muda"));
    writeFileSync(join(NOTAS.carpeta, "muda", "ajeno.txt"), "ajeno\n");
    const movida = await abrir(join(NOTAS.carpeta, "muda", "ajeno.txt")), antes = (await movida.leer())!;
    assert.equal(antes.soloLectura, false);
    rmSync(join(NOTAS.carpeta, "muda"), { recursive: true });
    symlinkSync(fuera, join(NOTAS.carpeta, "muda"), "junction");
    await assert.rejects(movida.guardar("x", antes.version, trabajo), /fuera de la carpeta/);
    assert.equal(readFileSync(join(fuera, "ajeno.txt"), "utf8"), "ajeno\n");
  });
});

describe("herramientas", () => {
  const ordenes: any[] = [];
  let ampliada = true;
  const VENTANA = { id: "11-22", titulo: "nota - Bloc", programa: "notepad", minimizada: false, activa: true, administrador: false };
  aplicacion.ordenar = async (orden: any) => {
    ordenes.push(orden);
    return { consulta: { ampliada }, abrir: { ventana: VENTANA }, ventanas: { ventanas: [VENTANA] }, colocar: { ventanas: [{ id: "11-22" }] } }[orden.orden as string] ?? { error: "x" };
  };
  aplicacion.relevar = async () => {};
  aplicacion.programas = async () => [{ nombre: "Bloc de notas", id: "bloc" }, { nombre: "Notepad", id: "bloc-en" }, { nombre: "Notepad++", id: "mas" }];
  escenario.carpeta = () => trabajo;
  const usar = async (name: string, args: object) => ((await atenderMcp({ id: 1, method: "tools/call", params: { name, arguments: args } })) as any).result.content[0].text as string;
  const clave = () => (escenario.estado().central as any)?.clave as string;
  const lanzados = () => ordenes.filter(o => o.orden === "abrir");

  beforeEach(async () => {
    if (clave()) await escenario.atender({ accion: "cerrar", que: "editor", clave: clave(), descartar: true });
    limpiar();
    ampliada = true;
    ordenes.length = 0;
  });

  test("con la ampliada abierta, «Bloc de notas» y «Notepad» van al editor sin lanzar nada", async () => {
    for (const que of ["Bloc de notas", "bloc de Notas", "Notepad"]) assert.match(await usar("abrir", { que }), /editor del marco central\. Ruta: /, que);
    assert.equal(hay().length, 1); // la vacía se reutiliza
    assert.equal(escenario.editor, hay()[0]);
    assert.deepEqual(lanzados(), []);
  });
  test("pidiendo el programa, con la compacta o si es Notepad++, se abre el de Windows", async () => {
    await usar("abrir", { que: "Bloc de notas", con: "programa" });
    await usar("abrir", { que: "Notepad++" });
    ampliada = false;
    await usar("abrir", { que: "Notepad" });
    assert.deepEqual(lanzados().map(o => o.nombre), ["Bloc de notas", "Notepad++", "Notepad"]);
    assert.deepEqual(hay(), []);
  });
  test("nota: nueva, con nombre y texto, y listar", async () => {
    assert.match(await usar("nota", { nombre: "Recados", texto: "pan" }), /«Recados\.txt» está en el editor/);
    assert.equal(escenario.editor, "Recados.txt");
    const [una] = JSON.parse(await usar("nota", { accion: "listar" }));
    assert.equal(una.ruta, join(NOTAS.carpeta, "Recados.txt"));
    assert.match(await usar("abrir", { que: una.ruta }), /editor del marco/);
    assert.match(await usar("nota", { accion: "borrar" }), /La acción es/);
    assert.deepEqual(lanzados(), []);
  });
  test("con la compacta, la nota se abre como cualquier documento", async () => {
    ampliada = false;
    const dicho = await usar("nota", { nombre: "Fuera" });
    assert.match(dicho, /a la derecha.*Ruta: .*Fuera\.txt/);
    assert.deepEqual(lanzados(), [{ orden: "abrir", destino: join(NOTAS.carpeta, "Fuera.txt"), nombre: "Fuera" }]);
    assert.equal(escenario.editor, undefined);
  });
  test("con cambios sin guardar no crea ningún archivo", async () => {
    await usar("abrir", { que: join(trabajo, "a.txt") });
    await escenario.atender({ accion: "sucio", clave: clave(), pagina: "p1", sucio: true });
    for (const [herramienta, args] of [["nota", {}], ["nota", { nombre: "x", texto: "y" }], ["abrir", { que: "Bloc de notas" }]] as const)
      assert.match(await usar(herramienta, args), /«a\.txt» tiene cambios sin guardar/, herramienta);
    assert.deepEqual(hay(), []);
  });
  test("no pide permiso", () => {
    const contexto = { raiz: trabajo } as Parameters<typeof describir>[2];
    for (const entrada of [{}, { nombre: "x", texto: "y" }, { accion: "listar" }]) assert.equal(describir("mcp__escritorio__nota", entrada, contexto).motivo, "");
  });
});
