import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { CloudUpload, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react'
import { api } from '../lib/api'

interface Estado {
  conectado: boolean
  cuenta: string | null
  enCurso: boolean
  ultimo: { fecha: string; base: string; archivosNuevos: number; archivosTotal: number } | null
  error: { fecha: string; mensaje: string } | null
}

const fechaHora = (iso: string) =>
  new Date(iso).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })

/** Copia de respaldo en Google Drive (base de datos + fotos y PDF). Solo admin. */
export default function RespaldoDrive() {
  const qc = useQueryClient()
  const [aviso, setAviso] = useState('')

  // Resultado de la vuelta desde Google (?drive=ok|error|cancelado)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    const r = p.get('drive')
    if (!r) return
    setAviso(r === 'ok' ? 'Google Drive conectado. Tocá "Respaldar ahora" para hacer la primera copia.'
      : r === 'cancelado' ? 'Se canceló la conexión con Google Drive.'
      : 'No se pudo conectar Google Drive. Probá de nuevo.')
    p.delete('drive')
    window.history.replaceState(null, '', window.location.pathname + (p.toString() ? `?${p}` : ''))
  }, [])

  const { data: e } = useQuery<Estado>({
    queryKey: ['respaldo-estado'],
    queryFn: async () => (await api.get('/respaldo/estado')).data,
    refetchInterval: (q) => (q.state.data?.enCurso ? 5000 : false),
  })

  // Al terminar un respaldo pedido a mano, se saca el cartel "Respaldo en curso"
  const [esperando, setEsperando] = useState(false)
  useEffect(() => {
    if (esperando && e && !e.enCurso) { setEsperando(false); setAviso('') }
  }, [esperando, e])

  const conectar = useMutation({
    mutationFn: async () => (await api.post('/respaldo/google/url')).data as { url: string },
    onSuccess: ({ url }) => { window.location.href = url },
    onError: () => setAviso('No se pudo iniciar la conexión con Google.'),
  })
  const ahora = useMutation({
    mutationFn: async () => api.post('/respaldo/ahora'),
    onSuccess: () => { setAviso('Respaldo en curso. La primera vez puede tardar varios minutos.'); setEsperando(true); qc.invalidateQueries({ queryKey: ['respaldo-estado'] }) },
  })
  const desconectar = useMutation({
    mutationFn: async () => api.post('/respaldo/google/desconectar'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['respaldo-estado'] }),
  })

  return (
    <div className="card p-4 mb-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="font-display text-lg text-carbon flex items-center gap-2">
            <CloudUpload size={18} className="text-piedra" /> Respaldo en Google Drive
          </h2>
          <p className="text-piedra text-xs mt-1 max-w-xl">
            Todas las noches se copia la base de datos (se guardan 30 días) y las fotos y PDF nuevos a la carpeta
            “Respaldos Gutleber &amp; Co.” del Drive conectado. Así, si el servidor falla, no se pierde nada.
          </p>
        </div>
        {e?.conectado ? (
          <div className="flex gap-2">
            <button className="btn-primary flex items-center gap-2" disabled={e.enCurso || ahora.isPending} onClick={() => ahora.mutate()}>
              {e.enCurso ? <><Loader2 size={14} className="animate-spin" /> Respaldando…</> : 'Respaldar ahora'}
            </button>
            <button className="btn-secondary" onClick={() => { if (confirm('¿Desconectar Google Drive? Se dejan de hacer las copias fuera del servidor.')) desconectar.mutate() }}>
              Desconectar
            </button>
          </div>
        ) : (
          <button className="btn-primary" disabled={conectar.isPending} onClick={() => conectar.mutate()}>
            Conectar Google Drive
          </button>
        )}
      </div>

      {aviso && <p className="mt-3 text-sm text-carbon bg-crema border border-arena/40 rounded px-3 py-2">{aviso}</p>}

      {e?.conectado && (
        <div className="mt-3 text-sm space-y-1">
          <p className="text-carbon">Cuenta: <span className="font-medium">{e.cuenta}</span></p>
          {e.ultimo ? (
            <p className="flex items-center gap-1.5 text-green-700">
              <CheckCircle2 size={14} /> Último respaldo: {fechaHora(e.ultimo.fecha)} · base {e.ultimo.base ? 'copiada' : '—'} ·
              {' '}{e.ultimo.archivosTotal} archivos ({e.ultimo.archivosNuevos} nuevos)
            </p>
          ) : !e.enCurso && <p className="text-piedra">Todavía no se hizo ningún respaldo en Drive.</p>}
          {e.error && (
            <p className="flex items-start gap-1.5 text-red-700">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" /> Falló el {fechaHora(e.error.fecha)}: {e.error.mensaje}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
