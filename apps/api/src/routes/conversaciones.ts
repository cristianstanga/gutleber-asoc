import { Router } from 'express'
import { prisma, logger } from '../index'
import { sendText, sendVoiceNote } from '../services/whatsapp-meta'
import { guardarPrivado } from '../services/upload'
import multer from 'multer'
import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { authMiddleware, requireAdmin, AuthRequest } from '../middleware/auth'

const router = Router()

const subirAudio = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } })

/** Nombre de quien responde desde el panel (para firmar y para el historial) */
async function nombreOperador(req: AuthRequest): Promise<string | null> {
  if (!req.userId) return null
  const u = await prisma.usuario.findUnique({ where: { id: req.userId }, select: { nombre: true } })
  return u?.nombre?.split(' ')[0] ?? null
}

/** Convierte lo que graba el navegador (webm/mp4) a nota de voz de WhatsApp (ogg/opus).
 *  Usa archivos temporales: el mp4 de Safari no siempre se puede leer como flujo. */
async function aNotaDeVoz(entrada: Buffer): Promise<Buffer> {
  const base = path.join(os.tmpdir(), `nota-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const origen = `${base}.in`, destino = `${base}.ogg`
  await fs.promises.writeFile(origen, entrada)
  try {
    await new Promise<void>((resolve, reject) => {
      const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'info', '-y', '-fflags', '+genpts', '-i', origen, '-vn', '-map', '0:a:0', '-map_metadata', '-1', '-af', 'aresample=48000:async=1', '-ac', '1', '-c:a', 'libopus', '-application', 'voip', '-b:a', '24k', '-avoid_negative_ts', 'make_zero', '-f', 'ogg', destino])
      let error = ''
      ff.stderr.on('data', (d: Buffer) => { error += d.toString() })
      ff.on('error', reject)
      ff.on('close', (code) => {
        if (code !== 0) return reject(new Error(`ffmpeg: ${error.slice(-300) || code}`))
        // Duración real de lo convertido: un audio vacío (pasa con algunas grabaciones del iPhone)
        // WhatsApp lo descarta sin avisar, así que se rechaza acá con un error claro
        const tiempos = [...error.matchAll(/time=(\d+):(\d+):([\d.]+)/g)]
        const t = tiempos.at(-1)
        const segundos = t ? Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]) : 0
        logger.info(`🎤 Nota de voz: entrada ${entrada.length} bytes, duración ${segundos.toFixed(1)} s`)
        if (segundos < 0.7) return reject(new Error('el audio quedó vacío (sin sonido). Probá grabarlo de nuevo'))
        resolve()
      })
    })
    return await fs.promises.readFile(destino)
  } finally {
    fs.promises.unlink(origen).catch(() => {})
    fs.promises.unlink(destino).catch(() => {})
  }
}

function destinoDe(conv: { jid: string | null; telefonoReal: string | null; numero: string }) {
  // Si el jid es @lid, preferir telefonoReal (phone JID real) para evitar 463
  return (conv.jid?.endsWith('@lid') && conv.telefonoReal) ? conv.telefonoReal : (conv.jid || conv.numero)
}

// Lista de conversaciones (ordenadas por último mensaje)
router.get('/', async (_req, res) => {
  const convs = await prisma.conversacion.findMany({
    include: {
      persona: true,
      propiedadInteres: { select: { id: true, direccion: true } },
      mensajes: {
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { mensaje: true, tipo: true, createdAt: true },
      },
      _count: { select: { mensajes: { where: { leido: false, tipo: 'ENTRANTE' } } } },
    },
    orderBy: { ultimoMensaje: 'desc' },
  })
  res.json(convs)
})

// Detalle de conversación con todos los mensajes
router.get('/:id', async (req, res) => {
  const conv = await prisma.conversacion.findUnique({
    where: { id: req.params.id },
    include: {
      persona: true,
      propiedadInteres: true,
      mensajes: { orderBy: { createdAt: 'asc' } },
    },
  })
  if (!conv) return res.status(404).json({ error: 'Conversación no encontrada' })

  // Marcar mensajes como leídos
  await prisma.inboxItem.updateMany({
    where: { conversacionId: req.params.id, leido: false },
    data: { leido: true },
  })

  res.json(conv)
})

// Enviar mensaje manual desde el sistema
router.post('/:id/mensaje', async (req: AuthRequest, res) => {
  const { firmar = true } = req.body
  const conv = await prisma.conversacion.findUnique({ where: { id: req.params.id } })
  if (!conv) return res.status(404).json({ error: 'Conversación no encontrada' })

  const autor = await nombreOperador(req)
  const mensaje: string = firmar && autor ? `${req.body.mensaje}\n\n— ${autor}, Gutleber & Co.` : req.body.mensaje
  const destinatario = destinoDe(conv)
  try {
    await sendText(destinatario, mensaje)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return res.status(500).json({ error: `Error WA: ${msg}` })
  }

  const item = await prisma.inboxItem.create({
    data: {
      canal: 'WHATSAPP',
      mensaje,
      tipo: 'SALIENTE',
      numero: conv.numero,
      conversacionId: conv.id,
      personaId: conv.personaId,
      leido: true,
      autor,
    },
  })

  await prisma.conversacion.update({
    where: { id: conv.id },
    data: { ultimoMensaje: new Date(), agenteActivo: false },
  })

  res.status(201).json(item)
})

// Enviar una nota de voz grabada desde el panel
router.post('/:id/audio', subirAudio.single('audio'), async (req: AuthRequest, res) => {
  const conv = await prisma.conversacion.findUnique({ where: { id: req.params.id } })
  if (!conv) return res.status(404).json({ error: 'Conversación no encontrada' })
  if (!req.file?.buffer?.length) return res.status(400).json({ error: 'No llegó el audio' })

  let ogg: Buffer
  try {
    ogg = await aNotaDeVoz(req.file.buffer)
  } catch (err) {
    return res.status(500).json({ error: `No se pudo procesar el audio: ${err instanceof Error ? err.message : err}` })
  }
  const url = guardarPrivado(ogg, 'ogg')
  try {
    await sendVoiceNote(destinoDe(conv), ogg)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return res.status(500).json({ error: `Error WA: ${msg}` })
  }

  const autor = await nombreOperador(req)
  const item = await prisma.inboxItem.create({
    data: {
      canal: 'WHATSAPP', mensaje: '🎤 Audio', tipo: 'SALIENTE', numero: conv.numero,
      conversacionId: conv.id, personaId: conv.personaId, leido: true,
      mediaTipo: 'audio', mediaUrl: url, autor,
    },
  })
  await prisma.conversacion.update({ where: { id: conv.id }, data: { ultimoMensaje: new Date(), agenteActivo: false } })
  res.status(201).json(item)
})

// Toggle agente IA
router.patch('/:id/agente', async (req: AuthRequest, res) => {
  const { activo } = req.body
  const conv = await prisma.conversacion.update({
    where: { id: req.params.id },
    data: { agenteActivo: !!activo },
  })
  // Queda registrado quién tomó o devolvió la conversación (y desde cuándo atiende una persona)
  const autor = (await nombreOperador(req)) ?? 'El equipo'
  await prisma.inboxItem.create({
    data: {
      canal: 'WHATSAPP', tipo: 'SISTEMA', numero: conv.numero, conversacionId: conv.id, leido: true, autor,
      mensaje: activo ? `🤖 ${autor} le devolvió la conversación al agente` : `🙋 ${autor} tomó la conversación`,
    },
  })
  res.json(conv)
})

// Actualizar datos de la conversación (etapa, notas, vincular persona)
router.patch('/:id', async (req, res) => {
  const { etapa, notas, personaId, propiedadInteresId } = req.body
  const conv = await prisma.conversacion.update({
    where: { id: req.params.id },
    data: {
      ...(etapa ? { etapa } : {}),
      ...(notas !== undefined ? { notas } : {}),
      ...(personaId !== undefined ? { personaId } : {}),
      ...(propiedadInteresId !== undefined ? { propiedadInteresId } : {}),
    },
    include: { persona: true, propiedadInteres: true },
  })
  res.json(conv)
})

// Eliminar conversación (y todos sus mensajes por cascade) — solo ADMIN
router.delete('/:id', authMiddleware, requireAdmin, async (req: AuthRequest, res) => {
  try {
    // Primero borrar InboxItems (no hay cascade automático en Prisma sin onDelete)
    await prisma.inboxItem.deleteMany({ where: { conversacionId: req.params.id } })
    await prisma.conversacion.delete({ where: { id: req.params.id } })
    res.json({ ok: true })
  } catch {
    res.status(404).json({ error: 'Conversación no encontrada' })
  }
})

// Resumen: total no leídos
router.get('/resumen/noLeidos', async (_req, res) => {
  const count = await prisma.inboxItem.count({ where: { leido: false, tipo: 'ENTRANTE' } })
  res.json({ count })
})

export default router
