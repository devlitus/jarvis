/** El registro de lo borrado y su restauración, sobre una papelera fingida en carpetas temporales. La de Windows no se toca. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import { Adjuntos } from "../adjuntos.ts";
import * as x from "../explorador.ts";
import * as p from "../papelera.ts";
import { BASE, carpeta } from "./comun.ts";

const raiz = (archivos: Record<string, string> = {}) => carpeta(`papelera-${randomUUID()}`, archivos);
const leer = (...partes: string[]) => readFileSync(join(...partes), "utf8");
const BIN = join(BASE, "$Recycle.Bin", "S-1-5-21-1-2-3-1001");
mkdirSync(BIN, { recursive: true });
let numero = 0;
const nombreR = (ruta: string) => `$R${String(++numero).padStart(6, "0")}${/\.[^.\\]*$/.exec(basename(ruta))?.[0] ?? ""}`;

/** Una ficha $I como las de Windows: versión, tamaño, fecha y la ruta. */
function ficha(original: string, version = 2) {
  const cabecera = Buffer.alloc(version === 2 ? 28 : 24);
  cabecera.writeBigInt64LE(BigInt(version), 0);
  cabecera.writeBigInt64LE(7n, 8);
  if (version === 2) cabecera.writeInt32LE(original.length + 1, 24);
  const ruta = version === 2 ? Buffer.from(`${original}\0`, "utf16le") : Buffer.alloc(520);
  if (version === 1) ruta.write(original, "utf16le");
  return Buffer.concat([cabecera, ruta]);
}
/** Lo que hace borrarRutas, sin Windows: lleva cada ruta a la papelera fingida y deja su ficha. */
const reciclar = (fallan: string[] = []) => async (rutas: string[]) => rutas.map(ruta => {
  if (fallan.includes(basename(ruta))) return { error: "está en uso" };
  const destino = join(BIN, nombreR(ruta));
  renameSync(ruta, destino);
  writeFileSync(p.fichaDe(destino), ficha(ruta));
  return { destino };
});
const registroNuevo = () => join(BASE, `registro-${randomUUID()}`, "papelera.json");
const leerRegistro = (registro: string): p.Borrado[] => JSON.parse(leer(registro));
/** Borra «rutas» de una carpeta nueva y devuelve lo necesario para restaurarlas. */
async function preparar(archivos: Record<string, string>, rutas: string[]) {
  const r = raiz(archivos), registro = registroNuevo();
  await x.borrar(r, rutas, registro, reciclar());
  return { r, registro, entradas: leerRegistro(registro), ids: leerRegistro(registro).map(e => e.id) };
}
const entrada = (destino: string, original = join(BASE, "a.txt")): p.Borrado => ({ id: randomUUID(), nombre: basename(original), original, destino, carpeta: false, tamano: 1, fecha: Date.now() });

describe("registro", () => {
  test("anotaciones simultáneas no se pisan", async () => {
    const registro = registroNuevo();
    await Promise.all(Array.from({ length: 30 }, (_, i) => p.anotar(registro, [entrada(join(BIN, `$R00000${i % 10}`))])));
    assert.equal(leerRegistro(registro).length, 30);
    assert.deepEqual(readdirSync(dirname(registro)), ["papelera.json"]);
  });
  test("ausente o ilegible es un registro vacío", async () => {
    const registro = registroNuevo();
    assert.deepEqual(await p.listar(registro), { elementos: [] });
    mkdirSync(dirname(registro), { recursive: true });
    for (const basura of ["{no es json", "{}", "null", "[null, 3, {\"id\": 1}]"]) {
      writeFileSync(registro, basura);
      assert.deepEqual(await p.listar(registro), { elementos: [] }, basura);
    }
    writeFileSync(registro, "{no es json");
    await p.anotar(registro, [entrada(join(BIN, "$R000000"))]);
    assert.equal(leerRegistro(registro).length, 1);
  });
  test("si no se puede leer, se lista vacío y no se escribe encima", async () => {
    const registro = registroNuevo();
    mkdirSync(registro, { recursive: true }); // una carpeta donde debía haber un archivo
    assert.deepEqual(await p.listar(registro), { elementos: [] });
    await assert.rejects(p.anotar(registro, [entrada(join(BIN, "$R000000"))]));
  });
  test("lista lo más reciente primero, sin «destino» ni «original»", async () => {
    const { r, registro } = await preparar({ "a.txt": "aa", "sub/b.txt": "b" }, ["a.txt"]);
    await x.borrar(r, ["sub"], registro, reciclar());
    const { elementos } = await p.listar(registro);
    assert.deepEqual(elementos.map(e => [e.nombre, e.carpeta, e.tamano, e.lugar]), [["sub", true, null, r], ["a.txt", false, 2, r]]);
    assert.deepEqual(Object.keys(elementos[0]).sort(), ["carpeta", "fecha", "id", "lugar", "nombre", "tamano"]);
  });
  test("lo que ya no está en la papelera sale del registro", async () => {
    const { registro, entradas } = await preparar({ "a.txt": "a", "b.txt": "b" }, ["a.txt", "b.txt"]);
    rmSync(entradas[0].destino);
    assert.deepEqual((await p.listar(registro)).elementos.map(e => e.nombre), ["b.txt"]);
    assert.deepEqual(leerRegistro(registro).map(e => e.nombre), ["b.txt"]);
  });
  test("una unidad que no responde no borra sus entradas", { skip: process.platform !== "win32" }, async () => {
    const letra = [..."QWVUTSRPONMLKJ"].find(l => !existsSync(`${l}:\\`));
    assert.ok(letra);
    const registro = registroNuevo();
    await p.anotar(registro, [entrada(`${letra}:\\$Recycle.Bin\\S-1-5-21-1\\$RABC123.txt`)]);
    assert.equal((await p.listar(registro)).elementos.length, 1);
  });
});

