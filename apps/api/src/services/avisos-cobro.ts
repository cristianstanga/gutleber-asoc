/**
 * Aviso de cobro del mes: Cintia crea el cobro a mano (con sus ítems) y le manda al inquilino el
 * desglose por WhatsApp con un PDF adjunto. Cada envío queda registrado (quién, cuándo, qué monto,
 * qué detalle, y si le llegó / lo leyó). Se puede reenviar; siempre se ve que ya se mandó.
 */
import { vencimientoEfectivo } from './mora'
import { prisma, logger } from '../index'
import { sendTemplate, sendText, sendPDF, destinoWA } from './whatsapp-meta'
import { generarAvisoCobroPDF } from './pdf'
import { guardarPrivado } from './upload'

const fmt = (n: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export interface ItemAviso { descripcion: string; nota?: string; monto: number }

/** Arma el desglose del cobro tal como se le informa al inquilino */
export async function armarAviso(pagoId: string) {
  const pago = await prisma.pago.findUnique({
    where: { id: pagoId },
    include: { persona: true, propiedad: true, vinculo: true },
  })
  if (!pago) throw new Error('Cobro no encontrado')
  if (!pago.persona) throw new Error('El cobro no tiene inquilino asociado')
  const venc = vencimientoEfectivo(pago.fechaVencimiento) // si cayó fin de semana o feriado, el hábil siguiente
  const periodoTexto = `${MESES[venc.getUTCMonth()]} de ${venc.getUTCFullYear()}`

  // ¿Este mes entra un ajuste por índice? (aplicado, con fecha de ajuste en este mes o el anterior)
  let notaAjuste: string | undefined
  if (pago.vinculoId) {
    const desde = new Date(Date.UTC(venc.getUTCFullYear(), venc.getUTCMonth() - 1, 1))
    const hasta = new Date(Date.UTC(venc.getUTCFullYear(), venc.getUTCMonth() + 1, 1))
    const ajuste = await prisma.propuestaAjuste.findFirst({
      where: { vinculoId: pago.vinculoId, estado: 'APLICADA', fechaAjuste: { gte: desde, lt: hasta } },
      orderBy: { fechaAjuste: 'desc' },
    })
    if (ajuste?.porcentaje != null) {
      notaAjuste = `Incluye el ajuste por ${ajuste.indice} de +${String(Math.round(ajuste.porcentaje * 100) / 100).replace('.', ',')} % según contrato (antes ${fmt(ajuste.montoActual)})`
    }
  }

  const items: ItemAviso[] = [{ descripcion: `Alquiler ${periodoTexto}`, nota: notaAjuste, monto: pago.monto }]
  for (const c of ((pago.conceptosExtra as { descripcion: string; monto: number }[] | null) ?? [])) {
    if (!Number(c.monto)) continue
    items.push({ descripcion: c.descripcion || (Number(c.monto) < 0 ? 'Descuento' : 'Otro concepto'), monto: Number(c.monto) })
  }
  const total = items.reduce((s, i) => s + i.monto, 0)
  return { pago, items, total, periodoTexto }
}

/** Manda el aviso (PDF adjunto) y deja la constancia. autor = nombre de quien lo mandó o "Automático" */
export async function enviarAvisoCobro(pagoId: string, autor: string, automatico = false) {
  const { pago, items, total, periodoTexto } = await armarAviso(pagoId)
  const persona = pago.persona!
  const tel = destinoWA(persona.whatsapp)
  if (!tel) throw new Error(`${persona.nombre} ${persona.apellido ?? ''} no tiene WhatsApp cargado`.trim())

  const venc = vencimientoEfectivo(pago.fechaVencimiento) // si cayó fin de semana o feriado, el hábil siguiente
  const vencTexto = `${venc.getUTCDate()} de ${MESES[venc.getUTCMonth()]}`
  const direccion = pago.propiedad?.direccion ?? ''
  const pdf = await generarAvisoCobroPDF({
    periodo: periodoTexto.replace(/^\w/, (c) => c.toUpperCase()),
    fechaEmision: new Date(),
    vencimiento: venc,
    inquilino: { nombre: persona.nombre, apellido: persona.apellido ?? '' },
    propiedad: { direccion },
    items, total,
  })
  const filename = `Aviso_de_cobro_${periodoTexto.replace(/\s+/g, '_')}.pdf`
  const urlPdf = guardarPrivado(pdf, 'pdf')

  // Plantilla con el PDF adjunto (llega siempre). Si todavía no está aprobada: texto + PDF por separado
  // (solo llega si el inquilino escribió en las últimas 24 hs).
  let wamid: string | undefined
  try {
    wamid = await sendTemplate(tel, 'gutleber_aviso_cobro', [persona.nombre, periodoTexto, direccion, fmt(total), vencTexto], { link: urlPdf, filename })
  } catch (err) {
    logger.warn({ err: String(err) }, '⚠️ Plantilla de aviso de cobro no disponible — envío texto + PDF')
    const detalle = items.map((i) => `• ${i.descripcion}: ${i.monto < 0 ? '-' : ''}${fmt(Math.abs(i.monto))}`).join('\n')
    wamid = await sendText(tel,
      `Hola ${persona.nombre}, le enviamos el detalle de su alquiler de ${periodoTexto} (${direccion}):\n${detalle}\n\n` +
      `*Total a pagar: ${fmt(total)}* — vence el ${vencTexto}. Pasado el vencimiento corre la mora según contrato.\n\nEstamos a disposición. Gutleber & Co.`)
    await new Promise((r) => setTimeout(r, 3000))
    await sendPDF(tel, pdf, filename).catch((e) => logger.warn({ err: String(e) }, '⚠️ No se pudo adjuntar el PDF del aviso'))
  }

  const aviso = await prisma.avisoCobro.create({
    data: { pagoId, enviadoPor: autor, automatico, total, detalle: items as unknown as object, wamid: wamid ?? null, pdfUrl: urlPdf, estado: 'enviado' },
  })

  // También queda en la conversación del CRM del inquilino
  const ult8 = tel.replace(/\D/g, '').slice(-8)
  const conv = await prisma.conversacion.findFirst({ where: { OR: [{ numero: { endsWith: ult8 } }, { telefonoReal: { endsWith: ult8 } }] } })
  if (conv) {
    await prisma.inboxItem.create({
      data: {
        canal: 'WHATSAPP', tipo: 'SALIENTE', numero: conv.numero, conversacionId: conv.id, personaId: persona.id, leido: true,
        mensaje: `📄 Aviso de cobro de ${periodoTexto}: total ${fmt(total)}, vence el ${vencTexto}`,
        mediaTipo: 'document', mediaUrl: urlPdf, autor: automatico ? null : autor,
      },
    })
  }
  return aviso
}

/** Cobros del mes impagos (para el filtro y el envío masivo) */
export async function cobrosSinPagarDelMes(ref = new Date()) {
  const desde = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 1))
  const hasta = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + 1, 1))
  return prisma.pago.findMany({
    where: { tipo: 'ALQUILER', estado: { in: ['PENDIENTE', 'MORA', 'VENCIDO'] }, fechaVencimiento: { gte: desde, lt: hasta } },
    include: { persona: true, propiedad: true, avisos: { orderBy: { createdAt: 'desc' }, take: 1 } },
  })
}

