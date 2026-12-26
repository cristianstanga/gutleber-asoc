/**
 * Pruebas de la numeración de recibos (services/numeracion-recibos.ts).
 *   cd apps/api && npm test
 *
 * Las de "base real" corren la MISMA sentencia SQL contra un Postgres de prueba con `psql`, solo si se
 * define TEST_PG_URL (por ejemplo postgresql://postgres@localhost:5432/recibos_test). Crean sus propias
 * tablas mínimas: no apuntar NUNCA a la base de producción.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  siguienteNroRecibo, leerNumero, SQL_SIGUIENTE_NRO_RECIBO,
  CLAVE_ULTIMO_NRO_RECIBO, PRIMER_NRO_RECIBO, type EjecutorSQL,
} from '../src/services/numeracion-recibos.ts'

const sh = promisify(execFile)

test('lee el número que devuelve la base', () => {
  assert.equal(leerNumero([{ valor: '1001' }]), 1001)
  assert.equal(leerNumero([{ valor: '2345' }]), 2345)
})

test('un valor raro de la base corta en vez de emitir un recibo con número inválido', () => {
  assert.throws(() => leerNumero([]))
  assert.throws(() => leerNumero([{ valor: 'abc' }]))
  assert.throws(() => leerNumero([{ valor: '12' }])) // por debajo del primer número
})

test('manda la sentencia con la clave del contador y el primer número', async () => {
  const llamadas: unknown[][] = []
  const db: EjecutorSQL = {
    async $queryRawUnsafe(sql: string, ...v: unknown[]) {
      llamadas.push([sql, ...v])
      return [{ valor: '1001' }] as never
    },
  }
  assert.equal(await siguienteNroRecibo(db), 1001)
  const [sql, id, clave, primero] = llamadas[0]
  assert.equal(sql, SQL_SIGUIENTE_NRO_RECIBO)
  assert.equal(typeof id, 'string')
  assert.equal(clave, CLAVE_ULTIMO_NRO_RECIBO)
  assert.equal(primero, PRIMER_NRO_RECIBO)
})

// ─── Contra un Postgres real (opcional) ───────────────────────────────────────

const PG = process.env.TEST_PG_URL
const enBase = { skip: PG ? false : 'definir TEST_PG_URL para probar contra Postgres' }

async function psql(sql: string): Promise<string> {
  const { stdout } = await sh('psql', [PG!, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql])
  return stdout.trim()
}

// Ejecutor sobre psql: reemplaza $1..$n por literales (solo para pruebas)
const dbPsql: EjecutorSQL = {
  async $queryRawUnsafe(sql: string, ...v: unknown[]) {
    const lit = (x: unknown) => (typeof x === 'number' ? String(x) : `'${String(x).replace(/'/g, "''")}'`)
    const final = sql.replace(/\$(\d+)/g, (_, i) => lit(v[Number(i) - 1]))
    return [{ valor: await psql(final) }] as never
  },
}

async function prepararTablas(numerosExistentes: (number | null)[]) {
  await psql(`
    DROP TABLE IF EXISTS "Pago"; DROP TABLE IF EXISTS "ConfigSistema";
    CREATE TABLE "Pago" ("id" TEXT PRIMARY KEY, "nroRecibo" INTEGER);
    CREATE TABLE "ConfigSistema" ("id" TEXT PRIMARY KEY, "clave" TEXT NOT NULL, "valor" TEXT NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL);
    CREATE UNIQUE INDEX "ConfigSistema_clave_key" ON "ConfigSistema"("clave");`)
  for (const [i, n] of numerosExistentes.entries()) {
    await psql(`INSERT INTO "Pago" VALUES ('p${i}', ${n ?? 'NULL'})`)
  }
}

test('[base real] sin recibos previos arranca en 1001', enBase, async () => {
  await prepararTablas([])
  assert.equal(await siguienteNroRecibo(dbPsql), 1001)
  assert.equal(await siguienteNroRecibo(dbPsql), 1002)
})

test('[base real] la primera vez sigue desde el número más alto ya emitido', enBase, async () => {
  await prepararTablas([1001, 1002, 1003, null, 1010])
  assert.equal(await siguienteNroRecibo(dbPsql), 1011)
})

test('[base real] revertir o borrar el último recibo no hace repetir su número', enBase, async () => {
  await prepararTablas([1001, 1002, 1003])
  assert.equal(await siguienteNroRecibo(dbPsql), 1004)
  await psql(`INSERT INTO "Pago" VALUES ('nuevo', 1004)`)
  // Se revierte el cobro 1004 (nroRecibo → null) y se borra el 1003
  await psql(`UPDATE "Pago" SET "nroRecibo" = NULL WHERE "id" = 'nuevo'; DELETE FROM "Pago" WHERE "nroRecibo" = 1003`)
  // Con el conteo viejo salía 1001 + 2 = 1003 (repetido). Ahora sigue de largo.
  assert.equal(await siguienteNroRecibo(dbPsql), 1005)
})

test('[base real] 20 cobros al mismo tiempo reciben 20 números distintos', enBase, async () => {
  await prepararTablas([1001])
  const numeros = await Promise.all(Array.from({ length: 20 }, () => siguienteNroRecibo(dbPsql)))
  assert.equal(new Set(numeros).size, 20)
  assert.deepEqual([...numeros].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => 1002 + i))
})