describe("ficha $I", () => {
  const ruta = "C:\\Carpeta ñ\\informe.txt";
  test("versiones 1 y 2", () => {
    assert.equal(p.leerFicha(ficha(ruta, 1)), ruta);
    assert.equal(p.leerFicha(ficha(ruta, 2)), ruta);
  });
  test("incompleta o desconocida", () => {
    for (const datos of [Buffer.alloc(0), Buffer.alloc(600), ficha(ruta, 2).subarray(0, 40), ficha(ruta, 1).subarray(0, 300), ficha(ruta, 3)])
      assert.equal(p.leerFicha(datos), undefined);
  });
});

describe("restaurar", () => {
  test("un archivo y una carpeta vuelven, y su ficha y su entrada se van", async () => {
    const { r, registro, entradas, ids } = await preparar({ "a.txt": "a", "c/x": "x" }, ["a.txt", "c"]);
    assert.deepEqual(await p.restaurar(registro, ids), { hechos: 2, errores: [], avisos: [] });
    assert.deepEqual([leer(r, "a.txt"), leer(r, "c/x")], ["a", "x"]);
    for (const e of entradas) assert.deepEqual([existsSync(e.destino), existsSync(p.fichaDe(e.destino))], [false, false]);
    assert.deepEqual(leerRegistro(registro), []);
  });
  /** Restaurar debe negarse, sin mover el elemento ni tocar su ficha ni su entrada. */
  async function niega(preparado: Awaited<ReturnType<typeof preparar>>, porque: RegExp) {
    const { registro, ids } = preparado, [e] = leerRegistro(registro), antes = [existsSync(e.destino), existsSync(p.fichaDe(e.destino))];
    const { hechos, errores } = await p.restaurar(registro, ids);
    assert.equal(hechos, 0);
    assert.match(errores[0], porque);
    assert.deepEqual([existsSync(e.destino), existsSync(p.fichaDe(e.destino))], antes);
    assert.equal(leerRegistro(registro).length, 1);
  }
  test("a) el destino no tiene la forma de la papelera o ya no está", async () => {
    const caso = await preparar({ "a.txt": "a" }, ["a.txt"]);
    for (const destino of [join(caso.r, "otro.txt"), join(BIN, "$Iabc123.txt"), join(BIN, "$RABC123", "dentro.txt")]) {
      writeFileSync(caso.registro, JSON.stringify([{ ...caso.entradas[0], destino }]));
      const { errores } = await p.restaurar(caso.registro, caso.ids);
      assert.match(errores[0], /no señala a la papelera/, destino);
    }
    writeFileSync(caso.registro, JSON.stringify(caso.entradas));
    rmSync(caso.entradas[0].destino);
    await niega(caso, /Ya no está en la papelera/);
  });
  test("b) sin ficha, o con la de otra cosa", async () => {
    const caso = await preparar({ "a.txt": "a" }, ["a.txt"]), $i = p.fichaDe(caso.entradas[0].destino);
    writeFileSync($i, ficha(join(caso.r, "otro.txt")));
    await niega(caso, /es otra cosa/);
    rmSync($i);
    await niega(caso, /Falta su ficha/);
    assert.equal(existsSync(join(caso.r, "a.txt")), false);
    writeFileSync($i, ficha(join(caso.r, "A.TXT"))); // las mayúsculas no cuentan
    assert.equal((await p.restaurar(caso.registro, caso.ids)).hechos, 1);
  });
  test("c) la carpeta ya no existe: no se crea", async () => {
    const caso = await preparar({ "sub/a.txt": "a" }, ["sub/a.txt"]);
    rmSync(join(caso.r, "sub"), { recursive: true });
    await niega(caso, /Su carpeta ya no existe/);
    assert.equal(existsSync(join(caso.r, "sub")), false);
  });
  test("c) la carpeta es ahora un enlace a otro sitio", async () => {
    const caso = await preparar({ "sub/a.txt": "a", "otra/b": "b" }, ["sub/a.txt"]);
    rmSync(join(caso.r, "sub"), { recursive: true });
    symlinkSync(join(caso.r, "otra"), join(caso.r, "sub"), "junction");
    await niega(caso, /otro sitio/);
    assert.deepEqual(readdirSync(join(caso.r, "otra")), ["b"]);
  });
  test("d) nunca sobrescribe", async () => {
    const caso = await preparar({ "a.txt": "viejo" }, ["a.txt"]);
    writeFileSync(join(caso.r, "A.txt"), "nuevo");
    await niega(caso, /Ya existe «a\.txt»: no lo sobrescribo/);
    assert.equal(leer(caso.r, "a.txt"), "nuevo");
  });
  test("cada elemento va por separado", async () => {
    const { r, registro, ids } = await preparar({ "a.txt": "a", "b.txt": "b" }, ["a.txt", "b.txt"]);
    writeFileSync(join(r, "a.txt"), "nuevo");
    const { hechos, errores } = await p.restaurar(registro, [...ids, randomUUID()]);
    assert.equal(hechos, 1);
    assert.equal(errores.length, 2);
    assert.deepEqual([leer(r, "a.txt"), leer(r, "b.txt")], ["nuevo", "b"]);
  });
  test("si la ficha no se deja borrar, está restaurado igualmente", async () => {
    const { r, registro, ids } = await preparar({ "a.txt": "a" }, ["a.txt"]);
    const { hechos, errores, avisos } = await p.restaurar(registro, ids, async () => { throw Object.assign(new Error(), { code: "EPERM" }); });
    assert.deepEqual([hechos, errores], [1, []]);
    assert.match(avisos[0], /su ficha sigue en la papelera/);
    assert.equal(leer(r, "a.txt"), "a");
    assert.deepEqual(leerRegistro(registro), []);
  });
  test("rechaza identificadores no válidos", async () => {
    const registro = registroNuevo();
    for (const ids of [undefined, "a", [], [5], [""], ["x".repeat(65)], [null], Array(x.MAXIMO_ELEMENTOS + 1).fill("a")])
      await assert.rejects(p.restaurar(registro, ids), /no es válida/);
  });
  test("se pide por atender(), con la carpeta de trabajo de siempre", async () => {
    const { r, registro, ids } = await preparar({ "a.txt": "a" }, ["a.txt"]), adjuntos = new Adjuntos(join(BASE, "adjuntos"));
    const otra = raiz();
    await assert.rejects(x.atender("restaurar", { raiz: otra, ids }, r, adjuntos, registro), /ha cambiado/);
    await assert.rejects(x.atender("restaurar", { raiz: r, ids: 3 }, r, adjuntos, registro), /no es válida/);
    // Lo borrado en una carpeta se ve y se restaura desde otra.
    assert.equal((await x.atender("papelera", { raiz: otra }, otra, adjuntos, registro) as any).elementos.length, 1);
    assert.equal((await x.atender("restaurar", { raiz: otra, ids }, otra, adjuntos, registro) as any).hechos, 1);
  });
});

