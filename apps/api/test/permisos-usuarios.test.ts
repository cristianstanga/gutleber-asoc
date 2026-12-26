import { test } from 'node:test'
import assert from 'node:assert/strict'
import { motivoNoPuedeCrear as crear, motivoNoPuedeEditar as editar } from '../src/services/permisos-usuarios.ts'

const c = (id: string, rol: string) => ({ id, rol, email: `${id}@x.test`, activo: true, personaId: null })
const op = { id: 'op', rol: 'OPERADOR' }
const formulario = (x: ReturnType<typeof c>) => ({ email: x.email, rol: x.rol, activo: x.activo, personaId: x.personaId })

test('el administrador puede todo', () => {
  assert.equal(crear('ADMIN', 'ADMIN'), null)
  assert.equal(editar({ id: 'a', rol: 'ADMIN' }, c('b', 'ADMIN'), { rol: 'OPERADOR', activo: false }), null)
})
test('el operador crea solo propietarios e inquilinos', () => {
  assert.equal(crear('OPERADOR', 'PROPIETARIO'), null)
  assert.equal(crear('OPERADOR', 'INQUILINO'), null)
  for (const r of ['ADMIN', 'OPERADOR', 'OTRO']) assert.ok(crear('OPERADOR', r), r)
  assert.ok(crear(undefined, 'INQUILINO'))
})
test('el operador no toca cuentas del equipo (ni la contraseña)', () => {
  assert.ok(editar(op, c('cintia', 'ADMIN'), {}))
  assert.ok(editar(op, c('otro', 'OPERADOR'), {}))
})
test('el operador edita clientes, pero no les cambia rol ni estado', () => {
  const inq = c('i', 'INQUILINO')
  assert.equal(editar(op, inq, { ...formulario(inq), email: 'nuevo@x.test', personaId: 'p1' }), null)
  assert.ok(editar(op, inq, { rol: 'ADMIN' }))
  assert.ok(editar(op, inq, { activo: false }))
})
test('el operador en su cuenta: contraseña sí; rol y email no', () => {
  const yo = c('op', 'OPERADOR')
  assert.equal(editar(op, yo, formulario(yo)), null)
  assert.ok(editar(op, yo, { rol: 'ADMIN' }))
  assert.ok(editar(op, yo, { email: 'x@y.test' }))
})
