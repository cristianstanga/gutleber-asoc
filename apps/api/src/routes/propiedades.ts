import { Router } from 'express'
import fs from 'fs'
import path from 'path'
import { prisma } from '../index'
import { resultadoConComparacion, enviarResumenesCuatrimestrales } from '../services/resultado'
import { upload, uploadVideo, uploadTour360, getPublicUrl, guardarBuffer } from '../services/upload'
import { publicarPropiedad, publicarHistoria, eliminarPublicacion } from '../services/instagram'
import { generarCarruselIG, generarHistoriaIG, captionIG } from '../services/placas-ig'
import { generarTarjeta } from '../services/tarjeta'
import { sendImage } from '../services/whatsapp-meta'
import { AuthRequest, requireAdmin } from '../middleware/auth'
import { generarResumenPropietarioPDF } from '../services/pdf'

const router = Router()

const includeCompleto = {
  imagenes: { orderBy: { orden: 'asc' as const } },
  videos: { orderBy: { orden: 'asc' as const } },
  tours360: { orderBy: { orden: 'asc' as const } },
  vinculos: { where: { activo: true }, include: { persona: true } },
  propietario: true,
  _count: { select: { pagos: true } },
}

// Vista propietario — sus propiedades con pagos y vínculos activos
router.get('/mis', async (req: AuthRequest, res) => {
  if (!req.userPersonaId) return res.status(400).json({ error: 'Sin persona vinculada a este usuario' })
  const props = await prisma.propiedad.findMany({
    where: { propietarioId: req.userPersonaId },
    include: {
      imagenes: { orderBy: { orden: 'asc' } },
      vinculos: { where: { activo: true }, include: { persona: true } },
      pagos: {
        where: { tipo: 'ALQUILER' },
        orderBy: { fechaVencimiento: 'desc' },
        take: 6,
        select: {
          id: true, monto: true, totalConExtras: true, montoPropietario: true,
          estado: true, fechaVencimiento: true, pagadoAlPropietario: true,
          fechaPago: true, periodo: true, concepto: true,
        },
      },
      propietario: true,
    },
    orderBy: { createdAt: 'desc' },
  })
  res.json(props)
})

// Analytics de una propiedad para el propietario
// GET /:id/resultado — "Resultado de tu propiedad" (últimos 12 meses + comparación con el año anterior)
router.get('/:id/resultado', async (req: AuthRequest, res) => {
  const propiedadId = req.params.id
  if (req.userRol === 'PROPIETARIO') {
    const prop = await prisma.propiedad.findUnique({ where: { id: propiedadId }, select: { propietarioId: true } })
    if (prop?.propietarioId !== req.userPersonaId) return res.status(403).json({ error: 'Sin acceso' })
  }
  try {
    res.json(await resultadoConComparacion(propiedadId, Number(req.query.meses) || 12))
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error calculando el resultado' })
  }
})

// POST /:id/resultado/enviar — manda ahora el resumen del último cuatrimestre al propietario (admin)
router.post('/:id/resultado/enviar', requireAdmin, async (req: AuthRequest, res) => {
  try { res.json(await enviarResumenesCuatrimestrales(req.params.id)) }
  catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : 'Error' }) }
})

