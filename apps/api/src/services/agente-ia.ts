import Anthropic from '@anthropic-ai/sdk'
import { prisma, logger } from '../index'
import { sendText, sendImageUrl } from './whatsapp-meta'
import { EtapaConversacion } from '@prisma/client'
import { turnosDisponibles, proximosDiasHabiles, labelDia } from './disponibilidad'
import { alertarVisita, alertarRedFlag } from './alertas-operador'
import { crearEventoVisita, cancelarEventoVisita } from './google-calendar'
import { CLAVES_CONFIG } from '../routes/config'

const DEFAULT_REQUISITOS =
  'DNI vigente. Últimos 3 recibos de sueldo (o constancia de ingresos si es monotributista/autónomo). Garantía propietaria (escritura de inmueble libre de deuda en Misiones) o seguro de caución. Referencias personales y laborales.'
const DEFAULT_HORARIOS =
  'Lunes a viernes de 9 a 18hs, sábados de 9 a 13hs. No se coordinan visitas domingos ni feriados.'

async function getConfig(clave: string, fallback: string): Promise<string> {
  const item = await prisma.configSistema.findUnique({ where: { clave } })
  return item?.valor || fallback
}

const ETAPAS_ACTIVAS: EtapaConversacion[] = [
  EtapaConversacion.NUEVO,
  EtapaConversacion.CONSULTANDO,
  EtapaConversacion.INTERESADO,
  EtapaConversacion.RECOPILANDO,
  EtapaConversacion.VISITA_PENDIENTE,
]

type PropiedadCtx = {
  id: string; tipo: string; direccion: string; barrio: string | null
  superficie: number | null; dormitorios: number | null; banos: number | null
  cochera: boolean | null; enAlquiler: boolean; enVenta: boolean
  alquilerBase: number | null; valorVenta: number | null; descripcion: string | null
  indiceActual: string | null; periodicidadAjuste: number | null
  imagenes: { url: string }[]; videos: { url: string }[]
}

const TIPO_LABEL: Record<string, string> = {
  DEPARTAMENTO: 'Departamento', CASA: 'Casa', LOCAL: 'Local',
  TERRENO: 'Terreno', OFICINA: 'Oficina',
}

