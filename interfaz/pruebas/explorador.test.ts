/** El explorador, siempre sobre carpetas temporales creadas aquí. La papelera es la de verdad, con archivos de nombre único. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import { Adjuntos, MAXIMO_BYTES } from "../adjuntos.ts";
import * as x from "../explorador.ts";
import { BASE, carpeta } from "./comun.ts";

const raiz = (archivos: Record<string, string | Buffer> = {}) => carpeta(`explorador-${randomUUID()}`, archivos);
/** Una junction no exige permisos especiales, a diferencia de los enlaces simbólicos. */
const enlazar = (destino: string, enlace: string) => symlinkSync(destino, enlace, "junction");
const leer = (...partes: string[]) => readFileSync(join(...partes), "utf8");
/** Retira de la papelera lo que ha dejado la prueba: el contenido ($R…) y su ficha ($I…), y nada más. */
function retirarDeLaPapelera(destino: string) {
  assert.match(destino, /\\\$Recycle\.Bin\\S-[\d-]+\\\$R[^\\]+$/i);
  rmSync(destino, { recursive: true, force: true });
  rmSync(join(dirname(destino), basename(destino).replace("$R", "$I")), { force: true });
}
const ficha = (destino: string) => readFileSync(join(dirname(destino), basename(destino).replace("$R", "$I"))).toString("utf16le");

describe("contención", () => {
  const r = raiz({ "a.txt": "a", "sub/b.txt": "b" });
  const vecina = `${r}-2`; // mismo prefijo que la raíz
  mkdirSync(vecina);
  writeFileSync(join(vecina, "secreto.txt"), "no");
  enlazar(vecina, join(r, "fuera"));
  enlazar(join(r, "sub"), join(r, "dentro"));

  test("rechaza rutas que salen o que Windows interpreta de otra forma", async () => {
    for (const ruta of ["..", "../x", "sub/../..", "sub\\..\\..", "C:\\Windows", "C:", "c:a.txt", "/a.txt", "\\a.txt", "\\\\servidor\\recurso", "//servidor/recurso",
      "a.txt:flujo", "a.txt::$DATA", "sub/", "sub//b.txt", ".", "CON", "nul.txt", "com1", "LPT9.log", "a.txt.", "a.txt ", "a\nb", "a\0", "a?b", null, 5])
      await assert.rejects(x.listar(r, ruta), /no válido/, String(ruta));
  });
  test("un enlace hacia fuera se ve como tal, pero no se recorre ni se usa", async () => {
    const { elementos } = await x.listar(r, "");
    assert.deepEqual(elementos.filter(e => e.enlace).map(e => [e.nombre, e.fuera]), [["dentro", false], ["fuera", true]]);
    await assert.rejects(x.listar(r, "fuera"), /fuera de la carpeta/);
    await assert.rejects(x.borrar(r, ["fuera/secreto.txt"]), /fuera de la carpeta/);
    await assert.rejects(x.renombrar(r, "fuera/secreto.txt", "otro.txt"), /fuera de la carpeta/);
    await assert.rejects(x.crearCarpeta(r, "fuera", "nueva"), /fuera de la carpeta/);
    await assert.rejects(x.crearArchivo(r, "fuera", "nuevo.txt"), /fuera de la carpeta/);
    await assert.rejects(x.copiar(r, ["a.txt"], "fuera"), /fuera de la carpeta/);
    await assert.rejects(x.mover(r, ["a.txt"], "fuera"), /fuera de la carpeta/);
    await assert.rejects(x.abrir(r, "fuera/secreto.txt", true, async () => assert.fail("no debía abrirse")), /fuera de la carpeta/);
    assert.deepEqual(readdirSync(vecina), ["secreto.txt"]);
  });
  test("un enlace hacia dentro se recorre", async () => assert.equal((await x.listar(r, "dentro")).elementos[0].nombre, "b.txt"));
  test("la raíz no se toca", async () => {
    await assert.rejects(x.borrar(r, [""]), /no se puede cambiar/);
    await assert.rejects(x.renombrar(r, "", "otra"), /no se puede cambiar/);
    await assert.rejects(x.mover(r, [""], "sub"), /no se puede cambiar/);
    await assert.rejects(x.copiar(r, [""], "sub"), /no se puede cambiar/);
  });
  test("si la carpeta de trabajo ha cambiado, no se hace nada", async () => {
    const adjuntos = new Adjuntos(join(BASE, "adjuntos"));
    await assert.rejects(x.atender("borrar", { raiz: vecina, rutas: ["a.txt"] }, r, adjuntos), /ha cambiado/);
    await assert.rejects(x.atender("borrar", { rutas: ["a.txt"] }, r, adjuntos), /ha cambiado/);
    assert.equal(leer(r, "a.txt"), "a");
    await x.atender("listar", { raiz: r.toUpperCase(), ruta: "" }, r, adjuntos);
  });
});