describe("vaciar", () => {
  const quedan = (entradas: p.Borrado[]) => entradas.map(e => [existsSync(e.destino), existsSync(p.fichaDe(e.destino))]);
  const ida = [false, false], intacta = [true, true];
  test("elimina archivos y carpetas con contenido, y solo lo pedido", async () => {
    const { r, registro, entradas, ids } = await preparar({ "a.txt": "a", "c/d/x": "x", "b.txt": "b" }, ["a.txt", "c", "b.txt"]);
    assert.deepEqual(await p.vaciar(registro, ids.slice(0, 2)), { hechos: 2, errores: [], avisos: [] });
    assert.deepEqual(quedan(entradas), [ida, ida, intacta]);
    assert.deepEqual(leerRegistro(registro).map(e => e.nombre), ["b.txt"]);
    assert.deepEqual(readdirSync(r), []);
  });
  test("una unión se quita sin tocar lo que hay al otro lado", async () => {
    const fuera = raiz({ "intacto.txt": "sigue", "sub/otro": "o" });
    const { registro, entradas, ids } = await preparar({ "c/x": "x", "d/y": "y" }, ["c", "d"]);
    symlinkSync(fuera, join(entradas[0].destino, "union"), "junction"); // dentro de lo borrado
    rmSync(entradas[1].destino, { recursive: true });
    symlinkSync(fuera, entradas[1].destino, "junction"); // lo borrado es la propia unión
    assert.deepEqual(await p.vaciar(registro, ids), { hechos: 2, errores: [], avisos: [] });
    assert.deepEqual(quedan(entradas), [ida, ida]);
    assert.deepEqual([leer(fuera, "intacto.txt"), leer(fuera, "sub/otro")], ["sigue", "o"]);
  });
  test("lo que no cuadra no se elimina y se informa", async () => {
    const caso = await preparar({ "a.txt": "a" }, ["a.txt"]), { destino } = caso.entradas[0], $i = p.fichaDe(destino);
    const niega = async (porque: RegExp) => {
      const { hechos, errores } = await p.vaciar(caso.registro, caso.ids);
      assert.equal(hechos, 0);
      assert.match(errores[0], porque);
      assert.equal(existsSync(destino), true);
      assert.equal(leerRegistro(caso.registro).length, 1);
    };
    writeFileSync($i, ficha(join(caso.r, "otro.txt")));
    await niega(/es otra cosa: no lo elimino/);
    rmSync($i);
    await niega(/Falta su ficha en la papelera: no lo elimino/);
  });
  test("un destino con forma ajena a la papelera no se elimina", async () => {
    const caso = await preparar({ "a.txt": "a" }, ["a.txt"]);
    const ajeno = raiz({ "importante.txt": "no", "$RABC123/dentro.txt": "no" });
    for (const destino of [ajeno, join(ajeno, "importante.txt"), join(ajeno, "$RABC123"), join(BIN, "$RABC123", "..", "..")]) {
      writeFileSync(caso.registro, JSON.stringify([{ ...caso.entradas[0], destino }]));
      const { hechos, errores } = await p.vaciar(caso.registro, caso.ids);
      assert.equal(hechos, 0, destino);
      assert.match(errores[0], /no señala a la papelera de Windows: no lo elimino/, destino);
    }
    assert.deepEqual([leer(ajeno, "importante.txt"), leer(ajeno, "$RABC123/dentro.txt")], ["no", "no"]);
  });
  test("si falla el contenido, se conservan su ficha y su entrada; cada uno va por separado", async () => {
    const { registro, entradas, ids } = await preparar({ "a.txt": "a", "c/x": "x", "b.txt": "b" }, ["a.txt", "c", "b.txt"]);
    const { hechos, errores } = await p.vaciar(registro, ids, undefined, async destino => {
      if (destino !== entradas[2].destino) throw Object.assign(new Error(), { code: "EBUSY" });
      rmSync(destino);
    });
    assert.equal(hechos, 1);
    assert.deepEqual(errores, ["«a.txt»: Está en uso", "«c»: Está en uso: puede haberse eliminado en parte"]);
    assert.deepEqual(quedan(entradas), [intacta, intacta, ida]);
    assert.deepEqual(leerRegistro(registro).map(e => e.nombre), ["a.txt", "c"]);
  });
  test("si solo falla la ficha, está eliminado y avisa", async () => {
    const { registro, entradas, ids } = await preparar({ "a.txt": "a" }, ["a.txt"]);
    const { hechos, errores, avisos } = await p.vaciar(registro, ids, async () => { throw Object.assign(new Error(), { code: "EPERM" }); });
    assert.deepEqual([hechos, errores, existsSync(entradas[0].destino)], [1, [], false]);
    assert.match(avisos[0], /eliminado, pero su ficha sigue en la papelera/);
    assert.deepEqual(leerRegistro(registro), []);
  });
  test("lo que ya no está sale del registro sin contar ni ser un error", async () => {
    const { registro, entradas, ids } = await preparar({ "a.txt": "a", "b.txt": "b" }, ["a.txt", "b.txt"]);
    rmSync(entradas[0].destino);
    assert.deepEqual(await p.vaciar(registro, [...ids, randomUUID()]), { hechos: 1, errores: [], avisos: [] });
    assert.deepEqual(leerRegistro(registro), []);
    assert.deepEqual(await p.vaciar(registro, ids), { hechos: 0, errores: [], avisos: [] });
  });
  test("rechaza identificadores no válidos", async () => {
    const registro = registroNuevo();
    for (const ids of [undefined, "a", [], [5], [""], ["x".repeat(65)], [null], Array(x.MAXIMO_ELEMENTOS + 1).fill("a")])
      await assert.rejects(p.vaciar(registro, ids), /No hay nada que eliminar, o la petición no es válida/);
  });
  test("se pide por atender(), con la carpeta de trabajo de siempre, y solo los que se envían", async () => {
    const { r, registro, entradas, ids } = await preparar({ "a.txt": "a", "b.txt": "b" }, ["a.txt", "b.txt"]), adjuntos = new Adjuntos(join(BASE, "adjuntos"));
    const otra = raiz();
    await assert.rejects(x.atender("vaciar", { raiz: otra, ids }, r, adjuntos, registro), /ha cambiado/);
    await assert.rejects(x.atender("vaciar", { raiz: r }, r, adjuntos, registro), /no es válida/);
    assert.deepEqual(quedan(entradas), [intacta, intacta]);
    assert.equal((await x.atender("vaciar", { raiz: otra, ids: ids.slice(1) }, otra, adjuntos, registro) as any).hechos, 1);
    assert.deepEqual(quedan(entradas), [intacta, ida]);
  });
  test("Claude vacía más de los que caben en una petición", async () => {
    const r = raiz(), registro = registroNuevo(), cuantos = x.MAXIMO_ELEMENTOS + 5;
    // Todas anotan lo mismo: la primera lo elimina y las demás ya no lo encuentran, así que salen sin contar.
    const { entradas } = await preparar({ "z.txt": "z" }, ["z.txt"]), original = join(r, "z.txt");
    writeFileSync(p.fichaDe(entradas[0].destino), ficha(original));
    mkdirSync(dirname(registro), { recursive: true });
    writeFileSync(registro, JSON.stringify(Array.from({ length: cuantos }, () => ({ ...entradas[0], id: randomUUID(), original }))));
    assert.equal(await x.manejar({ accion: "vaciar", elementos: [] }, r, () => {}, registro), "Eliminados para siempre: 1.");
    assert.deepEqual([leerRegistro(registro), existsSync(entradas[0].destino)], [[], false]);
  });
});

