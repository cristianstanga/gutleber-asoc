import { sendTemplate, sendText, sendAudioUrl, sendImageUrl, sendDocumentUrl, sendVideoUrl } from './whatsapp-meta'
import { logger, prisma } from '../index'
import { notificarEquipo, type TipoAviso } from './push'

// Números de los operadores que reciben alertas (formato internacional sin +), ej: 5493764716705
export function getOperadores(): string[] {
  const raw = process.env.NOTIF_OPERADORES ?? ''
  return raw.split(',').map(n => n.trim()).filter(Boolean)
}

/**
 * Manda una alerta interna con la plantilla aprobada `gutleber_alerta_interna`
 * ("Aviso del sistema de gestión de Gutleber & Co.: {{1}}. Puede verlo y responder desde el panel...").
 * Se usa plantilla porque el texto libre solo llega si el operador escribió en las últimas 24 hs.
 * El resumen va en una sola línea: Meta no acepta saltos de línea en los parámetros.
 */
export interface OpcionesAlerta {
  /** Tipo para las notificaciones del teléfono (cada uno elige cuáles recibir). Default: sistema */
  tipo?: TipoAviso
  /** Título de la notificación */
  titulo?: string
  /** Pantalla del panel que abre al tocarla (ej. /inbox?c=<id>) */
  url?: string
  /** Conversación del cliente: el aviso se puede RESPONDER desde WhatsApp y le llega al cliente */
  conversacionId?: string
  /** Adjunto del cliente (audio, foto…) que se reenvía junto al aviso */
  adjunto?: { tipo: string; url: string }
}

// Última vez que cada operador le escribió al número oficial: dentro de las 24 hs se le puede mandar
// texto libre (gratis y con formato); si no, va la plantilla aprobada (siempre llega).
const ultimoMensajeOperador = new Map<string, number>()
const ult10 = (n: string) => n.replace(/\D/g, '').slice(-10)
export function marcarOperadorActivo(numero: string) {
  ultimoMensajeOperador.set(ult10(numero), Date.now())
}
function ventanaAbierta(numero: string) {
  return Date.now() - (ultimoMensajeOperador.get(ult10(numero)) ?? 0) < 23 * 60 * 60_000
}

/** Guarda qué mensaje del equipo corresponde a qué conversación (para el puente) */
async function registrarPuente(wamid: string | undefined, conversacionId?: string) {
  if (!wamid || !conversacionId) return
  await prisma.mensajePuente.create({ data: { wamid, conversacionId } }).catch(() => {})
}

export async function alertarOperadores(resumen: string, op: OpcionesAlerta = {}): Promise<void> {
  // Notificación al teléfono (app instalada): no depende de Meta
  const texto = resumen.charAt(0).toUpperCase() + resumen.slice(1)
  notificarEquipo({ tipo: op.tipo ?? 'sistema', titulo: op.titulo ?? 'Gutleber & Co.', cuerpo: texto, url: op.url }).catch(() => {})

  const operadores = getOperadores()
  if (operadores.length === 0) {
    logger.warn('⚠️  NOTIF_OPERADORES no configurado — alerta no enviada')
    return
  }
  const linea = resumen.replace(/\s*\n+\s*/g, ' · ').replace(/\s{4,}/g, ' ').trim().slice(0, 900)
  const cid = op.conversacionId
  await Promise.allSettled(
    operadores.map(async (num) => {
      const libre = ventanaAbierta(num)
        ? await sendText(num, `🔔 ${texto}`).catch(() => undefined)
        : undefined
      const wamid = libre ?? await sendTemplate(num, 'gutleber_alerta_interna', [linea]).catch((err) => {
        // Respaldo (p. ej. mientras Meta no aprueba la plantilla): texto libre, llega si el operador
        // le escribió al número oficial en las últimas 24 hs
        logger.warn({ err: String(err), num }, '⚠️ Plantilla de alerta falló — envío como texto')
        return sendText(num, `🔔 Aviso del sistema Gutleber & Co.: ${linea}.`).catch((e) => {
          logger.error({ err: e, num }, '❌ Error enviando alerta a operador')
          return undefined
        })
      })
      await registrarPuente(wamid, cid)
      // El audio/foto del cliente también llega al WhatsApp del equipo (se puede responder a ese también)
      if (op.adjunto && cid) {
        const { tipo, url } = op.adjunto
        const envio =
          tipo === 'audio' ? sendAudioUrl(num, url)
          : tipo === 'image' ? sendImageUrl(num, url)
          : tipo === 'video' ? sendVideoUrl(num, url)
          : sendDocumentUrl(num, url, 'archivo-del-cliente')
        await registrarPuente(await envio.catch(() => undefined), cid)
      }
    }),
  )
}

export async function alertarVisita(params: {
  nombre: string
  direccion: string
  diaHorario: string
  conversacionId: string
}): Promise<void> {
  await alertarOperadores(`nueva visita solicitada por ${params.nombre} para ${params.direccion}, ${params.diaHorario}. Respondé deslizando este mensaje para escribirle con el horario`, {
    tipo: 'visita', titulo: '📅 Pedido de visita', url: `/inbox?c=${params.conversacionId}`, conversacionId: params.conversacionId,
  })
}

export async function alertarRedFlag(params: {
  nombre: string
  numero: string
  motivo: string
  conversacionId: string
}): Promise<void> {
  await alertarOperadores(`atención requerida con ${params.nombre || params.numero}: ${params.motivo}. Respondé deslizando este mensaje para escribirle`, {
    tipo: 'agente', titulo: '⚠️ Necesita atención', url: `/inbox?c=${params.conversacionId}`, conversacionId: params.conversacionId,
  })
}