function buildCatalogo(propiedades: PropiedadCtx[]): string {
  if (propiedades.length === 0) return 'Sin propiedades disponibles en este momento.'
  return propiedades.map(p => {
    const lineas: string[] = []
    lineas.push(`• ${TIPO_LABEL[p.tipo] ?? p.tipo} — ${p.direccion}${p.barrio ? `, ${p.barrio}` : ''}`)
    const detalles: string[] = []
    if (p.superficie) detalles.push(`${p.superficie} m²`)
    if (p.dormitorios) detalles.push(`${p.dormitorios} dorm.`)
    if (p.banos) detalles.push(`${p.banos} baño${p.banos > 1 ? 's' : ''}`)
    if (p.cochera) detalles.push('cochera')
    if (detalles.length) lineas.push(`  ${detalles.join(' · ')}`)
    if (p.enAlquiler && p.alquilerBase) {
      lineas.push(`  Alquiler: $${p.alquilerBase.toLocaleString('es-AR')}/mes (valor inicial)`)
      if (p.indiceActual) {
        const cada = p.periodicidadAjuste ? ` cada ${p.periodicidadAjuste} meses` : ''
        lineas.push(`  Ajuste: índice ${p.indiceActual}${cada}`)
      }
    }
    if (p.enVenta && p.valorVenta)
      lineas.push(`  Venta: USD ${p.valorVenta.toLocaleString('es-AR')}`)
    lineas.push(`  Fotos disponibles: ${p.imagenes.length}${p.videos.length ? ` · Videos disponibles: ${p.videos.length}` : ''}`)
    return lineas.join('\n')
  }).join('\n\n')
}

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'enviar_fotos',
    description: 'Envía por WhatsApp las fotos disponibles de una propiedad puntual del catálogo. Usala cuando el interesado pida ver fotos, imágenes o cómo es la propiedad.',
    input_schema: {
      type: 'object',
      properties: {
        direccion: {
          type: 'string',
          description: 'La dirección de la propiedad tal como aparece en el catálogo (o parte de ella, ej: "Las Heras")',
        },
      },
      required: ['direccion'],
    },
  },
  {
    name: 'marcar_interes',
    description: 'Marca en el CRM qué propiedad y tipo de operación le interesa al contacto. Usala apenas quede claro de qué propiedad puntual está hablando o si busca alquilar o comprar, aunque todavía no haya pedido fotos ni visita.',
    input_schema: {
      type: 'object',
      properties: {
        direccion: { type: 'string', description: 'Dirección de la propiedad de interés, tal como aparece en el catálogo' },
        tipoInteres: { type: 'string', enum: ['ALQUILER', 'VENTA'], description: 'Si busca alquilar o comprar' },
        presupuesto: { type: 'number', description: 'Presupuesto aproximado mencionado, si lo dio' },
      },
      required: ['direccion'],
    },
  },
  {
    name: 'reprogramar_visita',
    description: 'Reprograma una visita existente a un nuevo slot. Usala cuando el interesado ya tiene una visita registrada y pide cambiarla a otro horario.',
    input_schema: {
      type: 'object',
      properties: {
        diaHorario: { type: 'string', description: 'Descripción del nuevo turno, ej: "viernes 10/7 a las 9:00"' },
        slotISO: { type: 'string', description: 'ISO 8601 del nuevo slot exacto' },
      },
      required: ['diaHorario', 'slotISO'],
    },
  },
  {
    name: 'registrar_visita',
    description: 'Registra un pedido de visita a una propiedad. Usala cuando el interesado eligió un slot del listado de disponibilidad y dio su nombre.',
    input_schema: {
      type: 'object',
      properties: {
        direccion: { type: 'string', description: 'Dirección de la propiedad a visitar' },
        nombre: { type: 'string', description: 'Nombre del interesado' },
        diaHorario: { type: 'string', description: 'Descripción del turno elegido, ej: "jueves 19/6 a las 14:00"' },
        slotISO: { type: 'string', description: 'ISO 8601 del slot exacto elegido por el interesado, ej: "2026-06-19T14:00:00.000Z". Siempre completar cuando se eligió un slot del listado.' },
      },
      required: ['direccion', 'nombre', 'diaHorario'],
    },
  },
]

