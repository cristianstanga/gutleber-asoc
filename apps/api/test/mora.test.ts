/**
 * Pruebas de la regla de mora. Corren contra las DOS copias (API y panel) para que nunca se separen.
 *   cd apps/api && npm test
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as api from '../src/services/mora.ts'
import * as panel from '../../web/src/lib/mora.ts'

const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

for (const [nombre, m] of [['API', api], ['panel', panel]] as const) {
  test(`[${nombre}] dentro del plazo no hay mora`, () => {
    assert.equal(m.diasDeMora('2026-12-10', d('2026-12-01')), 0)
    assert.equal(m.diasDeMora('2026-12-10', d('2026-12-09')), 0)
    assert.equal(m.diasDeMora('2026-12-10', d('2026-12-10')), 0) // el mismo día del vencimiento
  })

  test(`[${nombre}] pasado el vencimiento: 1 % por día desde el 1 del mes`, () => {
    assert.equal(m.diasDeMora('2026-12-10', d('2026-12-11')), 11)
    assert.equal(m.diasDeMora('2026-12-10', d('2026-12-14')), 14)
    assert.equal(m.diasDeMora('2026-12-10', d('2026-12-31')), 31)
  })

  test(`[${nombre}] si el 10 cae fin de semana vence el lunes`, () => {
    // Enero 2027: el 10 es domingo → vence el lunes 11
    assert.equal(m.vencimientoEfectivo('2027-01-10').toISOString().slice(0, 10), '2027-01-11')
    assert.equal(m.diasDeMora('2027-01-10', d('2027-01-11')), 0) // paga el lunes: sin mora
    assert.equal(m.diasDeMora('2027-01-10', d('2027-01-12')), 12) // martes: 12 %
    // Abril 2027: el 10 es sábado → vence el lunes 12
    assert.equal(m.diasDeMora('2027-04-10', d('2027-04-12')), 0)
    assert.equal(m.diasDeMora('2027-04-10', d('2027-04-13')), 13)
  })

  test(`[${nombre}] si el vencimiento cae feriado pasa al siguiente día hábil`, () => {
    // Julio 2026: el 10 fue puente (viernes) → vence el lunes 13
    assert.equal(m.vencimientoEfectivo('2026-07-10').toISOString().slice(0, 10), '2026-07-13')
    assert.equal(m.diasDeMora('2026-07-10', d('2026-07-13')), 0)
    assert.equal(m.diasDeMora('2026-07-10', d('2026-07-14')), 14)
    // Octubre 2026: el 10 es sábado y el lunes 12 feriado → vence el martes 13
    assert.equal(m.vencimientoEfectivo('2026-10-10').toISOString().slice(0, 10), '2026-10-13')
    assert.equal(m.diasDeMora('2026-10-10', d('2026-10-13')), 0)
    assert.equal(m.diasDeMora('2026-10-10', d('2026-10-14')), 14)
    // Primer día hábil de enero 2027: el 1 es feriado (viernes) → lunes 4
    assert.equal(m.vencimientoEfectivo('2027-01-01').toISOString().slice(0, 10), '2027-01-04')
  })

  test(`[${nombre}] los feriados se actualizan desde la fuente oficial`, () => {
    // Supongamos que en 2027 decretan feriado el lunes 10 de mayo
    m.actualizarFeriados(['2027-01-01', '2027-05-10'])
    assert.equal(m.vencimientoEfectivo('2027-05-10').toISOString().slice(0, 10), '2027-05-11')
    assert.equal(m.esDiaHabil(d('2027-06-17')), true) // el año 2027 se reemplazó entero por la lista nueva
    assert.equal(m.esDiaHabil(d('2026-07-10')), false) // 2026 sigue con la base
    m.actualizarFeriados([]) // vuelve a la base
    assert.equal(m.esDiaHabil(d('2027-06-17')), false)
  })

  test(`[${nombre}] deuda de un mes anterior sigue sumando desde el 1 de ese mes`, () => {
    // Venció el 10/11 y sigue impago el 13/12: 30 días de noviembre + 13 = 43 %
    assert.equal(m.diasDeMora('2026-11-10', d('2026-12-13')), 43)
  })

  test(`[${nombre}] la fecha se toma tal como se cargó (con o sin hora)`, () => {
    assert.equal(m.diasDeMora('2026-12-10T03:00:00.000Z', d('2026-12-11')), 11) // medianoche de Argentina
    assert.equal(m.diasDeMora(new Date('2026-12-10T00:00:00Z'), d('2026-12-11')), 11)
    assert.equal(m.diasDeMora(new Date('2026-12-10T23:30:00Z'), d('2026-12-10')), 0)
  })

  test(`[${nombre}] "hoy" es la fecha de Argentina, no la del servidor`, () => {
    // 02:00 UTC del 14 = 23:00 del 13 en Argentina
    assert.equal(m.hoyArgentina(new Date('2026-12-14T02:00:00Z')).toISOString().slice(0, 10), '2026-12-13')
    assert.equal(m.hoyArgentina(new Date('2026-12-14T03:00:00Z')).toISOString().slice(0, 10), '2026-12-14')
  })

  test(`[${nombre}] monto: 1 % del alquiler por día, redondeado`, () => {
    assert.equal(m.montoMora(500_000, 11), 55_000)
    assert.equal(m.montoMora(333_333, 11), 36_667)
    assert.equal(m.montoMora(500_000, 0), 0)
  })

  test(`[${nombre}] mora de un cobro`, () => {
    const pago = { monto: 400_000, fechaVencimiento: '2026-12-10', estado: 'MORA' }
    assert.deepEqual(m.moraDePago(pago, d('2026-12-14')), { dias: 14, monto: 56_000, acordada: false })
    // Pagado: nada
    assert.equal(m.moraDePago({ ...pago, estado: 'PAGADO' }, d('2026-12-14')).monto, 0)
    // Monto acordado manda, aunque sea 0 (mora perdonada)
    assert.deepEqual(m.moraDePago({ ...pago, moraMontoFinal: 20_000 }, d('2026-12-14')), { dias: 14, monto: 20_000, acordada: true })
    assert.equal(m.moraDePago({ ...pago, moraMontoFinal: 0 }, d('2026-12-14')).monto, 0)
    // La mora va sobre el alquiler, no sobre los ítems extra: el total se arma afuera
    const totalConExtras = 430_000 // alquiler + corte de pasto
    assert.equal(totalConExtras + m.moraDePago(pago, d('2026-12-11')).monto, 474_000)
  })
}

test('las dos copias de la regla (API y panel) son idénticas', async () => {
  const { readFileSync } = await import('node:fs')
  const a = readFileSync(new URL('../src/services/mora.ts', import.meta.url), 'utf8')
  const b = readFileSync(new URL('../../web/src/lib/mora.ts', import.meta.url), 'utf8')
  assert.equal(a, b, 'apps/web/src/lib/mora.ts tiene que ser copia exacta de apps/api/src/services/mora.ts')
})
