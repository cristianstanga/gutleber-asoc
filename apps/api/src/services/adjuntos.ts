/**
 * Archivos privados dentro de /uploads: adjuntos de clientes, audios, recibos y avisos de cobro.
 *
 * Las fotos y videos de las propiedades y las placas son públicas (sitio, Instagram, catálogo) y se sirven
 * como siempre. Lo privado solo se abre con un enlace firmado que vence (entre 24 y 48 hs): lo recibe el
 * panel (con sesión) y Meta cuando tiene que descargar el archivo para entregarlo. En la base se guarda
 * la dirección SIN firma; la firma se agrega al responder al panel y al enviar por WhatsApp.
 */
import crypto from 'node:crypto'
import path from 'node:path'

export const PREFIJO_PRIVADO = 'priv-'
const DIA = 86_400_000

/** Adjuntos guardados antes de este cambio (2026-12-26): no tienen el prefijo, se reconocen por la base. */
const anteriores = new Set<string>()

function nombreDe(url: string): string | null {
  return url.match(/\/uploads\/([^/?#]+)(?:[?#].*)?$/)?.[1] ?? null
}

export function registrarAnteriores(urls: (string | null)[]): void {
  for (const u of urls) {
    const n = u ? nombreDe(u) : null
    if (n) anteriores.add(n)
  }
}

/** Nunca se publica un PDF ni un audio ogg: son recibos, avisos y notas de voz. */
export function esPrivado(nombre: string): boolean {
  return nombre.startsWith(PREFIJO_PRIVADO) || /\.(pdf|ogg)$/i.test(nombre) || anteriores.has(nombre)
}

function firma(nombre: string, vence: number): string {
  const secreto = process.env.JWT_SECRET
  if (!secreto) throw new Error('Falta JWT_SECRET')
  return crypto.createHmac('sha256', secreto).update(`adjunto:${nombre}:${vence}`).digest('hex').slice(0, 40)
}

/**
 * Agrega la firma si el archivo es privado; cualquier otra dirección queda igual.
 * El vencimiento va por día entero: el enlace no cambia en cada consulta y el panel no recarga audios ni fotos.
 */
export function firmarUrl(url: string, ahora = Date.now()): string {
  const nombre = nombreDe(url)
  if (!nombre || !esPrivado(nombre)) return url
  const vence = (Math.floor(ahora / DIA) + 2) * DIA
  return `${url.split(/[?#]/)[0]}?v=${vence}&f=${firma(nombre, vence)}`
}

export function firmaValida(nombre: string, v: unknown, f: unknown, ahora = Date.now()): boolean {
  const vence = Number(v)
  if (typeof f !== 'string' || !Number.isSafeInteger(vence) || vence < ahora) return false
  const a = Buffer.from(f)
  const b = Buffer.from(firma(nombre, vence))
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/** Replacer de JSON: firma los adjuntos que van al panel. */
export function firmarRespuesta(clave: string, valor: unknown): unknown {
  return (clave === 'mediaUrl' || clave === 'pdfUrl') && typeof valor === 'string' ? firmarUrl(valor) : valor
}

/** Replacer de JSON: firma los enlaces que Meta descarga para entregar el mensaje. */
export function firmarEnlacesMeta(clave: string, valor: unknown): unknown {
  return clave === 'link' && typeof valor === 'string' ? firmarUrl(valor) : valor
}

/** Tipos que el navegador puede mostrar; el resto se descarga (un .html de un cliente no se ejecuta en el panel). */
const SE_MUESTRA = /\.(jpe?g|png|webp|mp4|3gp|ogg|mp3|m4a|aac|amr|pdf)$/i

interface Pedido { path: string; query: Record<string, unknown> }
interface Respuesta { status(c: number): Respuesta; send(b: string): unknown; setHeader(k: string, v: string): unknown }

/** Va antes de express.static en /uploads. */
export function protegerAdjuntos(req: Pedido, res: Respuesta, next: () => void): unknown {
  let nombre: string
  try { nombre = path.posix.basename(decodeURIComponent(req.path)) } catch { return res.status(400).send('Dirección inválida') }
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!esPrivado(nombre)) {
    res.setHeader('Cache-Control', 'public, max-age=604800')
    return next()
  }
  if (!firmaValida(nombre, req.query.v, req.query.f)) {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(403).send('Este archivo es privado o el enlace venció. Abrilo desde el panel.')
  }
  res.setHeader('Cache-Control', 'private, max-age=86400')
  if (!SE_MUESTRA.test(nombre)) res.setHeader('Content-Disposition', 'attachment')
  return next()
}
