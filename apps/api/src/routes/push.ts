import { Router } from 'express'
import { prisma } from '../index'
import { AuthRequest } from '../middleware/auth'
import { clavePublicaPush, notificarEquipo, TIPOS_AVISO } from '../services/push'

const router = Router()

// Clave pública para que el teléfono se suscriba
router.get('/clave', async (_req, res) => {
  res.json({ clave: await clavePublicaPush() })
})

// Estado de ESTE teléfono (por endpoint)
router.post('/estado', async (req: AuthRequest, res) => {
  const { endpoint } = req.body ?? {}
  const sub = endpoint ? await prisma.pushSuscripcion.findUnique({ where: { endpoint } }) : null
  res.json({ suscripto: !!sub && sub.usuarioId === req.userId, prefs: sub?.prefs ?? null })
})

// Activar / actualizar preferencias de este teléfono
router.post('/suscribir', async (req: AuthRequest, res) => {
  const { subscription, prefs, equipo } = req.body ?? {}
  const endpoint = subscription?.endpoint
  const p256dh = subscription?.keys?.p256dh
  const auth = subscription?.keys?.auth
  if (!endpoint || !p256dh || !auth || !req.userId) return res.status(400).json({ error: 'Suscripción inválida' })
  const limpias = Object.fromEntries(TIPOS_AVISO.map((t) => [t, t === 'mensaje' ? prefs?.[t] === true : prefs?.[t] !== false]))
  await prisma.pushSuscripcion.upsert({
    where: { endpoint },
    create: { endpoint, p256dh, auth, usuarioId: req.userId, prefs: limpias, equipo: equipo ?? null },
    update: { p256dh, auth, usuarioId: req.userId, prefs: limpias, equipo: equipo ?? null },
  })
  res.json({ ok: true, prefs: limpias })
})

// Desactivar este teléfono
router.post('/desuscribir', async (req: AuthRequest, res) => {
  const { endpoint } = req.body ?? {}
  if (endpoint) await prisma.pushSuscripcion.deleteMany({ where: { endpoint, usuarioId: req.userId } })
  res.json({ ok: true })
})

// Notificación de prueba (a todos los teléfonos del equipo)
router.post('/probar', async (req: AuthRequest, res) => {
  const u = req.userId ? await prisma.usuario.findUnique({ where: { id: req.userId }, select: { nombre: true } }) : null
  await notificarEquipo({
    tipo: 'sistema',
    titulo: 'Gutleber & Co.',
    cuerpo: `Notificación de prueba enviada por ${u?.nombre ?? 'el panel'}. ¡Funciona! 🎉`,
    url: '/dashboard',
  })
  res.json({ ok: true })
})

export default router
