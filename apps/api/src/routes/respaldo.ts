import { Router } from 'express'
import { logger } from '../index'
import { authMiddleware, requireAdmin, AuthRequest } from '../middleware/auth'
import { urlConexion, completarConexion, desconectar, estadoRespaldo } from '../services/respaldo-drive'
import { hacerBackup } from '../services/cron'

const router = Router()
const APP_URL = process.env.APP_URL || 'https://app.gutleberyco.com'

// Google vuelve acá después de dar permiso (sin sesión: se valida con el state firmado)
router.get('/google/callback', async (req, res) => {
  const { code, state, error } = req.query as Record<string, string | undefined>
  if (error || !code || !state) return res.redirect(`${APP_URL}/usuarios?drive=cancelado`)
  try {
    await completarConexion(code, state)
    res.redirect(`${APP_URL}/usuarios?drive=ok`)
  } catch (err) {
    logger.error({ err: String(err) }, '❌ No se pudo conectar Google Drive')
    res.redirect(`${APP_URL}/usuarios?drive=error`)
  }
})

router.use(authMiddleware, requireAdmin)

router.post('/google/url', (req: AuthRequest, res) => {
  try { res.json({ url: urlConexion(req.userId!) }) } catch (err) { res.status(500).json({ error: (err as Error).message }) }
})

router.post('/google/desconectar', async (_req, res) => { await desconectar(); res.json({ ok: true }) })

// Respaldo completo ahora (base + archivos), en segundo plano: la primera vez sube todas las fotos
// y puede tardar varios minutos. El panel consulta /estado hasta que cambia la fecha del último.
let enCurso = false
router.post('/ahora', (_req, res) => {
  if (enCurso) return res.status(409).json({ error: 'Ya hay un respaldo en curso' })
  enCurso = true
  res.status(202).json({ ok: true })
  hacerBackup()
    .catch((err) => logger.error({ err }, '❌ Respaldo manual falló'))
    .finally(() => { enCurso = false })
})

router.get('/estado', async (_req, res) => res.json({ ...(await estadoRespaldo()), enCurso }))

export default router
