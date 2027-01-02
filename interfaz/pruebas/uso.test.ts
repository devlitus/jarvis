import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Consumo } from "../uso.ts";

/** Lo que enseña Consumo al arrancar con ese uso.json. */
function recordado(guardado: string) {
  const datos = mkdtempSync(join(tmpdir(), "jarvis-uso-"));
  try {
    writeFileSync(join(datos, "uso.json"), guardado);
    const consumo = new Consumo(() => ({ programa: "", env: {}, cuenta: "dev", rotulo: "" }), datos, () => {}, () => {});
    consumo.recordar();
    return consumo.actual?.porcentaje;
  } finally { rmSync(datos, { recursive: true }); }
}
const dentroDe = (ms: number) => new Date(Date.now() + ms).toISOString();
const con = (cuenta: string, ms: number) => JSON.stringify({ ultimas: { [cuenta]: { porcentaje: 42, renueva: dentroDe(ms) } } });

test("al arrancar se enseña la última cifra de la cuenta", () => assert.equal(recordado(con("dev", 3_600_000)), 42));
test("no se enseña si la ventana ya se ha renovado", () => assert.equal(recordado(con("dev", -1000)), undefined));
test("no se enseña la de otra cuenta", () => assert.equal(recordado(con("jcpm", 3_600_000)), undefined));
test("un archivo antiguo o dañado no da cifra", () => {
  assert.equal(recordado('{"avisadas":{}}'), undefined);
  assert.equal(recordado("{"), undefined);
});