router.get('/:id/analytics', async (req: AuthRequest, res) => {
  const propiedadId = req.params.id

  // Verificar que la propiedad pertenece al propietario (o es admin/operador)
  if (req.userRol === 'PROPIETARIO') {
    const prop = await prisma.propiedad.findUnique({ where: { id: propiedadId }, select: { propietarioId: true } })
    if (prop?.propietarioId !== req.userPersonaId) return res.status(403).json({ error: 'Sin acceso' })
  }

  const vinculo = await prisma.vinculo.findFirst({
    where: { propiedadId, tipo: 'ALQUILER', activo: true },
    select: { id: true, alquilerActual: true, alquilerInicial: true, honorariosPct: true, indice: true, proximaActualizacion: true, personaId: true, fechaInicio: true },
  })

  // Todos los pagos de alquiler de esta propiedad
  const pagos = await prisma.pago.findMany({
    where: { propiedadId, tipo: 'ALQUILER' },
    orderBy: { fechaVencimiento: 'asc' },
  })

  // Demora por mes del inquilino actual
  const demoraPorMes = pagos
    .filter((p) => p.estado === 'PAGADO' && p.fechaPago)
    .map((p) => {
      const venc = new Date(p.fechaVencimiento)
      const pago = new Date(p.fechaPago!)
      const dias = Math.max(0, Math.round((pago.getTime() - venc.getTime()) / 86400000))
      return {
        mes: venc.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' }),
        diasDemora: dias,
        estado: dias === 0 ? 'ATiempo' : 'Tarde',
        monto: p.monto,
      }
    })

  // Stats del inquilino actual
  const pagadosConFecha = pagos.filter((p) => p.estado === 'PAGADO' && p.fechaPago)
  const diasDemoras = pagadosConFecha.map((p) =>
    Math.max(0, Math.round((new Date(p.fechaPago!).getTime() - new Date(p.fechaVencimiento).getTime()) / 86400000))
  )
  const statsInquilino = {
    totalPagos: pagadosConFecha.length,
    pagadosATiempo: diasDemoras.filter((d) => d === 0).length,
    promedioDiasDemora: diasDemoras.length ? +(diasDemoras.reduce((a, b) => a + b, 0) / diasDemoras.length).toFixed(1) : 0,
    maxDiasDemora: diasDemoras.length ? Math.max(...diasDemoras) : 0,
    enMora: pagos.filter((p) => p.estado === 'MORA').length,
  }

  // Stats globales de todos los inquilinos (comparativo)
  const todosPagos = await prisma.pago.findMany({
    where: { tipo: 'ALQUILER', estado: 'PAGADO', fechaPago: { not: null } },
    select: { fechaVencimiento: true, fechaPago: true, personaId: true },
  })
  const demorasGlobal = todosPagos.map((p) =>
    Math.max(0, Math.round((new Date(p.fechaPago!).getTime() - new Date(p.fechaVencimiento).getTime()) / 86400000))
  )
  const inquilinosUnicos = new Set(todosPagos.map((p) => p.personaId)).size
  const statsGlobal = {
    promedioDiasDemora: demorasGlobal.length ? +(demorasGlobal.reduce((a, b) => a + b, 0) / demorasGlobal.length).toFixed(1) : 0,
    porcentajeATiempo: demorasGlobal.length ? +((demorasGlobal.filter((d) => d === 0).length / demorasGlobal.length) * 100).toFixed(1) : 0,
    totalInquilinos: inquilinosUnicos,
    porcentajeInquilinosConMejorComportamiento: (() => {
      if (!vinculo || diasDemoras.length === 0) return null
      const promedioActual = statsInquilino.promedioDiasDemora
      const promediosPorInquilino: Record<string, number[]> = {}
      todosPagos.forEach((p) => {
        const d = Math.max(0, Math.round((new Date(p.fechaPago!).getTime() - new Date(p.fechaVencimiento).getTime()) / 86400000))
        if (!promediosPorInquilino[p.personaId ?? '']) promediosPorInquilino[p.personaId ?? ''] = []
        promediosPorInquilino[p.personaId ?? ''].push(d)
      })
      const promedios = Object.values(promediosPorInquilino).map((ds) => ds.reduce((a, b) => a + b, 0) / ds.length)
      const mejores = promedios.filter((p) => p > promedioActual).length
      return +(mejores / promedios.length * 100).toFixed(1)
    })(),
  }

  // Flujo de caja mensual: últimos 8 meses hasta el actual (los meses futuros siempre daban $0)
  const hoy = new Date()
  const flujoCaja = Array.from({ length: 8 }, (_, i) => {
    const d = new Date(hoy)
    d.setMonth(d.getMonth() - 7 + i)
    const mesKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const label = d.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' })
    const pagosMes = pagos.filter((p) => {
      const pv = new Date(p.fechaVencimiento)
      return `${pv.getFullYear()}-${String(pv.getMonth() + 1).padStart(2, '0')}` === mesKey
    })
    // cobrado incluye conceptos extra cobrados al inquilino (totalConExtras)
    const cobrado = pagosMes.filter((p) => p.estado === 'PAGADO').reduce((a, p) => a + (p.totalConExtras ?? p.monto), 0)
    const honorariosPct = vinculo?.honorariosPct ?? 8
    const neto = +(cobrado * (1 - honorariosPct / 100)).toFixed(0)
    // transferido usa montoPropietario guardado (incluye extras del propietario)
    const transferido = pagosMes.filter((p) => p.pagadoAlPropietario).reduce((a, p) => a + (p.montoPropietario ?? (p.monto * (1 - honorariosPct / 100))), 0)
    return { mes: label, cobrado, neto, transferido: +transferido.toFixed(0) }
  })

  // Próximo ajuste
  const proximoAjuste = vinculo?.proximaActualizacion ? {
    fecha: vinculo.proximaActualizacion,
    diasRestantes: Math.max(0, Math.round((new Date(vinculo.proximaActualizacion).getTime() - hoy.getTime()) / 86400000)),
    alquilerActual: vinculo.alquilerActual,
    indice: vinculo.indice,
  } : null

  res.json({ demoraPorMes, statsInquilino, statsGlobal, flujoCaja, proximoAjuste })
})

