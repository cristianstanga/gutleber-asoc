import { Router } from 'express'
import { diasDeMora, listaFeriados } from '../services/mora'
import { prisma, logger } from '../index'
import { categorizarGasto } from '../services/resultado'
import { enviarAvisoCobro, armarAviso, avisarSinPagar, cobrosSinPagarDelMes, contratosSinCobroDelMes } from '../services/avisos-cobro'
import { EstadoPago } from '@prisma/client'
import { AuthRequest, requireAdmin } from '../middleware/auth'
import {
  generarReciboPDF, generarLiquidacionPDF,
  DatosRecibo, DatosLiquidacion, ConceptoExtra,
} from '../services/pdf'
import { recordatorioInquilinoVencimiento, hoyAR, marcarMora } from '../services/cron'
import { sendText as sendMetaText, sendTemplate, sendPDF, destinoWA } from '../services/whatsapp-meta'

const router = Router()

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function contarRecibos() {
  return prisma.pago.count({ where: { nroRecibo: { not: null } } })
}

async function buildDatosRecibo(pagoId: string): Promise<DatosRecibo | null> {
  const pago = await prisma.pago.findUnique({
    where: { id: pagoId },
    include: {
      persona: true,
      propiedad: true,
      vinculo: { include: { propiedad: true, persona: true } },
    },
  })
  if (!pago || !pago.persona || !pago.propiedad) return null

  // Buscar propietario: vínculo ADMINISTRACION en la misma propiedad
  let propietarioNombre = 'GUTLEBER & CO.'
  if (pago.propiedadId) {
    const vAdmin = await prisma.vinculo.findFirst({
      where: { propiedadId: pago.propiedadId, tipo: 'ADMINISTRACION', activo: true },
      include: { persona: true },
    })
    if (vAdmin?.persona) {
      propietarioNombre = `${vAdmin.persona.nombre} ${vAdmin.persona.apellido}`.toUpperCase()
    }
  }

  // Número de pago dentro del contrato
  let nroPago = 1, totalPagos = 24
  if (pago.vinculoId) {
    const pagosContrato = await prisma.pago.findMany({
      where: { vinculoId: pago.vinculoId, tipo: 'ALQUILER' },
      orderBy: { fechaVencimiento: 'asc' },
      select: { id: true },
    })
    const idx = pagosContrato.findIndex(p => p.id === pagoId)
    nroPago = idx >= 0 ? idx + 1 : 1
    totalPagos = pago.vinculo?.periodicidad
      ? Math.ceil(/* 24 meses */ 24 / 1)
      : pagosContrato.length || 12
    if (pago.vinculo?.fechaInicio && pago.vinculo?.fechaFin) {
      const meses = Math.round(
        (new Date(pago.vinculo.fechaFin).getTime() - new Date(pago.vinculo.fechaInicio).getTime())
        / (30.44 * 24 * 60 * 60 * 1000)
      )
      totalPagos = meses || 12
    }
  }

  // Mes legible
  const fechaRef = pago.fechaPago || pago.fechaVencimiento
  const mes = new Date(fechaRef).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })
  const mesCap = mes.charAt(0).toUpperCase() + mes.slice(1)

  const extras = (pago.conceptosExtra as ConceptoExtra[] | null) || []
  const total = pago.totalConExtras ?? pago.monto

  return {
    nroRecibo: pago.nroRecibo,
    fechaPago: pago.fechaPago || pago.fechaVencimiento,
    inquilino: {
      nombre: pago.persona.nombre,
      apellido: pago.persona.apellido,
      dni: pago.persona.dni,
      iva: 'Consumidor Final',
    },
    contrato: {
      inicio: pago.vinculo?.fechaInicio || pago.fechaVencimiento,
      fin: pago.vinculo?.fechaFin,
      pago: nroPago,
      totalPagos,
    },
    propiedad: { direccion: pago.propiedad.direccion },
    propietario: propietarioNombre,
    mes: mesCap,
    alquiler: pago.monto,
    conceptosExtra: extras,
    totalRecibo: total,
    formaPago: pago.formaPago || 'Efectivo',
  }
}

