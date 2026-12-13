/**
 * Cron jobs automáticos — Gutleber & Co.
 *
 * Schedules:
 *   Día 1 08:00  → generar pagos del mes
 *   Día 2 09:00  → recordatorio vencimiento al inquilino (vence día 10)
 *   Día 6 09:00  → notificar mora al propietario
 *   Día 10 09:00 → marcar pagos pendientes como MORA
 *   Lunes 09:00  → alertar contratos por vencer (30 y 7 días)
 */

import cron from 'node-cron'
import { prisma, logger } from '../index'
import { EstadoPago, TipoPago, Moneda } from '@prisma/client'
import { sendText, sendTemplate, destinoWA } from './whatsapp-meta'
import { alertarOperadores } from './alertas-operador'
import { generarPropuestas, aplicarPropuestasVencidas } from './ajustes'
import { catalogoConfigurado, sincronizarCatalogoMeta } from './catalogo-meta'
import { retomarConversacionesDesatendidas } from './atencion'
import { avisarSinPagar, contratosSinCobroDelMes } from './avisos-cobro'
import { enviarResumenesCuatrimestrales } from './resultado'
import { exec } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import path from 'path'

const execAsync = promisify(exec)

// Espera aleatoria entre mensajes para parecer humano (5–12 segundos)
const pausaEntreEnvios = () =>
  new Promise((r) => setTimeout(r, 5000 + Math.floor(Math.random() * 7000)))

// ─── Init ─────────────────────────────────────────────────────────────────────

// Las tareas se programan en hora de Argentina (el contenedor corre en UTC)
const TZ = { timezone: 'America/Argentina/Buenos_Aires' }

// ── Calendario ──────────────────────────────────────────────────────────────
// Las fechas de vencimiento se guardan como "día calendario" (medianoche UTC).

/** Fecha de hoy en Argentina como día calendario (medianoche UTC) */
export function hoyAR(): Date {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
    .format(new Date()).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
const mismoDia = (a: Date, b: Date) => a.getTime() === b.getTime()
const sumarDias = (f: Date, n: number) => new Date(f.getTime() + n * 86_400_000)

/** Primer día hábil (lunes a viernes) desde el día `dia` del mes de `ref` */
export function diaHabilDesde(ref: Date, dia: number): Date {
  let f = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), dia))
  while (f.getUTCDay() === 0 || f.getUTCDay() === 6) f = sumarDias(f, 1)
  return f
}
/** Vencimiento del alquiler del mes: el 10, o el lunes siguiente si cae sábado o domingo */
const vencimientoDelMes = (ref: Date) => diaHabilDesde(ref, 10)
const fechaLarga = (f: Date) => f.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const nombreMes = (f: Date) => f.toLocaleDateString('es-AR', { month: 'long', timeZone: 'UTC' })

