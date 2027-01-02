/** Lo que entra y sale del sandbox, sin Docker. */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { empaquetar, esSecreta, extraer, nombreRechazado, reunir, TOPES_SALIDA } from "../sandbox-tar.ts";
import { BASE, carpeta } from "./comun.ts";

/** Una entrada de tar escrita a mano, para las que un tar corriente no haría. */
function entrada(nombre: string, { tipo = "0", datos = "", enlace = "", tamano }: { tipo?: string; datos?: string; enlace?: string; tamano?: string } = {}) {
  const b = Buffer.alloc(512), contenido = Buffer.from(datos);
  b.write(nombre, 0);
  b.write("0000644\x000000000\x000000000\0", 100);
  b.write(tamano ?? `${contenido.length.toString(8).padStart(11, "0")}\0`, 124, "latin1");
  b.write("00000000000\0        " + tipo + enlace, 136);
  b.write("ustar\x0000", 257);
  b.write(`${b.reduce((n, x) => n + x, 0).toString(8).padStart(6, "0")}\0 `, 148);
  return Buffer.concat([b, contenido, Buffer.alloc((512 - contenido.length % 512) % 512)]);
}
const FIN = Buffer.alloc(1024);
let numero = 0;
async function sacar(partes: Buffer[], enviados?: Map<string, string>, topes = TOPES_SALIDA, trozo = 700) {
  const todo = Buffer.concat(partes), destino = join(BASE, `destino-${++numero}`);
  const r = await extraer((async function* () { for (let i = 0; i < todo.length; i += trozo) yield todo.subarray(i, i + trozo); })(), destino, enviados, topes);
  return { ...r, destino, hay: existsSync(destino) ? readdirSync(destino, { recursive: true }).map(String).sort() : [] };
}
async function reunirTodo(flujo: AsyncIterable<Buffer>) { const partes: Buffer[] = []; for await (const p of flujo) partes.push(p); return partes; }

test("ida y vuelta con espacios, tildes, nombres largos y archivos vacíos", async () => {
  const largo = `${"carpeta ñandú/".repeat(8)}fin.txt`;
  const origen = carpeta("ida y vuelta", { "a b.txt": "uno", "ñ/canción 日本.txt": "dos", [largo]: "tres", vacio: "", binario: Buffer.alloc(70_000, 7) });
  const { archivos, excluidos } = reunir([origen], () => false);
  assert.deepEqual(excluidos, []);
  const enviados = new Map<string, string>(), tar = await reunirTodo(empaquetar(archivos, enviados));
  const r = await sacar(tar);
  assert.equal(r.error, undefined);
  assert.equal(r.guardados.length, 5);
  assert.equal(readFileSync(join(r.destino, ...largo.split("/")), "utf8"), "tres");
  assert.equal(readFileSync(join(r.destino, "binario")).length, 70_000);
  const igual = await sacar(tar, enviados);
  assert.deepEqual([igual.guardados, igual.iguales, existsSync(igual.destino)], [[], 5, false]);
});

test("no entran credenciales, .git, dependencias, enlaces ni carpetas excluidas", () => {
  const fuera = carpeta("secreto de fuera", { "clave.txt": "x" });
  const origen = carpeta("con secretos", {
    "bien.js": "", "src/entorno.ts": "", ".env": "", ".env.local": "", "sub/.ENV.example": "", ".npmrc": "", "sub/id_rsa": "", "servidor.pem": "", "credentials.json": "", "client_secret_1.json": "",
    ".git/config": "", "node_modules/a/i.js": "", ".ssh/known_hosts": "", ".claude/settings.local.json": "", "privada/x.txt": "",
  });
  symlinkSync(fuera, join(origen, "enlace"), "junction");
  const { archivos, excluidos } = reunir([origen], r => r === join(origen, "privada"));
  assert.deepEqual(archivos.map(a => a.nombre).sort(), ["bien.js", "src/entorno.ts"]);
  assert.equal(excluidos.length, 14);
  assert.ok(excluidos.includes("enlace (es un enlace)") && excluidos.includes("privada (está en una zona excluida)"));
  for (const r of ["C:\\x\\.ssh\\a", "C:\\x\\.git", "C:\\x\\.claude\\y", "C:\\x\\.env", "C:\\x\\.claude\\worktrees"]) assert.ok(esSecreta(r), r);
  for (const r of ["C:\\x\\.claude\\worktrees\\copia\\src", "C:\\x\\node_modules\\a"]) assert.ok(!esSecreta(r), r);
});

