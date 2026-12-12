/**
 * Plantilla de placas para Instagram — carrusel 4:5 (1080×1350).
 *
 * Diseño aprobado por el cliente (2026-11-27, revisión 2):
 *   1. Portada: primera foto a sangre.
 *      Arriba, sobre bloque oscuro: el NEGOCIO grande ("CASA EN ALQUILER" — es lo que la gente
 *      tiene que detectar al pasar), el precio más chico en celeste suave (OPCIONAL, se elige
 *      en la vista previa), línea y ZONA.
 *      Abajo, sobre degradé oscuro: matriz 4×2 de comodidades con íconos y el logo.
 *   2. Fotos limpias: el resto de las fotos, sin texto, con el logo abajo.
 *   3. Cierre: fondo negro con logo + WhatsApp + Instagram.
 *   El logo completo (wordmark oficial v2) va SIEMPRE abajo y centrado.
 *
 * Instagram solo acepta JPEG para publicar → todas las placas salen en JPEG.
 */
import { createCanvas, loadImage, GlobalFonts, SKRSContext2D, Image } from '@napi-rs/canvas'
import sharp from 'sharp'
import fs from 'fs'
import path from 'path'

const ASSETS = path.join(__dirname, '../../assets')
GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts/Poppins-Regular.ttf'), 'IGPopReg')
GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts/Poppins-Medium.ttf'), 'IGPopMed')
GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts/Poppins-Bold.ttf'), 'IGPopBold')

const LOGO_BLANCO = path.join(ASSETS, 'img/logo-wordmark-blanco.png')
const ICONOS_DIR = path.join(ASSETS, 'icons')
const UPLOADS_DIR = path.join(process.cwd(), 'uploads')

const W = 1080
const H = 1350
const X = 80
const BLANCO = '#F7F7F5'
const GRIS = '#A0A0A0'
const GRIS_OSC = '#2B2B2B'
const NEGRO = '#121212'
/** Gris claro de marca para la línea de barrio debajo de la dirección */
const GRIS_CLARO_PLACA = '#E9E9E7'
/** Acento de redes sociales (precio) — ver brand/brand.config.json → redes.acento */
export const ACENTO_REDES = '#9FD4EC'

/** WhatsApp para redes: el número OFICIAL (entra al CRM y al agente IA) — decisión del cliente 2026-11-29 */
// TEMPORAL (2026-12-09): por unos días el contacto público es el celular de Cintia. Volver al oficial 376 541-0765 / 5493765410765.
export const WHATSAPP_COMERCIAL = '376 471-6705'
export const WHATSAPP_COMERCIAL_LINK = 'https://wa.me/5493764716705'

/** Máximo de Instagram: 10 imágenes por carrusel → portada + 8 fotos + cierre */
const MAX_FOTOS = 9
/** Matriz de comodidades: 4 columnas × 2 filas */
const COLS = 4
const TAM_NEGOCIO = 96
const MAX_COMODIDADES = 8

const TIPO_LABEL: Record<string, string> = {
  CASA: 'CASA', DEPARTAMENTO: 'DEPARTAMENTO', MONOAMBIENTE: 'MONOAMBIENTE', LOCAL: 'LOCAL', TERRENO: 'TERRENO', OFICINA: 'OFICINA',
}

export interface DatosPlacasIG {
  tipo: string
  /** Dirección tal como se cargó (va en la portada, arriba del barrio) */
  direccion?: string | null
  enAlquiler: boolean
  enVenta: boolean
  alquilerBase?: number | null
  valorVenta?: number | null
  barrio?: string | null
  superficie?: number | null
  loteFrente?: number | null
  loteFondo?: number | null
  dormitorios?: number | null
  banos?: number | null
  cochera?: boolean | null
  amenities?: string[]
  fotos: string[] // URLs públicas (las del sistema se leen directo del disco)
}

export interface OpcionesPlacasIG {
  /** Si va el precio en la portada (default: sí) */
  mostrarPrecio?: boolean
}

interface Comodidad { icono: string; texto: string }

const miles = (n: number) => Math.round(n).toLocaleString('es-AR')
const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Ícono para una comodidad escrita libremente (si no hay uno específico, un check) */
function iconoPara(texto: string): string {
  const t = sinTildes(texto)
  const reglas: [RegExp, string][] = [
    [/pileta|piscina/, 'pileta'], [/parrilla|quincho|asador/, 'parrilla'],
    [/jardin|patio|parque|verde/, 'jardin'], [/balcon|terraza/, 'balcon'],
    [/cochera|garage|garaje|estacionamiento/, 'cochera'],
    [/segur|porter|vigil|alarma|camara/, 'seguridad'], [/amueb/, 'amueblado'],
    [/ascensor/, 'ascensor'], [/aire|split/, 'aire'], [/calefac|estufa|losa radiante/, 'calefaccion'],
    [/gimnasio|gym/, 'gimnasio'], [/\bsum\b|salon/, 'sum'],
  ]
  return reglas.find(([re]) => re.test(t))?.[1] ?? 'check'
}

