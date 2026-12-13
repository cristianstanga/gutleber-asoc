/**
 * API pública del sitio web de la inmobiliaria (sin auth).
 * Consumida por el frontend público (apps/web-publico), NO por el panel interno.
 *
 * GET /api/public/propiedades           → listado (filtros: operacion, tipo, barrio, precioMin, precioMax, dormitorios, destacada)
 * GET /api/public/propiedades/:id       → ficha completa + similares
 * GET /api/public/config                → contacto, redes, textos institucionales
 * GET /api/public/blog                  → posts publicados
 * GET /api/public/blog/:slug            → post publicado por slug
 */

import { Router } from 'express'
import { prisma } from '../index'
import { TipoVinculo } from '@prisma/client'
import { CLAVES_CONFIG, DEFAULTS } from './config'
import sharp from 'sharp'
import { leerFoto } from '../services/placas-ig'
import { generarTarjetaCuadrada } from '../services/tarjeta'

const router = Router()

const includePublico = {
  imagenes: { orderBy: { orden: 'asc' as const } },
  videos: { orderBy: { orden: 'asc' as const } },
  tours360: { orderBy: { orden: 'asc' as const } },
  vinculos: { where: { activo: true }, select: { tipo: true } },
}

// Campos que se pueden mostrar en el sitio. NUNCA exponer notas internas, propietario,
// vínculos, datos de índice/administración ni métricas internas.
const CAMPOS_PUBLICOS = [
  'id', 'direccion', 'tipo', 'superficie', 'loteFrente', 'loteFondo', 'dormitorios', 'banos', 'cochera', 'antiguedad', 'piso',
  'enAlquiler', 'enVenta', 'alquilerBase', 'valorVenta', 'descripcion', 'entorno', 'destacada', 'amenities',
  'lat', 'lng', 'barrio', 'imagenes', 'videos', 'tours360',
] as const
function aPublico<T extends Record<string, unknown>>(p: T) {
  return Object.fromEntries(CAMPOS_PUBLICOS.filter((k) => k in p).map((k) => [k, p[k]]))
}

// Filtra solo las que están realmente disponibles (misma regla que el catálogo de WhatsApp)
function filtrarDisponibles<T extends { enAlquiler: boolean; enVenta: boolean; vinculos: { tipo: TipoVinculo }[] }>(props: T[]) {
  return props.filter((p) => {
    const disponibleAlquiler = p.enAlquiler && !p.vinculos.some((v) => v.tipo === TipoVinculo.ALQUILER)
    const disponibleVenta    = p.enVenta    && !p.vinculos.some((v) => v.tipo === TipoVinculo.VENTA)
    return disponibleAlquiler || disponibleVenta
  })
}

// ─── Propiedades ────────────────────────────────────────────────────────────

router.get('/propiedades', async (req, res) => {
  const { operacion, tipo, barrio, precioMin, precioMax, dormitorios, destacada } = req.query as Record<string, string>

  const where: any = { publicadaWeb: true, OR: [{ enAlquiler: true }, { enVenta: true }] }
  if (operacion === 'venta') where.enVenta = true
  if (operacion === 'alquiler') where.enAlquiler = true
  if (tipo) where.tipo = tipo
  if (barrio) where.barrio = { contains: barrio, mode: 'insensitive' }
  if (dormitorios) where.dormitorios = { gte: Number(dormitorios) }
  if (destacada === 'true') where.destacada = true

  const campoPrecio = operacion === 'alquiler' ? 'alquilerBase' : 'valorVenta'
  if (precioMin) where[campoPrecio] = { ...where[campoPrecio], gte: Number(precioMin) }
  if (precioMax) where[campoPrecio] = { ...where[campoPrecio], lte: Number(precioMax) }

  const propiedades = await prisma.propiedad.findMany({
    where,
    include: includePublico,
    orderBy: { createdAt: 'desc' },
  })

  res.json(filtrarDisponibles(propiedades).map(aPublico))
})