async function buildDatosLiquidacion(pagoId: string): Promise<DatosLiquidacion | null> {
  const pago = await prisma.pago.findUnique({
    where: { id: pagoId },
    include: {
      persona: true,
      propiedad: true,
      vinculo: { select: { fechaInicio: true, fechaFin: true, honorariosPct: true } },
    },
  })
  if (!pago || !pago.propiedad) return null

  // Propietario: vínculo ADMINISTRACION en la misma propiedad
  let propietario = {
    nombre: 'GUTLEBER', apellido: '& CO.',
    cuit: null as string | null,
    iva: 'Responsable Monotributo' as string | null,
    direccion: null as string | null,
  }
  if (pago.propiedadId) {
    const vAdmin = await prisma.vinculo.findFirst({
      where: { propiedadId: pago.propiedadId, tipo: 'ADMINISTRACION', activo: true },
      include: { persona: true },
    })
    const propPersona = vAdmin?.persona ?? (await prisma.propiedad.findUnique({
      where: { id: pago.propiedadId },
      include: { propietario: true },
    }))?.propietario ?? null
    if (propPersona) {
      propietario = {
        nombre: propPersona.nombre,
        apellido: propPersona.apellido,
        cuit: null,
        iva: 'Responsable Monotributo',
        direccion: null,
      }
    }
  }

  // Número de pago en el contrato
  let nroPago = 1, totalPagos = 12
  if (pago.vinculoId) {
    const pagosContrato = await prisma.pago.findMany({
      where: { vinculoId: pago.vinculoId, tipo: 'ALQUILER' },
      orderBy: { fechaVencimiento: 'asc' },
      select: { id: true },
    })
    const idx = pagosContrato.findIndex(p => p.id === pagoId)
    nroPago = idx >= 0 ? idx + 1 : 1
    if (pago.vinculo?.fechaInicio && pago.vinculo?.fechaFin) {
      const meses = Math.round(
        (new Date(pago.vinculo.fechaFin).getTime() - new Date(pago.vinculo.fechaInicio).getTime())
        / (30.44 * 24 * 60 * 60 * 1000)
      )
      totalPagos = meses || 12
    }
  }

  const fechaRef = pago.fechaPago || pago.fechaVencimiento
  const mes = new Date(fechaRef).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })
  const mesCap = mes.charAt(0).toUpperCase() + mes.slice(1)
  const total = pago.totalConExtras ?? pago.monto

  // Honorarios del vínculo (default 8)
  const honorariosPct = pago.vinculo?.honorariosPct ?? 8

  const conceptosInquilino = (pago.conceptosExtra as { descripcion: string; monto: number; esInmobiliaria?: boolean }[] | null) || []

  return {
    nroLiquidacion: pago.nroRecibo,
    fechaLiquidacion: pago.fechaPago || pago.fechaVencimiento,
    propietario,
    propiedad: { descripcion: pago.propiedad.direccion },
    mes: mesCap,
    pago: nroPago,
    totalPagos,
    alquilerBase: pago.monto,
    totalLiquidacion: total,
    honorariosPct,
    gastos: [],
    conceptosInquilino,
    formaPago: pago.formaPago || 'Efectivo',
    moraMontoFinal: pago.moraMontoFinal,
    moraParaInmobiliaria: pago.moraParaInmobiliaria,
  }
}

// ─── Rutas ────────────────────────────────────────────────────────────────────

// Manda ahora el recordatorio de vencimiento del mes (por si falló el envío automático del primer día hábil)
router.post('/recordatorio-mes', requireAdmin, async (_req: AuthRequest, res) => {
  try {
    const r = await recordatorioInquilinoVencimiento()
    await marcarMora().catch(() => {})
    if (r.enCurso) return res.status(409).json({ error: 'Ya se están enviando los recordatorios. Esperá unos minutos.' })
    res.json(r)
  } catch (err) {
    logger.error({ err }, 'Error en recordatorio manual')
    res.status(500).json({ error: 'No se pudo enviar el recordatorio' })
  }
})

// ── Aviso de cobro del mes ────────────────────────────────────────────────────
async function autorDe(req: AuthRequest): Promise<string> {
  const u = req.userId ? await prisma.usuario.findUnique({ where: { id: req.userId }, select: { nombre: true } }) : null
  return u?.nombre?.split(' ')[0] ?? 'Equipo'
}

// Feriados que usa la regla de mora (el panel los pide para calcular igual que el servidor)
router.get('/feriados', (_req, res) => res.json(listaFeriados()))