function contenido(d: DatosPlacasIG) {
  const tipo = TIPO_LABEL[d.tipo] ?? d.tipo.toUpperCase()
  const operacion = d.enAlquiler && d.enVenta ? 'EN ALQUILER Y VENTA' : d.enVenta ? 'EN VENTA' : 'EN ALQUILER'
  // El precio mostrado prioriza alquiler; la venta se publica en dólares
  let precio: string | null = null
  let sufijo = ''
  if (d.enAlquiler && d.alquilerBase) { precio = `$${miles(d.alquilerBase)}`; sufijo = '/MES' }
  else if (d.enVenta && d.valorVenta) { precio = `U$S${miles(d.valorVenta)}` }
  const zona = d.barrio ? `${d.barrio.toUpperCase()} · POSADAS` : 'POSADAS, MISIONES'

  // Datos de la ficha primero, después las comodidades cargadas (sin repetir), hasta 8
  const comodidades: Comodidad[] = []
  if (d.superficie) comodidades.push({ icono: 'superficie', texto: `${miles(d.superficie)} m²` })
  if (d.loteFrente && d.loteFondo) {
    const m = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 })
    comodidades.push({ icono: 'superficie', texto: `Lote ${m(d.loteFrente)} × ${m(d.loteFondo)} m` })
  }
  if (d.dormitorios) comodidades.push({ icono: 'dormitorio', texto: `${d.dormitorios} ${d.dormitorios === 1 ? 'dormitorio' : 'dormitorios'}` })
  if (d.banos) comodidades.push({ icono: 'bano', texto: `${d.banos} ${d.banos === 1 ? 'baño' : 'baños'}` })
  if (d.cochera) comodidades.push({ icono: 'cochera', texto: 'Cochera' })
  for (const a of d.amenities ?? []) {
    const icono = iconoPara(a)
    if (icono === 'cochera' && d.cochera) continue
    if (comodidades.some((c) => sinTildes(c.texto) === sinTildes(a))) continue
    comodidades.push({ icono, texto: a })
  }
  return { negocio: `${tipo} ${operacion}`, tipo, operacion, precio, sufijo, zona, comodidades: comodidades.slice(0, MAX_COMODIDADES) }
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

/**
 * Formatos: feed 4:5 y historia 9:16. En historias Instagram tapa arriba (barra de perfil)
 * y abajo (caja de respuesta), así que el contenido se corre hacia adentro.
 */
const FORMATOS = {
  feed: { h: 1350, arriba: 0, abajo: 64 },
  historia: { h: 1920, arriba: 200, abajo: 250 },
  /** Catálogo de WhatsApp: cuadrada (WhatsApp muestra las miniaturas recortadas al cuadrado) */
  cuadrada: { h: 1080, arriba: -30, abajo: 20 },
} as const
type Formato = keyof typeof FORMATOS

/**
 * Foto de fondo de la placa.
 * - Vertical o cuadrada: llena todo el cuadro (el recorte es mínimo).
 * - Horizontal: va ENTERA, centrada, y arriba/abajo se rellena con la misma foto
 *   desenfocada y oscurecida. Llenando, una foto 4:3 perdía 40 % del ancho en el feed
 *   y casi 60 % en historias (se veía "con zoom" y cortaba la marca de agua).
 */
async function fondoFoto(ctx: SKRSContext2D, foto: Buffer, h = H) {
  const rot = await sharp(foto).rotate().toBuffer()
  const { width: fw = W, height: fh = h } = await sharp(rot).metadata()
  if (fw / fh <= 1.05) {
    const b = await sharp(rot).resize(W, h, { fit: 'cover', position: 'attention' }).png().toBuffer()
    ctx.drawImage(await loadImage(b), 0, 0, W, h)
    return
  }
  const fondo = await sharp(rot).resize(W, h, { fit: 'cover' }).blur(40).modulate({ brightness: 0.55 }).png().toBuffer()
  ctx.drawImage(await loadImage(fondo), 0, 0, W, h)
  const s = Math.min(W / fw, h / fh)
  const dw = Math.round(fw * s), dh = Math.round(fh * s)
  const img = await loadImage(await sharp(rot).resize(dw, dh).png().toBuffer())
  ctx.drawImage(img, Math.round((W - dw) / 2), Math.round((h - dh) / 2), dw, dh)
}

