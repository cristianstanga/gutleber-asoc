/**
 * Ajustes de alquiler automáticos por índice.
 *
 *  1. 15 días antes de la fecha de ajuste de cada contrato se calcula el nuevo monto con el índice
 *     oficial (ICL del BCRA / IPC del INDEC) y se crea una PropuestaAjuste.
 *  2. Se le avisa a Cintia (NOTIF_OPERADORES): si está bien no hace nada; si quiere cambiar el %
 *     lo edita en el panel (Ajuste de índices).
 *  3. 10 días antes de la fecha de ajuste, si nadie la anuló, se aplica sola: se actualiza el
 *     contrato, los pagos desde esa fecha y se avisa al inquilino por WhatsApp.
 *
 *  Siempre quedan al menos 5 días para revisar: si la propuesta se crea tarde (p. ej. el contrato se cargó
 *  cerca de la fecha de ajuste), se aplica 5 días después de creada.
 *
 *  Ajustes ATRASADOS (fecha ya pasada al generar la propuesta) o sin cálculo posible NUNCA se aplican
 *  solos: quedan para que Cintia los revise.
 */
import { prisma, logger } from '../index'
import { calcularAjusteContrato } from './indices-api'
import { sendTemplate, destinoWA } from './whatsapp-meta'
import { alertarOperadores } from './alertas-operador'

const DIAS_PROPUESTA = 15
const DIAS_APLICACION = 10
/** Días mínimos que Cintia tiene para revisar una propuesta antes de que se aplique sola */
const DIAS_REVISION_MIN = 5

const formatARS = (n: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)
const fmtPct = (n: number) => `${n >= 0 ? '+' : ''}${n.toLocaleString('es-AR', { maximumFractionDigits: 2 })} %`
const fechaCorta = (d: Date) => d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const nombreMes = (d: Date) => d.toLocaleDateString('es-AR', { month: 'long', timeZone: 'UTC' })

function hoyAR(): Date {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
    .format(new Date()).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
const sumarDias = (f: Date, n: number) => new Date(f.getTime() + n * 86_400_000)
const sumarMeses = (f: Date, n: number) => {
  const r = new Date(f)
  r.setUTCMonth(r.getUTCMonth() + n)
  return r
}

/** Aplica un ajuste a un contrato: monto nuevo, próxima fecha, pagos desde la fecha de ajuste y aviso al inquilino. */
export async function aplicarAjuste(vinculoId: string, porcentaje: number): Promise<{ montoAnterior: number; nuevoMonto: number; proximaActualizacion: Date; avisado: boolean }> {
  const v = await prisma.vinculo.findUniqueOrThrow({ where: { id: vinculoId }, include: { propiedad: true, persona: true } })
  const meses = v.periodicidad || 4
  const fechaAjuste = v.proximaActualizacion ?? hoyAR()
  const montoAnterior = v.alquilerActual || 0
  const nuevoMonto = Math.round(montoAnterior * (1 + porcentaje / 100))
  const proximaActualizacion = sumarMeses(fechaAjuste, meses)

  // Un ajuste atrasado rige desde el mes en curso: los meses anteriores ya se cobraron (en el sistema
  // anterior) y la diferencia no se cobra (decisión 2027-01-01).
  const hoy = hoyAR()
  const inicioMesActual = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1))
  const rigeDesde = fechaAjuste < inicioMesActual ? inicioMesActual : fechaAjuste

  await prisma.vinculo.update({ where: { id: v.id }, data: { alquilerActual: nuevoMonto, proximaActualizacion } })
  // Solo los pagos del nuevo período (no el del mes en curso si se aprueba antes de tiempo)
  await prisma.pago.updateMany({
    where: { vinculoId: v.id, estado: 'PENDIENTE', fechaVencimiento: { gte: rigeDesde } },
    data: { monto: nuevoMonto },
  })

  let avisado = false
  const numInq = destinoWA(v.persona.whatsapp)
  if (numInq && v.indice) {
    const mesInicio = rigeDesde.toLocaleDateString('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    try {
      await sendTemplate(numInq, 'gutleber_ajuste_alquiler_v2', [
        v.persona.nombre, v.propiedad.direccion, v.indice, mesInicio, `${meses} meses`, formatARS(nuevoMonto),
      ])
      avisado = !!v.persona.whatsapp
    } catch (err) {
      logger.warn({ err, vinculoId }, '⚠️ No se pudo avisar el ajuste al inquilino por WhatsApp')
    }
  }
  if (!v.persona.whatsapp) logger.warn(`⚠️ ${v.persona.nombre} no tiene WhatsApp cargado — no se le avisó el ajuste`)
  logger.info(`📈 Ajuste aplicado: ${v.propiedad.direccion} ${formatARS(montoAnterior)} → ${formatARS(nuevoMonto)} (${fmtPct(porcentaje)})`)
  return { montoAnterior, nuevoMonto, proximaActualizacion, avisado }
}

