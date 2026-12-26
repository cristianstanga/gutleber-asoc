/** Pruebas de los archivos privados (services/adjuntos.ts). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
process.env.JWT_SECRET = 'secreto-de-prueba'
import { firmarUrl, firmaValida, protegerAdjuntos, registrarAnteriores, firmarRespuesta, firmarEnlacesMeta } from '../src/services/adjuntos.ts'

const B = 'https://app.test/uploads/'
function pedir(url: string) {
  const u = new URL(url)
  const r = { codigo: 200, paso: false, h: {} as Record<string, string> }
  const res = { status(c: number) { r.codigo = c; return res }, send() {}, setHeader(k: string, v: string) { r.h[k] = v } }
  protegerAdjuntos({ path: u.pathname.replace('/uploads', ''), query: Object.fromEntries(u.searchParams) }, res, () => { r.paso = true })
  return r
}

test('las fotos y videos de propiedades siguen públicos y sin cambios', () => {
  for (const n of ['1-a.jpg', '1-a.JPG', '1-a.png', '1-a.webp', '1-a.mp4', '1-a.mov', '1-a.jfif']) {
    assert.equal(firmarUrl(B + n), B + n)
    assert.ok(pedir(B + n).paso, n)
  }
})
test('lo privado sin firma no se abre', () => {
  for (const n of ['priv-a.jpg', '1-a.pdf', '1-a.PDF', '1-a.ogg', 'priv%2Da.jpg', '/priv-a.jpg', 'x/..%2Fpriv-a.jpg']) {
    const r = pedir(B + n)
    assert.equal(r.paso, false, n); assert.equal(r.codigo, 403, n)
  }
})
test('con firma se abre; vencida, alterada o de otro archivo, no', () => {
  const url = firmarUrl(B + 'priv-a.jpg')
  assert.ok(pedir(url).paso)
  assert.equal(pedir(url.replace('priv-a', 'priv-b')).paso, false)
  assert.equal(pedir(url.slice(0, -1) + (url.endsWith('0') ? '1' : '0')).paso, false)
  const q = new URL(url).searchParams
  assert.ok(firmaValida('priv-a.jpg', q.get('v'), q.get('f'), Date.now() + 23 * 3600_000))
  assert.equal(firmaValida('priv-a.jpg', q.get('v'), q.get('f'), Date.now() + 49 * 3600_000), false)
  assert.equal(firmarUrl(url), url) // firmar dos veces no rompe
})
test('los adjuntos anteriores al cambio también quedan privados', () => {
  assert.ok(pedir(B + '1-dni.jpg').paso)
  registrarAnteriores([B + '1-dni.jpg', null])
  assert.equal(pedir(B + '1-dni.jpg').paso, false)
  assert.ok(pedir(firmarUrl(B + '1-dni.jpg')).paso)
})
test('se firman las respuestas al panel y los enlaces a Meta', () => {
  assert.match(JSON.stringify({ m: [{ mediaUrl: B + 'priv-a.jpg' }] }, firmarRespuesta), /priv-a\.jpg\?v=\d+&f=/)
  assert.match(JSON.stringify({ document: { link: B + '1-a.pdf' } }, firmarEnlacesMeta), /1-a\.pdf\?v=\d+&f=/)
  assert.equal(JSON.stringify({ image: { link: B + '1-a.jpg' } }, firmarEnlacesMeta), `{"image":{"link":"${B}1-a.jpg"}}`)
})
test('un archivo desconocido de un cliente se descarga, no se ejecuta', () => {
  assert.equal(pedir(firmarUrl(B + 'priv-a.html')).h['Content-Disposition'], 'attachment')
  assert.equal(pedir(firmarUrl(B + 'priv-a.pdf')).h['Content-Disposition'], undefined)
})