function sombra(ctx: SKRSContext2D, on: boolean) {
  ctx.shadowColor = on ? 'rgba(0,0,0,0.45)' : 'transparent'
  ctx.shadowBlur = on ? 18 : 0
  ctx.shadowOffsetY = on ? 3 : 0
}

/** Texto en una línea si entra (achicando hasta `min`); si no, en dos líneas a tamaño `min` */
function partirEnLineas(ctx: SKRSContext2D, texto: string, fuente: string, max: number, min: number, ancho: number): string[] {
  ajustarFuente(ctx, texto, fuente, max, ancho, min)
  if (ctx.measureText(texto).width <= ancho) return [texto]
  ctx.font = `${min}px ${fuente}`
  const palabras = texto.split(/\s+/)
  let a = ''
  let i = 0
  for (; i < palabras.length; i++) {
    const prueba = a ? `${a} ${palabras[i]}` : palabras[i]
    if (ctx.measureText(prueba).width > ancho && a) break
    a = prueba
  }
  const b = palabras.slice(i).join(' ')
  if (b) ajustarFuente(ctx, b, fuente, min, ancho, 24)
  ctx.font = `${min}px ${fuente}`
  return b ? [a, b] : [a]
}

function ajustarFuente(ctx: SKRSContext2D, texto: string, fuente: string, max: number, ancho: number, min = 20) {
  let t = max
  do { ctx.font = `${t}px ${fuente}`; t -= 2 } while (ctx.measureText(texto).width > ancho && t > min)
}

let logoCache: Image | null = null
async function logo(): Promise<Image> {
  if (!logoCache) logoCache = await loadImage(fs.readFileSync(LOGO_BLANCO))
  return logoCache
}

const iconoCache = new Map<string, Image>()
async function icono(nombre: string): Promise<Image> {
  const clave = `${nombre}`
  const enCache = iconoCache.get(clave)
  if (enCache) return enCache
  const archivo = path.join(ICONOS_DIR, `${nombre}.svg`)
  const svg = fs.readFileSync(fs.existsSync(archivo) ? archivo : path.join(ICONOS_DIR, 'check.svg'), 'utf8')
    .replace(/stroke="#[0-9A-Fa-f]+"/, `stroke="${BLANCO}"`)
  const img = await loadImage(Buffer.from(svg))
  iconoCache.set(clave, img)
  return img
}

function degradeArriba(ctx: SKRSContext2D, alto: number) {
  // Bloque oscuro parejo detrás del texto, con corte corto hacia la foto
  const g = ctx.createLinearGradient(0, 0, 0, alto)
  g.addColorStop(0, 'rgba(18,18,18,0.94)'); g.addColorStop(0.7, 'rgba(18,18,18,0.86)')
  g.addColorStop(0.87, 'rgba(18,18,18,0.35)'); g.addColorStop(1, 'rgba(18,18,18,0)')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, alto)
}

function degradeAbajo(ctx: SKRSContext2D, alto: number, opacidad: number, h = H) {
  const g = ctx.createLinearGradient(0, h - alto, 0, h)
  g.addColorStop(0, 'rgba(18,18,18,0)')
  g.addColorStop(0.3, `rgba(18,18,18,${opacidad * 0.75})`)
  g.addColorStop(1, `rgba(18,18,18,${opacidad})`)
  ctx.fillStyle = g; ctx.fillRect(0, h - alto, W, alto)
}

async function dibujarLogo(ctx: SKRSContext2D, h = H, margenAbajo = 64) {
  const lg = await logo()
  const ancho = 340, alto = (ancho * lg.height) / lg.width
  sombra(ctx, true)
  ctx.drawImage(lg, (W - ancho) / 2, h - margenAbajo - alto, ancho, alto)
  sombra(ctx, false)
}

/** Reparte las comodidades en filas parejas de hasta 4 (5 → 3+2, 6 → 3+3, 7 → 4+3) */
function filasMatriz(n: number): number[] {
  if (n <= COLS) return n > 0 ? [n] : []
  const arriba = Math.ceil(n / 2)
  return [arriba, n - arriba]
}