// PDF resumen mensual para el propietario
router.get('/:id/resumen-pdf', async (req: AuthRequest, res) => {
  const propiedadId = req.params.id

  if (req.userRol === 'PROPIETARIO') {
    const prop = await prisma.propiedad.findUnique({ where: { id: propiedadId }, select: { propietarioId: true } })
    if (prop?.propietarioId !== req.userPersonaId) return res.status(403).json({ error: 'Sin acceso' })
  }

  const propiedad = await prisma.propiedad.findUnique({
    where: { id: propiedadId },
    include: { propietario: true },
  })
  if (!propiedad) return res.status(404).json({ error: 'Propiedad no encontrada' })

  const vinculo = await prisma.vinculo.findFirst({
    where: { propiedadId, tipo: 'ALQUILER', activo: true },
    include: { persona: true },
    orderBy: { fechaInicio: 'desc' },
  })

  const pagos = await prisma.pago.findMany({
    where: { propiedadId, tipo: 'ALQUILER' },
    orderBy: { fechaVencimiento: 'asc' },
  })

  const hoy = new Date()
  const flujoCaja = Array.from({ length: 8 }, (_, i) => {
    const d = new Date(hoy)
    d.setMonth(d.getMonth() - 7 + i)
    const mesKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const label = d.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' })
    const pagosMes = pagos.filter((p) => {
      const pv = new Date(p.fechaVencimiento)
      return `${pv.getFullYear()}-${String(pv.getMonth() + 1).padStart(2, '0')}` === mesKey
    })
    const honorariosPct = vinculo?.honorariosPct ?? 8
    const cobrado = pagosMes.filter((p) => p.estado === 'PAGADO').reduce((a, p) => a + (p.totalConExtras ?? p.monto), 0)
    const neto = +(cobrado * (1 - honorariosPct / 100)).toFixed(0)
    const transferido = pagosMes.filter((p) => p.pagadoAlPropietario).reduce((a, p) => a + (p.montoPropietario ?? (p.monto * (1 - honorariosPct / 100))), 0)
    return { mes: label, cobrado, neto, transferido: +transferido.toFixed(0) }
  })

  const pagadosConFecha = pagos.filter((p) => p.estado === 'PAGADO' && p.fechaPago)
  const diasDemoras = pagadosConFecha.map((p) =>
    Math.max(0, Math.round((new Date(p.fechaPago!).getTime() - new Date(p.fechaVencimiento).getTime()) / 86400000))
  )
  const statsInquilino = {
    totalPagos: pagadosConFecha.length,
    pagadosATiempo: diasDemoras.filter((d) => d === 0).length,
    promedioDiasDemora: diasDemoras.length ? +(diasDemoras.reduce((a, b) => a + b, 0) / diasDemoras.length).toFixed(1) : 0,
    enMora: pagos.filter((p) => p.estado === 'MORA').length,
  }

  const propietario = propiedad.propietario
  if (!propietario) return res.status(400).json({ error: 'Propiedad sin propietario asignado' })

  const buffer = await generarResumenPropietarioPDF({
    propietario: { nombre: propietario.nombre, apellido: propietario.apellido },
    propiedad: { direccion: propiedad.direccion, tipo: propiedad.tipo, barrio: propiedad.barrio },
    inquilino: vinculo?.persona ? { nombre: vinculo.persona.nombre, apellido: vinculo.persona.apellido } : null,
    alquilerActual: vinculo?.alquilerActual,
    honorariosPct: vinculo?.honorariosPct ?? 8,
    flujoCaja,
    statsInquilino,
    proximoAjuste: vinculo?.proximaActualizacion ? {
      fecha: vinculo.proximaActualizacion,
      diasRestantes: Math.max(0, Math.round((new Date(vinculo.proximaActualizacion).getTime() - hoy.getTime()) / 86400000)),
      alquilerActual: vinculo.alquilerActual,
      indice: vinculo.indice,
    } : null,
    fechaGeneracion: hoy,
  })

  const filename = `resumen-${propiedad.direccion.replace(/\s+/g, '-').toLowerCase()}.pdf`
  res.set('Content-Type', 'application/pdf')
  res.set('Content-Disposition', `attachment; filename="${filename}"`)
  res.send(buffer)
})

