import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Download, Loader2, Copy, Check, ImageIcon } from 'lucide-react'
import { api } from '../lib/api'

/**
 * Placas de una propiedad con la plantilla de marca vigente (la misma que se publica en Instagram):
 * carrusel 4:5 para el feed + historia 9:16. Se generan en el servidor; acá se ven y se descargan.
 */

type PropiedadLista = { id: string; direccion: string; imagenes: { url: string }[] }
type Placas = { imagenes: string[]; historia: string | null; caption: string }

async function descargar(url: string, nombre: string) {
  try {
    const blob = await fetch(url).then(r => r.blob())
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = nombre
    a.click()
    URL.revokeObjectURL(a.href)
  } catch {
    window.open(url, '_blank')
  }
}

export default function TarjetaBuilder() {
  const [searchParams, setSearchParams] = useSearchParams()
  const propId = searchParams.get('propId') ?? ''
  const [mostrarPrecio, setMostrarPrecio] = useState(true)
  const [placas, setPlacas] = useState<Placas | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')
  const [copiado, setCopiado] = useState(false)

  const { data: propiedades = [] } = useQuery<PropiedadLista[]>({
    queryKey: ['propiedades'],
    queryFn: () => api.get('/propiedades').then(r => r.data),
  })
  const prop = propiedades.find(p => p.id === propId)
  const slug = (prop?.direccion ?? 'propiedad').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  useEffect(() => {
    if (!propId) { setPlacas(null); return }
    let vigente = true
    setCargando(true); setError('')
    api.post(`/propiedades/${propId}/instagram/preview`, { mostrarPrecio })
      .then(({ data }) => { if (vigente) setPlacas({ imagenes: data.imagenes, historia: data.historia ?? null, caption: data.caption }) })
      .catch((e) => { if (vigente) { setPlacas(null); setError(e?.response?.data?.error ?? 'Error generando las placas') } })
      .finally(() => { if (vigente) setCargando(false) })
    return () => { vigente = false }
  }, [propId, mostrarPrecio])

  async function descargarTodas() {
    if (!placas) return
    for (const [i, url] of placas.imagenes.entries()) {
      await descargar(url, `gutleber-${slug}-${i + 1}.jpg`)
      await new Promise(r => setTimeout(r, 300))
    }
    if (placas.historia) await descargar(placas.historia, `gutleber-${slug}-historia.jpg`)
  }

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <h1 className="font-display text-2xl text-carbon">Placas</h1>
      <p className="text-sm text-piedra mt-1">
        Placas con el diseño de marca: carrusel para el feed (4:5) y la historia (9:16). Son las mismas que se publican en Instagram.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <select
          value={propId}
          onChange={e => setSearchParams(e.target.value ? { propId: e.target.value } : {})}
          className="border border-arena rounded-lg px-3 py-2 text-sm bg-white min-w-[260px]"
        >
          <option value="">Elegí una propiedad…</option>
          {propiedades.map(p => (
            <option key={p.id} value={p.id} disabled={p.imagenes.length === 0}>
              {p.direccion}{p.imagenes.length === 0 ? ' (sin fotos)' : ''}
            </option>
          ))}
        </select>

        <label className="flex items-center gap-2 text-sm text-carbon cursor-pointer select-none">
          <input type="checkbox" checked={mostrarPrecio} onChange={e => setMostrarPrecio(e.target.checked)} />
          Mostrar el precio en la placa
        </label>

        {placas && !cargando && (
          <button onClick={descargarTodas}
            className="ml-auto flex items-center gap-2 bg-carbon text-white text-sm font-semibold px-4 py-2 rounded-lg hover:opacity-90">
            <Download size={15} /> Descargar todas
          </button>
        )}
      </div>

      {!propId && (
        <div className="mt-16 flex flex-col items-center text-piedra">
          <ImageIcon size={36} />
          <p className="mt-2 text-sm">Elegí una propiedad para armar sus placas.</p>
        </div>
      )}

      {cargando && (
        <div className="mt-16 flex items-center justify-center gap-2 text-piedra text-sm">
          <Loader2 size={18} className="animate-spin" /> Generando placas…
        </div>
      )}

      {error && !cargando && <p className="mt-6 text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg">{error}</p>}

      {placas && !cargando && (
        <>
          <h2 className="mt-8 mb-3 text-sm font-semibold text-carbon">Feed ({placas.imagenes.length})</h2>
          <div className="flex gap-4 overflow-x-auto pb-2">
            {placas.imagenes.map((url, i) => (
              <div key={url} className="shrink-0">
                <img src={url} alt={`Placa ${i + 1}`} className="h-80 w-auto rounded-lg border border-arena" />
                <button onClick={() => descargar(url, `gutleber-${slug}-${i + 1}.jpg`)}
                  className="mt-2 text-xs text-carbon flex items-center gap-1 hover:underline">
                  <Download size={12} /> Descargar {i === 0 ? 'portada' : `foto ${i + 1}`}
                </button>
              </div>
            ))}
          </div>

          {placas.historia && (
            <>
              <h2 className="mt-6 mb-3 text-sm font-semibold text-carbon">Historia</h2>
              <img src={placas.historia} alt="Historia" className="h-96 w-auto rounded-lg border border-arena" />
              <button onClick={() => descargar(placas.historia!, `gutleber-${slug}-historia.jpg`)}
                className="mt-2 text-xs text-carbon flex items-center gap-1 hover:underline">
                <Download size={12} /> Descargar historia
              </button>
            </>
          )}

          <h2 className="mt-6 mb-2 text-sm font-semibold text-carbon">Texto sugerido</h2>
          <div className="relative">
            <pre className="whitespace-pre-wrap text-sm text-carbon bg-crema/50 border border-arena rounded-lg p-4 font-sans">{placas.caption}</pre>
            <button
              onClick={() => { navigator.clipboard.writeText(placas.caption); setCopiado(true); setTimeout(() => setCopiado(false), 2000) }}
              className="absolute top-2 right-2 text-xs flex items-center gap-1 bg-white border border-arena rounded-md px-2 py-1">
              {copiado ? <><Check size={12} /> Copiado</> : <><Copy size={12} /> Copiar</>}
            </button>
          </div>
          <p className="mt-4 text-xs text-piedra">Para publicar directo en Instagram usá “Publicar en Instagram” en Propiedades.</p>
        </>
      )}
    </div>
  )
}