/** Matriz de hasta 4×2: ícono arriba, texto abajo; cada fila centrada */
async function matrizComodidades(ctx: SKRSContext2D, items: Comodidad[], yInicio: number) {
  const anchoCelda = (W - 2 * X) / COLS
  const altoFila = 128
  const filas = filasMatriz(items.length)
  ctx.textAlign = 'center'
  for (let i = 0; i < items.length; i++) {
    const fila = i < filas[0] ? 0 : 1
    const col = fila === 0 ? i : i - filas[0]
    const enFila = filas[fila]
    const margen = ((COLS - enFila) * anchoCelda) / 2
    const cx = X + margen + col * anchoCelda + anchoCelda / 2
    const y = yInicio + fila * altoFila
    sombra(ctx, true)
    ctx.drawImage(await icono(items[i].icono), cx - 24, y, 48, 48)
    ctx.fillStyle = BLANCO
    const texto = items[i].texto
    ajustarFuente(ctx, texto, 'IGPopMed', 27, anchoCelda - 16, 22)
    if (ctx.measureText(texto).width <= anchoCelda - 16) {
      ctx.fillText(texto, cx, y + 86)
    } else {
      // No entra ni achicando: se parte en 2 renglones
      const palabras = texto.split(' ')
      const mitad = Math.ceil(palabras.length / 2)
      ctx.fillText(palabras.slice(0, mitad).join(' '), cx, y + 80)
      ctx.fillText(palabras.slice(mitad).join(' '), cx, y + 108)
    }
    sombra(ctx, false)
  }
  ctx.textAlign = 'left'
}

async function portada(d: DatosPlacasIG, foto: Buffer, op: OpcionesPlacasIG, formato: Formato = 'feed'): Promise<Buffer> {
  const f = FORMATOS[formato]
  const c = createCanvas(W, f.h)
  const ctx = c.getContext('2d')
  await fondoFoto(ctx, foto, f.h)

  const t = contenido(d)
  const conPrecio = op.mostrarPrecio !== false && !!t.precio
  const ANCHO = W - 2 * X

  // ── Arriba: negocio / precio / línea / zona ──
  // El negocio va siempre grande: si no entra en una línea, se parte en dos (tipo / operación)
  ctx.font = `${TAM_NEGOCIO}px IGPopBold`
  const lineasNegocio = ctx.measureText(t.negocio).width <= ANCHO ? [t.negocio] : [t.tipo, t.operacion]
  degradeArriba(ctx, f.arriba + (conPrecio ? 520 : 430) + (lineasNegocio.length - 1) * 100 + (d.direccion?.trim() ? 120 : 0))
  sombra(ctx, true)
  ctx.fillStyle = BLANCO
  let y = f.arriba + 150
  lineasNegocio.forEach((l, i) => {
    ajustarFuente(ctx, l, 'IGPopBold', TAM_NEGOCIO, ANCHO)
    if (i > 0) y += 100
    ctx.fillText(l, X - 3, y)
  })

  if (conPrecio && t.precio) {
    y += 92
    ctx.fillStyle = ACENTO_REDES
    ctx.font = '36px IGPopBold'
    const wSuf = t.sufijo ? ctx.measureText(t.sufijo).width + 10 : 0
    ajustarFuente(ctx, t.precio, 'IGPopBold', 76, ANCHO - wSuf)
    ctx.fillText(t.precio, X - 2, y)
    if (t.sufijo) {
      const wp = ctx.measureText(t.precio).width
      ctx.font = '36px IGPopBold'
      ctx.fillText(t.sufijo, X + wp + 10, y)
    }
  }

  ctx.fillStyle = BLANCO
  ctx.fillRect(X, y + 38, 240, 4)
  // Dirección (lo que se cargó) y abajo barrio · Posadas. Si la dirección es larga, va en dos líneas.
  let yz = y + 108
  const dir = d.direccion?.trim()
  if (dir) {
    for (const l of partirEnLineas(ctx, dir, 'IGPopMed', 50, 38, ANCHO)) {
      ctx.fillText(l, X, yz)
      yz += 58
    }
    ctx.fillStyle = GRIS_CLARO_PLACA
    ajustarFuente(ctx, t.zona, 'IGPopReg', 36, ANCHO)
    ctx.fillText(t.zona, X, yz - 4)
    ctx.fillStyle = BLANCO
  } else {
    ajustarFuente(ctx, t.zona, 'IGPopMed', 50, ANCHO)
    ctx.fillText(t.zona, X, yz)
  }
  sombra(ctx, false)

  // ── Abajo: matriz de comodidades + logo ──
  const filas = filasMatriz(t.comodidades.length).length
  const altoMatriz = filas * 128
  const yMatriz = f.h - f.abajo - 92 - 40 - altoMatriz // logo (~92) + aire
  degradeAbajo(ctx, altoMatriz + 270 + f.abajo + (formato === 'historia' ? 220 : 0), 0.9, f.h)
  if (filas > 0) await matrizComodidades(ctx, t.comodidades, yMatriz)
  if (formato === 'historia') {
    // Referencia de contacto: el sticker de enlace (que la API no permite) se pone encima desde la app
    sombra(ctx, true)
    ctx.textAlign = 'center'
    ctx.fillStyle = ACENTO_REDES
    ctx.font = '34px IGPopBold'
    ctx.fillText(`CONTACTO · WHATSAPP ${WHATSAPP_COMERCIAL}`, W / 2, yMatriz - 70)
    ctx.textAlign = 'left'
    sombra(ctx, false)
  }
  await dibujarLogo(ctx, f.h, f.abajo)

  return c.encode('jpeg', 90)
}