export function initCron() {
  // En la Mac de desarrollo no corren (evita generar pagos o mandar avisos con datos locales)
  if (process.env.NODE_ENV !== 'production' && process.env.CRON_LOCAL !== 'true') {
    logger.warn('⏸️  Tareas programadas desactivadas fuera de producción (CRON_LOCAL=true para activarlas)')
    return
  }
  // Los cobros del mes los crea Cintia a mano (cada uno con sus ítems) y manda el aviso desde Pagos.
  // Ya no se generan solos ni sale un recordatorio genérico el día 1 (decisión 2026-12-13).

  // Día 5 (o el hábil siguiente), 10 hs — aviso del mes a los que todavía no pagaron
  // (no repite a quien se le mandó en las últimas 24 hs) + aviso a Cintia de los cobros que faltan crear
  cron.schedule('0 10 * * 1-5', async () => {
    if (!mismoDia(hoyAR(), diaHabilDesde(hoyAR(), 5))) return
    try {
      const r = await avisarSinPagar('Automático', true, true)
      const faltan = await contratosSinCobroDelMes()
      logger.info({ ...r, faltanCrear: faltan.length }, '📄 Avisos de cobro del día 5')
      const partes: string[] = [`día 5: se mandó el aviso del mes a ${r.enviados} inquilinos que no pagaron`]
      if (r.omitidos.length) partes.push(`no se pudo: ${r.omitidos.join(' · ')}`)
      if (faltan.length) partes.push(`faltan crear los cobros de: ${faltan.map((v) => v.propiedad.direccion).join(', ')}`)
      await alertarOperadores(partes.join('. '), { url: '/pagos' })
    } catch (err) { logger.error({ err }, 'Error en avisos del día 5') }
  }, TZ)

  // Día de vencimiento (10 o lunes siguiente), 8:30 hs — "hoy vence, desde mañana corre la mora"
  cron.schedule('30 8 * * 1-5', async () => {
    if (!mismoDia(hoyAR(), vencimientoDelMes(hoyAR()))) return
    logger.info('⏰ Cron: aviso de vencimiento del día a quienes no pagaron...')
    await avisoVenceHoy()
  }, TZ)

  // Todos los días 00:05 — marcar en mora lo vencido e impago (desde el día siguiente al vencimiento)
  cron.schedule('5 0 * * *', async () => {
    await marcarMora()
  }, TZ)

  // Primer día hábil después del vencimiento, 9 hs — avisar impagos a los propietarios
  cron.schedule('0 9 * * 1-5', async () => {
    if (!mismoDia(hoyAR(), diaHabilDesde(hoyAR(), vencimientoDelMes(hoyAR()).getUTCDate() + 1))) return
    logger.info('⏰ Cron: avisando impagos a propietarios...')
    await avisarPropietarioMora()
  }, TZ)

  // Todos los días 10 hs — ajustes por índice: aplicar las propuestas que llegaron a su fecha y
  // generar las nuevas (15 días antes de cada ajuste), avisando a Cintia
  cron.schedule('0 10 * * *', async () => {
    try {
      const aplicadas = await aplicarPropuestasVencidas()
      const creadas = await generarPropuestas()
      if (aplicadas || creadas) logger.info(`⏰ Ajustes: ${aplicadas} aplicados, ${creadas} propuestas nuevas`)
    } catch (err) {
      logger.error({ err }, 'Error en cron de ajustes')
    }
  }, TZ)

  // Lunes — revisar contratos por vencer
  cron.schedule('0 9 * * 1', async () => {
    logger.info('⏰ Cron: contratos por vencer...')
    await alertarContratosVencer()
  }, TZ)


  // Primer día hábil de enero, mayo y septiembre, 10 hs — resumen cuatrimestral a cada propietario
  cron.schedule('0 10 1-7 1,5,9 *', async () => {
    const hoy = hoyAR()
    const dow = hoy.getUTCDay()
    if (dow === 0 || dow === 6) return
    // es el primer hábil si ningún día anterior del mes fue hábil
    for (let d = 1; d < hoy.getUTCDate(); d++) {
      const w = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), d)).getUTCDay()
      if (w !== 0 && w !== 6) return
    }
    try {
      const r = await enviarResumenesCuatrimestrales()
      logger.info(r, '📊 Resúmenes cuatrimestrales enviados')
      if (r.omitidos.length) await alertarOperadores(`resúmenes cuatrimestrales: se mandaron ${r.enviados}. No se pudo: ${r.omitidos.join(' · ')}`)
    } catch (err) { logger.error({ err }, 'Error en resúmenes cuatrimestrales') }
  }, TZ)

  // Cada 5 min — conversaciones en manos del equipo sin respuesta hace más de 30 min: las retoma el agente
  cron.schedule('*/5 * * * *', async () => {
    try { await retomarConversacionesDesatendidas() } catch (err) { logger.error({ err }, 'Error retomando conversaciones') }
  }, TZ)

  // Diario 07:00 — catálogo de WhatsApp igual a lo disponible
  cron.schedule('0 7 * * *', async () => {
    if (!catalogoConfigurado()) return
    try { await sincronizarCatalogoMeta() } catch (err) { logger.error({ err }, 'Error en cron catálogo de WhatsApp') }
  }, TZ)

  // Diario 03:00 — backup de base de datos
  cron.schedule('0 3 * * *', async () => {
    logger.info('⏰ Cron: backup de base de datos...')
    await hacerBackup()
  }, TZ)

  logger.info('📅 Cron jobs iniciados (7 schedules)')
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const formatARS = (n: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)

