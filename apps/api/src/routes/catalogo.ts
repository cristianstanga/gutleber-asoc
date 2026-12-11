import { Router } from 'express'
import {
  propiedadesDisponibles, enviarPropiedadWA,
  enviarFotosPropiedad, enviarVideosPropiedad,
} from '../services/catalogo-wa'
import { sincronizarCatalogoMeta, estadoCatalogoMeta } from '../services/catalogo-meta'

const router = Router()

// POST /api/catalogo/meta/sincronizar → deja el catálogo de WhatsApp igual a lo disponible y devuelve el estado
router.post('/meta/sincronizar', async (_req, res) => {
  try {
    const resultado = await sincronizarCatalogoMeta()
    const estado = await estadoCatalogoMeta().catch(() => [])
    res.json({ ...resultado, estado })
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error sincronizando el catálogo' })
  }
})

// GET /api/catalogo/meta/estado → revisión de Meta de cada producto
router.get('/meta/estado', async (_req, res) => {
  try { res.json(await estadoCatalogoMeta()) }
  catch (err: unknown) { res.status(500).json({ error: err instanceof Error ? err.message : 'Error' }) }
})

// GET /api/catalogo/disponibles
router.get('/disponibles', async (_req, res) => {
  const props = await propiedadesDisponibles()
  res.json(props)
})

// POST /api/catalogo/wa/propiedad/:id  body: { destino }
router.post('/wa/propiedad/:id', async (req, res) => {
  const { destino } = req.body
  if (!destino) return res.status(400).json({ error: 'Falta el número destino' })
  try {
    await enviarPropiedadWA(req.params.id, destino)
    res.json({ ok: true })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error'
    res.status(500).json({ error: msg })
  }
})

// POST /api/catalogo/wa/propiedad/:id/fotos  body: { destino }
router.post('/wa/propiedad/:id/fotos', async (req, res) => {
  const { destino } = req.body
  if (!destino) return res.status(400).json({ error: 'Falta el número destino' })
  try {
    const enviadas = await enviarFotosPropiedad(req.params.id, destino)
    res.json({ ok: true, enviadas })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error'
    res.status(500).json({ error: msg })
  }
})

// POST /api/catalogo/wa/propiedad/:id/videos  body: { destino }
router.post('/wa/propiedad/:id/videos', async (req, res) => {
  const { destino } = req.body
  if (!destino) return res.status(400).json({ error: 'Falta el número destino' })
  try {
    const enviados = await enviarVideosPropiedad(req.params.id, destino)
    res.json({ ok: true, enviados })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Error'
    res.status(500).json({ error: msg })
  }
})

export default router
