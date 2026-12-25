/** Pruebas de qué propiedades puede ofrecer el agente de IA. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { soloDisponibles } from '../src/services/disponibilidad-propiedad.ts'

const prop = (enAlquiler: boolean, enVenta: boolean, ...contratos: string[]) =>
  ({ enAlquiler, enVenta, vinculos: contratos.map((tipo) => ({ tipo })) })
const ofrece = (p: ReturnType<typeof prop>) => soloDisponibles([p]).map((x) => [x.enAlquiler, x.enVenta])

test('libre: se ofrece', () => assert.deepEqual(ofrece(prop(true, false)), [[true, false]]))
test('ya alquilada: no se ofrece', () => assert.deepEqual(ofrece(prop(true, false, 'ALQUILER')), []))
test('ya vendida: no se ofrece', () => assert.deepEqual(ofrece(prop(false, true, 'VENTA')), []))
test('alquilada y en venta: se ofrece solo en venta', () => assert.deepEqual(ofrece(prop(true, true, 'ALQUILER')), [[false, true]]))
test('el contrato de administración con el dueño no la ocupa', () => assert.deepEqual(ofrece(prop(true, false, 'ADMINISTRACION')), [[true, false]]))
