import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import path from 'path'
import { PrismaClient } from '@prisma/client'
import pino from 'pino'

import authRouter from './routes/auth'
import dashboardRouter from './routes/dashboard'
import propiedadesRouter from './routes/propiedades'
import tarjetaPublicaRouter from './routes/tarjeta-publica'
import sitioPublicoRouter from './routes/sitio-publico'
import blogRouter from './routes/blog'
import personasRouter from './routes/personas'
import vinculosRouter from './routes/vinculos'
import pagosRouter from './routes/pagos'
import inboxRouter from './routes/inbox'
import whatsappRouter from './routes/whatsapp'
import indicesRouter from './routes/indices'
import conversacionesRouter from './routes/conversaciones'
import pushRouter from './routes/push'
import gastosRouter from './routes/gastos'
import iaRouter from './routes/ia'
import { programarSyncCatalogo } from './services/catalogo-meta'
import catalogoRouter from './routes/catalogo'
import usuariosRouter from './routes/usuarios'
import configRouter from './routes/config'
import visitasRouter from './routes/visitas'
import statsRouter from './routes/stats'
import seedDemoRouter from './routes/seed-demo'
import respaldoRouter from './routes/respaldo'
import { refrescarFeriados } from './services/feriados'
import seedRealRouter from './routes/seed-real'
import webhookWhatsappRouter from './routes/webhook-whatsapp'
import { initCron } from './services/cron'
import { soloEquipo } from './middleware/roles'
import { authMiddleware, requireAdmin, requireAdminOrOperador } from './middleware/auth'
import { protegerAdjuntos, registrarAnteriores, firmarRespuesta } from './services/adjuntos'

export const prisma = new PrismaClient()
export const logger = pino({ transport: { target: 'pino-pretty' } })

const app = express()
const PORT = process.env.PORT || 3001

// CORS_ORIGIN acepta uno o varios orígenes separados por coma (panel interno + sitio público)
const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:5174')
  .split(',')
  .map((o) => o.trim())
app.use(cors({ origin: corsOrigins, credentials: true }))
// Se guarda el cuerpo original: el webhook de WhatsApp verifica con él la firma de Meta
app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = buf } }))
app.set('json replacer', firmarRespuesta)
// Fotos y videos de propiedades: públicos. Adjuntos de clientes, audios y PDF: solo con enlace firmado.
// cacheControl: false → el encabezado lo pone protegerAdjuntos
app.use('/uploads', protegerAdjuntos, express.static(path.join(process.cwd(), 'uploads'), { cacheControl: false }))

// Health check (sin auth)
app.get('/health', (_req, res) => res.json({ ok: true, ts: new Date().toISOString() }))

// Auth (sin middleware)
app.use('/api/auth', authRouter)

// Tarjeta pública (sin auth — para preview y compartir) + API del sitio público
app.use('/api/public', tarjetaPublicaRouter)
app.use('/api/public', sitioPublicoRouter)

// Webhook Meta WhatsApp (sin auth — Meta hace su propia verificación)
app.use('/api/webhooks/whatsapp', webhookWhatsappRouter)

