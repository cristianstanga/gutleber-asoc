import { useState } from 'react'
import { ShoppingBag, X, Loader2 } from 'lucide-react'
import { api } from '../lib/api'

interface Estado { id: string; nombre: string; revision: string; errores: string[] }
interface Resultado { publicadas: string[]; sinPrecio: string[]; borradas: number; modoPrueba: boolean; estado: Estado[] }

const REVISION: Record<string, { texto: string; clase: string }> = {
  approved: { texto: 'Aprobada', clase: 'bg-green-100 text-green-700' },
  rejected: { texto: 'Rechazada', clase: 'bg-red-100 text-red-700' },
  pending: { texto: 'En revisión', clase: 'bg-amber-100 text-amber-700' },
  outdated: { texto: 'En revisión', clase: 'bg-amber-100 text-amber-700' },
}

/** Botón + ventana: sincroniza el catálogo del WhatsApp oficial con lo disponible y muestra la revisión de Meta */
export default function CatalogoWhatsApp() {
  const [abierto, setAbierto] = useState(false)
  const [cargando, setCargando] = useState(false)
  const [res, setRes] = useState<Resultado | null>(null)
  const [error, setError] = useState('')

  async function sincronizar() {
    setAbierto(true); setCargando(true); setError(''); setRes(null)
    try {
      const { data } = await api.post('/catalogo/meta/sincronizar')
      setRes(data)
    } catch (e: unknown) {
      setError((e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'No se pudo sincronizar')
    } finally { setCargando(false) }
  }

  return (
    <>
      <button onClick={sincronizar} className="btn-secondary flex items-center gap-1.5" title="Actualizar el catálogo del WhatsApp oficial">
        <ShoppingBag size={14} />
        <span className="hidden sm:inline">Catálogo</span> WhatsApp
      </button>

      {abierto && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl p-6 w-full max-w-md shadow-xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-carbon">Catálogo de WhatsApp</h3>
              <button onClick={() => setAbierto(false)} className="text-piedra hover:text-carbon"><X size={18} /></button>
            </div>
            <p className="text-xs text-piedra mb-4">
              Se publican solas las propiedades disponibles y publicadas en el sitio. Las alquiladas, vendidas o despublicadas se sacan.
              Meta revisa cada una antes de mostrarla.
            </p>

            {cargando && <p className="text-sm text-piedra flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Sincronizando…</p>}
            {error && <p className="text-sm text-red-600">{error}</p>}

            {res && (
              <div className="space-y-3 text-sm">
                {res.modoPrueba && <p className="text-xs bg-amber-50 text-amber-800 rounded p-2">Modo prueba: se sincroniza una sola propiedad.</p>}
                <p>{res.publicadas.length} publicada{res.publicadas.length !== 1 ? 's' : ''}{res.borradas > 0 ? ` · ${res.borradas} sacada${res.borradas !== 1 ? 's' : ''}` : ''}</p>
                {res.sinPrecio.length > 0 && (
                  <p className="text-xs text-amber-700">Sin precio (no se publican): {res.sinPrecio.join(', ')}</p>
                )}
                {res.estado.length > 0 && (
                  <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
                    {res.estado.map((e) => {
                      const r = REVISION[e.revision] ?? { texto: e.revision, clase: 'bg-gray-100 text-gray-600' }
                      return (
                        <li key={e.id} className="px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate">{e.nombre}</span>
                            <span className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 ${r.clase}`}>{r.texto}</span>
                          </div>
                          {e.errores.length > 0 && <p className="text-[11px] text-red-600 mt-1">{e.errores.join(' · ')}</p>}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