const mesStr = () => {
  const hoy = new Date()
  return hoy.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })
}

async function enviarWA(numero: string | null | undefined, mensaje: string, contexto: string) {
  if (!numero) {
    logger.warn(`⚠️  Sin WhatsApp para ${contexto} — mensaje no enviado`)
    return
  }
  try {
    await sendText(numero, mensaje)
    logger.info(`📨 WA enviado a ${contexto}`)
  } catch (err) {
    logger.error({ err }, `Error enviando WA a ${contexto}`)
  }
}

// ─── Generar pagos del mes ────────────────────────────────────────────────────

async function generarPagosMensuales() {
  const hoy = new Date()
  const periodo = hoy.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' })
    .replace(' ', '-').toLowerCase()

  const vinculos = await prisma.vinculo.findMany({
    where: { activo: true, tipo: 'ALQUILER' },
    include: { propiedad: true, persona: true },
  })

  let generados = 0
  for (const v of vinculos) {
    // Ya existe el cobro del mes si coincide el período o si hay un alquiler que vence este mes
    // (los cargados a mano desde el panel guardan el período como "Diciembre de 2026")
    const venc = vencimientoDelMes(hoyAR())
    const inicioMes = new Date(Date.UTC(venc.getUTCFullYear(), venc.getUTCMonth(), 1))
    const inicioMesSig = new Date(Date.UTC(venc.getUTCFullYear(), venc.getUTCMonth() + 1, 1))
    const yaExiste = await prisma.pago.findFirst({
      where: {
        vinculoId: v.id,
        OR: [
          { periodo },
          { tipo: TipoPago.ALQUILER, fechaVencimiento: { gte: inicioMes, lt: inicioMesSig } },
        ],
      },
    })
    if (yaExiste) continue

    await prisma.pago.create({
      data: {
        tipo: TipoPago.ALQUILER,
        concepto: `Alquiler ${periodo} — ${v.propiedad?.direccion}`,
        monto: v.alquilerActual || 0,
        moneda: Moneda.ARS,
        periodo,
        estado: EstadoPago.PENDIENTE,
        fechaVencimiento: venc,
        propiedadId: v.propiedadId,
        personaId: v.personaId,
        vinculoId: v.id,
      },
    })
    generados++
    logger.info(`✅ Pago generado: ${v.persona?.nombre} — ${periodo}`)
  }
  logger.info(`📊 ${generados} pagos generados para ${periodo}`)
}

// ─── Recordatorio al inquilino (vence en 3 días — día 2 del mes) ──────────────

let enviandoRecordatorios = false

/**
 * Recordatorio de vencimiento a inquilinos (primer día hábil del mes; también a mano desde Cobros).
 * Genera los pagos del mes si faltan, devuelve cuántos se van a enviar y los manda en segundo plano.
 */
