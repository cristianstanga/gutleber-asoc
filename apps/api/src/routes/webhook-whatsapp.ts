import { Router, type Request } from 'express'
import crypto from 'crypto'
import { prisma, logger } from '../index'
import { responderAgente } from '../services/agente-ia'
import { sendText, descargarMediaMeta, sendAudioUrl, sendImageUrl, sendVideoUrl, sendDocumentUrl, sendReaction } from '../services/whatsapp-meta'
import { transcribirAudio } from '../services/transcripcion'
import { atencionHumanaVencida, devolverAlAgente } from '../services/atencion'
import { actualizarEstadoAviso } from '../services/avisos-cobro'
import { guardarBuffer } from '../services/upload'
import { alertarOperadores, getOperadores, marcarOperadorActivo } from '../services/alertas-operador'
import { notificarEquipo } from '../services/push'
import { EtapaConversacion, type Persona } from '@prisma/client'

const router = Router()

const CINTIA_TEL = '+54 9 3764 71-6705' // celular de Cintia (el oficial es este mismo chat)

// GET — Meta verifica el webhook al configurarlo en el panel
router.get('/', (req, res) => {
  const mode = req.query['hub.mode']
  const token = req.query['hub.verify_token']
  const challenge = req.query['hub.challenge']
  const expected = process.env.WHATSAPP_VERIFY_TOKEN || 'gutleber_webhook_2026'
  if (mode === 'subscribe' && token === expected) {
    logger.info('✅ Webhook Meta WA verificado')
    return res.status(200).send(challenge)
  }
  logger.warn({ token }, '⚠️ Webhook: token inválido')
  res.sendStatus(403)
})

// POST — Meta envía mensajes entrantes aquí
/**
 * Meta firma cada aviso con la clave secreta de la app (X-Hub-Signature-256 = HMAC-SHA256 del cuerpo).
 * Sin firma válida no se procesa: evita que alguien mande mensajes "falsos" — por ejemplo haciéndose
 * pasar por un operador para que el puente le escriba a un cliente desde el número oficial.
 * Sin META_APP_SECRET cargada se procesa igual (como antes) y queda un aviso en el log.
 */
let avisoSinClave = false
let ultimaAlertaFirma = 0
function firmaValida(req: Request): boolean {
  const secreto = process.env.META_APP_SECRET?.trim()
  if (!secreto) {
    if (!avisoSinClave) { logger.warn('⚠️ META_APP_SECRET sin cargar — el webhook no verifica la firma de Meta'); avisoSinClave = true }
    return true
  }
  const raw = (req as unknown as { rawBody?: Buffer }).rawBody
  const firma = String(req.headers['x-hub-signature-256'] ?? '')
  if (!raw || !firma.startsWith('sha256=')) return false
  const esperada = Buffer.from('sha256=' + crypto.createHmac('sha256', secreto).update(raw).digest('hex'))
  const recibida = Buffer.from(firma)
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida)
}

router.post('/', async (req, res) => {
  if (!firmaValida(req)) {
    logger.warn({ ip: req.headers['x-forwarded-for'] }, '🚫 Webhook de WhatsApp con firma inválida — descartado')
    // Si pasa seguido puede ser la clave mal cargada (se estarían perdiendo los mensajes): avisar, máx. 1 por hora
    if (Date.now() - ultimaAlertaFirma > 60 * 60_000) {
      ultimaAlertaFirma = Date.now()
      alertarOperadores('llegó un aviso de WhatsApp con firma inválida y se descartó. Si los mensajes de los clientes no están entrando, revisar META_APP_SECRET en Dokploy', { tipo: 'sistema' }).catch(() => {})
    }
    return res.sendStatus(401)
  }
  // Siempre 200 inmediato — Meta reintenta si no responde rápido
  res.sendStatus(200)

  try {
    const body = req.body
    if (body.object !== 'whatsapp_business_account') return

    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field !== 'messages') continue
        const value = change.value

        for (const status of value.statuses || []) {
          if (status.id) actualizarEstadoAviso(status.id, status.status).catch(() => {})
          if (status.status === 'failed') {
            logger.error({ status }, `❌ Meta WA: mensaje fallido a ${status.recipient_id}`)
            anotarFalloEntrega(status).catch(() => {})
          } else {
            logger.info(`📬 Meta WA: ${status.status} → ${status.recipient_id}`)
          }
        }

        for (const msg of value.messages || []) {
          await handleIncoming(msg, value.contacts?.[0])
        }
      }
    }
  } catch (err) {
    logger.error({ err }, 'Error procesando webhook Meta WA')
  }
})