async function fotoLimpia(foto: Buffer): Promise<Buffer> {
  const c = createCanvas(W, H)
  const ctx = c.getContext('2d')
  await fondoFoto(ctx, foto)
  degradeAbajo(ctx, 300, 0.6)
  await dibujarLogo(ctx)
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
  ctx.fillText(WHATSAPP_COMERCIAL, W / 2, y + alto + 265)
  ctx.fillStyle = GRIS; ctx.font = '30px IGPopReg'
  ctx.fillText('gutleberyco.com  ·  @gutleberyco', W / 2, y + alto + 330)
  ctx.font = '26px IGPopReg'
  ctx.fillText('Posadas, Misiones', W / 2, H - 90)
  return c.encode('jpeg', 90)
}

/** Solo la portada del carrusel (4:5) — la que se manda por WhatsApp (catálogo, CRM) */
export async function generarPortadaIG(d: DatosPlacasIG, op: OpcionesPlacasIG = {}): Promise<Buffer> {
  if (d.fotos.length === 0) throw new Error('La propiedad no tiene fotos')
  return portada(d, await leerFoto(d.fotos[0]), op)
}

/** Una foto del carrusel, limpia con el logo (4:5) */
export async function generarFotoIG(url: string): Promise<Buffer> {
  return fotoLimpia(await leerFoto(url))
}

/** Portada cuadrada (1080×1080) para el catálogo de WhatsApp */
export async function generarPortadaCuadradaIG(d: DatosPlacasIG, op: OpcionesPlacasIG = {}): Promise<Buffer> {
  if (d.fotos.length === 0) throw new Error('La propiedad no tiene fotos')
  return portada(d, await leerFoto(d.fotos[0]), op, 'cuadrada')
}

/** Historia 9:16 (1080×1920): la misma portada, adaptada a las zonas seguras de historias */
export async function generarHistoriaIG(d: DatosPlacasIG, op: OpcionesPlacasIG = {}): Promise<Buffer> {
  if (d.fotos.length === 0) throw new Error('La propiedad no tiene fotos')
  return portada(d, await leerFoto(d.fotos[0]), op, 'historia')
}

/** Genera el carrusel completo (JPEG). La primera foto es la portada. */
export async function generarCarruselIG(d: DatosPlacasIG, op: OpcionesPlacasIG = {}): Promise<Buffer[]> {
  if (d.fotos.length === 0) throw new Error('La propiedad no tiene fotos')
  const fotos = await Promise.all(d.fotos.slice(0, MAX_FOTOS).map(leerFoto))
  const [primera, ...resto] = fotos
  const placas = [await portada(d, primera, op)]
  for (const f of resto) placas.push(await fotoLimpia(f))
  placas.push(await cierre())
  return placas
}

/** Texto del posteo (editable en el panel antes de publicar) */
export function captionIG(
  d: DatosPlacasIG & { direccion: string; descripcion?: string | null },
  op: OpcionesPlacasIG = {},
): string {
  const t = contenido(d)
  const negocio = t.negocio.charAt(0) + t.negocio.slice(1).toLowerCase()
  const conPrecio = op.mostrarPrecio !== false && !!t.precio
  return [
    `🏠 ${negocio}`,
    `📍 ${d.direccion}${d.barrio ? ` — ${d.barrio}` : ''}, Posadas`,
    conPrecio ? `💰 ${t.precio}${t.sufijo ? ' por mes' : ''}` : '',
    t.comodidades.length ? `✔️ ${t.comodidades.map((c) => c.texto).join(' · ')}` : '',
    d.descripcion ? `\n${d.descripcion}` : '',
    '',
    `📲 Consultas por WhatsApp al ${WHATSAPP_COMERCIAL}`,
    '',
    `#gutleberyco #posadas #misiones #inmobiliaria #bienesraices #propiedades${d.enAlquiler ? ' #alquiler' : ''}${d.enVenta ? ' #venta' : ''}`,
  ].filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== '')).join('\n')
}