/**
 * Envío masivo a los que no pagaron. soloSinAvisoReciente: no repite a quien ya se le mandó en las últimas 24 hs.
 */
export async function avisarSinPagar(autor: string, automatico: boolean, soloSinAvisoReciente = true) {
  const cobros = await cobrosSinPagarDelMes()
  const hace24 = Date.now() - 24 * 60 * 60_000
  let enviados = 0
  const omitidos: string[] = []
  for (const c of cobros) {
    if (soloSinAvisoReciente && c.avisos[0] && c.avisos[0].createdAt.getTime() > hace24) continue
    try {
      await enviarAvisoCobro(c.id, autor, automatico)
      enviados++
      await new Promise((r) => setTimeout(r, 1500))
    } catch (err) {
      omitidos.push(`${c.propiedad?.direccion ?? c.id}: ${err instanceof Error ? err.message : 'error'}`)
    }
  }
  return { enviados, omitidos }
}

/** Contratos de alquiler activos que todavía no tienen el cobro del mes creado */
export async function contratosSinCobroDelMes(ref = new Date()) {
  const desde = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 1))
  const hasta = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + 1, 1))
  return prisma.vinculo.findMany({
    where: {
      tipo: 'ALQUILER', activo: true, fechaInicio: { lt: hasta },
      pagos: { none: { tipo: 'ALQUILER', fechaVencimiento: { gte: desde, lt: hasta } } },
    },
    include: { persona: true, propiedad: true },
  })
}

/** Estado de entrega que informa WhatsApp (enviado → entregado → leído / fallido) */
export async function actualizarEstadoAviso(wamid: string, estado: string) {
  const orden = ['enviado', 'sent', 'delivered', 'read']
  const nuevo = estado === 'failed' ? 'failed' : estado
  const aviso = await prisma.avisoCobro.findFirst({ where: { wamid } })
  if (!aviso) return
  if (nuevo !== 'failed' && orden.indexOf(nuevo) <= orden.indexOf(aviso.estado)) return
  await prisma.avisoCobro.update({ where: { id: aviso.id }, data: { estado: nuevo } })
}
