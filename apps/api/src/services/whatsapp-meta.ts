import { firmarEnlacesMeta } from './adjuntos'
import { logger, prisma } from '../index'

const GRAPH_URL = 'https://graph.facebook.com/v25.0'

function cfg() {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  if (!phoneNumberId || !token) throw new Error('META_WA_NOT_CONFIGURED')
  return { phoneNumberId, token }
}

/** Convierte cualquier formato al número que acepta Meta Cloud API.
 *  Argentina móvil: 549XXXXXXXXXX → 54AREA15NUMBER (formato que usa Meta internamente). */
function toMetaPhone(phone: string): string {
  if (phone.includes('@')) phone = phone.split('@')[0]
  const digits = phone.replace(/\D/g, '')

  // Argentina móvil con prefijo 9: 549XXXXXXXXXX (13 dígitos)
  // Meta usa el formato con 15: 54AREA15NUMBER (14 dígitos)
  if (digits.startsWith('549') && digits.length === 13) {
    const local = digits.slice(3) // 10 dígitos: área + número
    // Buenos Aires (11) tiene área de 2 dígitos; el resto 3 dígitos
    const areaLen = local.startsWith('11') ? 2 : 3
    const area = local.slice(0, areaLen)
    const number = local.slice(areaLen)
    return `54${area}15${number}`
  }

  return digits
}

// ── Protecciones de envío ─────────────────────────────────────────────────────
// 1. Fuera de producción (la Mac de desarrollo) no sale ningún WhatsApp real, salvo WA_PERMITIR_LOCAL=true.
// 2. WA_MODO_PRUEBA=<número>: todo mensaje a una PERSONA CARGADA (inquilinos, propietarios) se desvía a ese
//    número con un encabezado. Los interesados nuevos (sin ficha) se siguen atendiendo normal.

const ultimos10 = (n: string) => n.replace(/\D/g, '').slice(-10)

let personasCache: { at: number; mapa: Map<string, string> } | null = null
async function personaPorNumero(numero: string): Promise<string | null> {
  if (!personasCache || Date.now() - personasCache.at > 5 * 60_000) {
    const personas = await prisma.persona.findMany({
      where: { whatsapp: { not: null } },
      select: { nombre: true, apellido: true, whatsapp: true },
    })
    const mapa = new Map<string, string>()
    for (const p of personas) if (p.whatsapp) mapa.set(ultimos10(p.whatsapp), `${p.nombre} ${p.apellido ?? ''}`.trim())
    personasCache = { at: Date.now(), mapa }
  }
  return personasCache.mapa.get(ultimos10(numero)) ?? null
}

type CuerpoMensaje = {
  to?: string
  type?: string
  text?: { body: string }
  image?: { caption?: string }
  document?: { caption?: string }
  audio?: { link: string }
}

/** Devuelve el cuerpo a enviar (desviado si corresponde) o null si no hay que enviar nada. */
async function aplicarProtecciones(body: CuerpoMensaje): Promise<CuerpoMensaje | null> {
  if (process.env.NODE_ENV !== 'production' && process.env.WA_PERMITIR_LOCAL !== 'true') {
    logger.warn(`🧪 WhatsApp NO enviado (entorno ${process.env.NODE_ENV ?? 'desarrollo'}) → ${body.to}: ${body.text?.body?.slice(0, 80) ?? body.type}`)
    return null
  }
  const prueba = process.env.WA_MODO_PRUEBA
  if (!prueba || !body.to || ultimos10(body.to) === ultimos10(prueba)) return body
  const nombre = await personaPorNumero(body.to)
  if (!nombre) return body // interesado nuevo: se atiende normal
  const aviso = `🧪 PRUEBA — iba a: ${nombre} (${body.to})\n\n`
  const desviado: CuerpoMensaje = { ...body, to: toMetaPhone(prueba) }
  if (desviado.text) desviado.text = { ...desviado.text, body: aviso + desviado.text.body }
  if (desviado.image) desviado.image = { ...desviado.image, caption: aviso + (desviado.image.caption ?? '') }
  if (desviado.document) desviado.document = { ...desviado.document, caption: aviso + (desviado.document.caption ?? '') }
  logger.warn(`🧪 Modo prueba: mensaje para ${nombre} (${body.to}) desviado a ${prueba}`)
  return desviado
}

