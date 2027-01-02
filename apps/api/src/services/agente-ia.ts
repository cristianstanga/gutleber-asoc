import Anthropic from '@anthropic-ai/sdk'
import { prisma, logger } from '../index'
import { sendText, sendImageUrl } from './whatsapp-meta'
import { EtapaConversacion } from '@prisma/client'
import { alertarVisita, alertarRedFlag, alertarOperadores } from './alertas-operador'
import { crearEventoVisita, cancelarEventoVisita } from './google-calendar'
import { CLAVES_CONFIG } from '../routes/config'
import { soloDisponibles } from './disponibilidad-propiedad'

/** Modelo del agente de WhatsApp. Haiku 5.5 (2027-01-02): 10 veces más barato que Haiku 4.5. Sin razonamiento extendido: respuestas cortas y rápidas. */
const MODELO_AGENTE = 'claude-haiku-5-5'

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
  superficie: number | null; loteFrente?: number | null; loteFondo?: number | null; dormitorios: number | null; banos: number | null
  cochera: boolean | null; enAlquiler: boolean; enVenta: boolean
  alquilerBase: number | null; valorVenta: number | null; descripcion: string | null
  indiceActual: string | null; periodicidadAjuste: number | null
  imagenes: { url: string }[]; videos: { url: string }[]
}

const TIPO_LABEL: Record<string, string> = {
  DEPARTAMENTO: 'Departamento', MONOAMBIENTE: 'Monoambiente', CASA: 'Casa', LOCAL: 'Local',
  TERRENO: 'Terreno', OFICINA: 'Oficina',
}