router.get('/propiedades/:id', async (req, res) => {
  const prop = await prisma.propiedad.findUnique({
    where: { id: req.params.id },
    include: includePublico,
  })
  if (!prop) return res.status(404).json({ error: 'Propiedad no encontrada' })
  if (!prop.publicadaWeb) return res.status(404).json({ error: 'Propiedad no disponible' })
  if (!filtrarDisponibles([prop]).length) return res.status(404).json({ error: 'Propiedad no disponible' })

  prisma.propiedad.update({ where: { id: prop.id }, data: { vistas: { increment: 1 } } }).catch(() => {})

  const similaresRaw = await prisma.propiedad.findMany({
    where: {
      id: { not: prop.id },
      tipo: prop.tipo,
      publicadaWeb: true,
      OR: [{ enAlquiler: true }, { enVenta: true }],
      ...(prop.barrio ? { barrio: prop.barrio } : {}),
    },
    include: includePublico,
    take: 6,
  })

  res.json({ ...aPublico(prop), similares: filtrarDisponibles(similaresRaw).slice(0, 3).map(aPublico) })
})

// ─── Config institucional ───────────────────────────────────────────────────
// Expone solo las claves relevantes para el sitio público (no todo ConfigSistema
// — hay claves internas como requisitos de alquiler para uso del agente IA/CRM).

const CLAVES_PUBLICAS = [
  CLAVES_CONFIG.CONTACTO_TELEFONO,
  CLAVES_CONFIG.CONTACTO_WHATSAPP,
  CLAVES_CONFIG.CONTACTO_EMAIL,
  CLAVES_CONFIG.INSTAGRAM_USUARIO,
  CLAVES_CONFIG.TEXTO_NOSOTROS,
  CLAVES_CONFIG.TEXTO_SERVICIOS,
  CLAVES_CONFIG.HORARIOS_ATENCION,
]

// ── Vista previa al compartir (WhatsApp, Facebook, etc.) ────────────────────
// El sitio es una SPA: los robots que arman la vista previa no ejecutan JS y verían el título
// genérico. nginx desvía a estos robots (por user-agent) de /propiedad/<slug> hacia acá.
const SITIO = 'https://gutleberyco.com'
const TIPO_OG: Record<string, string> = {
  CASA: 'Casa', DEPARTAMENTO: 'Departamento', MONOAMBIENTE: 'Monoambiente', LOCAL: 'Local comercial', TERRENO: 'Terreno', OFICINA: 'Oficina',
}
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

router.get('/og/propiedad/:slug', async (req, res) => {
  const id = req.params.slug.split('-').pop() ?? req.params.slug
  const prop = await prisma.propiedad.findFirst({
    where: { id, publicadaWeb: true },
    include: { imagenes: { orderBy: { orden: 'asc' }, take: 1 } },
  })
  const url = `${SITIO}/propiedad/${encodeURIComponent(req.params.slug)}`
  if (!prop) return res.redirect(302, SITIO)
  const op = prop.enAlquiler && prop.enVenta ? 'en alquiler y venta' : prop.enVenta ? 'en venta' : 'en alquiler'
  const dorm = prop.dormitorios ? ` ${prop.dormitorios} ${prop.dormitorios === 1 ? 'dormitorio' : 'dormitorios'}` : ''
  const titulo = `${TIPO_OG[prop.tipo] ?? prop.tipo}${dorm} ${op}${prop.barrio?.trim() ? ` — ${prop.barrio.trim()}` : ''}`
  const miles = (n: number) => Math.round(n).toLocaleString('es-AR')
  const precio = prop.enVenta && prop.valorVenta ? `U$S ${miles(prop.valorVenta)}` : prop.enAlquiler && prop.alquilerBase ? `$${miles(prop.alquilerBase)}/mes` : ''
  const desc = [precio, `${prop.direccion}, Posadas`, prop.descripcion?.slice(0, 120)].filter(Boolean).join(' · ')
  const img = prop.imagenes.length ? `${SITIO}/api/public/og/imagen/${prop.id}.jpg` : `${SITIO}/logo-horizontal.svg`
  res.set('Cache-Control', 'public, max-age=600')
  res.send(`<!doctype html><html lang="es"><head><meta charset="utf-8">
<title>${esc(titulo)} | Gutleber &amp; Co.</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:site_name" content="Gutleber &amp; Co. Bienes Raíces">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(url)}">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${img}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0; url=${esc(url)}">
</head><body><a href="${esc(url)}">${esc(titulo)}</a></body></html>`)
})