async function handleIncoming(msg: Record<string, unknown>, contact?: Record<string, unknown>) {
  const from = msg.from as string
  const pushName = (contact?.profile as Record<string, unknown>)?.name as string | undefined || null

  // Puente: Cintia/Cristian responden desde SU WhatsApp a un aviso → le llega al cliente desde el oficial
  if (esOperador(from)) {
    marcarOperadorActivo(from)
    const citado = (msg.context as { id?: string } | undefined)?.id
    const puente = citado ? await prisma.mensajePuente.findUnique({ where: { wamid: citado } }) : null
    if (puente) {
      // Se atiende desde la app (historial completo, firma y notas de voz). "#bot" sigue funcionando.
      const textoOp = msg.type === 'text' ? String((msg.text as { body?: string })?.body ?? '').trim() : ''
      if (/^#(bot|agente)$/i.test(textoOp)) {
        await responderDesdeWhatsApp(puente.conversacionId, msg, from).catch(() => {})
      } else {
        await sendText(from, `Para responderle al cliente abrí la conversación en la app: https://app.gutleberyco.com/inbox?c=${puente.conversacionId}`).catch(() => {})
      }
      return
    }
  }

  let texto =
    msg.type === 'text'
      ? (msg.text as Record<string, unknown>)?.body as string
      : '[media]'

  // Adjuntos: se guarda una copia para verlos/escucharlos en el CRM
  const adjunto = await guardarAdjunto(msg)
  if (adjunto?.caption) texto = adjunto.caption
  let transcripto = false
  if (adjunto?.tipo === 'audio' && adjunto.buffer) {
    const t = await transcribirAudio(adjunto.buffer, adjunto.mime)
    if (t) { texto = `🎤 (audio) ${t}`; transcripto = true }
  }
  if (msg.type === 'location') {
    const loc = msg.location as { latitude?: number; longitude?: number; name?: string; address?: string } | undefined
    if (loc?.latitude != null) texto = `📍 Ubicación${loc.name ? `: ${loc.name}` : ''} — https://maps.google.com/?q=${loc.latitude},${loc.longitude}`
  }

  // Consulta desde el catálogo de WhatsApp: el mensaje trae la propiedad que estaba mirando
  const productoId =
    ((msg.context as { referred_product?: { product_retailer_id?: string } } | undefined)?.referred_product?.product_retailer_id) ??
    ((msg.order as { product_items?: { product_retailer_id?: string }[] } | undefined)?.product_items?.[0]?.product_retailer_id)
  const propCatalogo = productoId
    ? await prisma.propiedad.findUnique({ where: { id: productoId }, select: { id: true, direccion: true, tipo: true, enAlquiler: true, enVenta: true } })
    : null
  if (msg.type === 'order' && propCatalogo) texto = 'Hola, me interesa esta propiedad'

  logger.info(`📨 Meta WA entrante [${from}] "${pushName}": ${texto?.substring(0, 60)}`)

  // Meta envía sin "+". La DB puede tener con o sin "+". Cubrimos ambos.
  const stripped = from.replace(/^\+/, '')
  const persona = await prisma.persona.findFirst({
    where: { whatsapp: { in: [stripped, `+${stripped}`] } },
  })

  let conv = await prisma.conversacion.findUnique({ where: { numero: from } })
  if (!conv) {
    conv = await prisma.conversacion.create({
      data: {
        numero: from,
        jid: `${from}@s.whatsapp.net`,
        personaId: persona?.id || null,
        pushName,
        telefonoReal: from,
        nombreCapturado: persona
          ? `${persona.nombre} ${persona.apellido}`
          : (pushName || null),
        ultimoMensaje: new Date(),
      },
    })
  } else {
    const upd: Record<string, unknown> = { ultimoMensaje: new Date() }
    if (pushName && !conv.pushName) upd.pushName = pushName
    if (pushName && !conv.nombreCapturado) upd.nombreCapturado = pushName
    if (!conv.telefonoReal) upd.telefonoReal = from
    conv = await prisma.conversacion.update({ where: { id: conv.id }, data: upd })
  }

  if (propCatalogo) {
    // La conversación queda asociada a esa propiedad y el agente sabe por cuál preguntan
    conv = await prisma.conversacion.update({
      where: { id: conv.id },
      data: {
        propiedadInteresId: propCatalogo.id,
        ...(conv.etapa === EtapaConversacion.NUEVO || conv.etapa === EtapaConversacion.INACTIVO ? { etapa: EtapaConversacion.CONSULTANDO } : {}),
      },
    })
    await prisma.inboxItem.create({
      data: {
        canal: 'WHATSAPP', tipo: 'SISTEMA', numero: from, conversacionId: conv.id, leido: true,
        mensaje: `🛍️ Llegó desde el catálogo: ${propCatalogo.direccion}`,
      },
    })
    // Solo al teléfono (no por WhatsApp): consulta nueva desde el catálogo
    notificarEquipo({
      tipo: 'catalogo', titulo: '🛍️ Consulta desde el catálogo',
      cuerpo: `${pushName || from} pregunta por ${propCatalogo.direccion}`, url: `/inbox?c=${conv.id}`,
    }).catch(() => {})
    if (texto && texto !== '[media]') texto = `(Consulta desde el catálogo de WhatsApp por la propiedad de ${propCatalogo.direccion}) ${texto}`
  }

  await prisma.inboxItem.create({
    data: {
      canal: 'WHATSAPP',
      mensaje: (texto && texto !== '[media]') ? texto : (ETIQUETA_ADJUNTO[adjunto?.tipo ?? ''] ?? '[media]'),
      tipo: 'ENTRANTE',
      numero: from,
      conversacionId: conv.id,
      personaId: persona?.id || null,
      mediaTipo: adjunto?.tipo ?? null,
      mediaUrl: adjunto?.url ?? null,
    },
  })

  const quien = persona ? `${persona.nombre} ${persona.apellido ?? ''}`.trim() : (pushName || from)
  if (persona?.tipo === 'PROPIETARIO' && msg.type !== 'reaction') avisarPropietario(conv.id, quien, from, texto)
  if (conv.agenteActivo && msg.type !== 'reaction') {
    notificarEquipo({
      tipo: 'mensaje', titulo: `💬 ${quien}`, url: `/inbox?c=${conv.id}`,
      cuerpo: texto && texto !== '[media]' ? texto : (ETIQUETA_ADJUNTO[adjunto?.tipo ?? ''] ?? 'Mensaje nuevo'),
    }).catch(() => {})
  }

  // En modo Humano: el mensaje del cliente le llega al equipo por WhatsApp y lo responden deslizándolo
  // Atención humana "olvidada" (nadie del equipo respondió en las últimas horas): la retoma el agente, sin avisar
  if (!conv.agenteActivo && await atencionHumanaVencida(conv.id)) {
    await devolverAlAgente(conv.id, from)
    conv = { ...conv, agenteActivo: true }
  }
  if (!conv.agenteActivo && msg.type !== 'reaction') reenviarAlEquipo(conv.id, quien, from, texto, adjunto)

  // Foto, video, documento (o audio que no se pudo transcribir): el agente solo lee texto → acuse y aviso
  if (!texto || texto === '[media]' || (adjunto && !adjunto.caption && !transcripto)) {
    const tipo = String(msg.type ?? 'archivo')
    if (tipo === 'reaction' || tipo === 'sticker') return // un 👍 o un sticker no necesitan respuesta ni aviso
    const nombreTipo: Record<string, string> = { image: 'una foto', audio: 'un audio', video: 'un video', document: 'un documento', location: 'una ubicación', sticker: 'un sticker' }
    if (conv.agenteActivo) {
      alertarOperadores(`${quien} (${from}) envió ${nombreTipo[tipo] ?? 'un archivo'}`, {
        tipo: 'adjunto', titulo: `${tipo === 'audio' ? '🎤' : '📎'} ${quien}`, url: `/inbox?c=${conv.id}`,
        conversacionId: conv.id,
      }).catch(() => {})
      const r = `Recibimos tu ${tipo === 'audio' ? 'audio' : tipo === 'image' ? 'foto' : 'archivo'} 🙌 En breve lo revisa una persona del equipo y te responde. — Gutleber & Co.`
      await sendText(from, r).then(() => saveOutgoing(conv!.id, from, r)).catch(err => logger.error({ err }, '❌ Acuse de media'))
    }
    return
  }

  // Si el agente está desactivado (operador tomó el control), no responder automáticamente
  if (!conv.agenteActivo) {
    logger.info(`🔇 Agente pausado para ${from} — mensaje en inbox sin respuesta automática`)
    return
  }

  // Alguien que vuelve a escribir después de quedar "Inactivo" (o un prospecto marcado "Cliente"):
  // se reabre la consulta para que el agente lo atienda
  if (conv.etapa === EtapaConversacion.INACTIVO || (conv.etapa === EtapaConversacion.CLIENTE && !persona)) {
    conv = await prisma.conversacion.update({ where: { id: conv.id }, data: { etapa: EtapaConversacion.CONSULTANDO } })
  }

  // Propietarios e inquilinos también pueden ser clientes: si preguntan por una propiedad
  // (o eligen la opción 3), los atiende el agente de ventas en vez del menú de su cuenta.
  if (persona?.tipo === 'PROPIETARIO' || persona?.tipo === 'INQUILINO') {
    const msg = texto.trim().toLowerCase()
    if (/^(menu|menú|inicio|volver)$/.test(msg)) {
      // Vuelve al menú de su cuenta
      conv = await prisma.conversacion.update({ where: { id: conv.id }, data: { etapa: EtapaConversacion.NUEVO } })
    } else {
      const eligioMenu = /^[12]$/.test(msg)
      const yaEnConsulta = conv.etapa !== EtapaConversacion.NUEVO && ETAPAS_CONSULTA.includes(conv.etapa)
      if (!eligioMenu && (msg === '3' || BUSQUEDA.test(msg) || yaEnConsulta)) {
        if (conv.etapa === EtapaConversacion.NUEVO) {
          await prisma.conversacion.update({ where: { id: conv.id }, data: { etapa: EtapaConversacion.CONSULTANDO } })
        }
        responderAgente(conv.id, from).catch(err => logger.error({ err }, '❌ Agente IA (cliente conocido)'))
        return
      }
    }
  }

  // Enrutar según tipo de persona
  if (persona?.tipo === 'PROPIETARIO') {
    await manejarPropietario(from, texto, persona, conv.id).catch(err =>
      logger.error({ err }, '❌ Respuesta propietario WA')
    )
  } else if (persona?.tipo === 'INQUILINO') {
    await manejarInquilino(from, texto, persona, conv.id).catch(err =>
      logger.error({ err }, '❌ Respuesta inquilino WA')
    )
  } else {
    responderAgente(conv.id, from).catch(err =>
      logger.error({ err }, '❌ Agente IA (prospecto)')
    )
  }
}