router.get('/', async (req, res) => {
  const { tipo, enAlquiler, enVenta } = req.query
  const where: Record<string, unknown> = {}
  if (tipo) where.tipo = tipo
  if (enAlquiler !== undefined) where.enAlquiler = enAlquiler === 'true'
  if (enVenta !== undefined) where.enVenta = enVenta === 'true'

  const propiedades = await prisma.propiedad.findMany({
    where,
    include: includeCompleto,
    orderBy: { createdAt: 'desc' },
  })
  res.json(propiedades)
})

router.get('/:id', async (req, res) => {
  const prop = await prisma.propiedad.findUnique({
    where: { id: req.params.id },
    include: {
      imagenes: { orderBy: { orden: 'asc' } },
      videos: { orderBy: { orden: 'asc' } },
      tours360: { orderBy: { orden: 'asc' } },
      vinculos: { include: { persona: true } },
      pagos: { include: { persona: true }, orderBy: { fechaVencimiento: 'desc' }, take: 20 },
    },
  })
  if (!prop) return res.status(404).json({ error: 'Propiedad no encontrada' })
  res.json(prop)
})

router.post('/', async (req, res) => {
  const prop = await prisma.propiedad.create({ data: req.body, include: includeCompleto })
  res.status(201).json(prop)
})

router.put('/:id', async (req, res) => {
  const prop = await prisma.propiedad.update({
    where: { id: req.params.id },
    data: req.body,
    include: includeCompleto,
  })
  res.json(prop)
})

router.delete('/:id', requireAdmin, async (req: AuthRequest, res) => {
  // Eliminar archivos físicos de imágenes
  const imagenes = await prisma.propiedadImagen.findMany({ where: { propiedadId: req.params.id } })
  for (const img of imagenes) {
    const filePath = path.join(process.cwd(), 'uploads', img.nombre)
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
  }
  await prisma.propiedad.delete({ where: { id: req.params.id } })
  res.json({ ok: true })
})

