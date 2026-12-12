/**
 * Catálogo oficial de WhatsApp (Meta Commerce) — "Propiedades Gutleber & Co."
 *
 * Mantiene el catálogo del número oficial igual a lo DISPONIBLE y PUBLICADO en el sitio:
 *   - publicadaWeb + (en alquiler sin contrato activo de alquiler, o en venta sin vínculo de venta activo)
 *   - con al menos una foto y un precio cargado
 * Todo lo demás se borra del catálogo. Cada propiedad es un "producto" con foto, precio y link a su ficha.
 *
 * Variables: META_CATALOGO_ID (id del catálogo), WHATSAPP_ACCESS_TOKEN (necesita catalog_management).
 * META_CATALOGO_SOLO=<id de propiedad>: modo prueba, sincroniza solo esa propiedad.
 */
import { prisma, logger } from '../index'
import { TipoVinculo } from '@prisma/client'

const GRAPH = 'https://graph.facebook.com/v25.0'
const SITIO = 'https://gutleberyco.com'

const TIPO: Record<string, string> = {
  CASA: 'Casa', DEPARTAMENTO: 'Departamento', MONOAMBIENTE: 'Monoambiente', LOCAL: 'Local comercial', TERRENO: 'Terreno', OFICINA: 'Oficina',
}
const miles = (n: number) => Math.round(n).toLocaleString('es-AR')
const m = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 })
const slugify = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

export function catalogoConfigurado(): boolean {
  return !!(process.env.META_CATALOGO_ID && process.env.WHATSAPP_ACCESS_TOKEN)
}

async function graph(path: string, init?: { method?: string; body?: unknown }) {
  const r = await fetch(`${GRAPH}/${path}`, {
    method: init?.method ?? 'GET',
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  })
  const data = (await r.json()) as Record<string, unknown>
  if (!r.ok) {
    const err = (data.error as { message?: string } | undefined)?.message ?? `HTTP ${r.status}`
    throw new Error(`Meta catálogo: ${err}`)
  }
  return data
}

type Prop = Awaited<ReturnType<typeof propiedadesParaCatalogo>>[number]

async function propiedadesParaCatalogo() {
  const props = await prisma.propiedad.findMany({
    where: { publicadaWeb: true, OR: [{ enAlquiler: true }, { enVenta: true }] },
    include: {
      imagenes: { orderBy: { orden: 'asc' }, take: 19 },
      vinculos: { where: { activo: true }, select: { tipo: true } },
    },
  })
  return props.filter((p) => {
    const alq = p.enAlquiler && !p.vinculos.some((v) => v.tipo === TipoVinculo.ALQUILER)
    const vta = p.enVenta && !p.vinculos.some((v) => v.tipo === TipoVinculo.VENTA)
    return (alq || vta) && p.imagenes.length > 0
  })
}

/** Datos del producto para Meta (formato de feed). null si falta el precio. */
function producto(p: Prop) {
  const vta = p.enVenta && !p.vinculos.some((v) => v.tipo === TipoVinculo.VENTA) && !!p.valorVenta
  const alq = p.enAlquiler && !p.vinculos.some((v) => v.tipo === TipoVinculo.ALQUILER) && !!p.alquilerBase
  if (!vta && !alq) return null
  const operacion = vta ? 'en venta' : 'en alquiler'
  const dorm = p.dormitorios ? ` ${p.dormitorios} ${p.dormitorios === 1 ? 'dormitorio' : 'dormitorios'}` : ''
  const barrio = p.barrio?.trim()
  const titulo = `${TIPO[p.tipo] ?? p.tipo}${dorm} ${operacion}${barrio ? ` — ${barrio}` : ''}`
  const datos: string[] = []
  if (p.superficie) datos.push(`${miles(p.superficie)} m²`)
  if (p.loteFrente && p.loteFondo) datos.push(`lote ${m(p.loteFrente)} × ${m(p.loteFondo)} m`)
  if (p.dormitorios) datos.push(`${p.dormitorios} dorm.`)
  if (p.banos) datos.push(`${p.banos} ${p.banos === 1 ? 'baño' : 'baños'}`)
  if (p.cochera) datos.push('cochera')
  const precioTexto = vta ? `U$S ${miles(p.valorVenta!)}` : `$${miles(p.alquilerBase!)} por mes`
  const descripcion = [
    `📍 ${p.direccion}${barrio ? `, ${barrio}` : ''}, Posadas`,
    `💰 ${precioTexto}`,
    datos.length ? `🏠 ${datos.join(' · ')}` : '',
    p.amenities.length ? `✔️ ${p.amenities.slice(0, 8).join(' · ')}` : '',
    p.descripcion?.trim() ? `\n${p.descripcion.trim()}` : '',
    '\nConsultá disponibilidad y visitas por este chat.',
  ].filter(Boolean).join('\n')
  return {
    id: p.id,
    title: titulo.slice(0, 150),
    description: descripcion.slice(0, 5000),
    availability: 'in stock',
    condition: 'used',
    price: vta ? `${Math.round(p.valorVenta!)}.00 USD` : `${Math.round(p.alquilerBase!)}.00 ARS`,
    link: `${SITIO}/propiedad/${slugify(titulo)}-${p.id}`,
    // Principal: la placa con el diseño de Instagram (v= fuerza a Meta a bajarla de nuevo si cambia algo).
    // Adicionales: todas las fotos de la propiedad.
    image_link: `${SITIO}/api/public/catalogo/imagen/${p.id}.jpg?v=${p.updatedAt.getTime()}`,
    // Después de la placa, todas las fotos en el orden del sistema (Meta acepta hasta 20 imágenes en total)
    additional_image_link: p.imagenes.map((i) => (i.url.startsWith('http') ? i.url : `${SITIO}${i.url}`)),
    brand: 'Gutleber & Co.',
  }
}