const ETIQUETA_ADJUNTO: Record<string, string> = { image: '📷 Foto', audio: '🎤 Audio', video: '🎬 Video', document: '📄 Documento' }

// ── Adjuntos entrantes ────────────────────────────────────────────────────────
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr',
  'video/mp4': 'mp4', 'video/3gpp': '3gp', 'application/pdf': 'pdf',
}
async function guardarAdjunto(msg: Record<string, unknown>): Promise<{ tipo: string; url: string; caption?: string; buffer?: Buffer; mime: string } | null> {
  const tipo = String(msg.type ?? '')
  if (!['image', 'audio', 'video', 'document'].includes(tipo)) return null
  const datos = msg[tipo] as { id?: string; caption?: string; filename?: string } | undefined
  if (!datos?.id) return null
  try {
    const { buffer, mime } = await descargarMediaMeta(datos.id)
    const base = mime.split(';')[0].trim()
    const ext = EXT[base] ?? (datos.filename?.split('.').pop() || 'bin')
    return { tipo, url: guardarBuffer(buffer, ext), caption: datos.caption?.trim() || undefined, buffer, mime: base }
  } catch (err) {
    logger.error({ err }, `❌ No se pudo bajar el adjunto (${tipo})`)
    return null
  }
}

// ── Mensajes que WhatsApp no pudo entregar: se anotan en la conversación con el motivo ──
async function anotarFalloEntrega(status: { recipient_id?: string; errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[] }) {
  const dest = String(status.recipient_id ?? '').replace(/\D/g, '').slice(-8)
  if (!dest) return
  const convs = await prisma.conversacion.findMany({ where: { OR: [{ numero: { endsWith: dest } }, { telefonoReal: { endsWith: dest } }] }, select: { id: true, numero: true } })
  const e = status.errors?.[0]
  const motivo = [e?.code, e?.title || e?.message, e?.error_data?.details].filter(Boolean).join(' — ') || 'sin detalle'
  for (const c of convs) {
    await prisma.inboxItem.create({
      data: { canal: 'WHATSAPP', tipo: 'SISTEMA', numero: c.numero, conversacionId: c.id, leido: true, mensaje: `⚠️ WhatsApp no entregó un mensaje: ${motivo}` },
    })
  }
}

