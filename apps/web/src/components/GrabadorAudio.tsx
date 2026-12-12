import { useEffect, useRef, useState } from 'react'
import { Mic, Square, Send, Trash2, Loader2 } from 'lucide-react'
import { api } from '../lib/api'

/**
 * Graba una nota de voz con el micrófono (compu o celular) y la manda por WhatsApp.
 * El servidor la convierte al formato de nota de voz de WhatsApp.
 */
export default function GrabadorAudio({ convId, onEnviado, onError }: {
  convId: string
  onEnviado: () => void
  onError: (msg: string) => void
}) {
  const [estado, setEstado] = useState<'libre' | 'grabando' | 'listo' | 'enviando'>('libre')
  const [segundos, setSegundos] = useState(0)
  const [audio, setAudio] = useState<{ blob: Blob; url: string } | null>(null)
  const rec = useRef<MediaRecorder | null>(null)
  const partes = useRef<Blob[]>([])
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); rec.current?.stream.getTracks().forEach((t) => t.stop()) }, [])

  async function empezar() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // iPhone (Safari) graba bien en mp4; la compu en webm/opus
      const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
      const preferidos = esIOS ? ['audio/mp4', 'audio/webm;codecs=opus'] : ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']
      const tipo = preferidos.find((t) => MediaRecorder.isTypeSupported(t))
      const r = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined)
      partes.current = []
      r.ondataavailable = (e) => { if (e.data.size) partes.current.push(e.data) }
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(partes.current, { type: r.mimeType || 'audio/webm' })
        setAudio({ blob, url: URL.createObjectURL(blob) })
        setEstado('listo')
      }
      rec.current = r
      r.start(250) // en partes: Safari del iPhone a veces entrega vacío si se pide todo al final
      setSegundos(0)
      setEstado('grabando')
      timer.current = setInterval(() => setSegundos((s) => s + 1), 1000)
    } catch {
      onError('No se pudo usar el micrófono. Revisá que el navegador tenga permiso.')
    }
  }

  function parar() {
    if (timer.current) clearInterval(timer.current)
    rec.current?.stop()
  }

  function descartar() {
    if (audio) URL.revokeObjectURL(audio.url)
    setAudio(null)
    setEstado('libre')
  }

  async function enviar() {
    if (!audio) return
    setEstado('enviando')
    try {
      const fd = new FormData()
      const ext = audio.blob.type.includes('mp4') ? 'm4a' : audio.blob.type.includes('ogg') ? 'ogg' : 'webm'
      fd.append('audio', audio.blob, `nota.${ext}`)
      await api.post(`/conversaciones/${convId}/audio`, fd)
      descartar()
      onEnviado()
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error
      onError(msg || 'No se pudo enviar el audio')
      setEstado('listo')
    }
  }

  const mmss = `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')}`

  if (estado === 'libre') {
    return (
      <button onClick={empezar} title="Grabar audio" className="p-2.5 rounded-full border border-arena text-piedra hover:text-carbon hover:border-carbon transition-colors">
        <Mic size={16} />
      </button>
    )
  }
  if (estado === 'grabando') {
    return (
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs text-red-600 font-medium">
          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> {mmss}
        </span>
        <button onClick={parar} title="Terminar" className="p-2.5 rounded-full bg-red-500 text-white hover:bg-red-600">
          <Square size={14} />
        </button>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-2">
      {audio && <audio src={audio.url} controls className="h-9 max-w-[200px]" />}
      <button onClick={descartar} disabled={estado === 'enviando'} title="Descartar" className="p-2 text-piedra hover:text-red-600">
        <Trash2 size={15} />
      </button>
      <button onClick={enviar} disabled={estado === 'enviando'} title="Enviar audio" className="btn-primary p-2.5 rounded-full">
        {estado === 'enviando' ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
      </button>
    </div>
  )
}