// ─── Imágenes ─────────────────────────────────────────────────────────────────

router.post('/:id/imagenes', upload.array('imagenes', 10), async (req, res) => {
  const files = req.files as Express.Multer.File[]
  if (!files || files.length === 0) return res.status(400).json({ error: 'Sin archivos' })

  const existentes = await prisma.propiedadImagen.count({ where: { propiedadId: req.params.id } })

  const creadas = await Promise.all(
    files.map((file, i) =>
      prisma.propiedadImagen.create({
        data: {
          propiedadId: req.params.id,
          url: getPublicUrl(file.filename),
          nombre: file.filename,
          orden: existentes + i,
        },
      })
    )
  )
  res.status(201).json(creadas)
})

router.delete('/:id/imagenes/:imagenId', requireAdmin, async (req: AuthRequest, res) => {
  const imagen = await prisma.propiedadImagen.findUnique({ where: { id: req.params.imagenId } })
  if (!imagen) return res.status(404).json({ error: 'Imagen no encontrada' })

  const filePath = path.join(process.cwd(), 'uploads', imagen.nombre)
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath)

  await prisma.propiedadImagen.delete({ where: { id: req.params.imagenId } })
  res.json({ ok: true })
})

// Cambia el orden de las fotos (la primera es la portada de web, placas e Instagram)
router.patch('/:id/imagenes/reordenar', async (req, res) => {
  const { orden } = req.body as { orden?: { id: string; orden: number }[] }
  if (!Array.isArray(orden) || !orden.every((o) => typeof o?.id === 'string' && Number.isInteger(o?.orden))) {
    return res.status(400).json({ error: 'Orden inválido' })
  }
  // Solo toca fotos de ESTA propiedad
  await prisma.$transaction(orden.map((item) =>
    prisma.propiedadImagen.updateMany({ where: { id: item.id, propiedadId: req.params.id }, data: { orden: item.orden } }),
  ))
  res.json({ ok: true })
})

// ─── Videos ───────────────────────────────────────────────────────────────────

router.post('/:id/videos', uploadVideo.array('videos', 5), async (req, res) => {
  const files = req.files as Express.Multer.File[]
  if (!files || files.length === 0) return res.status(400).json({ error: 'Sin archivos de video' })

  const existentes = await prisma.propiedadVideo.count({ where: { propiedadId: req.params.id } })

  const creados = await Promise.all(
    files.map((file, i) =>
      prisma.propiedadVideo.create({
        data: {
          propiedadId: req.params.id,
          url: getPublicUrl(file.filename),
          nombre: file.filename,
          titulo: req.body.titulo || null,
          orden: existentes + i,
        },
      })
    )
  )
  res.status(201).json(creados)
})

router.delete('/:id/videos/:videoId', requireAdmin, async (req: AuthRequest, res) => {
  const video = await prisma.propiedadVideo.findUnique({ where: { id: req.params.videoId } })
  if (!video) return res.status(404).json({ error: 'Video no encontrado' })

  const filePath = path.join(process.cwd(), 'uploads', video.nombre)
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath)

  await prisma.propiedadVideo.delete({ where: { id: req.params.videoId } })
  res.json({ ok: true })
})

// ─── Tour 360° ────────────────────────────────────────────────────────────────

router.post('/:id/tours360', uploadTour360.array('tours360', 20), async (req, res) => {
  const files = req.files as Express.Multer.File[]
  if (!files || files.length === 0) return res.status(400).json({ error: 'Sin archivos' })

  const etiquetas = ([] as string[]).concat(req.body.etiquetas ?? [])
  const existentes = await prisma.propiedadTour360.count({ where: { propiedadId: req.params.id } })

  const creados = await Promise.all(
    files.map((file, i) =>
      prisma.propiedadTour360.create({
        data: {
          propiedadId: req.params.id,
          url: getPublicUrl(file.filename),
          nombre: file.filename,
          etiqueta: etiquetas[i] || null,
          orden: existentes + i,
        },
      })
    )
  )
  res.status(201).json(creados)
})