// ── Propietarios: siempre prioridad ───────────────────────────────────────────
const ultimoAvisoPropietario = new Map<string, number>()
function avisarPropietario(convId: string, quien: string, from: string, texto: string) {
  const ahora = Date.now()
  if (ahora - (ultimoAvisoPropietario.get(convId) ?? 0) < 60 * 60_000) return
  ultimoAvisoPropietario.set(convId, ahora)
  alertarOperadores(`⭐ Escribió el propietario ${quien} (${from}): "${(texto || '').slice(0, 200)}"`, {
    tipo: 'prioridad', titulo: `⭐ Propietario: ${quien}`, url: `/inbox?c=${convId}`, conversacionId: convId,
  }).catch(() => {})
}

/** Días de mora (según contrato): si pagó hasta el vencimiento, 0; si no, 1% por día contado desde el día 1 del mes (el 11 → 11%, el 14 → 14%) */
function diasDeAtraso(fechaVencimiento: Date): number {
  const hoy = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date()))
  const venc = new Date(fechaVencimiento.toISOString().slice(0, 10))
  if (hoy <= venc) return 0
  const inicioMes = new Date(Date.UTC(venc.getUTCFullYear(), venc.getUTCMonth(), 1))
  return Math.round((hoy.getTime() - inicioMes.getTime()) / 86_400_000) + 1
}