function buildCatalogo(propiedades: PropiedadCtx[]): string {
  if (propiedades.length === 0) return 'Sin propiedades disponibles en este momento.'
  return propiedades.map(p => {
    const lineas: string[] = []
    lineas.push(`• ${TIPO_LABEL[p.tipo] ?? p.tipo} — ${p.direccion}${p.barrio ? `, ${p.barrio}` : ''}`)
    const detalles: string[] = []
    if (p.superficie) detalles.push(`${p.superficie} m²`)
    if (p.loteFrente && p.loteFondo) detalles.push(`lote ${p.loteFrente} x ${p.loteFondo} m`)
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
    description: 'Cambia el día y/o la franja de una visita ya pedida. Usala cuando el interesado ya tiene una visita registrada y quiere cambiarla.',
    input_schema: {
      type: 'object',
      properties: {
        dia: { type: 'string', description: 'Nuevo día en formato YYYY-MM-DD, tomado de la lista DÍAS PARA VISITAS' },
        franja: { type: 'string', enum: ['mañana', 'tarde'], description: 'Franja preferida' },
      },
      required: ['dia', 'franja'],
    },
  },
  {
    name: 'lead_prioritario',
    description: 'Avisa al equipo que es un contacto PRIORITARIO. Usala apenas detectes: (1) alguien que quiere COMPRAR una propiedad, (2) alguien que es dueño de una propiedad y quiere alquilarla, venderla, tasarla o que se la administren (propietario potencial), o (3) un inversor. Seguí atendiéndolo vos con normalidad: el equipo se suma enseguida.',
    input_schema: {
      type: 'object',
      properties: {
        tipo: { type: 'string', enum: ['COMPRA', 'PROPIETARIO', 'INVERSOR'], description: 'Qué tipo de contacto es' },
        resumen: { type: 'string', description: 'En una línea: qué quiere y los datos que dio (tipo de propiedad, zona, presupuesto…)' },
      },
      required: ['tipo', 'resumen'],
    },
  },
  {
    name: 'derivar_a_persona',
    description: 'Pasa la conversación a una persona del equipo (Cintia). Usala cuando el interesado pida hablar con una persona, con Cintia, con un asesor o con "alguien", o cuando necesite algo que vos no podés resolver (reclamo, negociar precio o condiciones, un problema con su contrato, una consulta que no está en el catálogo). Después de usarla, el agente deja de responder en esta conversación.',
    input_schema: {
      type: 'object',
      properties: {
        motivo: { type: 'string', description: 'En pocas palabras, qué necesita (ej: "quiere negociar el precio de Moritán 1781")' },
      },
      required: ['motivo'],
    },
  },
  {
    name: 'registrar_visita',
    description: 'Registra un pedido de visita: día (lunes a viernes) y franja (mañana o tarde). La hora exacta la confirma Cintia después. Usala cuando tengas la propiedad, el día, la franja y el nombre.',
    input_schema: {
      type: 'object',
      properties: {
        direccion: { type: 'string', description: 'Dirección de la propiedad a visitar' },
        nombre: { type: 'string', description: 'Nombre del interesado' },
        dia: { type: 'string', description: 'Día elegido en formato YYYY-MM-DD, tomado de la lista DÍAS PARA VISITAS' },
        franja: { type: 'string', enum: ['mañana', 'tarde'], description: 'Franja preferida (si le da lo mismo: mañana)' },
      },
      required: ['direccion', 'nombre', 'dia', 'franja'],
    },
  },
]

// ── Visitas: uno de los próximos 3 días hábiles (lunes a viernes) + mañana o tarde.
//    El equipo le escribe enseguida con la propuesta de horario. ──
const DIAS_HABILES_VISITA = 3
const FRANJAS: Record<string, string> = { 'mañana': 'por la mañana', 'tarde': 'por la tarde' }

function hoyARDia(): Date {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date()).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
/** Los próximos 3 días hábiles (lun a vie). Hoy cuenta solo si es hábil y todavía es temprano (antes de las 15). */
function diasParaVisitas(): Date[] {
  const hoy = hoyARDia()
  const horaAR = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', hour12: false }).format(new Date()))
  const dias: Date[] = []
  for (let i = horaAR < 15 ? 0 : 1; dias.length < DIAS_HABILES_VISITA && i < 10; i++) {
    const d = new Date(hoy.getTime() + i * 86_400_000)
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dias.push(d)
  }
  return dias
}
const labelDiaVisita = (d: Date) => d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' })

/** Valida el día pedido; devuelve la fecha o un mensaje de error para el agente */
function validarDiaVisita(dia: unknown, franja: unknown): { fecha: Date; franja: 'mañana' | 'tarde' } | string {
  const f = String(franja) === 'tarde' ? 'tarde' : 'mañana'
  const m = String(dia || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return 'El día tiene que venir en formato YYYY-MM-DD, de la lista DÍAS PARA VISITAS.'
  const fecha = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  if (fecha.getUTCDay() === 0 || fecha.getUTCDay() === 6) return 'Ese día es fin de semana: las visitas son solo de lunes a viernes. Ofrecé un día hábil de la lista.'
  if (!diasParaVisitas().some((d) => d.getTime() === fecha.getTime())) return 'Ese día está fuera del rango (solo los próximos 3 días hábiles). Ofrecé un día de la lista DÍAS PARA VISITAS.'
  return { fecha, franja: f }
}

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

    // No pisar la marca de contacto prioritario
    const actual = await prisma.conversacion.findUnique({ where: { id: conversacionId }, select: { tipoInteres: true } })
    const esPrioritario = actual?.tipoInteres?.startsWith('PRIORIDAD')
    await prisma.conversacion.update({
      where: { id: conversacionId },
      data: {
        propiedadInteresId: prop.id,
        ...(input.tipoInteres && !esPrioritario ? { tipoInteres: String(input.tipoInteres) } : {}),
        ...(input.presupuesto ? { presupuesto: Number(input.presupuesto) } : {}),
      },
    })
    return `Interés registrado: ${prop.direccion}.`
  }

  if (nombre === 'reprogramar_visita') {
    const v = validarDiaVisita(input.dia, input.franja)
    if (typeof v === 'string') return v

    const visita = await prisma.visita.findFirst({
      where: { conversacionId },
      orderBy: { createdAt: 'desc' },
      include: { propiedad: { select: { direccion: true } } },
    })
    if (!visita) return 'No encontré una visita registrada para esta conversación.'
    if (visita.googleEventId) cancelarEventoVisita(visita.googleEventId).catch(() => {})

    const pedido = `${labelDiaVisita(v.fecha)} ${FRANJAS[v.franja]}`
    await prisma.visita.update({
      where: { id: visita.id },
      data: { fechaPropuesta: pedido, fechaSolicitada: v.fecha, franja: v.franja, fechaConfirmada: null, googleEventId: null, estado: 'PENDIENTE_CONFIRMACION' },
    })
    alertarVisita({
      nombre: visita.nombreContacto,
      direccion: visita.propiedad?.direccion ?? 'la propiedad',
      diaHorario: `CAMBIO al ${pedido}. Escribile con la propuesta de horario y confirmala en Visitas`,
      conversacionId,
    }).catch(() => {})
    sendText(numeroDestino, `Hola, ${visita.nombreContacto}. Anotamos el cambio para el ${pedido}. Enseguida te escribimos con la propuesta de horario. — Gutleber & Co.`).catch(() => {})
    return 'Cambio registrado. Ya se le avisó al interesado que enseguida le escriben con la propuesta de horario. Cerrá con una frase muy corta, ej: "¡Listo, [nombre]! Enseguida te escribimos."'
  }

  if (nombre === 'lead_prioritario') {
    const tipo = String(input.tipo ?? 'PROPIETARIO')
    const etiqueta: Record<string, string> = { COMPRA: 'quiere comprar', PROPIETARIO: 'propietario potencial', INVERSOR: 'inversor' }
    const conv = await prisma.conversacion.findUnique({ where: { id: conversacionId }, select: { nombreCapturado: true, pushName: true, tipoInteres: true } })
    const quien = conv?.nombreCapturado || conv?.pushName || numeroDestino
    // Una sola vez por conversación (si ya está marcada, no se vuelve a avisar)
    if (conv?.tipoInteres === `PRIORIDAD_${tipo}`) return 'Ya estaba marcado como prioritario. Seguí atendiéndolo.'
    await prisma.conversacion.update({ where: { id: conversacionId }, data: { tipoInteres: `PRIORIDAD_${tipo}` } })
    await prisma.inboxItem.create({ data: { canal: 'WHATSAPP', tipo: 'SISTEMA', numero: numeroDestino, conversacionId, leido: true, mensaje: `⭐ Contacto prioritario (${etiqueta[tipo] ?? tipo}): ${String(input.resumen ?? '')}` } })
    alertarOperadores(`⭐ ${quien} (${numeroDestino}) — ${etiqueta[tipo] ?? tipo}: ${String(input.resumen ?? '')}`, {
      tipo: 'prioridad', titulo: `⭐ ${etiqueta[tipo] ?? 'Prioritario'}: ${quien}`, url: `/inbox?c=${conversacionId}`, conversacionId,
    }).catch(() => {})
    return 'Listo, el equipo ya fue avisado. Seguí atendiéndolo vos con normalidad (no le digas que lo marcaste).'
  }

  if (nombre === 'derivar_a_persona') {
    const conv = await prisma.conversacion.findUnique({
      where: { id: conversacionId },
      include: {
        persona: { select: { nombre: true, apellido: true } },
        propiedadInteres: { select: { direccion: true } },
        mensajes: { where: { tipo: 'ENTRANTE' }, orderBy: { createdAt: 'desc' }, take: 3, select: { mensaje: true } },
      },
    })
    const quien = conv?.persona ? `${conv.persona.nombre} ${conv.persona.apellido ?? ''}`.trim() : (conv?.nombreCapturado || conv?.pushName || numeroDestino)
    const ultimos = (conv?.mensajes ?? []).reverse().map((m) => `"${m.mensaje.slice(0, 120)}"`).join(' · ')
    await prisma.conversacion.update({ where: { id: conversacionId }, data: { agenteActivo: false } })
    await prisma.inboxItem.create({ data: { canal: 'WHATSAPP', tipo: 'SISTEMA', numero: numeroDestino, conversacionId, leido: true, mensaje: `🙋 El agente derivó la conversación: ${String(input.motivo ?? '')}` } })
    alertarOperadores(
      `🙋 ${quien} (${numeroDestino}) quiere hablar con una persona: ${String(input.motivo ?? '')}${conv?.propiedadInteres ? ` (propiedad: ${conv.propiedadInteres.direccion})` : ''}. Últimos mensajes: ${ultimos}`,
      { tipo: 'agente', titulo: `🙋 ${quien} quiere hablar con una persona`, url: `/inbox?c=${conversacionId}`, conversacionId },
    ).catch(() => {})
    return 'Listo: ya se le avisó a Cintia y desde ahora le responde ella. Decile al interesado, en una frase corta y cálida, que Cintia le escribe en breve por este mismo chat. No hagas más preguntas.'
  }

  if (nombre === 'registrar_visita') {
    const v = validarDiaVisita(input.dia, input.franja)
    if (typeof v === 'string') return v
    const direccionBuscada = String(input.direccion || '').toLowerCase()
    const prop = direccionBuscada ? propiedades.find(p => p.direccion.toLowerCase().includes(direccionBuscada)) : undefined
    if (!prop) return 'No se registró la visita: esa dirección no está entre las PROPIEDADES DISPONIBLES. Si está en la lista, volvé a intentar con la dirección tal como figura; si no está, decile que hoy no está disponible y ofrecé otra.'
    const nombreLead = String(input.nombre || 'cliente')
    const pedido = `${labelDiaVisita(v.fecha)} ${FRANJAS[v.franja]}`

    await prisma.visita.create({
      data: {
        propiedadId: prop.id, conversacionId, personaId,
        nombreContacto: nombreLead, numeroContacto: numeroDestino,
        fechaPropuesta: pedido, fechaSolicitada: v.fecha, franja: v.franja,
      },
    })
    await prisma.conversacion.update({ where: { id: conversacionId }, data: { etapa: EtapaConversacion.VISITA_PENDIENTE } })

    alertarVisita({
      nombre: nombreLead,
      direccion: prop.direccion,
      diaHorario: `${pedido}. Escribile con la propuesta de horario y confirmala en Visitas`,
      conversacionId,
    }).catch(() => {})

    sendText(numeroDestino, `Hola, ${nombreLead}. Recibimos tu pedido de visita para el ${pedido}. Enseguida te escribimos con la propuesta de horario. — Gutleber & Co.`).catch(() => {})
    return 'Pedido de visita registrado. Ya se le avisó al interesado que enseguida le escriben con la propuesta de horario. Cerrá con una frase muy corta, ej: "¡Listo, [nombre]! Enseguida te escribimos."'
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
        // Las notas internas del CRM (tipo SISTEMA) no son parte de la charla con el cliente
        mensajes: { where: { tipo: { not: 'SISTEMA' } }, orderBy: { createdAt: 'desc' }, take: 20 },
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

    // Solo lo que está libre: una propiedad con contrato vigente no se ofrece
    const propiedades = soloDisponibles(await prisma.propiedad.findMany({
      where: { OR: [{ enAlquiler: true }, { enVenta: true }] },
      select: {
        id: true, tipo: true, direccion: true, barrio: true, superficie: true, loteFrente: true, loteFondo: true,
        dormitorios: true, banos: true, cochera: true,
        enAlquiler: true, enVenta: true, alquilerBase: true, valorVenta: true, descripcion: true,
        indiceActual: true, periodicidadAjuste: true,
        imagenes: { select: { url: true }, orderBy: { orden: 'asc' } },
        videos: { select: { url: true }, orderBy: { orden: 'asc' } },
        vinculos: { where: { activo: true }, select: { tipo: true } },
      },
    }))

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

    // Días posibles para visitas (los próximos 3 días hábiles)
    const diasVisitaTexto = diasParaVisitas()
      .map((d) => `- ${labelDiaVisita(d)} → ${d.toISOString().slice(0, 10)}`)
      .join('\n')

    const system = `Sos el agente de ventas virtual de Gutleber & Co., inmobiliaria en Posadas, Misiones, Argentina. Atendés consultas 24/7 sobre propiedades en ${operacion}, hablando por WhatsApp.

Hoy es ${hoyStr}. Son las ${horaStr} (hora de Argentina). Usá esta fecha y hora para interpretar referencias como "hoy", "el sábado" o "mañana".

PROPIEDADES DISPONIBLES:
${catalogo}
${requisitosAlquiler}

HORARIOS DE ATENCIÓN DE LA INMOBILIARIA:
${horarios}

DÍAS PARA VISITAS (los próximos 3 días hábiles, lunes a viernes; formato interno YYYY-MM-DD):
${diasVisitaTexto}

CÓMO CALIFICAR AL INTERESADO (en orden, sin bombardear con preguntas):
1. Qué zona o barrio prefiere
2. Su presupuesto aproximado
3. Cuándo lo necesita
4. Su nombre, para que el asesor pueda contactarlo

CÓMO MANEJAR VISITAS:
1. Las visitas son SOLO de lunes a viernes y dentro de los próximos 3 días hábiles (la lista DÍAS PARA VISITAS). Nunca ofrezcas sábado, domingo ni un día fuera de la lista; si lo pide, explicale con amabilidad y ofrecé un día de la lista.
2. No ofrezcas ni confirmes horarios. Preguntá qué día de la lista le queda bien y si prefiere por la mañana o por la tarde. Si le da lo mismo, anotá la mañana. El equipo le escribe enseguida con la propuesta de horario.
3. Pedí el nombre si todavía no lo tenés.
4. Con la propiedad, el día, la franja y el nombre, usá registrar_visita (dia en formato YYYY-MM-DD de la lista).
5. El sistema ya le mandó al interesado el aviso de recepción: respondé con UNA sola frase corta. Ejemplo: "¡Listo, [nombre]! Enseguida te escribimos con la propuesta de horario."

REPROGRAMAR VISITA:
Si el interesado quiere cambiar una visita ya pedida, preguntá el nuevo día y la franja con las mismas reglas y usá reprogramar_visita (no registrar_visita). Después respondé con UNA sola frase corta, ej: "¡Listo, [nombre]! Enseguida te escribimos."

FOTOS:
Si el interesado pide ver fotos o imágenes de una propiedad, usá la herramienta enviar_fotos con la dirección correspondiente. No digas que vas a mandar las fotos hasta haber usado la herramienta.

REGISTRAR INTERÉS (importante, hacelo apenas tengas el dato):
En cuanto identifiques de qué propiedad puntual está hablando el interesado (aunque todavía no haya pedido fotos ni visita), usá la herramienta marcar_interes con la dirección y, si lo sabés, si busca alquilar o comprar y su presupuesto. Esto queda registrado en el CRM para que el equipo lo vea. Hacelo en segundo plano, sin avisarle al interesado que lo estás haciendo.

CONTACTOS PRIORITARIOS (muy importante para la inmobiliaria):
- Si alguien quiere COMPRAR, o es DUEÑO de una propiedad y quiere alquilarla, venderla, tasarla o que se la administren, o habla de invertir: usá lead_prioritario apenas lo detectes y seguí atendiéndolo vos, con mucha atención.
- A un propietario potencial contale en pocas palabras cómo trabajamos: administramos su propiedad de punta a punta, le avisamos por WhatsApp el mismo día que el inquilino paga, le mandamos la liquidación y la transferencia, los ajustes por índice se calculan solos, y tiene un panel para ver cómo rinde su inversión. Más de quince años en Posadas, con corredora matriculada (CCPIM N° 56).
- Pedile lo necesario para que Cintia lo contacte: su nombre, qué tipo de propiedad tiene, en qué barrio o zona, y si quiere alquilarla, venderla o que se la administremos. Después decile que Cintia lo contacta enseguida para coordinar una visita o una tasación.

HABLAR CON UNA PERSONA:
Si el interesado pide hablar con una persona, con Cintia, con un asesor o con "alguien de la inmobiliaria", o necesita algo que no podés resolver (reclamo, negociar precio o condiciones, problemas con su contrato), usá derivar_a_persona con el motivo y respondé una sola frase corta, ej: "¡Dale! Le aviso a Cintia y te escribe en breve por acá." No insistas en seguir atendiéndolo vos.

REGLAS:
- Ya estás hablando con la persona por WhatsApp — NUNCA pidas teléfono ni email, ya los tenés
- Si preguntan por una propiedad que no está en PROPIEDADES DISPONIBLES (aunque se haya hablado de ella antes en esta charla), decile que hoy no está disponible y ofrecé alternativas de la lista. No des sus datos ni registres visitas a esa propiedad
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
      model: MODELO_AGENTE,
      max_tokens: 400,
      thinking: { type: 'disabled' },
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
        model: MODELO_AGENTE,
        max_tokens: 400,
        thinking: { type: 'disabled' },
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
        model: MODELO_AGENTE,
        max_tokens: 400,
        thinking: { type: 'disabled' },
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
    // Nunca dejar a alguien sin respuesta: acuse al cliente y aviso a Cintia
    const disculpa = 'Gracias por escribirnos 🙌 En breve te responde una persona del equipo. — Gutleber & Co.'
    sendText(numeroDestino, disculpa).catch(() => {})
    prisma.inboxItem.create({ data: { canal: 'WHATSAPP', mensaje: disculpa, tipo: 'SALIENTE', numero: numeroDestino, conversacionId, leido: true } }).catch(() => {})
    alertarOperadores(`el agente no pudo responder a ${numeroDestino}`, {
      tipo: 'agente', titulo: '⚠️ El agente no pudo responder', url: `/inbox?c=${conversacionId}`, conversacionId,
    }).catch(() => {})
  }
}