test("topes de lo que entra", () => {
  const origen = carpeta("dos iguales", { "a/x.txt": "", "b/x.txt": "" });
  assert.throws(() => reunir([join(origen, "a/x.txt"), join(origen, "b/x.txt")], () => false), /Hay dos entradas/);
  const muchos = carpeta("muchos", Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`${i}`, ""])));
  assert.throws(() => reunir([muchos], () => false), /más de 10000 archivos/);
});

test("un tar hostil no escribe fuera ni deja enlaces, dispositivos o nombres peligrosos", async () => {
  const pax = (campos: string) => entrada("pax", { tipo: "x", datos: campos });
  const malos = ["../fuera.txt", "a/../../fuera.txt", "/abs.txt", "//servidor/x", "C:/abs.txt", "C:abs.txt", "..\\fuera.txt", "a\\b", "con", "NUL.txt", "sub/com1.log", "LPT¹", "punto.", "espacio ", "a:flujo",
    "a\nb", "a\u202Eb", "a?b", "a//b", "desktop.ini", "x.lnk", "sub/y.URL", ".git/hooks/pre-commit", ".claude/settings.json", "CLAUDE.md", ".mcp.json"];
  for (const n of malos) assert.ok(nombreRechazado(n), n);
  const r = await sacar([
    ...malos.map(n => entrada(n, { datos: "malo" })),
    entrada("enlace", { tipo: "2", enlace: "C:\\Windows" }), entrada("enlace/dentro.txt", { datos: "x" }), entrada("duro", { tipo: "1", enlace: "/etc/passwd" }),
    entrada("disco", { tipo: "4" }), entrada("caracteres", { tipo: "3" }), entrada("tuberia", { tipo: "6" }), entrada("raro", { tipo: "S" }),
    pax("27 path=../../por-pax.txt\n\n".slice(0, 27)), entrada("inocente", { datos: "x" }),
    entrada("././@LongLink", { tipo: "L", datos: "../../por-gnu.txt\0" }), entrada("inocente2", { datos: "x" }),
    entrada("Bien.txt", { datos: "1" }), entrada("bien.TXT", { datos: "2" }), entrada("bien.txt/dentro", { datos: "3" }),
    entrada("./ok/ñ.txt", { datos: "ok" }), FIN,
  ]);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.hay, ["Bien.txt", "enlace", "enlace\\dentro.txt", "ok", "ok\\ñ.txt"]); // «enlace» es aquí una carpeta corriente
  assert.equal(readFileSync(join(r.destino, "Bien.txt"), "utf8"), "1");
  assert.equal(r.rechazados.length, malos.length + 6 + 2 + 2);
  assert.ok(!readdirSync(BASE).some(n => /fuera\.txt|por-|abs/.test(n)));
  assert.match(readFileSync(join(r.destino, "Bien.txt:Zone.Identifier"), "utf8"), /ZoneId=3/);
});

test("topes y formatos no válidos de lo que sale", async () => {
  const topes = { archivos: 3, bytes: 100, porArchivo: 60, entradas: 10, flujo: 20_000 };
  const varios = (n: number, datos = "") => Array.from({ length: n }, (_, i) => entrada(`f${i}`, { datos }));
  assert.match((await sacar([...varios(4), FIN], undefined, topes)).error!, /más de 3 archivos/);
  assert.match((await sacar([...varios(3, "x".repeat(50)), FIN], undefined, topes)).error!, /ocupa más/);
  assert.match((await sacar([...Array.from({ length: 12 }, (_, i) => entrada(`c${i}`, { tipo: "5" })), FIN], undefined, topes)).error!, /demasiadas entradas/);
  const grande = await sacar([entrada("grande", { datos: "x".repeat(61) }), entrada("chico", { datos: "y" }), FIN], undefined, topes);
  assert.deepEqual([grande.guardados, grande.rechazados], [["chico"], ["grande (ocupa demasiado)"]]);
  assert.match((await sacar([entrada("infinito", { tamano: "77777777777\0" }), Buffer.alloc(40_000)], undefined, topes)).error!, /ocupa demasiado/);
  assert.match((await sacar([entrada("a", { datos: "x" }).subarray(0, 400)])).error!, /incompleto/);
  assert.match((await sacar([Buffer.alloc(512, 65), FIN])).error!, /no es un tar/);
  assert.match((await sacar([entrada("binario", { tamano: "\x80\0\0\0\0\0\0\0\0\0\0\x05" }), FIN])).error!, /no es un tar/);
});