// ── Puente WhatsApp con el equipo ─────────────────────────────────────────────
const ultimos10 = (n: string) => n.replace(/\D/g, '').slice(-10)
function esOperador(numero: string): boolean {
  return getOperadores().some((o) => ultimos10(o) === ultimos10(numero))
}

/** Conversación en atención humana: notificación en el teléfono por cada mensaje; por WhatsApp, como mucho cada 15 min */
const ultimoAvisoWA = new Map<string, number>()
function reenviarAlEquipo(convId: string, quien: string, from: string, texto: string, adjunto?: { tipo: string; url: string } | null) {
  const ahora = Date.now()
  const porWhatsApp = ahora - (ultimoAvisoWA.get(convId) ?? 0) > 15 * 60_000
  if (porWhatsApp) ultimoAvisoWA.set(convId, ahora)
  const que = adjunto && (!texto || texto === '[media]')
    ? ({ image: 'mandó una foto', audio: 'mandó un audio', video: 'mandó un video', document: 'mandó un documento' }[adjunto.tipo] ?? 'mandó un archivo')
    : `escribió: "${(texto || '').slice(0, 300)}"`
  alertarOperadores(`💬 ${quien} (${from}) ${que}`, {
    tipo: adjunto ? 'adjunto' : 'humano', titulo: `💬 ${quien}`, url: `/inbox?c=${convId}`,
    conversacionId: convId, whatsapp: porWhatsApp,
  }).catch(() => {})
}

