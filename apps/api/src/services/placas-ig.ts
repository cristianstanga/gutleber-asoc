/**
 * Plantilla de placas para Instagram — carrusel 4:5 (1080×1350).
 *
 * Diseño aprobado por el cliente el 2026-11-27:
 *   1. Portada: primera foto a sangre, bloque oscuro arriba con
 *      TIPO EN OPERACIÓN / PRECIO (celeste suave) / línea / ZONA / 2 líneas de características.
 *   2. Fotos limpias: el resto de las fotos, sin texto.
 *   3. Cierre: fondo negro con logo + WhatsApp + Instagram.
 *   El logo completo (wordmark oficial v2) va SIEMPRE abajo y centrado.
 *
 * Instagram solo acepta JPEG para publicar → todas las placas salen en JPEG.
 */
import { createCanvas, loadImage, GlobalFonts, SKRSContext2D } from '@napi-rs/canvas'
import sharp from 'sharp'
import fs from 'fs'
import path from 'path'

const ASSETS = path.join(__dirname, '../../assets')
GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts/Poppins-Regular.ttf'), 'IGPopReg')
GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts/Poppins-Medium.ttf'), 'IGPopMed')
GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts/Poppins-Bold.ttf'), 'IGPopBold')

const LOGO_BLANCO = path.join(ASSETS, 'img/logo-wordmark-blanco.png')
const UPLOADS_DIR = path.join(process.cwd(), 'uploads')

const W = 1080
const H = 1350
const BLANCO = '#F7F7F5'
const GRIS = '#A0A0A0'
const GRIS_OSC = '#2B2B2B'
const NEGRO = '#121212'
/** Acento de redes sociales (precio) — ver brand/brand.config.json → redes.acento */
export const ACENTO_REDES = '#9FD4EC'

/** Máximo de Instagram: 10 imágenes por carrusel → portada + 8 fotos + cierre */
const MAX_FOTOS = 9

const TIPO_LABEL: Record<string, string> = {
  CASA: 'CASA', DEPARTAMENTO: 'DEPARTAMENTO', LOCAL: 'LOCAL', TERRENO: 'TERRENO', OFICINA: 'OFICINA',
}

export interface DatosPlacasIG {
  tipo: string
  enAlquiler: boolean
  enVenta: boolean
  alquilerBase?: number | null
  valorVenta?: number | null
  barrio?: string | null
  superficie?: number | null
  dormitorios?: number | null
  banos?: number | null
  cochera?: boolean | null
  fotos: string[] // URLs públicas (las del sistema se leen directo del disco)
}

const miles = (n: number) => Math.round(n).toLocaleString('es-AR')

function textos(d: DatosPlacasIG) {
  const tipo = TIPO_LABEL[d.tipo] ?? d.tipo.toUpperCase()
  const operacion = d.enAlquiler && d.enVenta ? 'EN ALQUILER Y VENTA' : d.enVenta ? 'EN VENTA' : 'EN ALQUILER'
  // El precio mostrado prioriza alquiler; la venta se publica en dólares
  let precio = 'CONSULTAR'
  let sufijo = ''
  if (d.enAlquiler && d.alquilerBase) { precio = `$${miles(d.alquilerBase)}`; sufijo = '/MES' }
  else if (d.enVenta && d.valorVenta) { precio = `U$S${miles(d.valorVenta)}` }
  const zona = d.barrio ? `${d.barrio.toUpperCase()} · POSADAS` : 'POSADAS, MISIONES'
  const items: string[] = []
  if (d.superficie) items.push(`${miles(d.superficie)} m²`)
  if (d.dormitorios) items.push(`${d.dormitorios} ${d.dormitorios === 1 ? 'DORMITORIO' : 'DORMITORIOS'}`)
  if (d.banos) items.push(`${d.banos} ${d.banos === 1 ? 'BAÑO' : 'BAÑOS'}`)
  if (d.cochera) items.push('COCHERA')
  // Siempre en 2 líneas como máximo (pedido del cliente)
  const lineas = [items.slice(0, 2).join('  ·  '), items.slice(2, 4).join('  ·  ')].filter(Boolean)
  return { titulo: `${tipo} ${operacion}`, precio, sufijo, zona, lineas }
}