export async function recordatorioInquilinoVencimiento(): Promise<{ aEnviar: number; sinWhatsapp: string[]; alNumeroDePrueba?: string[]; enCurso?: boolean }> {
  if (enviandoRecordatorios) return { aEnviar: 0, sinWhatsapp: [], enCurso: true }
  await generarPagosMensuales() // no duplica: si ya existen, no hace nada
  const venc = vencimientoDelMes(hoyAR())

  const pagos = await prisma.pago.findMany({
    where: {
      estado: EstadoPago.PENDIENTE,
      tipo: TipoPago.ALQUILER,
      fechaVencimiento: { lte: venc },
    },
    include: { persona: true, propiedad: true },
  })

  const sinWhatsapp = pagos.filter(p => !destinoWA(p.persona?.whatsapp)).map(p => `${p.persona?.nombre ?? ''} ${p.persona?.apellido ?? ''}`.trim())
  sinWhatsapp.forEach(n => logger.warn(`⚠️  Sin WhatsApp para inquilino ${n} — recordatorio no enviado`))
  const conWhatsapp = pagos.filter(p => destinoWA(p.persona?.whatsapp))

  enviandoRecordatorios = true
  ;(async () => {
    for (const p of conWhatsapp) {
      const vence = fechaLarga(p.fechaVencimiento)
      try {
        await sendTemplate(destinoWA(p.persona!.whatsapp)!, 'gutleber_recordatorio_vencimiento', [
          p.persona!.nombre, vence, p.propiedad?.direccion ?? 'su propiedad', formatARS(p.monto),
        ])
        logger.info(`📨 Recordatorio enviado a ${p.persona!.nombre}`)
      } catch (err) {
        logger.error({ err }, `Error enviando recordatorio a ${p.persona!.nombre}`)
      }
      await pausaEntreEnvios()
    }
  })().finally(() => { enviandoRecordatorios = false })

  const alNumeroDePrueba = conWhatsapp.filter(p => !p.persona?.whatsapp).map(p => `${p.persona?.nombre ?? ''} ${p.persona?.apellido ?? ''}`.trim())
  return { aEnviar: conWhatsapp.length, sinWhatsapp, alNumeroDePrueba }
}

// ─── Día de vencimiento, 8:30: "hoy vence" (o estado de deuda si arrastra meses) ──

async function avisoVenceHoy() {
  const hoy = hoyAR()
  const impagos = await prisma.pago.findMany({
    where: {
      tipo: TipoPago.ALQUILER,
      estado: { in: [EstadoPago.PENDIENTE, EstadoPago.MORA] },
      fechaVencimiento: { lte: hoy },
    },
    include: { persona: true, propiedad: true },
    orderBy: { fechaVencimiento: 'asc' },
  })

  // Un mensaje por inquilino y propiedad, con el total adeudado
  const grupos = new Map<string, typeof impagos>()
  for (const p of impagos) {
    const clave = `${p.personaId}|${p.propiedadId}`
    grupos.set(clave, [...(grupos.get(clave) ?? []), p])
  }

  for (const pagos of grupos.values()) {
    const persona = pagos[0].persona
    const numInq = destinoWA(persona?.whatsapp)
    if (!persona || !numInq) { logger.warn(`⚠️  Sin WhatsApp para ${persona?.nombre} — estado de deuda no enviado`); continue }
    let total = 0
    let conMora = false
    for (const p of pagos) {
      // Mora (según contrato, misma fórmula que el panel): si pagó hasta el vencimiento, 0; si no, 1% por día contado desde el día 1 del mes (el 11 → 11%, el 14 → 14%)
      const inicioMes = new Date(Date.UTC(p.fechaVencimiento.getUTCFullYear(), p.fechaVencimiento.getUTCMonth(), 1))
      const dias = hoy <= p.fechaVencimiento ? 0 : Math.round((hoy.getTime() - inicioMes.getTime()) / 86_400_000) + 1
      const mora = dias > 0 ? Math.round((p.monto * dias) / 100) : 0
      if (mora > 0) conMora = true
      total += p.monto + mora
    }
    // Solo el mes actual → "hoy vence"; si arrastra meses anteriores → estado de deuda completo
    const soloHoy = pagos.every((p) => mismoDia(p.fechaVencimiento, hoy))
    if (!soloHoy && !pagos.some((p) => mismoDia(p.fechaVencimiento, hoy))) continue // sin vencimiento hoy: no se avisa hoy
    const direccion = pagos[0].propiedad?.direccion ?? 'su propiedad'
    try {
      if (soloHoy) {
        await sendTemplate(numInq, 'gutleber_vence_hoy', [persona.nombre, direccion, formatARS(total)])
      } else {
        const meses = [...new Set(pagos.map((p) => nombreMes(p.fechaVencimiento)))]
        const periodo = (meses.length > 1 ? `${meses.slice(0, -1).join(', ')} y ${meses[meses.length - 1]}` : meses[0]) +
          (conMora ? ' (incluye mora)' : '')
        await sendTemplate(numInq, 'gutleber_estado_deuda', [persona.nombre, formatARS(total), direccion, periodo])
      }
      logger.info(`📨 Aviso de vencimiento enviado a ${persona.nombre}: ${formatARS(total)}`)
    } catch (err) {
      logger.error({ err }, `Error enviando estado de deuda a ${persona.nombre}`)
    }
    await pausaEntreEnvios()
  }
}

