/**
 * Numeración de recibos (y de la liquidación al propietario, que usa el mismo número).
 *
 * Antes el número salía de CONTAR los pagos con número + 1001. Al revertir un cobro (nroRecibo → null)
 * o borrar un pago, el conteo bajaba y el próximo recibo repetía el número más alto ya emitido.
 * Dos cobros marcados al mismo tiempo también podían salir con el mismo número.
 *
 * Ahora el último número emitido se guarda en ConfigSistema (clave NRO_RECIBO_ULTIMO) y se avanza con
 * una sola sentencia atómica (INSERT ... ON CONFLICT DO UPDATE): Postgres bloquea la fila, así que dos
 * pedidos simultáneos reciben números distintos. El contador SOLO avanza: un número revertido o borrado
 * no se vuelve a usar (puede quedar un hueco, nunca un repetido). La primera vez arranca desde el número
 * más alto que ya exista en Pago, así que no pisa los recibos emitidos.
 */
import { randomUUID } from 'node:crypto'

export const CLAVE_ULTIMO_NRO_RECIBO = 'NRO_RECIBO_ULTIMO'
export const PRIMER_NRO_RECIBO = 1001

// $1 id nuevo · $2 clave · $3 primer número
export const SQL_SIGUIENTE_NRO_RECIBO = `
INSERT INTO "ConfigSistema" ("id", "clave", "valor", "updatedAt")
VALUES (
  $1, $2,
  (GREATEST((SELECT COALESCE(MAX("nroRecibo"), 0) FROM "Pago"), $3::int - 1) + 1)::text,
  NOW()
)
ON CONFLICT ("clave") DO UPDATE SET
  "valor" = (GREATEST(
    CAST("ConfigSistema"."valor" AS INTEGER),
    (SELECT COALESCE(MAX("nroRecibo"), 0) FROM "Pago")
  ) + 1)::text,
  "updatedAt" = NOW()
RETURNING "valor"`

/** Lo único que se necesita del cliente de Prisma (permite probarlo sin base). */
export interface EjecutorSQL {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>
}

export function leerNumero(filas: unknown): number {
  const valor = Array.isArray(filas) ? (filas[0] as { valor?: unknown } | undefined)?.valor : undefined
  const n = Number(valor)
  if (!Number.isInteger(n) || n < PRIMER_NRO_RECIBO) {
    throw new Error(`Número de recibo inválido devuelto por la base: ${String(valor)}`)
  }
  return n
}

/** Reserva y devuelve el próximo número de recibo. Nunca devuelve dos veces el mismo. */
export async function siguienteNroRecibo(db: EjecutorSQL): Promise<number> {
  const filas = await db.$queryRawUnsafe(
    SQL_SIGUIENTE_NRO_RECIBO,
    randomUUID(),
    CLAVE_ULTIMO_NRO_RECIBO,
    PRIMER_NRO_RECIBO,
  )
  return leerNumero(filas)
}
