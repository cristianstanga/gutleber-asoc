/**
 * Transcribe las notas de voz que mandan los clientes para que el agente las entienda.
 * Claude no recibe audio: se pasa a texto con OpenAI (OPENAI_API_KEY en Dokploy).
 */
import { logger } from '../index'

export function transcripcionConfigurada(): boolean {
  return !!process.env.OPENAI_API_KEY
}

export async function transcribirAudio(audio: Buffer, mime: string): Promise<string | null> {
  if (!transcripcionConfigurada()) return null
  try {
    const ext = mime.includes('mpeg') ? 'mp3' : mime.includes('mp4') || mime.includes('aac') ? 'm4a' : 'ogg'
    const form = new FormData()
    form.append('file', new Blob([audio], { type: mime.split(';')[0] }), `audio.${ext}`)
    form.append('model', 'gpt-4o-mini-transcribe')
    form.append('language', 'es')
    form.append('prompt', 'Conversación por WhatsApp con una inmobiliaria de Posadas, Misiones (Argentina): alquileres, ventas, visitas, barrios.')
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: form,
    })
    const data = (await r.json()) as { text?: string; error?: { message?: string } }
    if (!r.ok) throw new Error(data.error?.message ?? `HTTP ${r.status}`)
    const texto = data.text?.trim()
    return texto || null
  } catch (err) {
    logger.error({ err }, '❌ No se pudo transcribir el audio')
    return null
  }
}