// ─── Avisar al propietario que el inquilino no pagó (día 6) ───────────────────

async function avisarPropietarioMora() {
  const venc = vencimientoDelMes(hoyAR())

  // Pagos de este mes que vencieron el 10 y siguen impagos (ya marcados en MORA por marcarMora)
  const pagosImpagos = await prisma.pago.findMany({
    where: {
      estado: { in: [EstadoPago.PENDIENTE, EstadoPago.MORA] },
      tipo: TipoPago.ALQUILER,
      fechaVencimiento: venc,
    },
    include: {
      persona: true,       // inquilino
      propiedad: true,
      vinculo: {
        include: {
          // Buscar si la propiedad tiene un vínculo de administración con propietario
        },
      },
    },
  })

  for (const p of pagosImpagos) {
    if (!p.propiedadId) continue

    // Buscar propietario: primero por propietarioId directo, luego fallback a ADMINISTRACION
    const propConProp = await prisma.propiedad.findUnique({
      where: { id: p.propiedadId },
      include: { propietario: true },
    })
    const propietario = propConProp?.propietario ?? (
      await prisma.vinculo.findFirst({
        where: { propiedadId: p.propiedadId, tipo: 'ADMINISTRACION', activo: true },
        include: { persona: true },
      })
    )?.persona

    const numProp = destinoWA(propietario?.whatsapp)
    if (propietario && numProp) {
      const mes = nombreMes(p.fechaVencimiento)
      try {
        await sendTemplate(numProp, 'gutleber_impago_propietario', [
          propietario.nombre, p.propiedad?.direccion ?? 'su propiedad', mes, formatARS(p.monto),
        ])
        logger.info(`📨 Aviso de impago enviado a propietario ${propietario.nombre}`)
      } catch (err) {
        logger.error({ err }, `Error avisando impago a ${propietario.nombre}`)
      }
      await pausaEntreEnvios()
    }
  }
}

// ─── Marcar mora (día 11 — venció el 10 y no pagaron) ────────────────────────

export async function marcarMora() {
  const hoy = hoyAR()
  const result = await prisma.pago.updateMany({
    where: {
      estado: EstadoPago.PENDIENTE,
      tipo: TipoPago.ALQUILER,
      fechaVencimiento: { lt: hoy },
    },
    data: { estado: EstadoPago.MORA },
  })

  if (result.count > 0) {
    logger.warn(`⚠️  ${result.count} pagos marcados en MORA`)

    // El aviso al inquilino ya salió el día 10 (estado de deuda); acá solo cambia el estado en el panel
  }
}

// ─── Backup de base de datos ─────────────────────────────────────────────────