async function ejecutarHerramienta(
  nombre: string,
  input: Record<string, unknown>,
  propiedades: PropiedadCtx[],
  numeroDestino: string,
  conversacionId: string,
  personaId: string | null,
): Promise<string> {
  if (nombre === 'enviar_fotos') {
    const direccionBuscada = String(input.direccion || '').toLowerCase()
    const prop = propiedades.find(p => p.direccion.toLowerCase().includes(direccionBuscada))

    if (!prop) return 'No encontré esa propiedad en el catálogo disponible.'
    if (prop.imagenes.length === 0) return `${prop.direccion} no tiene fotos cargadas todavía.`

    for (const img of prop.imagenes.slice(0, 6)) {
      try {
        await sendImageUrl(numeroDestino, img.url)
        await prisma.inboxItem.create({
          data: {
            canal: 'WHATSAPP',
            mensaje: `[IMG]${img.url}`,
            tipo: 'SALIENTE',
            numero: numeroDestino,
            conversacionId,
            leido: true,
          },
        })
        await new Promise(r => setTimeout(r, 700))
      } catch (err) {
        logger.error({ err }, '❌ Error enviando foto del agente IA')
      }
    }
    return `Se enviaron ${Math.min(prop.imagenes.length, 6)} foto(s) de ${prop.direccion}.`
  }

  if (nombre === 'marcar_interes') {
    const direccionBuscada = String(input.direccion || '').toLowerCase()
    const prop = propiedades.find(p => p.direccion.toLowerCase().includes(direccionBuscada))
    if (!prop) return 'No encontré esa propiedad en el catálogo disponible.'

    await prisma.conversacion.update({
      where: { id: conversacionId },
      data: {
        propiedadInteresId: prop.id,
        ...(input.tipoInteres ? { tipoInteres: String(input.tipoInteres) } : {}),
        ...(input.presupuesto ? { presupuesto: Number(input.presupuesto) } : {}),
      },
    })
    return `Interés registrado: ${prop.direccion}.`
  }

  if (nombre === 'reprogramar_visita') {
    const slotISO = input.slotISO ? String(input.slotISO) : null
    const nuevaFecha = slotISO ? new Date(slotISO) : null
    if (!nuevaFecha) return 'slotISO inválido, no se pudo reprogramar.'

    // Buscar la visita más reciente de esta conversación
    const visita = await prisma.visita.findFirst({
      where: { conversacionId },
      orderBy: { createdAt: 'desc' },
      include: { propiedad: { select: { direccion: true } } },
    })
    if (!visita) return 'No encontré una visita registrada para esta conversación.'

    // Cancelar evento de Google Calendar anterior si existe
    if (visita.googleEventId) {
      cancelarEventoVisita(visita.googleEventId).catch(() => {})
    }

    // Actualizar la visita con el nuevo horario
    const visitaActualizada = await prisma.visita.update({
      where: { id: visita.id },
      data: {
        fechaPropuesta: String(input.diaHorario || ''),
        fechaSolicitada: nuevaFecha,
        googleEventId: null,
      },
    })

    // Vuelve a PENDIENTE_CONFIRMACION hasta que el operador confirme el nuevo horario
    await prisma.visita.update({
      where: { id: visitaActualizada.id },
      data: { estado: 'PENDIENTE_CONFIRMACION' },
    })

    // Aviso de recepción — la confirmación definitiva la manda el operador desde el CRM
    const diaHorario = String(input.diaHorario || '')
    sendText(
      numeroDestino,
      `Hola, ${visita.nombreContacto}. Recibimos tu pedido de cambio para el ${diaHorario}. Nuestro equipo lo va a confirmar en breve. — Gutleber & Co.`,
    ).catch(() => {})

    return 'Pedido de reprogramación registrado. El sistema mandó aviso de recepción. La confirmación definitiva la envía el operador desde el CRM. Cerrá con una frase muy corta, ej: "¡Listo, [nombre]! Te confirmamos el cambio en breve."'
  }

  if (nombre === 'registrar_visita') {
    const direccionBuscada = String(input.direccion || '').toLowerCase()
    const prop = propiedades.find(p => p.direccion.toLowerCase().includes(direccionBuscada))

    const slotISO = input.slotISO ? String(input.slotISO) : null
    const fechaSolicitada = slotISO ? new Date(slotISO) : null

    const visita = await prisma.visita.create({
      data: {
        propiedadId: prop?.id,
        conversacionId,
        personaId,
        nombreContacto: String(input.nombre || ''),
        numeroContacto: numeroDestino,
        fechaPropuesta: String(input.diaHorario || ''),
        ...(fechaSolicitada ? { fechaSolicitada } : {}),
      },
    })

    await prisma.conversacion.update({
      where: { id: conversacionId },
      data: { etapa: EtapaConversacion.VISITA_PENDIENTE },
    })

    alertarVisita({
      nombre: String(input.nombre || ''),
      direccion: String(input.direccion || ''),
      diaHorario: String(input.diaHorario || ''),
      conversacionId,
    }).catch(() => {})

    // Aviso de recepción — la confirmación definitiva la manda el operador desde el CRM
    const nombreRecib = String(input.nombre || 'cliente')
    const diaRecib = String(input.diaHorario || '')
    sendText(
      numeroDestino,
      `Hola, ${nombreRecib}. Recibimos tu solicitud de visita para el ${diaRecib}. Nuestro equipo la va a confirmar en breve. — Gutleber & Co.`,
    ).catch(() => {})

    return 'Solicitud registrada. El sistema mandó aviso de recepción. La confirmación definitiva (con fecha, hora y Calendar) la envía el operador desde el CRM. Cerrá con una frase muy corta, ej: "¡Listo, [nombre]! Te avisamos en cuanto confirmemos."'
  }

  return 'Herramienta desconocida.'
}

