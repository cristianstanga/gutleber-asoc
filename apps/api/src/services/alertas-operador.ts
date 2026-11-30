import { sendTemplate, sendText } from './whatsapp-meta'
import { logger } from '../index'

// Números de los operadores que reciben alertas (formato internacional sin +), ej: 5493764716705
function getOperadores(): string[] {
  const raw = process.env.NOTIF_OPERADORES ?? ''
  return raw.split(',').map(n => n.trim()).filter(Boolean)
}

/**
 * Manda una alerta interna con la plantilla aprobada `gutleber_alerta_interna`
 * ("Aviso del sistema de gestión de Gutleber & Co.: {{1}}. Puede verlo y responder desde el panel...").
 * Se usa plantilla porque el texto libre solo llega si el operador escribió en las últimas 24 hs.
 * El resumen va en una sola línea: Meta no acepta saltos de línea en los parámetros.
 */
export async function alertarOperadores(resumen: string): Promise<void> {
  const operadores = getOperadores()
  if (operadores.length === 0) {
    logger.warn('⚠️  NOTIF_OPERADORES no configurado — alerta no enviada')
    return
  }
  const linea = resumen.replace(/\s*\n+\s*/g, ' · ').replace(/\s{4,}/g, ' ').trim().slice(0, 900)
  await Promise.allSettled(
    operadores.map(num =>
      sendTemplate(num, 'gutleber_alerta_interna', [linea]).catch((err) => {
        // Respaldo (p. ej. mientras Meta no aprueba la plantilla): texto libre, llega si el operador
        // le escribió al número oficial en las últimas 24 hs
        logger.warn({ err: String(err), num }, '⚠️ Plantilla de alerta falló — envío como texto')
        return sendText(num, `🔔 Aviso del sistema Gutleber & Co.: ${linea}.`).catch((e) =>
          logger.error({ err: e, num }, '❌ Error enviando alerta a operador'))
      }),
    ),
  )
}

export async function alertarVisita(params: {
  nombre: string
  direccion: string
  diaHorario: string
  conversacionId: string
}): Promise<void> {
  await alertarOperadores(`nueva visita solicitada por ${params.nombre} para ${params.direccion}, ${params.diaHorario}`)
}

export async function alertarRedFlag(params: {
  nombre: string
  numero: string
  motivo: string
  conversacionId: string
}): Promise<void> {
  await alertarOperadores(`atención requerida con ${params.nombre || params.numero}: ${params.motivo}`)
}