// Estado del mes: contratos sin cobro creado + cobros impagos (con su último aviso)
router.get('/estado-mes', async (_req, res) => {
  const [sinCobro, impagos] = await Promise.all([contratosSinCobroDelMes(), cobrosSinPagarDelMes()])
  res.json({
    sinCobro: sinCobro.map((v) => ({ vinculoId: v.id, direccion: v.propiedad.direccion, inquilino: `${v.persona.nombre} ${v.persona.apellido ?? ''}`.trim() })),
    impagos: impagos.map((p) => ({
      pagoId: p.id, vinculoId: p.vinculoId, direccion: p.propiedad?.direccion ?? '', estado: p.estado,
      inquilino: `${p.persona?.nombre ?? ''} ${p.persona?.apellido ?? ''}`.trim(), total: p.totalConExtras ?? p.monto,
      fechaVencimiento: p.fechaVencimiento, ultimoAviso: p.avisos[0] ?? null,
    })),
  })
})

// Vista previa del desglose (lo que se va a mandar)
router.get('/:id/aviso/preview', async (req, res) => {
  try { const a = await armarAviso(req.params.id); res.json({ items: a.items, total: a.total }) }
  catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Error' }) }
})

// Enviar (o reenviar) el aviso de un cobro
router.post('/:id/aviso', async (req: AuthRequest, res) => {
  try { res.json(await enviarAvisoCobro(req.params.id, await autorDe(req))) }
  catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo enviar el aviso' }) }
})

// Enviar el aviso a todos los que no pagaron este mes (no repite a quien se le mandó en las últimas 24 hs)
router.post('/avisos/sin-pagar', async (req: AuthRequest, res) => {
  try { res.json(await avisarSinPagar(await autorDe(req), false, req.body?.repetir !== true)) }
  catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : 'Error' }) }
})

router.get('/', async (req, res) => {
  // Lo vencido e impago se ve en mora al instante (sin esperar al repaso de la noche)
  await marcarMora().catch(() => {})
  const { estado, propiedadId, personaId, periodo, vinculoId, mesCobro } = req.query
  const where: Record<string, unknown> = {}
  if (estado) where.estado = estado
  if (propiedadId) where.propiedadId = propiedadId
  if (personaId) where.personaId = personaId
  if (periodo) where.periodo = periodo
  if (vinculoId) where.vinculoId = vinculoId
  if (mesCobro) {
    const [y, m] = (mesCobro as string).split('-').map(Number)
    where.fechaPago = { gte: new Date(y, m - 1, 1), lt: new Date(y, m, 1) }
  }

  const pagos = await prisma.pago.findMany({
    where,
    include: { persona: true, propiedad: { include: { propietario: true } }, vinculo: true, avisos: { orderBy: { createdAt: 'desc' } } },
    orderBy: { fechaVencimiento: 'desc' },
  })
  res.json(pagos)
})

router.get('/:id', async (req, res) => {
  const pago = await prisma.pago.findUnique({
    where: { id: req.params.id },
    include: { persona: true, propiedad: { include: { propietario: true } }, vinculo: true, avisos: { orderBy: { createdAt: 'desc' } } },
  })
  if (!pago) return res.status(404).json({ error: 'Pago no encontrado' })
  res.json(pago)
})

router.post('/', async (req, res) => {
  try {
    const {
      vinculoId, propiedadId, personaId, tipo, concepto, monto, moneda,
      periodo, fechaVencimiento, formaPago, conceptosExtra, totalConExtras,
    } = req.body

    // Asignar número de recibo secuencial
    const totalRecibos = await contarRecibos()
    const nroRecibo = totalRecibos + 1001 // offset para arrancar desde 1001

    const pago = await prisma.pago.create({
      data: {
        tipo, concepto, monto, moneda, periodo,
        fechaVencimiento: new Date(fechaVencimiento),
        formaPago: formaPago || 'Efectivo',
        conceptosExtra: conceptosExtra || [],
        totalConExtras: totalConExtras || monto,
        nroRecibo,
        vinculoId, propiedadId, personaId,
        // Si el vencimiento ya pasó (alquiler), nace en mora: no espera al repaso de la noche
        estado: tipo === 'ALQUILER' && diasDeMora(String(fechaVencimiento), hoyAR()) > 0 ? EstadoPago.MORA : EstadoPago.PENDIENTE,
      },
      include: { persona: true, propiedad: true, vinculo: true },
    })
    res.status(201).json(pago)
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error creando pago' })
  }
})

