/** Pruebas de los montos que se informan: transferencia al propietario y deuda del inquilino. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calcularMontoPropietario, ajustesPropietario } from '../src/services/monto-propietario.ts'
import { textoDeuda, totalCobro, type CobroImpago } from '../src/services/cuenta-inquilino.ts'

const base = { alquiler: 100000, honorarios: 8000 }
const suma = (a: { monto: number }[]) => a.reduce((s, x) => s + x.monto, 0)

test('propietario: suma su mora y descuenta gastos', () =>
  assert.equal(calcularMontoPropietario({ ...base, mora: 11000, gastos: 5000 }), 98000))
test('propietario: la mora que quedó en la inmobiliaria no se transfiere', () =>
  assert.equal(calcularMontoPropietario({ ...base, mora: 11000, moraParaInmobiliaria: true }), 92000))
test('propietario: los ítems de la inmobiliaria no se transfieren', () =>
  assert.equal(calcularMontoPropietario({ ...base, items: [{ monto: 3000 }, { monto: -1000 }, { monto: 9000, esInmobiliaria: true }] }), 94000))
test('propietario: el detalle del aviso cierra con el total', () => {
  const c = { ...base, items: [{ descripcion: 'Expensas', monto: 3000 }, { monto: 9000, esInmobiliaria: true }], mora: 11000, gastos: 5000 }
  assert.deepEqual(ajustesPropietario(c).map((a) => a.descripcion), ['Expensas', 'Mora', 'Gastos'])
  assert.equal(c.alquiler - c.honorarios + suma(ajustesPropietario(c)), calcularMontoPropietario(c))
})

const cobro = (extra: Partial<CobroImpago> = {}): CobroImpago => ({
  periodo: 'Diciembre 2026', direccion: 'Calle 1', alquiler: 100000, items: [{ descripcion: 'Corte de pasto', monto: 7000 }],
  mora: { dias: 0, monto: 0, acordada: false }, vence: new Date('2026-12-10T00:00:00Z'), ...extra,
})
const enMora = { dias: 14, monto: 14000, acordada: false }

test('inquilino en mora: alquiler + ítems + mora', () => {
  assert.equal(totalCobro(cobro({ mora: enMora })), 121000)
  const t = textoDeuda([cobro({ mora: enMora })])
  assert.match(t, /Corte de pasto: \$7\.000/)
  assert.match(t, /Total estimado: \$121\.000/)
  assert.match(t, /se acuerda con la inmobiliaria/)
})
test('inquilino pendiente: incluye los ítems y la fecha no se corre un día', () => {
  const t = textoDeuda([cobro()])
  assert.match(t, /Total: \$107\.000/)
  assert.match(t, /vence el 10\/12\/2026/)
  assert.doesNotMatch(t, /[Mm]ora/)
})
test('inquilino con mora acordada: usa ese monto', () =>
  assert.match(textoDeuda([cobro({ mora: { dias: 14, monto: 5000, acordada: true } })]), /Mora acordada: \$5\.000\n\*Total: \$112\.000/))
test('inquilino: un descuento resta', () =>
  assert.match(textoDeuda([cobro({ items: [{ monto: -10000 }] })]), /Descuento: −\$10\.000\n\*Total: \$90\.000/))
test('inquilino con dos meses impagos: informa los dos y la suma', () =>
  assert.match(textoDeuda([cobro({ mora: enMora }), cobro()]), /Total de los 2 períodos: \$228\.000/))