router.delete('/:id/tours360/:tourId', requireAdmin, async (req: AuthRequest, res) => {
  const tour = await prisma.propiedadTour360.findUnique({ where: { id: req.params.tourId } })
  if (!tour) return res.status(404).json({ error: 'Vista 360° no encontrada' })

  const filePath = path.join(process.cwd(), 'uploads', tour.nombre)
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath)

  await prisma.propiedadTour360.delete({ where: { id: req.params.tourId } })
  res.json({ ok: true })
})

router.patch('/:id/tours360/reordenar', async (req, res) => {
  const { orden } = req.body as { orden: { id: string; orden: number }[] }
  await Promise.all(orden.map((item) => prisma.propiedadTour360.update({ where: { id: item.id }, data: { orden: item.orden } })))
  res.json({ ok: true })
})

// ─── Tarjeta con datos superpuestos ──────────────────────────────────────────

// GET /:id/tarjeta → devuelve la imagen como JPEG (para preview en el sistema)
router.get('/:id/tarjeta', async (req, res) => {
  const prop = await prisma.propiedad.findUnique({
    where: { id: req.params.id },
    include: { imagenes: { orderBy: { orden: 'asc' }, take: 1 } },
  })
  if (!prop) return res.status(404).json({ error: 'Propiedad no encontrada' })
  if (prop.imagenes.length === 0)
    return res.status(400).json({ error: 'La propiedad no tiene imágenes para generar tarjeta' })

  try {
    const buffer = await generarTarjeta(prop, prop.imagenes[0].url)
    res.set('Content-Type', 'image/jpeg')
    res.send(buffer)
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error generando tarjeta'
    res.status(500).json({ error: msg })
  }
})

// POST /:id/tarjeta/whatsapp → genera y envía por WhatsApp al número indicado
router.post('/:id/tarjeta/whatsapp', async (req, res) => {
  const { numero } = req.body
  if (!numero) return res.status(400).json({ error: 'Falta el número de WhatsApp destino' })

  const prop = await prisma.propiedad.findUnique({
    where: { id: req.params.id },
    include: { imagenes: { orderBy: { orden: 'asc' }, take: 1 } },
  })
  if (!prop) return res.status(404).json({ error: 'Propiedad no encontrada' })
  if (prop.imagenes.length === 0)
    return res.status(400).json({ error: 'La propiedad no tiene imágenes' })

  try {
    const buffer = await generarTarjeta(prop, prop.imagenes[0].url)
    await sendImage(numero, buffer, prop.direccion)
    res.json({ ok: true })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error'
    res.status(500).json({ error: msg })
  }
})

// ─── Instagram ────────────────────────────────────────────────────────────────

async function datosIG(id: string) {
  const prop = await prisma.propiedad.findUnique({
    where: { id },
    include: { imagenes: { orderBy: { orden: 'asc' } } },
  })
  if (!prop) return null
  return {
    prop,
    datos: {
      tipo: prop.tipo, direccion: prop.direccion, enAlquiler: prop.enAlquiler, enVenta: prop.enVenta,
      alquilerBase: prop.alquilerBase, valorVenta: prop.valorVenta, barrio: prop.barrio,
      superficie: prop.superficie, loteFrente: prop.loteFrente, loteFondo: prop.loteFondo,
      dormitorios: prop.dormitorios, banos: prop.banos, cochera: prop.cochera,
      amenities: prop.amenities,
      fotos: prop.imagenes.map((i) => i.url),
    },
  }
}