// Marcar como pagado (con forma de pago y extras si no se cargaron antes)
router.patch('/:id/marcar-pagado', async (req, res) => {
  const { formaPago, conceptosExtra, totalConExtras, moraMontoFinal, moraParaInmobiliaria } = req.body
  const data: Record<string, unknown> = {
    estado: EstadoPago.PAGADO,
    fechaPago: new Date(),
  }
  if (formaPago) data.formaPago = formaPago
  if (conceptosExtra) data.conceptosExtra = conceptosExtra
  if (totalConExtras) data.totalConExtras = totalConExtras
  if (moraMontoFinal != null) data.moraMontoFinal = moraMontoFinal
  if (moraParaInmobiliaria != null) data.moraParaInmobiliaria = !!moraParaInmobiliaria

  // Si el pago fue anticipado al propietario → la mora es automáticamente de la inmobiliaria
  const currentPago = await prisma.pago.findUnique({ where: { id: req.params.id }, select: { anticipadoAlPropietario: true, nroRecibo: true } })
  if (currentPago?.anticipadoAlPropietario) data.moraParaInmobiliaria = true

  // Asignar nroRecibo si no tiene
  if (currentPago && !currentPago.nroRecibo) {
    const total = await contarRecibos()
    data.nroRecibo = total + 1001
  }

  const pago = await prisma.pago.update({
    where: { id: req.params.id },
    data,
    include: {
      persona: true,
      propiedad: { include: { propietario: true } },
    },
  })
  res.json(pago)

  // Notificar al propietario que se cobró — se omite si ya recibió anticipo (ya tiene su plata)
  if (pago.tipo === 'ALQUILER' && pago.propiedadId && !pago.anticipadoAlPropietario) {
    // Buscar propietario: primero por vínculo ADMINISTRACION, fallback al campo propietario de la propiedad
    const vAdmin = await prisma.vinculo.findFirst({
      where: { propiedadId: pago.propiedadId, tipo: 'ADMINISTRACION', activo: true },
      include: { persona: true },
    })
    const propietarioPersona = vAdmin?.persona ?? (await prisma.propiedad.findUnique({
      where: { id: pago.propiedadId },
      include: { propietario: true },
    }))?.propietario ?? null

    if (!propietarioPersona) {
      logger.warn({ propiedadId: pago.propiedadId }, '⚠️ WA pago_cobrado: sin propietario asociado a la propiedad')
    } else if (!destinoWA(propietarioPersona.whatsapp)) {
      logger.warn({ personaId: propietarioPersona.id }, '⚠️ WA pago_cobrado: propietario sin WhatsApp cargado')
    } else {
      const tel = destinoWA(propietarioPersona.whatsapp)!
      const nombre = propietarioPersona.nombre
      const fmt = (n: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)
      // Lo que corresponde al propietario: alquiler + cargos/descuentos que son suyos (no los de la inmobiliaria).
      // Si hubo ajustes, se detallan: "$866.000 (alquiler $900.000 · Arreglo tablero −$34.000)"
      const conceptosProp = ((pago.conceptosExtra as { descripcion: string; monto: number; esInmobiliaria?: boolean }[] | null) ?? [])
        .filter((c) => !c.esInmobiliaria && Number(c.monto))
      const montoTotal = pago.monto + conceptosProp.reduce((s, c) => s + Number(c.monto), 0)
      const detalle = conceptosProp.length
        ? ` (alquiler ${fmt(pago.monto)} · ${conceptosProp.map((c) => `${c.descripcion?.trim() || (Number(c.monto) < 0 ? 'Descuento' : 'Cargo')} ${Number(c.monto) < 0 ? '−' : '+'}${fmt(Math.abs(Number(c.monto)))}`).join(' · ')})`
        : ''
      const montoTexto = `${fmt(montoTotal)}${detalle}`
      const fecha = new Date().toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })
      const dir = pago.propiedad?.direccion ?? ''
      logger.info({ tel, nombre }, '📤 Enviando WA pago_cobrado al propietario')
      sendTemplate(tel, 'gutleber_pago_cobrado', [nombre, dir, fecha, montoTexto])
        .catch((err) => {
          logger.warn({ err: String(err) }, '⚠️ Template pago_cobrado falló — intentando texto libre')
          const msg =
            `✅ *Hola ${nombre}, se cobró el alquiler*\n\n` +
            `📍 ${dir}\n📅 ${fecha}\n💰 *${fmt(montoTotal)}*${detalle}\n\n` +
            `En breve procesamos la liquidación.\n\nEstamos a disposición. Gutleber & Co.`
          sendMetaText(tel, msg).catch((e) => logger.error({ err: String(e) }, '❌ Fallback texto libre también falló'))
        })
    }
  }
})