// Rutas protegidas
app.use('/api/dashboard', authMiddleware, soloEquipo, dashboardRouter)
// Catálogo de WhatsApp: tras cualquier cambio en propiedades o contratos se re-sincroniza (agrupado, 30 s)
app.use(['/api/propiedades', '/api/vinculos'], (req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 300) programarSyncCatalogo() })
  next()
})
app.use('/api/propiedades', authMiddleware, soloEquipo, propiedadesRouter)
app.use('/api/personas', authMiddleware, soloEquipo, personasRouter)
app.use('/api/vinculos', authMiddleware, soloEquipo, vinculosRouter)
app.use('/api/pagos', authMiddleware, soloEquipo, pagosRouter)
app.use('/api/inbox', authMiddleware, soloEquipo, inboxRouter)
app.use('/api/whatsapp', authMiddleware, soloEquipo, whatsappRouter)
app.use('/api/indices', authMiddleware, soloEquipo, indicesRouter)
app.use('/api/conversaciones', authMiddleware, soloEquipo, conversacionesRouter)
app.use('/api/push', authMiddleware, requireAdminOrOperador, pushRouter)
app.use('/api/gastos', authMiddleware, soloEquipo, gastosRouter)
app.use('/api/ia', authMiddleware, soloEquipo, iaRouter)
app.use('/api/catalogo', authMiddleware, soloEquipo, catalogoRouter)
app.use('/api/usuarios', authMiddleware, requireAdminOrOperador, usuariosRouter)
app.use('/api/config', authMiddleware, requireAdminOrOperador, configRouter)
app.use('/api/blog', authMiddleware, requireAdminOrOperador, blogRouter)
app.use('/api/visitas', authMiddleware, requireAdminOrOperador, visitasRouter)
app.use('/api/stats', authMiddleware, requireAdminOrOperador, statsRouter)
app.use('/api/respaldo', respaldoRouter) // auth adentro: el callback de Google no trae sesión
// Los datos demo cargan propiedades falsas (saldrían en el catálogo y el agente): en producción solo se pueden borrar
app.post('/api/seed-demo', (_req, res, next) => {
  if (process.env.NODE_ENV === 'production') return res.status(403).json({ error: 'Los datos demo están bloqueados en el sistema real' })
  next()
})
app.use('/api/seed-demo', authMiddleware, requireAdmin, seedDemoRouter)
// seed-real BORRA toda la data operativa: solo admin y bloqueado en producción salvo ALLOW_SEED_REAL=true
app.use('/api/seed-real', authMiddleware, requireAdmin, (_req, res, next) => {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SEED_REAL !== 'true') {
    return res.status(403).json({ ok: false, error: 'Deshabilitado en producción: borra todos los datos reales' })
  }
  next()
}, seedRealRouter)

async function fixImageUrls() {
  // Reemplaza URLs viejas (https://automatizapp.pro/uploads/) por la URL correcta (https://app.automatizapp.pro/uploads/)
  const OLD = 'https://automatizapp.pro/uploads/'
  const NEW = 'https://app.automatizapp.pro/uploads/'
  const [imgFixed, vidFixed] = await Promise.all([
    prisma.$executeRaw`UPDATE "PropiedadImagen" SET url = REPLACE(url, ${OLD}, ${NEW}) WHERE url LIKE ${OLD + '%'}`,
    prisma.$executeRaw`UPDATE "PropiedadVideo"  SET url = REPLACE(url, ${OLD}, ${NEW}) WHERE url LIKE ${OLD + '%'}`,
  ])
  if (imgFixed > 0 || vidFixed > 0)
    logger.info(`🔧 URLs de archivos corregidas: ${imgFixed} imágenes, ${vidFixed} videos`)
}

// Adjuntos guardados antes de tener el prefijo "priv-": se reconocen por los mensajes que los usan
async function cargarAdjuntosAnteriores() {
  try {
    const items = await prisma.inboxItem.findMany({
      where: { mediaUrl: { not: null }, NOT: { mediaUrl: { contains: '/uploads/priv-' } } },
      select: { mediaUrl: true },
    })
    registrarAnteriores(items.map((i) => i.mediaUrl))
  } catch (err) {
    logger.warn({ err: String(err) }, '⚠️ No se pudieron cargar los adjuntos anteriores — se reintenta en 30 s')
    setTimeout(cargarAdjuntosAnteriores, 30_000).unref()
  }
}

app.listen(PORT, () => {
  cargarAdjuntosAnteriores()
  logger.info(`🏢 Gutleber API corriendo en http://localhost:${PORT}`)
  fixImageUrls().catch((err) => logger.warn({ err }, 'fixImageUrls falló'))
  initCron()
  refrescarFeriados().catch(() => {}) // feriados oficiales para la regla de mora
})

// ── Prevenir crashes por errores no capturados (Baileys, etc.) ────────────────
process.on('unhandledRejection', (reason) => {
  logger.warn({ reason }, '⚠️  unhandledRejection — ignorado para mantener el servidor activo')
})
process.on('uncaughtException', (err) => {
  logger.warn({ err }, '⚠️  uncaughtException — ignorado para mantener el servidor activo')
})

process.on('SIGTERM', async () => {
  await prisma.$disconnect()
  process.exit(0)
})