/** Nombre de quien responde (para la firma): la persona cargada con ese número, o "Equipo" */
async function nombreDelOperador(numero: string): Promise<string> {
  const personas = await prisma.persona.findMany({ where: { whatsapp: { not: null } }, select: { nombre: true, whatsapp: true } })
  return personas.find((p) => p.whatsapp && ultimos10(p.whatsapp) === ultimos10(numero))?.nombre?.split(' ')[0] ?? 'Equipo'
}

/** Cintia/Cristian respondieron un aviso desde su WhatsApp: se le manda al cliente desde el oficial */
async function responderDesdeWhatsApp(convId: string, msg: Record<string, unknown>, operador: string) {
  const conv = await prisma.conversacion.findUnique({ where: { id: convId } })
  if (!conv) throw new Error('la conversación ya no existe')
  const destino = (conv.jid?.endsWith('@lid') && conv.telefonoReal) ? conv.telefonoReal : (conv.telefonoReal || conv.numero)
  const autor = await nombreDelOperador(operador)
  const msgId = msg.id as string
  const tipo = String(msg.type)
  const textoOp = tipo === 'text' ? String((msg.text as { body?: string })?.body ?? '').trim() : ''

  // "#bot": le devuelve la conversación al agente
  if (/^#(bot|agente)$/i.test(textoOp)) {
    await prisma.conversacion.update({ where: { id: convId }, data: { agenteActivo: true } })
    await prisma.inboxItem.create({ data: { canal: 'WHATSAPP', tipo: 'SISTEMA', numero: conv.numero, conversacionId: convId, leido: true, mensaje: `🤖 ${autor} le devolvió la conversación al agente` } })
    await sendReaction(operador, msgId, '🤖').catch(() => {})
    return
  }

  let guardado: { mensaje: string; mediaTipo?: string; mediaUrl?: string }
  if (tipo === 'text') {
    if (!textoOp) return
    await sendText(destino, `${textoOp}\n\n— ${autor}, Gutleber & Co.`)
    guardado = { mensaje: `${textoOp}\n\n— ${autor}, Gutleber & Co.` }
  } else if (['audio', 'image', 'video', 'document'].includes(tipo)) {
    const adj = await guardarAdjunto(msg)
    if (!adj) throw new Error('no se pudo leer el archivo')
    if (tipo === 'audio') await sendAudioUrl(destino, adj.url)
    else if (tipo === 'image') await sendImageUrl(destino, adj.url, adj.caption)
    else if (tipo === 'video') await sendVideoUrl(destino, adj.url, adj.caption)
    else await sendDocumentUrl(destino, adj.url, String((msg.document as { filename?: string })?.filename ?? 'documento'), adj.caption)
    guardado = { mensaje: adj.caption || ETIQUETA_ADJUNTO[tipo] || '[media]', mediaTipo: tipo, mediaUrl: adj.url }
  } else {
    await sendText(operador, 'Ese tipo de mensaje no se puede reenviar. Mandá texto, audio, foto o documento.').catch(() => {})
    return
  }

  await prisma.inboxItem.create({
    data: {
      canal: 'WHATSAPP', tipo: 'SALIENTE', numero: conv.numero, conversacionId: convId, personaId: conv.personaId,
      leido: true, autor, mensaje: guardado.mensaje, mediaTipo: guardado.mediaTipo ?? null, mediaUrl: guardado.mediaUrl ?? null,
    },
  })
  // Respondió una persona: el agente se pausa en esta conversación (con "#bot" se le devuelve)
  await prisma.conversacion.update({ where: { id: convId }, data: { agenteActivo: false, ultimoMensaje: new Date() } })
  await sendReaction(operador, msgId, '✅').catch(() => {})
}

// Etapas en las que la conversación está en modo consulta con el agente de ventas
const ETAPAS_CONSULTA: EtapaConversacion[] = [
  EtapaConversacion.CONSULTANDO, EtapaConversacion.INTERESADO,
  EtapaConversacion.RECOPILANDO, EtapaConversacion.VISITA_PENDIENTE,
]

// Señales de que alguien busca o consulta por una propiedad (no por su cuenta)
const BUSQUEDA = /(busc|quiero (alquilar|comprar)|me interesa|interesad|disponib|(tenes|tenés|tienen|hay) (alguna|algun|algún|una|un|casa|casas|depto|deptos|departamento|local|terreno|oficina)|en venta|para alquilar|para comprar|visitar|visita|otra propiedad|que propiedades|qué propiedades)/i