// Marcar pagado al propietario (liquidación enviada)
router.patch('/:id/pagar-propietario', async (req, res) => {
  // Leer el pago primero para calcular montoPropietario correcto
  const pagoActual = await prisma.pago.findUnique({
    where: { id: req.params.id },
    include: { vinculo: { select: { honorariosPct: true } } },
  })
  const honorariosPct = pagoActual?.vinculo?.honorariosPct ?? 8
  const honorarios = pagoActual?.honorariosAplicados ?? Math.round((pagoActual?.monto ?? 0) * honorariosPct / 100)
  type ConceptoExtra = { descripcion: string; monto: number; esInmobiliaria?: boolean }
  const conceptos = (pagoActual?.conceptosExtra as ConceptoExtra[] | null) ?? []
  const extrasParaProp = conceptos.filter(c => !c.esInmobiliaria).reduce((s, c) => s + (Number(c.monto) || 0), 0)
  const montoPropietario = ((pagoActual?.monto ?? 0) - honorarios) + extrasParaProp

  const pago = await prisma.pago.update({
    where: { id: req.params.id },
    data: { pagadoAlPropietario: true, fechaPagoPropietario: new Date(), montoPropietario },
    include: {
      propiedad: true,
      vinculo: { select: { honorariosPct: true } },
    },
  })
  res.json(pago)

  // Notificar al propietario vía WhatsApp
  if (pago.propiedadId) {
    const vAdmin = await prisma.vinculo.findFirst({
      where: { propiedadId: pago.propiedadId, tipo: 'ADMINISTRACION', activo: true },
      include: { persona: true },
    })
    const propietarioPersona = vAdmin?.persona ?? (await prisma.propiedad.findUnique({
      where: { id: pago.propiedadId },
      include: { propietario: true },
    }))?.propietario ?? null

    if (!propietarioPersona) {
      logger.warn({ propiedadId: pago.propiedadId }, '⚠️ WA transferencia: sin propietario asociado a la propiedad')
    } else if (!destinoWA(propietarioPersona.whatsapp)) {
      logger.warn({ personaId: propietarioPersona.id }, '⚠️ WA transferencia: propietario sin WhatsApp cargado')
    } else {
      const tel = destinoWA(propietarioPersona.whatsapp)!
      const honorariosPct = pago.vinculo?.honorariosPct ?? 8
      const honorarios = pago.honorariosAplicados ?? Math.round(pago.monto * honorariosPct / 100)
      const totalTransferir = pago.montoPropietario ?? (() => {
        const conceptos = (pago.conceptosExtra as ConceptoExtra[] | null) ?? []
        const extrasParaProp = conceptos.filter(c => !c.esInmobiliaria).reduce((s, c) => s + c.monto, 0)
        return (pago.monto - honorarios) + extrasParaProp
      })()
      const fmt = (n: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)
      const fecha = new Date().toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })
      const nombre = propietarioPersona.nombre
      const dir = pago.propiedad?.direccion ?? ''
      // Cargos/descuentos del propietario: se muestran junto al alquiler para que la cuenta cierre a la vista
      const ajustesProp = ((pago.conceptosExtra as ConceptoExtra[] | null) ?? []).filter((c) => !c.esInmobiliaria && Number(c.monto))
      const alquilerTexto = fmt(pago.monto) + (ajustesProp.length
        ? ` (${ajustesProp.map((c) => `${c.descripcion?.trim() || (Number(c.monto) < 0 ? 'Descuento' : 'Cargo')} ${Number(c.monto) < 0 ? '−' : '+'}${fmt(Math.abs(Number(c.monto)))}`).join(' · ')})`
        : '')
      logger.info({ tel, nombre }, '📤 Enviando WA transferencia al propietario')
      sendTemplate(tel, 'gutleber_transferencia', [nombre, dir, fecha, alquilerTexto, String(honorariosPct), fmt(honorarios), fmt(totalTransferir)])
        .catch((err) => {
          logger.warn({ err: String(err) }, '⚠️ Template transferencia falló — intentando texto libre')
          const msg =
            `💸 *Hola ${nombre}, transferencia procesada*\n\n` +
            `📍 ${dir}\n📅 ${fecha}\n\n` +
            `Alquiler: ${alquilerTexto}\nHonorarios (${honorariosPct}%): -${fmt(honorarios)}\n` +
            `━━━━━━━━━━━\n*Total transferido: ${fmt(totalTransferir)}*\n\nEstamos a disposición. Gutleber & Co.`
          sendMetaText(tel, msg).catch((e) => logger.error({ err: String(e) }, '❌ Fallback texto libre también falló'))
        })
    }
  }
})