async function hacerBackup() {
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl) {
    logger.error('❌ Backup: DATABASE_URL no configurada')
    return
  }

  const BACKUPS_DIR = path.join(process.cwd(), 'backups')
  const RETENER_DIAS = 7

  try {
    // Crear carpeta si no existe
    if (!fs.existsSync(BACKUPS_DIR)) fs.mkdirSync(BACKUPS_DIR, { recursive: true })

    const fecha = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
    const archivo = path.join(BACKUPS_DIR, `gutleber_${fecha}.sql.gz`)

    // pg_dump comprimido con gzip
    await execAsync(`pg_dump "${dbUrl}" | gzip > "${archivo}"`, { shell: '/bin/sh' })

    const tamaño = Math.round(fs.statSync(archivo).size / 1024)
    logger.info(`✅ Backup completado: gutleber_${fecha}.sql.gz (${tamaño} KB)`)

    // Rotar: eliminar backups con más de RETENER_DIAS días
    const archivos = fs.readdirSync(BACKUPS_DIR)
      .filter(f => f.startsWith('gutleber_') && f.endsWith('.sql.gz'))
      .map(f => ({ nombre: f, mtime: fs.statSync(path.join(BACKUPS_DIR, f)).mtime }))
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime())

    const limite = new Date(Date.now() - RETENER_DIAS * 24 * 60 * 60 * 1000)
    for (const f of archivos) {
      if (f.mtime < limite) {
        fs.unlinkSync(path.join(BACKUPS_DIR, f.nombre))
        logger.info(`🗑️  Backup antiguo eliminado: ${f.nombre}`)
      }
    }

  } catch (err) {
    logger.error({ err }, '❌ Error en backup de base de datos')
    await alertarOperadores('falló el backup automático de la base de datos, revisar los registros del servidor').catch(() => {})
  }
}

// ─── Alertar contratos por vencer (cada lunes) ───────────────────────────────

async function alertarContratosVencer() {
  const hoy = new Date()

  const UMBRALES = [
    { dias: 30, label: '30 días' },
    { dias: 7,  label: '7 días'  },
  ]

  for (const { dias, label } of UMBRALES) {
    const desde = new Date(hoy.getTime() + (dias - 3) * 24 * 60 * 60 * 1000)
    const hasta = new Date(hoy.getTime() + (dias + 3) * 24 * 60 * 60 * 1000)

    const contratos = await prisma.vinculo.findMany({
      where: { activo: true, fechaFin: { gte: desde, lte: hasta } },
      include: { propiedad: true, persona: true },
    })

    for (const c of contratos) {
      const venc = c.fechaFin!.toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })

      // Notificar al inquilino
      const msgInquilino =
        `📋 Hola ${c.persona.nombre},\n\n` +
        `Le informamos que su contrato de alquiler en *${c.propiedad.direccion}* ` +
        `vence el *${venc}* (en aprox. ${label}).\n\n` +
        `Si desea renovarlo, comuníquese con nosotros a la brevedad para coordinar.\n` +
        `— *Gutleber & Co.* 🏢`
      await enviarWA(c.persona.whatsapp, msgInquilino, `inquilino ${c.persona.nombre} (contrato)`)
      await pausaEntreEnvios()

      // Notificar al propietario — primero propietarioId directo, luego fallback ADMINISTRACION
      const propConProp = await prisma.propiedad.findUnique({
        where: { id: c.propiedadId },
        include: { propietario: true },
      })
      const propietario = propConProp?.propietario ?? (
        await prisma.vinculo.findFirst({
          where: { propiedadId: c.propiedadId, tipo: 'ADMINISTRACION', activo: true },
          include: { persona: true },
        })
      )?.persona

      if (propietario?.whatsapp) {
        const msgProp =
          `📋 Hola ${propietario.nombre},\n\n` +
          `El contrato de alquiler de *${c.propiedad.direccion}* ` +
          `vence el *${venc}* (en aprox. ${label}).\n\n` +
          `Estamos coordinando la renovación con el inquilino. Le mantendremos informado.\n` +
          `— *Gutleber & Co.* 🏢`
        await enviarWA(propietario.whatsapp, msgProp, `propietario ${propietario.nombre} (contrato)`)
        await pausaEntreEnvios()
      }

      logger.info(`📅 Alerta ${label}: contrato ${c.persona.nombre} — ${c.propiedad.direccion}`)
    }
  }
}