export async function leerFoto(url: string): Promise<Buffer> {
  const m = url.match(/\/uploads\/([^/?#]+)$/)
  if (m) {
    const local = path.join(UPLOADS_DIR, path.basename(m[1]))
    if (fs.existsSync(local)) return fs.readFileSync(local)
  }
  const r = await fetch(url)
  if (!r.ok) throw new Error(`No se pudo leer la foto ${url} (${r.status})`)
  return Buffer.from(await r.arrayBuffer())
}

async function fondoFoto(ctx: SKRSContext2D, foto: Buffer) {
  const b = await sharp(foto).rotate().resize(W, H, { fit: 'cover', position: 'attention' }).png().toBuffer()
  ctx.drawImage(await loadImage(b), 0, 0, W, H)
}

function sombra(ctx: SKRSContext2D, on: boolean) {
  ctx.shadowColor = on ? 'rgba(0,0,0,0.45)' : 'transparent'
  ctx.shadowBlur = on ? 18 : 0
  ctx.shadowOffsetY = on ? 3 : 0
}

function ajustarFuente(ctx: SKRSContext2D, texto: string, fuente: string, max: number, ancho: number) {
  let t = max
  do { ctx.font = `${t}px ${fuente}`; t -= 2 } while (ctx.measureText(texto).width > ancho && t > 20)
}

let logoCache: Awaited<ReturnType<typeof loadImage>> | null = null
async function logo() {
  if (!logoCache) logoCache = await loadImage(fs.readFileSync(LOGO_BLANCO))
  return logoCache
}

async function logoAbajo(ctx: SKRSContext2D) {
  const g = ctx.createLinearGradient(0, H - 300, 0, H)
  g.addColorStop(0, 'rgba(18,18,18,0)'); g.addColorStop(1, 'rgba(18,18,18,0.6)')
  ctx.fillStyle = g; ctx.fillRect(0, H - 300, W, 300)
  const lg = await logo()
  const ancho = 340, alto = (ancho * lg.height) / lg.width
  sombra(ctx, true)
  ctx.drawImage(lg, (W - ancho) / 2, H - 70 - alto, ancho, alto)
  sombra(ctx, false)
}

async function portada(d: DatosPlacasIG, foto: Buffer): Promise<Buffer> {
  const c = createCanvas(W, H)
  const ctx = c.getContext('2d')
  await fondoFoto(ctx, foto)

  // Bloque oscuro parejo detrás del texto, con corte corto hacia la foto
  const g = ctx.createLinearGradient(0, 0, 0, 640)
  g.addColorStop(0, 'rgba(18,18,18,0.94)'); g.addColorStop(0.68, 'rgba(18,18,18,0.86)')
  g.addColorStop(0.86, 'rgba(18,18,18,0.35)'); g.addColorStop(1, 'rgba(18,18,18,0)')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 640)

  const t = textos(d)
  const X = 80, ANCHO = W - 2 * X
  sombra(ctx, true)
  ctx.fillStyle = BLANCO
  ajustarFuente(ctx, t.titulo, 'IGPopMed', 58, ANCHO)
  ctx.fillText(t.titulo, X, 118)

  ctx.fillStyle = ACENTO_REDES
  ctx.font = '44px IGPopBold'
  const wSuf = t.sufijo ? ctx.measureText(t.sufijo).width + 12 : 0
  ajustarFuente(ctx, t.precio, 'IGPopBold', 132, ANCHO - wSuf)
  ctx.fillText(t.precio, X - 4, 245)
  if (t.sufijo) {
    const wp = ctx.measureText(t.precio).width
    ctx.font = '44px IGPopBold'
    ctx.fillText(t.sufijo, X + wp + 12, 245)
  }

  ctx.fillStyle = BLANCO
  ctx.fillRect(X, 280, 240, 4)
  ajustarFuente(ctx, t.zona, 'IGPopMed', 58, ANCHO)
  ctx.fillText(t.zona, X, 358)
  ctx.font = '36px IGPopReg'
  t.lineas.forEach((l, i) => ctx.fillText(l, X, 415 + i * 47))
  sombra(ctx, false)

  await logoAbajo(ctx)
  return c.encode('jpeg', 90)
}

async function fotoLimpia(foto: Buffer): Promise<Buffer> {
  const c = createCanvas(W, H)
  const ctx = c.getContext('2d')
  await fondoFoto(ctx, foto)
  await logoAbajo(ctx)
  return c.encode('jpeg', 90)
}

async function cierre(): Promise<Buffer> {
  const c = createCanvas(W, H)
  const ctx = c.getContext('2d')
  ctx.fillStyle = NEGRO; ctx.fillRect(0, 0, W, H)
  const lg = await logo()
  const ancho = 640, alto = (ancho * lg.height) / lg.width
  const y = 380
  ctx.drawImage(lg, (W - ancho) / 2, y, ancho, alto)
  ctx.fillStyle = GRIS_OSC; ctx.fillRect(W / 2 - 60, y + alto + 90, 120, 2)
  ctx.textAlign = 'center'
  ctx.fillStyle = GRIS; ctx.font = '28px IGPopMed'
  ctx.fillText('CONSULTÁ POR WHATSAPP', W / 2, y + alto + 180)
  ctx.fillStyle = ACENTO_REDES; ctx.font = '64px IGPopBold'
  ctx.fillText('376 541-0765', W / 2, y + alto + 265)
  ctx.fillStyle = GRIS; ctx.font = '30px IGPopReg'
  ctx.fillText('@gutleberyco', W / 2, y + alto + 330)
  ctx.font = '26px IGPopReg'
  ctx.fillText('Posadas, Misiones', W / 2, H - 90)
  return c.encode('jpeg', 90)
}

/** Genera el carrusel completo (JPEG). La primera foto es la portada. */
export async function generarCarruselIG(d: DatosPlacasIG): Promise<Buffer[]> {
  if (d.fotos.length === 0) throw new Error('La propiedad no tiene fotos')
  const fotos = await Promise.all(d.fotos.slice(0, MAX_FOTOS).map(leerFoto))
  const [primera, ...resto] = fotos
  const placas = [await portada(d, primera)]
  for (const f of resto) placas.push(await fotoLimpia(f))
  placas.push(await cierre())
  return placas
}

/** Texto del posteo (editable en el panel antes de publicar) */
export function captionIG(d: DatosPlacasIG & { direccion: string; descripcion?: string | null }): string {
  const t = textos(d)
  const titulo = t.titulo.charAt(0) + t.titulo.slice(1).toLowerCase()
  return [
    `🏠 ${titulo}`,
    `📍 ${d.direccion}${d.barrio ? ` — ${d.barrio}` : ''}, Posadas`,
    t.precio !== 'CONSULTAR' ? `💰 ${t.precio}${t.sufijo ? ' por mes' : ''}` : '',
    t.lineas.length ? `📐 ${t.lineas.join('  ·  ').toLowerCase()}` : '',
    d.descripcion ? `\n${d.descripcion}` : '',
    '',
    '📲 Consultas por WhatsApp al 376 541-0765',
    '',
    `#gutleberyco #posadas #misiones #inmobiliaria #bienesraices #propiedades${d.enAlquiler ? ' #alquiler' : ''}${d.enVenta ? ' #venta' : ''}`,
  ].filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== '')).join('\n')
}