// Primera foto liviana (1200×630) para la vista previa: WhatsApp no muestra imágenes pesadas
router.get('/og/imagen/:id.jpg', async (req, res) => {
  const prop = await prisma.propiedad.findFirst({
    where: { id: req.params.id, publicadaWeb: true },
    include: { imagenes: { orderBy: { orden: 'asc' }, take: 1 } },
  })
  if (!prop?.imagenes.length) return res.status(404).end()
  try {
    const out = await sharp(await leerFoto(prop.imagenes[0].url)).rotate()
      .resize(req.query.cuadrada ? 1080 : 1200, req.query.cuadrada ? 1080 : 630, { fit: 'cover', position: 'attention' })
      .jpeg({ quality: 80 }).toBuffer()
    res.set('Content-Type', 'image/jpeg')
    res.set('Cache-Control', 'public, max-age=86400')
    res.send(out)
  } catch {
    res.status(500).end()
  }
})

// Imagen principal del catálogo de WhatsApp: la portada con el diseño de Instagram, cuadrada
router.get('/catalogo/imagen/:id.jpg', async (req, res) => {
  const prop = await prisma.propiedad.findFirst({
    where: { id: req.params.id, publicadaWeb: true },
    include: { imagenes: { orderBy: { orden: 'asc' }, take: 1 } },
  })
  if (!prop?.imagenes.length) return res.status(404).end()
  try {
    const out = await generarTarjetaCuadrada(prop, prop.imagenes[0].url)
    res.set('Content-Type', 'image/jpeg')
    res.set('Cache-Control', 'public, max-age=86400')
    res.send(out)
  } catch {
    res.status(500).end()
  }
})

// ── API de conversiones de Meta: el sitio manda acá cada evento (además del píxel del navegador) ──
// Mismo event_id que el píxel → Meta los une. Solo llega si la persona aceptó las cookies de medición.
const EVENTOS_PERMITIDOS = new Set(['PageView', 'ViewContent', 'Search', 'Contact', 'Lead', 'Compartir'])
const CAMPOS_DATOS = ['content_ids', 'content_type', 'content_category', 'value', 'currency', 'search_string']
router.post('/evento', async (req, res) => {
  res.status(204).end()
  const token = process.env.META_PIXEL_TOKEN
  const pixel = process.env.META_PIXEL_ID || '1632336601543491'
  const { nombre, eventId, datos, url, fbp, fbc } = req.body ?? {}
  if (!token || !EVENTOS_PERMITIDOS.has(nombre) || typeof url !== 'string' || !url.startsWith(SITIO)) return
  const custom = Object.fromEntries(Object.entries(datos ?? {}).filter(([k]) => CAMPOS_DATOS.includes(k)))
  const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress
  try {
    const r = await fetch(`https://graph.facebook.com/v25.0/${pixel}/events?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: [{
          event_name: nombre,
          event_time: Math.floor(Date.now() / 1000),
          event_id: String(eventId ?? ''),
          event_source_url: url,
          action_source: 'website',
          user_data: { client_ip_address: ip, client_user_agent: req.headers['user-agent'], ...(fbp ? { fbp } : {}), ...(fbc ? { fbc } : {}) },
          ...(Object.keys(custom).length ? { custom_data: custom } : {}),
        }],
      }),
    })
    if (!r.ok) console.warn('⚠️ API de conversiones:', r.status, (await r.text()).slice(0, 300))
  } catch (err) {
    console.warn('⚠️ API de conversiones no disponible', err)
  }
})

router.get('/config', async (_req, res) => {
  const items = await prisma.configSistema.findMany({ where: { clave: { in: CLAVES_PUBLICAS } } })
  const mapa: Record<string, string> = {}
  for (const clave of CLAVES_PUBLICAS) mapa[clave] = DEFAULTS[clave] ?? ''
  for (const item of items) if (item.valor.trim()) mapa[item.clave] = item.valor // vacío → texto por defecto
  res.json(mapa)
})

// ─── Blog ────────────────────────────────────────────────────────────────────

router.get('/blog', async (_req, res) => {
  const posts = await prisma.blogPost.findMany({
    where: { publicado: true },
    orderBy: { publicadoEn: 'desc' },
    select: { id: true, titulo: true, slug: true, resumen: true, imagenPortada: true, publicadoEn: true },
  })
  res.json(posts)
})

router.get('/blog/:slug', async (req, res) => {
  const post = await prisma.blogPost.findUnique({ where: { slug: req.params.slug } })
  if (!post || !post.publicado) return res.status(404).json({ error: 'Post no encontrado' })
  res.json(post)
})

export default router