/**
 * Anula una propuesta sin tocar el alquiler (p. ej. ese ajuste ya se hizo en el sistema anterior) y pasa
 * el contrato al ajuste siguiente, para que no quede trabado en una fecha vieja. No avisa al inquilino.
 */
export async function anularPropuesta(propuestaId: string): Promise<boolean> {
  const p = await prisma.propuestaAjuste.findUnique({ where: { id: propuestaId }, include: { vinculo: true } })
  if (!p || p.estado !== 'PENDIENTE') return false
  await prisma.propuestaAjuste.update({ where: { id: p.id }, data: { estado: 'ANULADA' } })
  const v = p.vinculo
  if (v.proximaActualizacion && v.proximaActualizacion.getTime() === p.fechaAjuste.getTime()) {
    await prisma.vinculo.update({
      where: { id: v.id },
      data: { proximaActualizacion: sumarMeses(p.fechaAjuste, v.periodicidad || 4) },
    })
  }
  return true
}

/** Crea las propuestas de los contratos que ajustan en los próximos 15 días (o atrasados) y avisa a Cintia. */
export async function generarPropuestas(): Promise<number> {
  const hoy = hoyAR()
  const vinculos = await prisma.vinculo.findMany({
    where: {
      activo: true, tipo: 'ALQUILER', indice: { not: null },
      proximaActualizacion: { not: null, lte: sumarDias(hoy, DIAS_PROPUESTA) },
    },
    include: { propiedad: true, persona: true },
  })

  let creadas = 0
  for (const v of vinculos) {
    const fechaAjuste = v.proximaActualizacion!
    const existe = await prisma.propuestaAjuste.findUnique({ where: { vinculoId_fechaAjuste: { vinculoId: v.id, fechaAjuste } } })
    if (existe) continue

    const meses = v.periodicidad || 4
    const inicioPeriodo = sumarMeses(fechaAjuste, -meses)
    const atrasado = fechaAjuste < hoy
    let porcentaje: number | null = null
    let detalle: string | null = null
    let aproximado = false
    try {
      const c = await calcularAjusteContrato(v.indice!, inicioPeriodo, fechaAjuste)
      porcentaje = c.porcentaje
      detalle = c.detalle
      aproximado = c.aproximado
    } catch (err) {
      detalle = err instanceof Error ? err.message : 'No se pudo calcular'
    }

    // Cálculo incompleto (el índice todavía no tiene publicados todos los meses del período, ej. IPC con
    // 1-2 meses de atraso): el % queda corto, así que NUNCA se aplica solo — lo revisa Cintia
    const aplicarEl = atrasado || porcentaje === null || aproximado ? null
      : new Date(Math.max(sumarDias(fechaAjuste, -DIAS_APLICACION).getTime(), sumarDias(hoy, DIAS_REVISION_MIN).getTime()))
    await prisma.propuestaAjuste.create({
      data: {
        vinculoId: v.id, fechaAjuste, indice: v.indice!, porcentajeCalculado: porcentaje, porcentaje,
        montoActual: v.alquilerActual || 0, detalle: aproximado ? `${detalle} — INCOMPLETO: faltan meses sin publicar, el % real va a ser mayor` : detalle, aplicarEl,
      },
    })
    creadas++

    const quien = `${v.propiedad.direccion} (${v.persona.nombre} ${v.persona.apellido ?? ''})`.replace(/\s+\)/, ')')
    if (porcentaje === null) {
      await alertarOperadores(`no se pudo calcular el ajuste de ${quien} del ${fechaCorta(fechaAjuste)} por ${v.indice}: ${detalle}. Cargá el porcentaje en Ajuste de índices`, { url: '/indices' })
    } else if (aproximado) {
      await alertarOperadores(`el ajuste de ${quien} del ${fechaCorta(fechaAjuste)} por ${v.indice} no se puede calcular completo todavía: ${detalle}. Con los meses publicados da ${fmtPct(porcentaje)}, pero el real va a ser mayor. NO se aplica solo: cargá el porcentaje correcto (FIRA) en Ajuste de índices`, { url: '/indices' })
    } else if (atrasado) {
      await alertarOperadores(`el ajuste de ${quien} figuraba para el ${fechaCorta(fechaAjuste)} y está atrasado. Sugerido ${fmtPct(porcentaje)} por ${v.indice}, de ${formatARS(v.alquilerActual || 0)} a ${formatARS(Math.round((v.alquilerActual || 0) * (1 + porcentaje / 100)))}. No se aplica solo: revisalo en Ajuste de índices`, { url: '/indices' })
    } else {
      const nuevo = Math.round((v.alquilerActual || 0) * (1 + porcentaje / 100))
      await alertarOperadores(
        `propuesta de ajuste automático para ${quien}. Ajusta el ${fechaCorta(fechaAjuste)} por ${v.indice} (${detalle}) ${fmtPct(porcentaje)}: pasa de ${formatARS(v.alquilerActual || 0)} a ${formatARS(nuevo)} por ${meses} meses (${nombreMes(fechaAjuste)} a ${nombreMes(sumarMeses(fechaAjuste, meses - 1))}). ` +
        `Si está bien no tenés que hacer nada: se aplica solo el ${fechaCorta(aplicarEl!)} y se avisa al inquilino. Para verificarlo o cambiar el porcentaje entrá antes a Ajuste de índices`,
      )
    }
  }
  if (creadas) logger.info(`📊 ${creadas} propuestas de ajuste creadas`)
  return creadas
}