describe("nunca sobrescribe", () => {
  test("renombrar y mover sobre algo existente", async () => {
    const r = raiz({ "a.txt": "a", "b.txt": "b", "sub/a.txt": "otro" });
    await assert.rejects(x.renombrar(r, "a.txt", "b.txt"), /Ya existe/);
    await assert.rejects(x.renombrar(r, "a.txt", "B.TXT"), /Ya existe/);
    await assert.rejects(x.crearCarpeta(r, "", "SUB"), /Ya existe/);
    assert.match((await x.mover(r, ["a.txt"], "sub")).errores[0], /Ya existe/);
    assert.match((await x.copiar(r, ["a.txt"], "sub")).errores[0], /Ya existe/);
    assert.deepEqual([leer(r, "a.txt"), leer(r, "b.txt"), leer(r, "sub/a.txt")], ["a", "b", "otro"]);
  });
  test("crear un archivo: vacío, con nombre válido y nunca sobre otro", async () => {
    const r = raiz({ "a.txt": "a", "sub/b.txt": "b" });
    await x.atender("archivo", { raiz: r, ruta: "sub", nombre: "notas.md" }, r, new Adjuntos(join(BASE, "adjuntos")));
    assert.equal(leer(r, "sub/notas.md"), "");
    for (const nombre of ["A.TXT", "sub"]) await assert.rejects(x.crearArchivo(r, "", nombre), /Ya existe/);
    for (const nombre of ["", "../x.txt", "sub/x.txt", "nul.txt", "a.txt:flujo"]) await assert.rejects(x.crearArchivo(r, "", nombre), /no es válido/);
    assert.equal(leer(r, "a.txt"), "a");
    assert.deepEqual(readdirSync(r).sort(), ["a.txt", "sub"]);
  });
  test("cambiar solo las mayúsculas sí se puede", async () => {
    const r = raiz({ "informe.txt": "i" });
    await x.renombrar(r, "informe.txt", "Informe.TXT");
    assert.deepEqual(readdirSync(r), ["Informe.TXT"]);
  });
  test("las copias en la misma carpeta se numeran", async () => {
    const r = raiz({ "a.txt": "a", "carpeta.v2/x": "x", ".env": "e" });
    for (let i = 0; i < 3; i++) await x.copiar(r, ["a.txt"], "");
    await x.copiar(r, ["carpeta.v2", ".env"], "");
    assert.deepEqual(readdirSync(r).sort(), [".env", ".env - copia", "a - copia (2).txt", "a - copia (3).txt", "a - copia.txt", "a.txt", "carpeta.v2", "carpeta.v2 - copia"]);
  });
  test("una carpeta no entra en sí misma, ni a través de un enlace", async () => {
    const r = raiz({ "c/sub/x": "x" });
    enlazar(join(r, "c", "sub"), join(r, "atajo"));
    for (const destino of ["c", "c/sub", "atajo"]) {
      assert.match((await x.copiar(r, ["c"], destino)).errores[0], /dentro de sí misma/);
      assert.match((await x.mover(r, ["c"], destino)).errores[0], /dentro de sí misma/);
    }
    assert.deepEqual(readdirSync(join(r, "c", "sub")), ["x"]);
  });
  test("una carpeta con un enlace se copia sin él", async () => {
    const r = raiz({ "c/x": "x", "otra/y": "y" });
    enlazar(join(r, "otra"), join(r, "c", "enlace"));
    const { avisos } = await x.copiar(r, ["c"], "");
    assert.match(avisos[0], /sin un enlace/);
    assert.deepEqual(readdirSync(join(r, "c - copia")), ["x"]);
  });
});

