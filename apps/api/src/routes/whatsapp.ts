import { Router } from 'express'
import { getStatus, sendText } from '../services/whatsapp-meta'
import { logger } from '../index'

const router = Router()

// Estado de la conexión oficial (para la pantalla WhatsApp del panel)
router.get('/status', (_req, res) => {
  const prueba = process.env.WA_MODO_PRUEBA?.replace(/\D/g, '')
  res.json({
    ...getStatus(),
    // Modo prueba: todo mensaje a personas cargadas va a este número (se muestran solo los últimos 4)
    modoPrueba: prueba ? `…${prueba.slice(-4)}` : null,
  })
})

// Plantillas con su estado de aprobación. Se leen de la cuenta desde la que ENVÍA el número
// (1942301297139341 — ver CLAUDE.md), no de la otra cuenta de mensajería del negocio.
const CUENTA_PLANTILLAS = process.env.WHATSAPP_TEMPLATES_WABA_ID || '1942301297139341'
router.get('/templates', async (_req, res) => {
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  if (!token) return res.status(500).json({ error: 'Falta WHATSAPP_ACCESS_TOKEN' })
  try {
    const r = await fetch(`https://graph.facebook.com/v25.0/${CUENTA_PLANTILLAS}/message_templates?fields=name,language,status,category,components&limit=100`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const data = await r.json() as { data?: { name: string; language: string; status: string; category: string; components?: { type: string; text?: string }[] }[]; error?: { message: string } }
    if (data.error) return res.status(502).json({ error: data.error.message })
    res.json((data.data ?? [])
      .filter((t) => t.name !== 'hello_world')
      .map((t) => ({ nombre: t.name, idioma: t.language, estado: t.status, categoria: t.category, texto: t.components?.find((c) => c.type === 'BODY')?.text ?? '' }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre)))
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// Test de conectividad Meta — manda un texto corto al número dado.
// Ojo: Meta solo ENTREGA texto libre si ese número le escribió al número oficial en las
// últimas 24hs (si no, falla async vía webhook). hello_world ya no sirve: Meta lo bloquea
// en números de producción (error 131058).
router.get('/meta-test/:phone', async (req, res) => {
  try {
    await sendText(req.params.phone, 'Prueba de conexión — Gutleber & Co.')
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

export default router