// Revertir cobro al inquilino (vuelve a PENDIENTE para poder re-cobrarlo)
router.patch('/:id/revertir-cobro', async (req, res) => {
  const current = await prisma.pago.findUnique({ where: { id: req.params.id } })
  if (!current) return res.status(404).json({ error: 'Pago no encontrado' })
  if (current.pagadoAlPropietario) return res.status(400).json({ error: 'Ya transferido al propietario — no se puede revertir' })

  // Gastos aplicados en esta liquidación vuelven a pendiente
  await prisma.gasto.updateMany({
    where: { pagoId: req.params.id, estado: 'APLICADO' },
    data: { estado: 'PENDIENTE', pagoId: null },
  })

  const pago = await prisma.pago.update({
    where: { id: req.params.id },
    data: {
      estado: EstadoPago.PENDIENTE,
      fechaPago: null,
      formaPago: null,
      conceptosExtra: [],
      totalConExtras: null,
      comprobanteEnviado: false,
      nroRecibo: null,
      montoPropietario: null,
      honorariosAplicados: null,
      gastosAplicados: null,
    },
  })
  res.json(pago)
})

// Revertir pago al propietario (si se registró por error)
router.patch('/:id/revertir-pago-propietario', async (req, res) => {
  const pago = await prisma.pago.update({
    where: { id: req.params.id },
    data: { pagadoAlPropietario: false, fechaPagoPropietario: null },
  })
  res.json(pago)
})

// Anticipar al propietario — la inmobiliaria adelanta el alquiler antes de que pague el inquilino
router.patch('/:id/anticipar', async (req, res) => {
  const pagoActual = await prisma.pago.findUnique({
    where: { id: req.params.id },
    include: { vinculo: { select: { honorariosPct: true } } },
  })
  if (!pagoActual) return res.status(404).json({ error: 'Pago no encontrado' })
  if (pagoActual.anticipadoAlPropietario) return res.status(400).json({ error: 'Ya fue anticipado' })

  const honorariosPct = pagoActual.vinculo?.honorariosPct ?? 8
  const honorarios = Math.round(pagoActual.monto * honorariosPct / 100)
  type ConceptoExtra = { descripcion: string; monto: number; esInmobiliaria?: boolean }
  const conceptos = (pagoActual.conceptosExtra as ConceptoExtra[] | null) ?? []
  const extrasParaProp = conceptos.filter(c => !c.esInmobiliaria).reduce((s, c) => s + (Number(c.monto) || 0), 0)
  const montoPropietario = (pagoActual.monto - honorarios) + extrasParaProp

  const pago = await prisma.pago.update({
    where: { id: req.params.id },
    data: {
      anticipadoAlPropietario: true,
      fechaAnticipo: new Date(),
      pagadoAlPropietario: true,
      fechaPagoPropietario: new Date(),
      montoPropietario,
      honorariosAplicados: honorarios,
    },
  })
  res.json(pago)
})

router.patch('/:id/anular', async (req, res) => {
  const pago = await prisma.pago.update({
    where: { id: req.params.id },
    data: { estado: EstadoPago.ANULADO },
  })
  res.json(pago)
})

// Solo ADMIN puede eliminar un pago
router.delete('/:id', requireAdmin, async (req: AuthRequest, res) => {
  const pago = await prisma.pago.findUnique({ where: { id: req.params.id } })
  if (!pago) return res.status(404).json({ error: 'Pago no encontrado' })
  // Revertir gastos aplicados si los hubiera
  await prisma.gasto.updateMany({
    where: { pagoId: req.params.id, estado: 'APLICADO' },
    data: { estado: 'PENDIENTE', pagoId: null },
  })
  await prisma.pago.delete({ where: { id: req.params.id } })
  logger.warn({ pagoId: req.params.id, userId: req.userId }, '🗑️ Pago eliminado por admin')
  res.json({ ok: true })
})