async function saveOutgoing(convId: string, from: string, texto: string) {
  await prisma.inboxItem.create({
    data: {
      canal: 'WHATSAPP',
      mensaje: texto,
      tipo: 'SALIENTE',
      numero: from,
      conversacionId: convId,
      leido: true,
    },
  })
  await prisma.conversacion.update({
    where: { id: convId },
    data: { ultimoMensaje: new Date() },
  })
}

// ── Embudo PROPIETARIO ────────────────────────────────────────────────────────

async function manejarPropietario(from: string, texto: string, persona: Persona, convId: string) {
  const msg = texto.trim().toLowerCase()
  const quiereCintia = msg === '2' || /cintia|hablar|comunicar|person/i.test(msg)
  const quiereEstado = msg === '1' || /propiedad|pago|estado|cobr|alquiler|liquida|transfer/i.test(msg)

  if (quiereCintia) {
    const respuesta = `Para hablar directamente con Cintia Gutleber podés escribirle a:\n\n📱 *${CINTIA_TEL}*\n\nTe va a responder a la brevedad. 🙌`
    await sendText(from, respuesta)
    await saveOutgoing(convId, from, respuesta)
    return
  }

  if (quiereEstado) {
    const propiedades = await prisma.propiedad.findMany({
      where: { propietarioId: persona.id },
      include: {
        pagos: {
          where: { tipo: 'ALQUILER' },
          orderBy: { fechaVencimiento: 'desc' },
          take: 1,
        },
        vinculos: { where: { activo: true }, include: { persona: true }, take: 1 },
      },
    })

    if (propiedades.length === 0) {
      const respuesta = `Hola ${persona.nombre}! No encontré propiedades asignadas a tu cuenta.\n\nContactá a Cintia al *${CINTIA_TEL}*`
      await sendText(from, respuesta)
      await saveOutgoing(convId, from, respuesta)
      return
    }

    const fmt = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`
    const lineas = propiedades.map(p => {
      const pago = p.pagos[0]
      const inq = p.vinculos[0]?.persona
      const inquilino = inq ? `${inq.nombre} ${inq.apellido}` : 'Sin inquilino'
      if (!pago) return `📍 *${p.direccion}*\n   Inquilino: ${inquilino}\n   Sin pagos este mes`

      let estadoLinea = ''
      if (pago.estado === 'PAGADO') {
        estadoLinea = pago.pagadoAlPropietario
          ? `✅ Cobrado y transferido (${fmt(pago.montoPropietario ?? pago.monto)})`
          : `✅ Cobrado — liquidación pendiente`
      } else if (pago.estado === 'MORA') {
        const dias = diasDeAtraso(pago.fechaVencimiento) // 1% por día desde el 1 del mes
        const mora = Math.round(pago.monto * dias / 100)
        estadoLinea = `⚠️ En mora — ${dias} días · ${fmt(mora)} de mora`
      } else {
        estadoLinea = `🕐 Pendiente — vence ${new Date(pago.fechaVencimiento).toLocaleDateString('es-AR')}`
      }

      return `📍 *${p.direccion}*\n   Inquilino: ${inquilino}\n   ${estadoLinea}`
    }).join('\n\n')

    const respuesta = `Hola ${persona.nombre}! Tus propiedades este mes:\n\n${lineas}\n\n` +
      `Para más detalle o consultas escribile a Cintia al *${CINTIA_TEL}*`
    await sendText(from, respuesta)
    await saveOutgoing(convId, from, respuesta)
    return
  }

  // Menú inicial (primer mensaje o mensaje no reconocido)
  const respuesta = `Hola ${persona.nombre}! 👋 Soy el asistente de *Gutleber & Co.*\n\n` +
    `¿En qué te puedo ayudar?\n\n` +
    `*1* — Estado de mis propiedades\n` +
    `*2* — Hablar con Cintia\n` +
    `*3* — Buscar o consultar otra propiedad\n\n` +
    `Respondé con el número de la opción.`
  await sendText(from, respuesta)
  await saveOutgoing(convId, from, respuesta)
}

// ── Embudo INQUILINO ──────────────────────────────────────────────────────────

async function manejarInquilino(from: string, texto: string, persona: Persona, convId: string) {
  const msg = texto.trim().toLowerCase()
  const quiereCintia = msg === '2' || /cintia|hablar|comunicar|person/i.test(msg)
  const quiereEstado = msg === '1' || /pago|deuda|alquiler|estado|mora|cuanto|debo|venci/i.test(msg)

  if (quiereCintia) {
    const respuesta = `Para hablar directamente con Cintia Gutleber podés escribirle a:\n\n📱 *${CINTIA_TEL}*\n\nTe va a responder a la brevedad. 🙌`
    await sendText(from, respuesta)
    await saveOutgoing(convId, from, respuesta)
    return
  }

  if (quiereEstado) {
    const pago = await prisma.pago.findFirst({
      where: { personaId: persona.id, tipo: 'ALQUILER' },
      orderBy: { fechaVencimiento: 'desc' },
      include: { propiedad: true },
    })

    if (!pago) {
      const respuesta = `Hola ${persona.nombre}! No encontré pagos registrados.\n\nContactá a Cintia al *${CINTIA_TEL}*`
      await sendText(from, respuesta)
      await saveOutgoing(convId, from, respuesta)
      return
    }

    const fmt = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`
    let respuesta = `Hola ${persona.nombre}! Tu situación al día de hoy:\n\n`
    respuesta += `📍 ${pago.propiedad?.direccion ?? ''}\n`
    respuesta += `📅 Período: ${pago.periodo ?? 'N/D'}\n\n`

    if (pago.estado === 'PAGADO') {
      respuesta += `✅ *Al día* — alquiler abonado\n`
      respuesta += `Monto: ${fmt(pago.totalConExtras ?? pago.monto)}`
    } else if (pago.estado === 'MORA') {
      const dias = diasDeAtraso(pago.fechaVencimiento) // 1% por día desde el 1 del mes
      const moraBase = Math.round(pago.monto * dias / 100)
      const moraNegociada = pago.moraMontoFinal
      respuesta += `⚠️ *En mora*\n`
      respuesta += `Alquiler del mes: ${fmt(pago.monto)}\n`
      if (moraNegociada != null) {
        respuesta += `Mora acordada: ${fmt(moraNegociada)}\n`
        respuesta += `*Total a regularizar: ${fmt(pago.monto + moraNegociada)}*`
      } else {
        respuesta += `Mora estimada (${dias} días desde el 1 del mes × 1%): ${fmt(moraBase)}\n`
        respuesta += `*Total estimado: ${fmt(pago.monto + moraBase)}*\n`
        respuesta += `_El monto final se acuerda con la inmobiliaria._`
      }
    } else {
      const venc = new Date(pago.fechaVencimiento)
      const hoy = new Date()
      const diasRestantes = Math.ceil((venc.getTime() - hoy.getTime()) / 86400000)
      respuesta += `🕐 *Pendiente de pago*\n`
      respuesta += `Monto: ${fmt(pago.monto)}\n`
      respuesta += `Vencimiento: ${venc.toLocaleDateString('es-AR')}`
      if (diasRestantes > 0) respuesta += ` (en ${diasRestantes} días)`
      else if (diasRestantes === 0) respuesta += ` (hoy!)`
    }

    respuesta += `\n\nPara pagar o consultas escribile a Cintia al *${CINTIA_TEL}*`
    await sendText(from, respuesta)
    await saveOutgoing(convId, from, respuesta)
    return
  }

  // Menú inicial
  const respuesta = `Hola ${persona.nombre}! 👋 Soy el asistente de *Gutleber & Co.*\n\n` +
    `¿En qué te puedo ayudar?\n\n` +
    `*1* — Estado de mi alquiler\n` +
    `*2* — Hablar con Cintia\n` +
    `*3* — Buscar o consultar otra propiedad\n\n` +
    `Respondé con el número de la opción.`
  await sendText(from, respuesta)
  await saveOutgoing(convId, from, respuesta)
}

export default router
