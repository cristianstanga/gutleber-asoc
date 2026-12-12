/**
 * Atención humana con red de seguridad: si una conversación está en manos del equipo y nadie
 * responde en 30 minutos, la retoma el agente (para no perder a nadie por ausencia).
 */
import { prisma, logger } from '../index'
import { responderAgente } from './agente-ia'

export const MINUTOS_ATENCION_HUMANA = 30

/** true si la conversación está en manos del equipo pero nadie respondió ni la tomó en los últimos 30 min */
export async function atencionHumanaVencida(convId: string): Promise<boolean> {
  const ultimo = await prisma.inboxItem.findFirst({
    where: {
      conversacionId: convId,
      OR: [
        { tipo: 'SALIENTE', autor: { not: null } },            // respuesta de alguien del equipo
        { tipo: 'SISTEMA', mensaje: { startsWith: '🙋' } },     // la tomaron o el agente la derivó
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  })
  if (!ultimo) return true
  return Date.now() - ultimo.createdAt.getTime() > MINUTOS_ATENCION_HUMANA * 60_000
}

/** Devuelve la conversación al agente y deja la nota en el CRM */
export async function devolverAlAgente(convId: string, numero: string) {
  await prisma.conversacion.update({ where: { id: convId }, data: { agenteActivo: true } })
  await prisma.inboxItem.create({
    data: {
      canal: 'WHATSAPP', tipo: 'SISTEMA', numero, conversacionId: convId, leido: true,
      mensaje: `🤖 Nadie del equipo respondió en ${MINUTOS_ATENCION_HUMANA} min: el agente retomó la conversación`,
    },
  })
}

/**
 * Cada 5 min: conversaciones en manos del equipo con un mensaje del cliente sin responder hace más de 30 min
 * → las retoma el agente y le contesta al cliente.
 */
export async function retomarConversacionesDesatendidas(): Promise<void> {
  const limite = new Date(Date.now() - MINUTOS_ATENCION_HUMANA * 60_000)
  const pausadas = await prisma.conversacion.findMany({
    where: { agenteActivo: false, ultimoMensaje: { gte: new Date(Date.now() - 3 * 24 * 60 * 60_000) } },
    select: { id: true, numero: true, telefonoReal: true },
  })
  for (const c of pausadas) {
    const ultimo = await prisma.inboxItem.findFirst({
      where: { conversacionId: c.id, tipo: { in: ['ENTRANTE', 'SALIENTE'] } },
      orderBy: { createdAt: 'desc' },
      select: { tipo: true, createdAt: true },
    })
    // Solo si lo último es del cliente, quedó sin respuesta más de 30 min y nadie del equipo intervino
    if (!ultimo || ultimo.tipo !== 'ENTRANTE' || ultimo.createdAt > limite) continue
    if (!(await atencionHumanaVencida(c.id))) continue
    await devolverAlAgente(c.id, c.numero)
    logger.info(`🤖 Conversación ${c.id} sin respuesta del equipo: la retoma el agente`)
    responderAgente(c.id, c.telefonoReal || c.numero).catch((err) => logger.error({ err }, '❌ Agente al retomar'))
  }
}