// Vista previa: genera el carrusel con la plantilla de marca y devuelve las URLs + el texto sugerido.
// No publica nada — el operador revisa y después llama a publicar-instagram con estas imágenes.
router.post('/:id/instagram/preview', async (req, res) => {
  const r = await datosIG(req.params.id)
  if (!r) return res.status(404).json({ error: 'Propiedad no encontrada' })
  if (r.datos.fotos.length === 0) return res.status(400).json({ error: 'La propiedad no tiene fotos' })
  // El precio en la placa es opcional (interruptor en la vista previa); por defecto va
  const op = { mostrarPrecio: req.body?.mostrarPrecio !== false }
  try {
    const [placas, historiaBuf] = await Promise.all([generarCarruselIG(r.datos, op), generarHistoriaIG(r.datos, op)])
    const imagenes = placas.map((b) => guardarBuffer(b, 'jpg'))
    const historia = guardarBuffer(historiaBuf, 'jpg')
    const caption = captionIG({ ...r.datos, direccion: r.prop.direccion, descripcion: r.prop.descripcion }, op)
    res.json({ imagenes, historia, caption })
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando las placas' })
  }
})

router.post('/:id/publicar-instagram', async (req, res) => {
  const r = await datosIG(req.params.id)
  if (!r) return res.status(404).json({ error: 'Propiedad no encontrada' })

  const { imagenes, caption, historia } = req.body as { imagenes?: string[]; caption?: string; historia?: string | null }
  // Solo se publican imágenes generadas por el propio sistema (no URLs arbitrarias)
  const base = `${process.env.PUBLIC_URL || ''}/uploads/`
  const esPropia = (u: unknown) => typeof u === 'string' && u.startsWith(base) && u.endsWith('.jpg')
  if (!Array.isArray(imagenes) || imagenes.length === 0 || imagenes.length > 10 || !imagenes.every(esPropia)) {
    return res.status(400).json({ error: 'Generá la vista previa antes de publicar' })
  }
  if (historia != null && !esPropia(historia)) {
    return res.status(400).json({ error: 'Generá la vista previa antes de publicar' })
  }
  if (typeof caption !== 'string' || caption.length > 2200) {
    return res.status(400).json({ error: 'El texto del posteo es inválido (máx. 2200 caracteres)' })
  }

  try {
    const [primera, ...resto] = imagenes
    const postId = await publicarPropiedad({ imagenUrl: primera, caption, imagenesExtra: resto })
    await prisma.propiedad.update({ where: { id: r.prop.id }, data: { instagramPostId: postId } })
    // La historia va después del posteo: si falla, el posteo ya quedó publicado y se avisa aparte
    let historiaId: string | null = null
    let errorHistoria: string | null = null
    if (historia) {
      try {
        historiaId = await publicarHistoria(historia)
      } catch (e: unknown) {
        const er = e as { response?: { data?: { error?: { message?: string } } }; message?: string }
        errorHistoria = er.response?.data?.error?.message ?? er.message ?? 'Error desconocido'
      }
    }
    res.json({ ok: true, postId, historiaId, errorHistoria })
  } catch (err: unknown) {
    const e = err as { response?: { data?: { error?: { message?: string } } }; message?: string }
    res.status(500).json({ error: e.response?.data?.error?.message ?? e.message ?? 'Error desconocido' })
  }
})

// Borra la publicación del feed (las historias vencen solas a las 24 hs)
router.delete('/:id/instagram', async (req, res) => {
  const prop = await prisma.propiedad.findUnique({ where: { id: req.params.id }, select: { id: true, instagramPostId: true } })
  if (!prop) return res.status(404).json({ error: 'Propiedad no encontrada' })
  if (!prop.instagramPostId) return res.status(400).json({ error: 'Esta propiedad no tiene una publicación registrada' })
  const r = await eliminarPublicacion(prop.instagramPostId)
  if (r.ok || r.yaNoExiste) {
    await prisma.propiedad.update({ where: { id: prop.id }, data: { instagramPostId: null } })
    return res.json({ ok: true, yaNoExiste: !!r.yaNoExiste })
  }
  res.status(502).json({ error: `Instagram no permitió borrarla desde el sistema (${r.error}). Borrala desde la app.` })
})

export default router