/**
 * Número al que mandar un aviso automático a una persona. En modo prueba, si la persona no tiene
 * WhatsApp cargado, se manda igual al número de prueba (para poder probar con contratos incompletos).
 */
export function destinoWA(numero: string | null | undefined): string | null {
  if (numero) return numero
  return process.env.WA_MODO_PRUEBA || null
}

async function metaPost(endpoint: string, bodyOriginal: object): Promise<Record<string, unknown>> {
  let body: object = bodyOriginal
  if (endpoint === 'messages') {
    const protegido = await aplicarProtecciones(bodyOriginal as CuerpoMensaje)
    if (!protegido) return { simulado: true }
    body = protegido
  }
  const { phoneNumberId, token } = cfg()
  const res = await fetch(`${GRAPH_URL}/${phoneNumberId}/${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body, firmarEnlacesMeta), // los archivos privados van con enlace firmado
  })
  const data = await res.json() as Record<string, unknown>
  if (!res.ok) {
    const err = data.error as Record<string, unknown> | undefined
    const msg = err ? `${err.code}: ${err.message}` : `HTTP ${res.status}`
    logger.error({ data }, `❌ Meta WA error: ${msg}`)
    throw new Error(msg)
  }
  return data
}

/** id del mensaje que devuelve Meta (wamid…) */
function idDe(r: Record<string, unknown>): string | undefined {
  return (r.messages as { id?: string }[] | undefined)?.[0]?.id
}

/** Reacción (emoji) a un mensaje: se usa para confirmarle al equipo que su respuesta salió */
export async function sendReaction(to: string, messageId: string, emoji: string): Promise<void> {
  await metaPost('messages', {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: toMetaPhone(to),
    type: 'reaction', reaction: { message_id: messageId, emoji },
  })
}

export async function sendText(to: string, message: string): Promise<string | undefined> {
  const phone = toMetaPhone(to)
  logger.info(`📤 Meta WA → ${phone}`)
  const r = await metaPost('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'text',
    text: { body: message, preview_url: false },
  })
  logger.info(`✅ Meta WA texto enviado a ${phone}`)
  return idDe(r)
}

/** Sube un archivo a Meta y devuelve su id (para mandar media por id, lo recomendado) */
export async function subirMediaMeta(buffer: Buffer, mime: string, nombre: string): Promise<string> {
  const { phoneNumberId, token } = cfg()
  const form = new FormData()
  form.append('messaging_product', 'whatsapp')
  form.append('type', mime)
  form.append('file', new Blob([buffer], { type: mime }), nombre)
  const r = await fetch(`${GRAPH_URL}/${phoneNumberId}/media`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form })
  const data = (await r.json()) as { id?: string; error?: { message?: string } }
  if (!r.ok || !data.id) throw new Error(`No se pudo subir el archivo a WhatsApp: ${data.error?.message ?? r.status}`)
  return data.id
}

/**
 * Nota de voz (como las de WhatsApp: con micrófono, play y transcripción).
 * Meta exige OGG con OPUS mono, subido por id y con voice:true; si pesa más de 512 KB muestra "descargar".
 */
export async function sendVoiceNote(to: string, oggOpus: Buffer): Promise<string | undefined> {
  const phone = toMetaPhone(to)
  const id = await subirMediaMeta(oggOpus, 'audio/ogg', 'nota.ogg')
  const r = await metaPost('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'audio',
    audio: { id, voice: true },
  })
  logger.info(`✅ Meta WA nota de voz enviada a ${phone}`)
  return idDe(r)
}

/** Envía un audio (nota de voz: ogg/opus) por link público */
export async function sendAudioUrl(to: string, url: string): Promise<string | undefined> {
  const phone = toMetaPhone(to)
  const r = await metaPost('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'audio',
    audio: { link: url },
  })
  logger.info(`✅ Meta WA audio enviado a ${phone}`)
  return idDe(r)
}

/** Baja un adjunto entrante (foto, audio, video, documento) a partir de su id de Meta */
export async function descargarMediaMeta(mediaId: string): Promise<{ buffer: Buffer; mime: string }> {
  const { token } = cfg()
  const info = await fetch(`${GRAPH_URL}/${mediaId}`, { headers: { Authorization: `Bearer ${token}` } })
  const meta = (await info.json()) as { url?: string; mime_type?: string; error?: { message?: string } }
  if (!info.ok || !meta.url) throw new Error(`Media ${mediaId}: ${meta.error?.message ?? info.status}`)
  const r = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } })
  if (!r.ok) throw new Error(`Media ${mediaId}: descarga HTTP ${r.status}`)
  return { buffer: Buffer.from(await r.arrayBuffer()), mime: meta.mime_type ?? 'application/octet-stream' }
}

export async function sendImageUrl(to: string, url: string, caption?: string): Promise<string | undefined> {
  const phone = toMetaPhone(to)
  const r = await metaPost('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'image',
    image: { link: url, caption: caption || '' },
  })
  logger.info(`✅ Meta WA imagen enviada a ${phone}`)
  return idDe(r)
}

export async function sendVideoUrl(to: string, url: string, caption?: string): Promise<string | undefined> {
  const phone = toMetaPhone(to)
  const r = await metaPost('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'video',
    video: { link: url, caption: caption || '' },
  })
  logger.info(`✅ Meta WA video enviado a ${phone}`)
  return idDe(r)
}

export async function sendDocumentUrl(to: string, url: string, filename: string, caption?: string): Promise<string | undefined> {
  const phone = toMetaPhone(to)
  const r = await metaPost('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'document',
    document: { link: url, filename, caption: caption || '' },
  })
  logger.info(`✅ Meta WA documento enviado a ${phone}`)
  return idDe(r)
}

export async function sendPDF(to: string, buffer: Buffer, filename: string): Promise<void> {
  const { guardarPrivado } = await import('./upload')
  const url = guardarPrivado(buffer, 'pdf')
  await sendDocumentUrl(to, url, filename)
}

export async function sendImage(to: string, buffer: Buffer, caption?: string): Promise<void> {
  const { guardarBuffer } = await import('./upload')
  const url = guardarBuffer(buffer, 'png')
  await sendImageUrl(to, url, caption)
}

export function getStatus() {
  const configured = !!(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN)
  return {
    connected: configured,
    provider: 'meta-cloud-api',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? null,
    businessAccountId: process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? null,
  }
}

/** Envía un template aprobado con sus parámetros de cuerpo */
export async function sendTemplate(
  to: string,
  name: string,
  bodyParams: string[],
  /** Documento adjunto en el encabezado (plantillas con header DOCUMENT, ej. recibo en PDF) */
  documento?: { link: string; filename: string },
): Promise<string | undefined> {
  const phone = toMetaPhone(to)
  logger.info(`📤 Meta WA template "${name}" → ${phone}`)
  const r = await metaPost('messages', {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'template',
    template: {
      name,
      language: { code: 'es_AR' },
      components: [
        ...(documento ? [{ type: 'header', parameters: [{ type: 'document', document: { link: documento.link, filename: documento.filename } }] }] : []),
        ...(bodyParams.length > 0 ? [{ type: 'body', parameters: bodyParams.map(text => ({ type: 'text', text })) }] : []),
      ],
    },
  })
  logger.info(`✅ Meta WA template "${name}" enviado a ${phone}`)
  return idDe(r)
}