describe("mover a otro volumen", () => {
  const exdev = (async () => { throw Object.assign(new Error(), { code: "EXDEV" }); }) as typeof rename;
  test("copia entera y después retira el original", async () => {
    const r = raiz({ "c/x": "x", "d/y": "y" });
    const retirados: string[] = [];
    const { errores, avisos } = await x.mover(r, ["c"], "d", exdev, async rutas => { retirados.push(...rutas); return [{}]; });
    assert.deepEqual([errores, avisos, retirados.map(p => basename(p))], [[], [], ["c"]]);
    assert.equal(leer(r, "d/c/x"), "x");
  });
  test("si no puede retirarlo, el original sigue y lo dice", async () => {
    const r = raiz({ "c/x": "x", "d/y": "y" });
    const { avisos } = await x.mover(r, ["c"], "d", exdev, async () => [{ error: "está en uso" }]);
    assert.match(avisos[0], /el original sigue en su sitio \(está en uso\)/);
    assert.equal(leer(r, "c/x"), "x");
  });
  test("si otra cosa falla al mover, no se copia", async () => {
    const r = raiz({ "a": "a", "d/y": "y" });
    const { errores } = await x.mover(r, ["a"], "d", (async () => { throw Object.assign(new Error(), { code: "EBUSY" }); }) as typeof rename);
    assert.match(errores[0], /en uso/);
    assert.deepEqual(readdirSync(join(r, "d")), ["y"]);
  });
});

describe("abrir y pasar a la conversación", () => {
  test("los ejecutables y guiones piden confirmación", async () => {
    const r = raiz(Object.fromEntries(["a.exe", "b.BAT", "c.cmd", "d.ps1", "e.msi", "f.vbs", "g.js", "h.lnk", "i.reg", "j.txt"].map(n => [n, "x"])));
    const abiertos: string[] = [];
    const con = async (ruta: string) => { abiertos.push(basename(ruta)); };
    for (const n of readdirSync(r)) assert.deepEqual(await x.abrir(r, n, false, con), n === "j.txt" ? {} : { confirmar: true }, n);
    await x.abrir(r, "a.exe", true, con);
    assert.deepEqual(abiertos, ["j.txt", "a.exe"]);
  });
  test("adjunta con el tope de 20 MB", async () => {
    const r = raiz({ "nota ñ.txt": "hola", "enorme.txt": Buffer.alloc(MAXIMO_BYTES + 1, "a") });
    const adjuntos = new Adjuntos(join(BASE, "adjuntos-2"));
    adjuntos.vaciar();
    assert.equal((await x.adjuntar(r, "nota ñ.txt", adjuntos)).nombre, "nota ñ.txt");
    await assert.rejects(x.adjuntar(r, "enorme.txt", adjuntos), /20 MB/);
  });
});

describe("papelera real", { skip: process.platform !== "win32" }, () => {
  test("un archivo con nombre raro llega a la papelera", async () => {
    const nombre = `jarvis prueba ${randomUUID()} ñáé 'c' $x & [1] {2} ; , %TEMP% \`.txt`;
    const r = raiz({ [nombre]: "contenido" });
    const [{ destino, error }] = await x.borrarRutas([join(r, nombre)]);
    assert.equal(error, undefined);
    try {
      assert.equal(existsSync(join(r, nombre)), false);
      assert.equal(readFileSync(destino!, "utf8"), "contenido");
      assert.ok(ficha(destino!).includes(nombre));
    } finally { retirarDeLaPapelera(destino!); }
  });
  test("lo que no cabe en la papelera no se borra", async () => {
    const r = raiz({ "enorme.bin": "" }), enorme = join(r, "enorme.bin");
    // Disperso: dice medir 3 TB y no ocupa disco.
    assert.equal(spawnSync("fsutil", ["sparse", "setflag", enorme]).status, 0);
    truncateSync(enorme, 3 * 1024 ** 4);
    const [{ error }] = await x.borrarRutas([enorme]);
    assert.match(error!, /no cabe en la papelera/);
    assert.equal(existsSync(enorme), true);
  });
  test("borrar un enlace conserva lo que hay en su destino", async () => {
    const r = raiz({ "queda/x.txt": "x" }), nombre = `enlace-${randomUUID()}`;
    enlazar(join(r, "queda"), join(r, nombre));
    const [{ destino, error }] = await x.borrarRutas([join(r, nombre)]);
    assert.equal(error, undefined);
    try {
      assert.equal(existsSync(join(r, nombre)), false);
      assert.equal(leer(r, "queda/x.txt"), "x");
    } finally { rmSync(destino!, { recursive: false, force: true, maxRetries: 0 }); retirarDeLaPapelera(destino!); }
  });
});