export async function responderAgente(conversacionId: string, numeroDestino: string): Promise<void> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return

  try {
    const conv = await prisma.conversacion.findUnique({
      where: { id: conversacionId },
      include: {
        // desc + take 20 = los 20 más recientes; se revierten más abajo para enviarlos en orden cronológico
        mensajes: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    })
    const personaId = conv?.personaId ?? null
    if (!conv) { logger.warn(`🤖 agente: conv ${conversacionId} no encontrada`); return }
    if (!conv.agenteActivo) { logger.warn(`🤖 agente: agenteActivo=false en conv ${conversacionId}`); return }
    if (!ETAPAS_ACTIVAS.includes(conv.etapa)) { logger.warn(`🤖 agente: etapa ${conv.etapa} inactiva en conv ${conversacionId}`); return }

    // conv.mensajes[0] es el más reciente (desc). No responder si ya es saliente (evitar bucle)
    const ultimo = conv.mensajes[0]
    if (ultimo?.tipo === 'SALIENTE') { logger.warn(`🤖 agente: último mensaje SALIENTE, no respondo (conv ${conversacionId})`); return }

    // Revertir para tener orden cronológico al armar el historial
    conv.mensajes.reverse()

    const propiedades = await prisma.propiedad.findMany({
      where: { OR: [{ enAlquiler: true }, { enVenta: true }] },
      select: {
        id: true, tipo: true, direccion: true, barrio: true, superficie: true,
        dormitorios: true, banos: true, cochera: true,
        enAlquiler: true, enVenta: true, alquilerBase: true, valorVenta: true, descripcion: true,
        indiceActual: true, periodicidadAjuste: true,
        imagenes: { select: { url: true }, orderBy: { orden: 'asc' } },
        videos: { select: { url: true }, orderBy: { orden: 'asc' } },
      },
    })

    const catalogo = buildCatalogo(propiedades)

    const hayAlquiler = propiedades.some(p => p.enAlquiler)
    const hayVenta = propiedades.some(p => p.enVenta)
    const operacion = hayAlquiler && hayVenta
      ? 'alquiler y venta'
      : hayAlquiler ? 'alquiler' : 'venta'

    const [requisitos, horarios] = await Promise.all([
      getConfig(CLAVES_CONFIG.REQUISITOS_ALQUILER, DEFAULT_REQUISITOS),
      getConfig(CLAVES_CONFIG.HORARIOS_ATENCION, DEFAULT_HORARIOS),
    ])

    const requisitosAlquiler = hayAlquiler ? `
REQUISITOS PARA ALQUILAR:
${requisitos}` : ''

    const ahora = new Date()
    const hoyStr = ahora.toLocaleDateString('es-AR', {
      weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'America/Argentina/Buenos_Aires',
    })
    const horaStr = ahora.toLocaleTimeString('es-AR', {
      hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires',
    })

    // Disponibilidad real de hoy y mañana (2 días hábiles)
    const diasHabiles = proximosDiasHabiles(2)
    const disponibilidadDias = await Promise.all(
      diasHabiles.map(async fecha => {
        const slots = await turnosDisponibles(fecha)
        return { fecha, label: labelDia(fecha), slots }
      })
    )
    // Numeración global para que el modelo copie texto pre-formateado y no parsee los ISO
    let slotNum = 1
    const disponibilidadTexto = disponibilidadDias.flatMap(({ label, slots }) => {
      if (slots.length === 0) return [`${label}: sin disponibilidad`]
      return slots.map(s => {
        const horaAR = s.toLocaleTimeString('es-AR', {
          hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires',
        })
        return `${slotNum++}. ${label} a las ${horaAR} [slotISO:${s.toISOString()}]`
      })
    }).join('\n')

    const system = `Sos el agente de ventas virtual de Gutleber & Co., inmobiliaria en Posadas, Misiones, Argentina. Atendés consultas 24/7 sobre propiedades en ${operacion}, hablando por WhatsApp.

Hoy es ${hoyStr}. Son las ${horaStr} (hora de Argentina). Usá esta fecha y hora para interpretar referencias como "hoy", "el sábado" o "mañana".

PROPIEDADES DISPONIBLES:
${catalogo}
${requisitosAlquiler}

HORARIOS DE ATENCIÓN DE LA INMOBILIARIA:
${horarios}

DISPONIBILIDAD DE VISITAS (hoy y mañana, turnos 45 min, corte mediodía 12-14hs):
${disponibilidadTexto}

REGLA IMPORTANTE: si un día aparece en la lista de disponibilidad con slots, ES POSIBLE visitar ese día. No uses los horarios de oficina para decidir si hoy es posible — eso ya está calculado en la lista. Si hoy tiene slots disponibles, ofrecé hoy. Si no tiene slots, ofrecé mañana.

CÓMO CALIFICAR AL INTERESADO (en orden, sin bombardear con preguntas):
1. Qué zona o barrio prefiere
2. Su presupuesto aproximado
3. Cuándo lo necesita
4. Su nombre, para que el asesor pueda contactarlo

CÓMO MANEJAR VISITAS:
1. Cuando alguien quiere ver una propiedad, mostrá los turnos disponibles como lista numerada. Copiá exactamente el texto de cada slot ANTES del [slotISO:...] — ese código es solo para uso interno, nunca se lo mostrás al lead. Ejemplo de lo que le mandás:
   "¿Cuándo querés visitarla? Turnos disponibles:
   1. martes 8/7 a las 9:00
   2. martes 8/7 a las 9:45
   ¿Cuál te queda mejor?"
2. Si propone un horario distinto, explicale con firmeza pero cordialidad que los turnos son fijos para organizarnos bien, y pedile que elija uno de la lista.
3. Pedí el nombre si todavía no lo tenés, antes de registrar.
4. Una vez que eligió y tenés su nombre, usá registrar_visita: diaHorario = texto del turno (ej: "martes 8/7 a las 9:00"), slotISO = el [slotISO:...] del turno elegido.
5. Después de registrar_visita el sistema mandó un aviso de recepción al lead. La confirmación definitiva (con fecha y hora exacta) la envía el equipo de Gutleber desde el sistema. Tu respuesta debe ser UNA sola frase corta aclarando eso. Ejemplo: "¡Listo, [nombre]! Tomamos el pedido, te confirmamos en breve." Nada más.

REPROGRAMAR VISITA:
Si el interesado pide cambiar el horario de una visita ya registrada, mostrá los turnos disponibles igual que en el paso 1, pero usá reprogramar_visita (no registrar_visita). Pasá diaHorario y slotISO del nuevo turno elegido. Después de llamar a reprogramar_visita, respondé con UNA sola frase corta aclarando que el equipo va a confirmar el cambio. Ejemplo: "¡Listo, [nombre]! Pedido de cambio registrado, te confirmamos en breve."

FOTOS:
Si el interesado pide ver fotos o imágenes de una propiedad, usá la herramienta enviar_fotos con la dirección correspondiente. No digas que vas a mandar las fotos hasta haber usado la herramienta.

REGISTRAR INTERÉS (importante, hacelo apenas tengas el dato):
En cuanto identifiques de qué propiedad puntual está hablando el interesado (aunque todavía no haya pedido fotos ni visita), usá la herramienta marcar_interes con la dirección y, si lo sabés, si busca alquilar o comprar y su presupuesto. Esto queda registrado en el CRM para que el equipo lo vea. Hacelo en segundo plano, sin avisarle al interesado que lo estás haciendo.

REGLAS:
- Ya estás hablando con la persona por WhatsApp — NUNCA pidas teléfono ni email, ya los tenés
- No ofrezcas opciones que no existen en el catálogo (si solo hay alquiler, no preguntes si quiere comprar)
- No preguntes cosas irrelevantes para la búsqueda de una propiedad
- No confirmes precios finales ni hagas descuentos
- No hables de temas ajenos a la inmobiliaria
- Después de registrar una visita o marcar un interés, SIEMPRE mandá un mensaje de texto confirmando lo que acabás de hacer. Nunca dejes la conversación sin una respuesta de texto al interesado.
- No termines cada mensaje con una pregunta forzada o genérica. Si ya quedó todo claro, cerrá de forma natural y cálida sin forzar una pregunta. Solo preguntá algo si hay un dato concreto que todavía falta.

ESTILO: Amigable, directo, profesional. Español argentino informal (vos, te). Máximo 3-4 líneas por respuesta. Texto plano, sin asteriscos ni markdown.`

    // Excluimos los [IMG] del historial (son registros de fotos enviadas, no texto conversacional)
    // y colapsamos mensajes consecutivos del mismo rol para cumplir con la API de Anthropic
    const mensajesTexto = conv.mensajes.filter(m => !m.mensaje.startsWith('[IMG]'))
    const rawMessages: Anthropic.MessageParam[] = mensajesTexto.map(m => ({
      role: (m.tipo === 'ENTRANTE' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.mensaje,
    }))
    const messages: Anthropic.MessageParam[] = rawMessages.reduce<Anthropic.MessageParam[]>((acc, msg) => {
      const prev = acc[acc.length - 1]
      if (prev && prev.role === msg.role) {
        prev.content = `${prev.content}\n${msg.content}`
      } else {
        acc.push({ ...msg })
      }
      return acc
    }, [])

    const client = new Anthropic({ apiKey: key })

    let response = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 400,
      system,
      messages,
      tools: TOOLS,
    })

    // Loop de tool-use: ejecutar herramientas hasta que el modelo dé una respuesta de texto final
    let vueltas = 0
    while (response.stop_reason === 'tool_use' && vueltas < 4) {
      vueltas++
      const toolUseBlocks = response.content.filter(
        (c): c is Anthropic.ToolUseBlock => c.type === 'tool_use'
      )

      messages.push({ role: 'assistant', content: response.content })

      const toolResults: Anthropic.ToolResultBlockParam[] = []
      for (const tu of toolUseBlocks) {
        const resultado = await ejecutarHerramienta(
          tu.name, tu.input as Record<string, unknown>, propiedades, numeroDestino, conversacionId, personaId
        )
        toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: resultado })
      }
      messages.push({ role: 'user', content: toolResults })

      response = await client.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 400,
        system,
        messages,
        tools: TOOLS,
      })
    }

    let textBlock = response.content.find((c): c is Anthropic.TextBlock => c.type === 'text')

    // Si se agotaron las vueltas de herramientas sin una respuesta de texto final,
    // forzamos una última llamada sin tools para no dejar la conversación sin respuesta
    if (!textBlock) {
      if (response.content.some(c => c.type === 'tool_use')) {
        messages.push({ role: 'assistant', content: response.content })
        messages.push({ role: 'user', content: 'Continuá la conversación con un mensaje de texto para el interesado.' })
      }
      const fallback = await client.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 400,
        system,
        messages,
        tools: TOOLS,
        tool_choice: { type: 'none' },
      })
      textBlock = fallback.content.find((c): c is Anthropic.TextBlock => c.type === 'text')
    }

    const respuesta = textBlock?.text.trim()
    if (!respuesta) return

    await sendText(numeroDestino, respuesta)

    await prisma.inboxItem.create({
      data: {
        canal: 'WHATSAPP',
        mensaje: respuesta,
        tipo: 'SALIENTE',
        numero: numeroDestino,
        conversacionId,
        leido: true,
      },
    })

    await prisma.conversacion.update({
      where: { id: conversacionId },
      data: {
        ultimoMensaje: new Date(),
        ...(conv.etapa === EtapaConversacion.NUEVO ? { etapa: EtapaConversacion.CONSULTANDO } : {}),
      },
    })

    logger.info(`🤖 Agente IA respondió a ${numeroDestino}`)

    // Detección de red flags en el último mensaje del lead
    const textoLead = (conv.mensajes[conv.mensajes.length - 1]?.mensaje ?? '').toLowerCase()
    const RED_FLAGS = [
      { patron: /quiero hablar con (alguien|una persona|un asesor|ustedes)/i, motivo: 'Pidió hablar con una persona' },
      { patron: /me comunic[ao] con/i, motivo: 'Pidió contacto directo' },
      { patron: /\burgente\b|\bnecesito (hoy|ya|ahora)\b/i, motivo: 'Mencionó urgencia' },
      { patron: /no me (respondieron|respondiste|contestaron)|mucho tiempo esperando/i, motivo: 'Se quejó de demora en respuesta' },
      { patron: /voy a ir a otra\b|ya consegu[íi]/i, motivo: 'Posible pérdida de lead' },
    ]
    for (const { patron, motivo } of RED_FLAGS) {
      if (patron.test(textoLead)) {
        alertarRedFlag({
          nombre: conv.mensajes.find(m => m.tipo === 'ENTRANTE')?.mensaje?.split(' ')[0] ?? '',
          numero: numeroDestino,
          motivo,
          conversacionId,
        }).catch(() => {})
        break
      }
    }
  } catch (err) {
    logger.error({ err }, '❌ Error en agente IA')
  }
}