export interface ResultadoCatalogo {
  publicadas: string[]
  sinPrecio: string[]
  borradas: number
  modoPrueba: boolean
}

let corriendo = false

/** Deja el catálogo igual a lo disponible: crea/actualiza lo que va y borra lo que ya no. */
export async function sincronizarCatalogoMeta(): Promise<ResultadoCatalogo> {
  if (!catalogoConfigurado()) throw new Error('Falta META_CATALOGO_ID o el token de Meta')
  const catalogo = process.env.META_CATALOGO_ID!
  const solo = process.env.META_CATALOGO_SOLO?.trim()

  let props = await propiedadesParaCatalogo()
  if (solo) props = props.filter((p) => p.id === solo)

  const sinPrecio: string[] = []
  const items = props.flatMap((p) => {
    const d = producto(p)
    if (!d) { sinPrecio.push(p.direccion); return [] }
    return [d]
  })

  // Lo que ya está en el catálogo (para borrar lo que no corresponde)
  const existentes: string[] = []
  let url: string | null = `${catalogo}/products?fields=retailer_id&limit=100`
  while (url) {
    const page = (await graph(url)) as { data?: { retailer_id: string }[]; paging?: { next?: string } }
    existentes.push(...(page.data ?? []).map((x) => x.retailer_id))
    url = page.paging?.next ? page.paging.next.replace(`${GRAPH}/`, '') : null
  }
  const vigentes = new Set(items.map((i) => i.id))
  const aBorrar = existentes.filter((id) => !vigentes.has(id))

  const requests = [
    ...items.map((data) => ({ method: 'UPDATE', data })),
    ...aBorrar.map((id) => ({ method: 'DELETE', data: { id } })),
  ]
  for (let i = 0; i < requests.length; i += 500) {
    await graph(`${catalogo}/items_batch`, {
      method: 'POST',
      body: { item_type: 'PRODUCT_ITEM', allow_upsert: true, requests: requests.slice(i, i + 500) },
    })
  }

  const res = { publicadas: items.map((i) => i.title), sinPrecio, borradas: aBorrar.length, modoPrueba: !!solo }
  logger.info(res, '🛍️ Catálogo de WhatsApp sincronizado')
  return res
}

/** Estado de revisión de Meta de cada producto del catálogo */
export async function estadoCatalogoMeta() {
  const r = (await graph(
    `${process.env.META_CATALOGO_ID}/products?fields=retailer_id,name,review_status,availability,errors&limit=100`,
  )) as { data?: { retailer_id: string; name: string; review_status?: string; errors?: { message?: string }[] }[] }
  return (r.data ?? []).map((x) => ({
    id: x.retailer_id,
    nombre: x.name,
    revision: x.review_status ?? 'pendiente',
    errores: (x.errors ?? []).map((e) => e.message).filter(Boolean),
  }))
}

/** Después de un cambio en propiedades o contratos: sincroniza en 30 s (agrupa cambios seguidos). */
let timer: ReturnType<typeof setTimeout> | null = null
export function programarSyncCatalogo() {
  if (!catalogoConfigurado() || process.env.NODE_ENV !== 'production') return
  if (timer) clearTimeout(timer)
  timer = setTimeout(async () => {
    timer = null
    if (corriendo) return programarSyncCatalogo()
    corriendo = true
    try { await sincronizarCatalogoMeta() } catch (err) { logger.error({ err }, 'Error sincronizando catálogo de WhatsApp') }
    finally { corriendo = false }
  }, 30_000)
}