// ─── PDF Recibo al inquilino ──────────────────────────────────────────────────

router.get('/:id/recibo', async (req, res) => {
  const datos = await buildDatosRecibo(req.params.id)
  if (!datos) return res.status(404).json({ error: 'Pago no encontrado o sin datos suficientes' })

  try {
    const buffer = await generarReciboPDF(datos)
    const nombreInquilino = `${datos.inquilino.nombre}_${datos.inquilino.apellido}`.replace(/\s+/g, '_')
    const filename = `Recibo_${nombreInquilino}_${datos.mes.replace(/\s+/g, '_')}.pdf`
    res.set('Content-Type', 'application/pdf')
    res.set('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(buffer)
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando recibo' })
  }
})

// Alias legacy /pdf → /recibo
router.get('/:id/pdf', async (req, res) => {
  res.redirect(`/api/pagos/${req.params.id}/recibo`)
})

// ─── PDF Liquidación al propietario ──────────────────────────────────────────
// Acepta POST con body { honorariosPct?, gastosIds?, gastosExtra? }
// o GET sin parámetros (usa honorarios del vínculo)

router.post('/:id/liquidacion', async (req, res) => {
  const datos = await buildDatosLiquidacion(req.params.id)
  if (!datos) return res.status(404).json({ error: 'Pago no encontrado o sin datos suficientes' })

  // Override de honorarios
  if (req.body.honorariosPct !== undefined) {
    datos.honorariosPct = Number(req.body.honorariosPct)
  }

  // Gastos a incluir: pueden venir como array { descripcion, monto }
  const gastosExtra: { descripcion: string; monto: number }[] = req.body.gastosExtra || []

  // Si vienen IDs de gastos del sistema, los marcamos como APLICADO
  const gastosIds: string[] = req.body.gastosIds || []
  if (gastosIds.length > 0) {
    const gastosDB = await prisma.gasto.findMany({ where: { id: { in: gastosIds } } })
    for (const g of gastosDB) {
      gastosExtra.push({ descripcion: g.descripcion, monto: g.monto })
    }
    // Marcar como aplicados
    await prisma.gasto.updateMany({
      where: { id: { in: gastosIds } },
      data: { estado: 'APLICADO', pagoId: req.params.id },
    })
  }

  // Los gastos cargados en el momento de liquidar se guardan uno por uno (con categoría),
  // así el resumen del propietario puede separarlos (antes solo quedaba el total)
  const gastosNuevos = ((req.body.gastosExtra || []) as { descripcion: string; monto: number }[]).filter((g) => g.descripcion && Number(g.monto) > 0)
  if (gastosNuevos.length > 0) {
    const pagoInfo = await prisma.pago.findUnique({ where: { id: req.params.id }, select: { propiedadId: true, vinculoId: true } })
    await prisma.gasto.createMany({
      data: gastosNuevos.map((g) => ({
        descripcion: g.descripcion, monto: Number(g.monto), estado: 'APLICADO' as const, pagoId: req.params.id,
        propiedadId: pagoInfo?.propiedadId ?? null, vinculoId: pagoInfo?.vinculoId ?? null,
        categoria: categorizarGasto(g.descripcion),
      })),
    })
  }

  datos.gastos = gastosExtra

  // Calcular y persistir el monto final al propietario
  const alquilerBase = datos.alquilerBase ?? datos.totalLiquidacion
  const honorariosPct = datos.honorariosPct ?? 8
  const honorariosAplicados = Math.round(alquilerBase * honorariosPct / 100)
  const totalGastosAplicados = gastosExtra.reduce((s, g) => s + g.monto, 0)
  const conceptosProp = (datos.conceptosInquilino ?? []).filter(c => !c.esInmobiliaria)
  const extrasParaProp = conceptosProp.reduce((s, c) => s + c.monto, 0)
  // Mora al propietario solo si moraParaInmobiliaria = false
  const moraParaProp = (!datos.moraParaInmobiliaria && datos.moraMontoFinal) ? datos.moraMontoFinal : 0
  const montoPropietario = (alquilerBase - honorariosAplicados) + extrasParaProp + moraParaProp - totalGastosAplicados

  await prisma.pago.update({
    where: { id: req.params.id },
    data: { montoPropietario, honorariosAplicados, gastosAplicados: totalGastosAplicados, pagadoAlPropietario: true, fechaPagoPropietario: new Date() },
  })

  try {
    const buffer = await generarLiquidacionPDF(datos)
    const nombreProp = `${datos.propietario.nombre}_${datos.propietario.apellido}`.replace(/\s+/g, '_')
    const filename = `Liquidacion_${nombreProp}_${datos.mes.replace(/\s+/g, '_')}.pdf`
    res.set('Content-Type', 'application/pdf')
    res.set('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(buffer)
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando liquidación' })
  }
})

// GET liquidación — incluye gastos ya aplicados a este pago
router.get('/:id/liquidacion', async (req, res) => {
  const datos = await buildDatosLiquidacion(req.params.id)
  if (!datos) return res.status(404).json({ error: 'Pago no encontrado o sin datos suficientes' })
  const gastosAplicados = await prisma.gasto.findMany({
    where: { pagoId: req.params.id, estado: 'APLICADO' },
  })
  datos.gastos = gastosAplicados.map(g => ({ descripcion: g.descripcion, monto: g.monto }))
  try {
    const buffer = await generarLiquidacionPDF(datos)
    const nombreProp = `${datos.propietario.nombre}_${datos.propietario.apellido}`.replace(/\s+/g, '_')
    const filename = `Liquidacion_${nombreProp}_${datos.mes.replace(/\s+/g, '_')}.pdf`
    res.set('Content-Type', 'application/pdf')
    res.set('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(buffer)
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error generando liquidación' })
  }
})

// ─── Enviar recibo por WhatsApp ───────────────────────────────────────────────

router.post('/:id/enviar-whatsapp', async (req, res) => {
  const pago = await prisma.pago.findUnique({
    where: { id: req.params.id },
    include: { persona: true, propiedad: true },
  })
  if (!pago) return res.status(404).json({ error: 'Pago no encontrado' })
  const telInq = destinoWA(pago.persona?.whatsapp)
  if (!telInq) return res.status(400).json({ error: 'El inquilino no tiene WhatsApp registrado' })

  const datos = await buildDatosRecibo(req.params.id)
  if (!datos) return res.status(400).json({ error: 'No se pudieron obtener los datos del recibo' })

  try {
    const buffer = await generarReciboPDF(datos)
    const fmt = (n: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)
    const nombre = pago.persona?.nombre ?? ''
    const periodo = pago.periodo || datos.mes || ''
    const monto = fmt(datos.totalRecibo)
    const dir = pago.propiedad?.direccion || ''
    const filename = `Recibo_${nombre}_${periodo}.pdf`.replace(/\s+/g, '_')

    // Un solo mensaje con el PDF adjunto (plantilla gutleber_recibo_pdf): llega siempre y en orden.
    // Si esa plantilla todavía no está aprobada, va el saludo y después el PDF (con una pausa para que
    // lleguen en orden; el PDF suelto solo llega si el inquilino escribió en las últimas 24 hs).
    const { guardarBuffer } = await import('../services/upload')
    const urlPdf = guardarBuffer(buffer, 'pdf')
    try {
      await sendTemplate(telInq, 'gutleber_recibo_pdf', [nombre, periodo, monto, dir], { link: urlPdf, filename })
    } catch (errPdf) {
      logger.warn({ err: String(errPdf) }, '⚠️ Plantilla con PDF no disponible — envío saludo + PDF por separado')
      await sendTemplate(telInq, 'gutleber_recibo', [nombre, periodo, monto, dir])
      await new Promise((r) => setTimeout(r, 4000))
      try {
        await sendPDF(telInq, buffer, filename)
      } catch (err) {
        logger.warn({ err }, '⚠️ No se pudo adjuntar el PDF del recibo (puede ser ventana de 24hs)')
      }
    }

    await prisma.pago.update({ where: { id: pago.id }, data: { comprobanteEnviado: true } })
    await prisma.inboxItem.create({
      data: {
        canal: 'WHATSAPP',
        mensaje: `Recibo enviado: ${pago.concepto}`,
        tipo: 'SALIENTE',
        personaId: pago.personaId || undefined,
        propiedadId: pago.propiedadId || undefined,
      },
    })
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error enviando' })
  }
})

export default router