describe("lo que se anota al borrar", () => {
  test("«borrados» son solo los que se han ido, como se pidieron", async () => {
    const r = raiz({ "sub/a.txt": "a", "sub/b.txt": "b" }), registro = registroNuevo();
    const resultado = await x.borrar(r, ["sub\\a.txt", "sub/b.txt"], registro, reciclar(["b.txt"]));
    assert.deepEqual([resultado.hechos, resultado.borrados], [1, ["sub\\a.txt"]]);
    assert.match(resultado.errores[0], /en uso/);
    assert.deepEqual(leerRegistro(registro).map(e => e.original), [join(r, "sub", "a.txt")]);
  });
  test("si el registro falla, cuenta como borrado y avisa", async () => {
    const r = raiz({ "a.txt": "a" }), registro = registroNuevo();
    mkdirSync(registro, { recursive: true });
    const { hechos, errores, avisos, borrados } = await x.borrar(r, ["a.txt"], registro, reciclar());
    assert.deepEqual([hechos, errores, borrados], [1, [], ["a.txt"]]);
    assert.match(avisos[0], /borrado, pero no podré restaurarlo desde aquí/);
    assert.equal(existsSync(join(r, "a.txt")), false);
  });
  test("mover a otro volumen no se anota", async () => {
    // La ruta real del registro está en la carpeta de datos: no debe cambiar.
    const antes = existsSync(p.REGISTRO) ? leer(p.REGISTRO) : undefined;
    const r = raiz({ "c/x": "x", "d/y": "y" });
    const exdev = (async () => { throw Object.assign(new Error(), { code: "EXDEV" }); }) as typeof rename;
    await x.mover(r, ["c"], "d", exdev, reciclar());
    assert.equal(leer(r, "d/c/x"), "x");
    assert.equal(existsSync(p.REGISTRO) ? leer(p.REGISTRO) : undefined, antes);
  });
});