/** Aplica las propuestas cuya fecha de aplicación llegó (si nadie las anuló). */
export async function aplicarPropuestasVencidas(): Promise<number> {
  const hoy = hoyAR()
  const propuestas = await prisma.propuestaAjuste.findMany({
    where: { estado: 'PENDIENTE', aplicarEl: { not: null, lte: hoy }, porcentaje: { not: null } },
    include: { vinculo: { include: { propiedad: true } } },
  })
  let aplicadas = 0
  for (const p of propuestas) {
    // Margen mínimo de revisión (también para propuestas creadas antes de esta regla)
    const minimo = sumarDias(new Date(Date.UTC(p.createdAt.getUTCFullYear(), p.createdAt.getUTCMonth(), p.createdAt.getUTCDate())), DIAS_REVISION_MIN)
    if (minimo > hoy) {
      await prisma.propuestaAjuste.update({ where: { id: p.id }, data: { aplicarEl: minimo } })
      await alertarOperadores(`el ajuste de ${p.vinculo.propiedad.direccion} (${fmtPct(p.porcentaje!)}) se aplica solo el ${fechaCorta(minimo)}, para que tengas tiempo de revisarlo en Ajuste de índices`, { url: '/indices' })
      continue
    }
    // Cálculo incompleto que nadie revisó (el % sigue siendo el calculado): no se aplica solo
    if (/aproximado|INCOMPLETO/.test(p.detalle ?? '') && p.porcentaje === p.porcentajeCalculado) {
      await prisma.propuestaAjuste.update({ where: { id: p.id }, data: { aplicarEl: null } })
      await alertarOperadores(`el ajuste de ${p.vinculo.propiedad.direccion} tiene un cálculo incompleto (${fmtPct(p.porcentaje!)}, faltan meses del índice sin publicar) y no se aplica solo. Cargá el porcentaje correcto en Ajuste de índices`, { url: '/indices' })
      continue
    }
    // Si el contrato ya avanzó de fecha (alguien lo ajustó a mano), la propuesta quedó vieja
    if (!p.vinculo.proximaActualizacion || p.vinculo.proximaActualizacion.getTime() !== p.fechaAjuste.getTime()) {
      await prisma.propuestaAjuste.update({ where: { id: p.id }, data: { estado: 'ANULADA' } })
      continue
    }
    try {
      const r = await aplicarAjuste(p.vinculoId, p.porcentaje!)
      await prisma.propuestaAjuste.update({ where: { id: p.id }, data: { estado: 'APLICADA', aplicadaAt: new Date() } })
      aplicadas++
      await alertarOperadores(`se aplicó el ajuste de ${p.vinculo.propiedad.direccion}: ${fmtPct(p.porcentaje!)}, de ${formatARS(r.montoAnterior)} a ${formatARS(r.nuevoMonto)}. ${r.avisado ? 'Ya se le avisó al inquilino' : 'El inquilino NO tiene WhatsApp cargado: avisale vos'}`, { url: '/indices' })
    } catch (err) {
      logger.error({ err, propuesta: p.id }, '❌ Error aplicando propuesta de ajuste')
    }
  }
  return aplicadas
}
