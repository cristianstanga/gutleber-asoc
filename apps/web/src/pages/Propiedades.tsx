import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Building2, MapPin, Ruler, Tag, Pencil, Trash2, Instagram, Images, ChevronLeft, Sparkles, MessageCircle, RefreshCw, Share2, Search, X, ExternalLink } from 'lucide-react'
import { api, formatARS } from '../lib/api'
import FormPropiedad from '../components/FormPropiedad'
import ImageUpload from '../components/ImageUpload'

interface Imagen { id: string; url: string; orden: number }
interface VideoItem { id: string; url: string; orden: number; titulo?: string }
interface Tour360Item { id: string; url: string; orden: number; etiqueta?: string | null }

interface Propiedad {
  id: string
  direccion: string
  tipo: string
  superficie?: number
  dormitorios?: number
  banos?: number
  cochera?: boolean
  antiguedad?: number
  piso?: string
  enAlquiler: boolean
  enVenta: boolean
  administrada: boolean
  alquilerBase?: number
  indiceActual?: string
  periodicidadAjuste?: number
  valorVenta?: number
  descripcion?: string
  notas?: string
  instagramPostId?: string
  lat?: number
  lng?: number
  barrio?: string
  destacada?: boolean
  amenities?: string[]
  publicadaWeb?: boolean
  imagenes: Imagen[]
  videos: VideoItem[]
  tours360?: Tour360Item[]
  vinculos?: Array<{ id: string; persona: { nombre: string; apellido: string }; alquilerActual?: number; tipo: string }>
}

const tipoLabel: Record<string, string> = {
  CASA: 'Casa', DEPARTAMENTO: 'Departamento', MONOAMBIENTE: 'Monoambiente', LOCAL: 'Local', TERRENO: 'Terreno', OFICINA: 'Oficina',
}

export default function Propiedades() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [modalForm, setModalForm] = useState(false)
  const [editando, setEditando] = useState<Propiedad | null>(null)
  const [detalle, setDetalle] = useState<Propiedad | null>(null)
  const [toast, setToast] = useState('')
  const [publicando, setPublicando] = useState<string | null>(null)
  const [previewIG, setPreviewIG] = useState<{ prop: Propiedad; imagenes: string[]; historia: string | null; conHistoria: boolean; caption: string; mostrarPrecio: boolean } | null>(null)
  const [regenerandoIG, setRegenerandoIG] = useState(false)
  const [confirmandoIG, setConfirmandoIG] = useState(false)
  const [sincronizandoCatalogo, setSincronizandoCatalogo] = useState(false)
  const [modalCatalogo, setModalCatalogo] = useState(false)
  const [numeroCatalogo, setNumeroCatalogo] = useState('')
  const [enviandoWA, setEnviandoWA] = useState<string | null>(null)
  const [modalCompartir, setModalCompartir] = useState<Propiedad | null>(null)
  const [busqConv, setBusqConv] = useState('')

  const { data: propiedades = [], isLoading } = useQuery<Propiedad[]>({
    queryKey: ['propiedades'],
    queryFn: () => api.get('/propiedades').then((r) => r.data),
  })

  const eliminar = useMutation({
    mutationFn: (id: string) => api.delete(`/propiedades/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['propiedades'] }); mostrarToast('Propiedad eliminada') },
  })

  const toggleDestacada = useMutation({
    mutationFn: ({ id, destacada }: { id: string; destacada: boolean }) =>
      api.put(`/propiedades/${id}`, { destacada }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['propiedades'] }),
  })

  const togglePublicadaWeb = useMutation({
    mutationFn: ({ id, publicadaWeb }: { id: string; publicadaWeb: boolean }) =>
      api.put(`/propiedades/${id}`, { publicadaWeb }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['propiedades'] })
      mostrarToast(vars.publicadaWeb ? '🌐 Publicada en el sitio web' : '🚫 Bajada del sitio web')
    },
  })

  const guardarAmenities = useMutation({
    mutationFn: ({ id, amenities }: { id: string; amenities: string[] }) =>
      api.put(`/propiedades/${id}`, { amenities }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['propiedades'] }),
  })

  const [amenityInput, setAmenityInput] = useState('')

  function mostrarToast(msg: string) {
    setToast(msg)
    setTimeout(() => setToast(''), 3000)
  }

  function abrirEditar(p: Propiedad) { setEditando(p); setModalForm(true) }
  function abrirNueva() { setEditando(null); setModalForm(true) }
  function cerrarForm() { setModalForm(false); setEditando(null) }

  async function descargarContrato(vinculoId: string, inquilino: string) {
    try {
      const res = await api.get(`/vinculos/${vinculoId}/contrato`, { responseType: 'blob' })
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `contrato-${inquilino.replace(/\s+/g, '-').toLowerCase()}.pdf`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      mostrarToast('Error al generar el contrato')
    }
  }

  function esDisponible(p: Propiedad) {
    const vincActivos = p.vinculos || []
    const dispAlquiler = p.enAlquiler && !vincActivos.some((v) => v.tipo === 'ALQUILER')
    const dispVenta    = p.enVenta    && !vincActivos.some((v) => v.tipo === 'VENTA')
    return dispAlquiler || dispVenta
  }

  async function sincronizarCatalogo(destino?: string) {
    setSincronizandoCatalogo(true)
    try {
      const body = destino ? { destino } : {}
      const r = await api.post('/catalogo/wa/sincronizar', body)
      mostrarToast(`✅ Catálogo enviado (${r.data.enviadas} propiedades)`)
      setModalCatalogo(false)
      setNumeroCatalogo('')
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Error al sincronizar'
      mostrarToast(msg)
    } finally {
      setSincronizandoCatalogo(false)
    }
  }

  // Conversaciones activas para envío via CRM
  const { data: conversaciones = [] } = useQuery<Array<{ id: string; numero: string; nombreCapturado?: string; pushName?: string; persona?: { nombre: string; apellido: string }; ultimoMensaje: string }>>({
    queryKey: ['conversaciones'],
    queryFn: () => api.get('/conversaciones').then(r => r.data),
    enabled: !!modalCompartir,
  })

  function compartirWA(p: Propiedad) {
    const urlPublica = `${window.location.origin}/api/public/propiedad/${p.id}`
    const lineas = [
      `🏠 *${p.direccion}${p.barrio ? ` — ${p.barrio}` : ''}*`,
      `${tipoLabel[p.tipo] || p.tipo}`,
      '',
    ]
    if (p.enAlquiler && p.alquilerBase) lineas.push(`💰 Alquiler: ${formatARS(p.alquilerBase)}/mes`)
    if (p.enVenta && p.valorVenta)     lineas.push(`💰 Venta: USD ${p.valorVenta.toLocaleString('es-AR')}`)
    const atribs = [
      p.superficie ? `${p.superficie} m²` : '',
      p.dormitorios ? `${p.dormitorios} dorm.` : '',
      p.banos ? `${p.banos} baño${p.banos > 1 ? 's' : ''}` : '',
      p.cochera ? 'cochera' : '',
    ].filter(Boolean)
    if (atribs.length) lineas.push('📐 ' + atribs.join(' · '))
    lineas.push('', `📸 Ver fotos: ${urlPublica}`)
    lineas.push('', '📞 Gutleber & Co. · Posadas, Misiones')
    const texto = encodeURIComponent(lineas.join('\n'))
    window.open(`https://wa.me/?text=${texto}`, '_blank')
    setModalCompartir(null)
  }

  async function enviarViaCRM(p: Propiedad, destino: string) {
    setEnviandoWA(p.id)
    try {
      await api.post(`/catalogo/wa/propiedad/${p.id}`, { destino })
      mostrarToast('✅ Placa enviada por WhatsApp')
      setModalCompartir(null)
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Error al enviar'
      mostrarToast(msg)
    } finally {
      setEnviandoWA(null)
    }
  }

  // Paso 1: genera el carrusel con la plantilla de marca y lo muestra — no publica nada
  async function publicarInstagram(p: Propiedad) {
    if (p.imagenes.length === 0) { mostrarToast('Primero subí al menos una foto'); return }
    setPublicando(p.id)
    try {
      const { data } = await api.post(`/propiedades/${p.id}/instagram/preview`, { mostrarPrecio: true })
      setPreviewIG({ prop: p, imagenes: data.imagenes, historia: data.historia ?? null, conHistoria: !!data.historia, caption: data.caption, mostrarPrecio: true })
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Error generando las placas'
      mostrarToast(msg)
    } finally {
      setPublicando(null)
    }
  }

  async function eliminarDeInstagram(p: Propiedad) {
    if (!confirm('¿Eliminar la publicación de Instagram de esta propiedad? No se puede deshacer.')) return
    try {
      const { data } = await api.delete(`/propiedades/${p.id}/instagram`)
      qc.invalidateQueries({ queryKey: ['propiedades'] })
      mostrarToast(data.yaNoExiste ? 'La publicación ya no existía en Instagram — registro limpiado' : '🗑️ Eliminada de Instagram')
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Error al eliminar'
      mostrarToast(msg)
    }
  }

  // Interruptor "precio en la placa": regenera la vista previa con o sin precio
  async function cambiarPrecioIG(mostrarPrecio: boolean) {
    if (!previewIG) return
    setRegenerandoIG(true)
    try {
      const { data } = await api.post(`/propiedades/${previewIG.prop.id}/instagram/preview`, { mostrarPrecio })
      setPreviewIG({ ...previewIG, imagenes: data.imagenes, historia: data.historia ?? null, caption: data.caption, mostrarPrecio })
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Error generando las placas'
      mostrarToast(msg)
    } finally {
      setRegenerandoIG(false)
    }
  }

  // Paso 2: el operador revisó las placas y el texto → publica
  async function confirmarPublicacionIG() {
    if (!previewIG) return
    setConfirmandoIG(true)
    try {
      const { data } = await api.post(`/propiedades/${previewIG.prop.id}/publicar-instagram`, {
        imagenes: previewIG.imagenes,
        caption: previewIG.caption,
        historia: previewIG.conHistoria ? previewIG.historia : null,
      })
      qc.invalidateQueries({ queryKey: ['propiedades'] })
      setPreviewIG(null)
      if (data.errorHistoria) mostrarToast(`✅ Posteo publicado — ⚠️ la historia falló: ${data.errorHistoria}`)
      else mostrarToast(data.historiaId ? '✅ Publicado en el feed y en historias' : '✅ Publicado en Instagram')
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Error al publicar'
      mostrarToast(msg)
    } finally {
      setConfirmandoIG(false)
    }
  }

  const ModalIG = previewIG && (
    <div className="fixed inset-0 bg-black/60 flex items-end sm:items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl p-5 w-full max-w-3xl shadow-xl max-h-[92vh] overflow-y-auto">
        <h3 className="font-semibold text-carbon mb-1 flex items-center gap-2">
          <Instagram size={16} /> Vista previa — {previewIG.prop.direccion}
        </h3>
        <p className="text-xs text-piedra mb-3">
          Así se va a ver el carrusel ({previewIG.imagenes.length} imágenes). Revisá el texto antes de publicar.
        </p>
        <label className="flex items-center gap-3 mb-4 cursor-pointer select-none w-fit">
          <button
            type="button"
            role="switch"
            aria-checked={previewIG.mostrarPrecio}
            disabled={regenerandoIG || confirmandoIG}
            onClick={() => cambiarPrecioIG(!previewIG.mostrarPrecio)}
            className={`relative w-10 h-6 rounded-full transition-colors disabled:opacity-50 ${previewIG.mostrarPrecio ? 'bg-carbon' : 'bg-gray-300'}`}
          >
            <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${previewIG.mostrarPrecio ? 'translate-x-4' : ''}`} />
          </button>
          <span className="text-sm text-carbon">
            {regenerandoIG ? 'Regenerando placas…' : previewIG.mostrarPrecio ? 'Precio visible en la placa' : 'Sin precio en la placa'}
          </span>
        </label>
        <div className={`flex gap-3 overflow-x-auto pb-3 mb-4 transition-opacity ${regenerandoIG ? 'opacity-40' : ''}`}>
          {previewIG.historia && (
            <div className={`shrink-0 text-center transition-opacity ${previewIG.conHistoria ? '' : 'opacity-30'}`}>
              <a href={previewIG.historia} target="_blank" rel="noreferrer">
                <img src={previewIG.historia} alt="Historia" className="h-72 w-auto rounded-lg border-2 border-carbon" />
              </a>
              <p className="text-[10px] text-piedra mt-1">Historia 9:16</p>
              <a href={previewIG.historia} download="historia-gutleber.jpg" className="text-[11px] text-carbon underline">
                Descargar historia
              </a>
            </div>
          )}
          {previewIG.imagenes.map((url, i) => (
            <div key={url} className="shrink-0 text-center">
              <a href={url} target="_blank" rel="noreferrer">
                <img src={url} alt={`Placa ${i + 1}`} className="h-72 w-auto rounded-lg border border-gray-200" />
              </a>
              <p className="text-[10px] text-piedra mt-1">Feed {i + 1}/{previewIG.imagenes.length}</p>
            </div>
          ))}
        </div>
        {previewIG.historia && (
          <label className="flex items-center gap-2 mb-4 text-sm text-carbon cursor-pointer select-none w-fit">
            <input
              type="checkbox"
              checked={previewIG.conHistoria}
              onChange={(e) => setPreviewIG({ ...previewIG, conHistoria: e.target.checked })}
              disabled={confirmandoIG}
              className="w-4 h-4 accent-carbon"
            />
            Publicar también en historias
          </label>
        )}
        {previewIG.historia && (
          <div className="text-xs text-piedra bg-crema rounded-lg p-3 mb-4">
            <p className="text-carbon font-medium mb-1">¿Querés el botón de WhatsApp en la historia?</p>
            <p>
              Instagram no deja agregar enlaces a las historias que publica un sistema. Para tenerlo: destildá
              "Publicar también en historias", tocá <strong>Descargar historia</strong>, subila desde la app y agregá
              el sticker <strong>Enlace</strong> con este link y el texto <strong>Contacto</strong>:
            </p>
            <button
              type="button"
              onClick={() => { navigator.clipboard.writeText('https://wa.me/5493764716705'); mostrarToast('Link copiado') }}
              className="mt-2 font-mono text-carbon bg-white border border-gray-200 rounded px-2 py-1 hover:bg-gray-50"
            >
              https://wa.me/5493764716705 · copiar
            </button>
          </div>
        )}
        <label className="form-label">Texto del posteo</label>
        <textarea
          value={previewIG.caption}
          onChange={(e) => setPreviewIG({ ...previewIG, caption: e.target.value })}
          rows={9}
          maxLength={2200}
          className="input w-full text-sm mb-4"
        />
        <div className="flex gap-2">
          <button onClick={() => setPreviewIG(null)} disabled={confirmandoIG} className="btn-secondary flex-1">
            Cancelar
          </button>
          <button onClick={confirmarPublicacionIG} disabled={confirmandoIG || regenerandoIG} className="btn-primary flex-1">
            {confirmandoIG ? 'Publicando… (puede tardar 1 minuto)' : 'Publicar en Instagram'}
          </button>
        </div>
      </div>
    </div>
  )

  // Modal catálogo WA (sincronización completa)
  const ModalCatalogo = modalCatalogo && (
    <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl p-6 w-full max-w-sm shadow-xl">
        <h3 className="font-semibold text-carbon mb-3">Sincronizar catálogo WA</h3>
        <p className="text-xs text-piedra mb-4">Enviará una tarjeta por cada propiedad disponible al número indicado.</p>
        <input
          type="tel"
          placeholder="Ej: 3764XXXXXXX (sin 0 ni 15)"
          value={numeroCatalogo}
          onChange={(e) => setNumeroCatalogo(e.target.value)}
          className="input w-full mb-3"
        />
        <div className="flex gap-2">
          <button
            onClick={() => { setModalCatalogo(false); setNumeroCatalogo('') }}
            className="btn-secondary flex-1"
          >
            Cancelar
          </button>
          <button
            onClick={() => sincronizarCatalogo(numeroCatalogo || undefined)}
            disabled={sincronizandoCatalogo}
            className="btn-primary flex-1"
          >
            {sincronizandoCatalogo ? 'Enviando...' : 'Enviar'}
          </button>
        </div>
      </div>
    </div>
  )

  // Modal compartir propiedad por WA
  const ModalCompartir = modalCompartir && (() => {
    const p = modalCompartir
    const convsFiltradas = conversaciones.filter(c => {
      const nombre = c.persona ? `${c.persona.nombre} ${c.persona.apellido}` : c.nombreCapturado || c.pushName || c.numero
      return nombre.toLowerCase().includes(busqConv.toLowerCase()) || c.numero.includes(busqConv)
    })
    return (
      <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
        <div className="bg-white rounded-xl w-full max-w-sm shadow-xl overflow-hidden">
          <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-crema">
            <div>
              <h3 className="font-semibold text-carbon text-sm">Compartir por WhatsApp</h3>
              <p className="text-xs text-piedra mt-0.5 truncate max-w-[220px]">{p.direccion}</p>
            </div>
            <button onClick={() => { setModalCompartir(null); setBusqConv('') }} className="text-piedra hover:text-carbon p-1">
              <X size={16} />
            </button>
          </div>

          {/* Opción 1: Compartir nativo */}
          <div className="px-5 py-4 border-b border-crema">
            <p className="text-[11px] text-piedra uppercase tracking-wide font-semibold mb-2">Compartir desde tu teléfono</p>
            <button
              onClick={() => compartirWA(p)}
              className="w-full flex items-center gap-3 bg-green-50 hover:bg-green-100 border border-green-200 text-green-800 rounded-xl px-4 py-3 transition-colors text-left"
            >
              <Share2 size={18} className="shrink-0" />
              <div>
                <p className="text-sm font-semibold">Abrir en WhatsApp</p>
                <p className="text-xs text-green-700">Vos elegís a quién enviárselo</p>
              </div>
            </button>
          </div>

          {/* Opción 2: Enviar a lead del CRM */}
          <div className="px-5 py-4">
            <p className="text-[11px] text-piedra uppercase tracking-wide font-semibold mb-2">Enviar a lead del CRM</p>
            <div className="flex items-center gap-2 bg-crema rounded-lg px-3 py-1.5 mb-2">
              <Search size={12} className="text-arena shrink-0" />
              <input
                className="bg-transparent text-xs w-full outline-none placeholder:text-arena"
                placeholder="Buscar conversación..."
                value={busqConv}
                onChange={e => setBusqConv(e.target.value)}
              />
            </div>
            <div className="max-h-40 overflow-y-auto space-y-1">
              {convsFiltradas.slice(0, 8).map(c => {
                const nombre = c.persona ? `${c.persona.nombre} ${c.persona.apellido}` : c.nombreCapturado || c.pushName || c.numero
                const hace = Math.round((Date.now() - new Date(c.ultimoMensaje).getTime()) / 3600000)
                const dentroVentana = hace < 24
                return (
                  <button
                    key={c.id}
                    onClick={() => dentroVentana && enviarViaCRM(p, c.numero)}
                    disabled={!dentroVentana || enviandoWA === p.id}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-left transition-colors text-xs ${
                      dentroVentana
                        ? 'hover:bg-crema cursor-pointer'
                        : 'opacity-40 cursor-not-allowed'
                    }`}
                    title={!dentroVentana ? 'Conversación inactiva (más de 24hs)' : ''}
                  >
                    <span className="font-medium text-carbon truncate">{nombre}</span>
                    <span className={`shrink-0 ml-2 text-[10px] ${dentroVentana ? 'text-green-600' : 'text-gray-400'}`}>
                      {dentroVentana ? `hace ${hace}h` : `+24h`}
                    </span>
                  </button>
                )
              })}
              {convsFiltradas.length === 0 && (
                <p className="text-xs text-piedra text-center py-2">Sin resultados</p>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  })()

  // Si hay una propiedad abierta en detalle, mostrar el panel de detalle
  if (detalle) {
    const prop = propiedades.find((p) => p.id === detalle.id) || detalle
    return (
      <div className="p-4 md:p-8">
        {ModalCatalogo}
        {ModalIG}
        {ModalCompartir}
        {toast && <div className="fixed top-4 right-4 bg-carbon text-white px-4 py-2 rounded shadow-lg text-sm z-50">{toast}</div>}

        <button onClick={() => setDetalle(null)} className="flex items-center gap-2 text-piedra text-sm mb-5 hover:text-carbon transition-colors">
          <ChevronLeft size={16} /> Volver a propiedades
        </button>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 md:gap-6">

          {/* ── Datos principales — 2 columnas en desktop ────────────────── */}
          <div className="lg:col-span-2 space-y-4">

            {/* Info central */}
            <div className="card p-6">
              <div className="flex items-start justify-between mb-3">
                <div>
                  <p className="text-xs text-piedra uppercase tracking-wide">{tipoLabel[prop.tipo]}</p>
                  <h2 className="font-display text-2xl text-carbon mt-0.5">{prop.direccion}</h2>
                  {prop.barrio && <p className="text-sm text-piedra mt-0.5">{prop.barrio}</p>}
                </div>
                <button onClick={() => abrirEditar(prop)} className="btn-secondary flex items-center gap-1.5 text-xs shrink-0">
                  <Pencil size={13} /> Editar
                </button>
              </div>

              {/* Estado / badges */}
              <div className="flex flex-wrap gap-2 mb-5">
                {prop.enAlquiler && <span className="badge-piedra">En alquiler</span>}
                {prop.enVenta && <span className="badge-blue">En venta</span>}
                {prop.administrada && <span className="badge-green">Administrada</span>}
                {prop.instagramPostId && <span className="badge-gray flex items-center gap-1"><Instagram size={10} /> Publicada IG</span>}
                {esDisponible(prop) ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-700">● Disponible</span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">● Ocupada</span>
                )}
                <button
                  onClick={() => toggleDestacada.mutate({ id: prop.id, destacada: !prop.destacada })}
                  disabled={toggleDestacada.isPending}
                  className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full transition-colors ${
                    prop.destacada ? 'bg-amber-400 text-carbon' : 'bg-crema text-piedra hover:bg-amber-100'
                  }`}
                  title="Se muestra resaltada en la home del sitio público"
                >
                  ★ {prop.destacada ? 'Destacada' : 'Marcar como destacada'}
                </button>
              </div>

              {/* Precio — prominente */}
              {(prop.enAlquiler && prop.alquilerBase) || (prop.enVenta && prop.valorVenta) ? (
                <div className="flex flex-wrap gap-4 mb-5 p-4 bg-crema rounded-xl">
                  {prop.enAlquiler && prop.alquilerBase && (
                    <div>
                      <p className="text-[10px] text-piedra uppercase tracking-wide mb-0.5">Alquiler</p>
                      <p className="text-xl font-bold text-carbon">{formatARS(prop.alquilerBase)}<span className="text-sm font-normal text-piedra">/mes</span></p>
                      {prop.indiceActual && (
                        <span className="badge-gray text-[10px] mt-1 inline-block">
                          {prop.indiceActual}{prop.periodicidadAjuste ? ` cada ${prop.periodicidadAjuste} meses` : ''}
                        </span>
                      )}
                    </div>
                  )}
                  {prop.enVenta && prop.valorVenta && (
                    <div>
                      <p className="text-[10px] text-piedra uppercase tracking-wide mb-0.5">Venta</p>
                      <p className="text-xl font-bold text-carbon">USD {prop.valorVenta.toLocaleString('es-AR')}</p>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Atributos físicos */}
              <div className="flex flex-wrap gap-2">
                {prop.superficie && (
                  <div className="flex items-center gap-1.5 bg-crema px-3 py-1.5 rounded-full">
                    <Ruler size={12} className="text-piedra" />
                    <span className="text-carbon text-xs font-medium">{prop.superficie} m²</span>
                  </div>
                )}
                {prop.dormitorios && (
                  <div className="flex items-center gap-1.5 bg-crema px-3 py-1.5 rounded-full">
                    <span className="text-xs">🛏</span>
                    <span className="text-carbon text-xs font-medium">{prop.dormitorios} dorm.</span>
                  </div>
                )}
                {prop.banos && (
                  <div className="flex items-center gap-1.5 bg-crema px-3 py-1.5 rounded-full">
                    <span className="text-xs">🚿</span>
                    <span className="text-carbon text-xs font-medium">{prop.banos} baño{prop.banos > 1 ? 's' : ''}</span>
                  </div>
                )}
                {prop.cochera && (
                  <div className="flex items-center gap-1.5 bg-crema px-3 py-1.5 rounded-full">
                    <span className="text-xs">🚗</span>
                    <span className="text-carbon text-xs font-medium">Cochera</span>
                  </div>
                )}
                {prop.piso && (
                  <div className="flex items-center gap-1.5 bg-crema px-3 py-1.5 rounded-full">
                    <span className="text-carbon text-xs font-medium">Piso {prop.piso}</span>
                  </div>
                )}
                {prop.antiguedad && (
                  <div className="flex items-center gap-1.5 bg-crema px-3 py-1.5 rounded-full">
                    <span className="text-carbon text-xs font-medium">{prop.antiguedad} años</span>
                  </div>
                )}
              </div>

              {/* Comodidades (amenities) — se muestran en la ficha del sitio público */}
              <div className="mt-5 pt-4 border-t border-crema">
                <p className="text-xs text-piedra uppercase tracking-wide mb-2">Comodidades (sitio público)</p>
                <div className="flex flex-wrap gap-2 mb-2">
                  {(prop.amenities || []).map((a) => (
                    <span key={a} className="inline-flex items-center gap-1 bg-crema px-2.5 py-1 rounded-full text-xs text-carbon">
                      {a}
                      <button
                        onClick={() => guardarAmenities.mutate({ id: prop.id, amenities: (prop.amenities || []).filter((x) => x !== a) })}
                        className="text-piedra hover:text-red-500"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  {(prop.amenities || []).length === 0 && <p className="text-xs text-muted">Sin comodidades cargadas</p>}
                </div>
                <div className="flex gap-2">
                  <input
                    className="form-input text-xs flex-1 max-w-[220px]"
                    placeholder="Ej: Pileta, Portería 24hs..."
                    value={amenityInput}
                    onChange={(e) => setAmenityInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && amenityInput.trim()) {
                        e.preventDefault()
                        const actuales = prop.amenities || []
                        if (!actuales.includes(amenityInput.trim())) {
                          guardarAmenities.mutate({ id: prop.id, amenities: [...actuales, amenityInput.trim()] })
                        }
                        setAmenityInput('')
                      }
                    }}
                  />
                </div>
              </div>

              {prop.descripcion && (
                <div className="mt-5 pt-4 border-t border-crema">
                  <p className="text-xs text-piedra uppercase tracking-wide mb-2">Descripción pública</p>
                  <p className="text-sm text-carbon leading-relaxed">{prop.descripcion}</p>
                </div>
              )}

              {prop.notas && (
                <div className="mt-4 pt-4 border-t border-crema">
                  <p className="text-xs text-piedra uppercase tracking-wide mb-2">Notas internas</p>
                  <p className="text-sm text-carbon leading-relaxed">{prop.notas}</p>
                </div>
              )}
            </div>

            {/* Fotos y Videos */}
            <div className="card p-6">
              <div className="flex items-center gap-2 mb-4">
                <Images size={16} className="text-piedra" />
                <h3 className="font-semibold text-carbon">
                  Multimedia
                  <span className="text-muted font-normal text-xs ml-2">
                    {prop.imagenes.length} foto{prop.imagenes.length !== 1 ? 's' : ''} · {(prop.videos || []).length} video{(prop.videos || []).length !== 1 ? 's' : ''} · {(prop.tours360 || []).length} 360°
                  </span>
                </h3>
              </div>
              <ImageUpload propiedadId={prop.id} imagenes={prop.imagenes} videos={prop.videos || []} tours360={prop.tours360 || []} />
            </div>

            {/* Contratos activos */}
            {prop.vinculos && prop.vinculos.length > 0 && (
              <div className="card p-5 space-y-3">
                <h3 className="font-semibold text-carbon text-sm">Contratos activos</h3>
                {prop.vinculos.map((v, i) => (
                  <div key={i} className="space-y-2">
                    <div>
                      <p className="text-sm text-carbon font-semibold">{v.persona.nombre} {v.persona.apellido}</p>
                      {v.alquilerActual && <p className="text-xs text-piedra">{formatARS(v.alquilerActual)}/mes</p>}
                    </div>
                    {v.tipo === 'ALQUILER' && (
                      <button
                        onClick={() => descargarContrato(v.id, `${v.persona.nombre} ${v.persona.apellido}`)}
                        className="btn-secondary w-full flex items-center justify-center gap-1.5 text-xs"
                      >
                        📄 Descargar contrato PDF
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── Acciones — columna derecha ───────────────────────────────── */}
          <div className="space-y-3">

            {/* Publicar / bajar del sitio web */}
            <div className={`card p-5 space-y-2 border-2 ${prop.publicadaWeb === false ? 'border-amber-300' : 'border-transparent'}`}>
              <h3 className="font-semibold text-carbon text-sm mb-1">Sitio web público</h3>
              <p className="text-xs text-piedra mb-2">
                {prop.publicadaWeb === false
                  ? 'Esta propiedad está oculta — no aparece en gutleberyco.com aunque esté en alquiler/venta.'
                  : 'Visible en gutleberyco.com (si está en alquiler/venta y disponible).'}
              </p>
              <button
                onClick={() => togglePublicadaWeb.mutate({ id: prop.id, publicadaWeb: prop.publicadaWeb === false })}
                disabled={togglePublicadaWeb.isPending}
                className={`w-full flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-semibold transition-colors ${
                  prop.publicadaWeb === false
                    ? 'bg-piedra text-white hover:bg-piedra/90'
                    : 'bg-crema text-carbon hover:bg-amber-100 border border-arena'
                }`}
              >
                {prop.publicadaWeb === false ? <>🌐 Publicar en la web</> : <>🚫 Bajar de la web</>}
              </button>
            </div>

            {/* Compartir */}
            <div className="card p-5 space-y-2">
              <h3 className="font-semibold text-carbon text-sm mb-3">Compartir</h3>
              <button
                onClick={() => { setModalCompartir(prop); setBusqConv('') }}
                disabled={enviandoWA === prop.id}
                className="btn-primary w-full flex items-center justify-center gap-2"
              >
                <MessageCircle size={15} />
                {enviandoWA === prop.id ? 'Enviando...' : 'Enviar por WhatsApp'}
              </button>
              <a
                href={`/api/public/propiedad/${prop.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary w-full flex items-center justify-center gap-2 text-sm"
              >
                <ExternalLink size={15} />
                Ver página pública
              </a>
              {esDisponible(prop) ? (
                <p className="text-[11px] text-green-600 text-center pt-1">● Disponible en catálogo</p>
              ) : (
                <p className="text-[11px] text-amber-600 text-center pt-1">● Propiedad ocupada</p>
              )}
            </div>

            {/* Placas */}
            <div className="card p-5 space-y-2">
              <h3 className="font-semibold text-carbon text-sm mb-1">Placas</h3>
              <button
                onClick={() => navigate(`/tarjetas?propId=${prop.id}`)}
                className="btn-secondary w-full flex items-center justify-center gap-2"
              >
                <Sparkles size={15} />
                {prop.imagenes.length > 0 ? `Armar placa (${prop.imagenes.length} foto${prop.imagenes.length !== 1 ? 's' : ''})` : 'Abrir generador'}
              </button>
              <p className="text-[11px] text-muted text-center">1080×1080 · 9:16 · WA · IG</p>
            </div>

            {/* Instagram */}
            <div className="card p-5 space-y-2">
              <h3 className="font-semibold text-carbon text-sm mb-1">Instagram</h3>
              <button
                onClick={() => publicarInstagram(prop)}
                disabled={publicando === prop.id}
                className="btn-secondary w-full flex items-center justify-center gap-2"
              >
                <Instagram size={15} />
                {publicando === prop.id ? 'Generando placas…' : 'Publicar en Instagram'}
              </button>
              <p className="text-[11px] text-muted text-center">
                {prop.imagenes.length === 0
                  ? 'Subí fotos primero'
                  : `Carrusel: portada + ${Math.min(prop.imagenes.length, 9) - 1} fotos + contacto`}
              </p>
              {prop.instagramPostId && (
                <div className="text-center space-y-1">
                  <p className="text-[11px] text-green-600">✓ Ya publicada</p>
                  <button onClick={() => eliminarDeInstagram(prop)} className="text-[11px] text-red-600 hover:underline">
                    Eliminar de Instagram
                  </button>
                </div>
              )}
            </div>

          </div>
        </div>

        {modalForm && (
          <FormPropiedad propiedad={editando} onClose={cerrarForm} />
        )}
      </div>
    )
  }

  // Lista de propiedades
  const disponiblesCount = propiedades.filter(esDisponible).length

  return (
    <div className="p-4 md:p-8">
      {ModalCatalogo}
      {ModalIG}
      {ModalCompartir}
      {toast && <div className="fixed top-4 right-4 bg-carbon text-white px-4 py-2 rounded shadow-lg text-sm z-50">{toast}</div>}

      <div className="flex items-start justify-between gap-3 mb-5">
        <div>
          <h1 className="font-display text-xl md:text-2xl text-carbon">Propiedades</h1>
          <p className="text-piedra text-xs md:text-sm mt-1">
            {propiedades.length} en cartera
            {disponiblesCount > 0 && (
              <span className="ml-2 text-green-600 font-medium">· {disponiblesCount} disponible{disponiblesCount !== 1 ? 's' : ''}</span>
            )}
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <button
            onClick={() => setModalCatalogo(true)}
            disabled={sincronizandoCatalogo}
            className="btn-secondary flex items-center gap-1.5"
            title="Sincronizar catálogo WhatsApp"
          >
            <RefreshCw size={14} className={sincronizandoCatalogo ? 'animate-spin' : ''} />
            <span className="hidden sm:inline">Catálogo</span> WA
          </button>
          <button onClick={abrirNueva} className="btn-primary flex items-center gap-1.5">
            <Building2 size={14} />
            <span className="hidden sm:inline">Nueva</span> propiedad
          </button>
        </div>
      </div>

      {isLoading && <p className="text-piedra text-sm animate-pulse">Cargando...</p>}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {propiedades.map((p) => (
          <div
            key={p.id}
            className="card overflow-hidden hover:shadow-md transition-shadow cursor-pointer"
            onClick={() => setDetalle(p)}
          >
            {/* Foto principal */}
            {p.imagenes.length > 0 ? (
              <img src={p.imagenes[0].url} alt="" className="w-full h-40 object-cover" />
            ) : (
              <div className="w-full h-40 bg-crema flex items-center justify-center border-b border-arena">
                <Building2 size={32} className="text-muted" />
              </div>
            )}

            <div className="p-4">
              {/* Badges */}
              <div className="flex gap-1 flex-wrap mb-2">
                {p.enAlquiler && <span className="badge-piedra">Alquiler</span>}
                {p.enVenta && <span className="badge-blue">Venta</span>}
                {p.administrada && <span className="badge-green">Admin.</span>}
                {p.instagramPostId && <span className="badge-gray"><Instagram size={9} className="inline" /></span>}
                {esDisponible(p) && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-green-100 text-green-700">
                    ● Disponible
                  </span>
                )}
                {p.publicadaWeb === false && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">
                    🚫 Oculta de la web
                  </span>
                )}
              </div>

              {/* Tipo */}
              <p className="text-xs text-muted">{tipoLabel[p.tipo]}</p>

              {/* Dirección */}
              <div className="flex items-start gap-1 mt-0.5 mb-2">
                <MapPin size={12} className="text-muted mt-0.5 shrink-0" />
                <p className="text-sm font-semibold text-carbon leading-snug">{p.direccion}</p>
              </div>

              {/* Montos */}
              <div className="space-y-0.5 text-xs mb-3">
                {p.enAlquiler && p.alquilerBase && (
                  <p className="text-carbon">{formatARS(p.alquilerBase)} <span className="text-muted">/ mes</span></p>
                )}
                {p.enVenta && p.valorVenta && (
                  <p className="text-carbon flex items-center gap-1"><Tag size={10} /> USD {p.valorVenta.toLocaleString('es-AR')}</p>
                )}
              </div>

              {/* Acciones */}
              <div
                className="flex gap-1 pt-2 border-t border-crema"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  onClick={() => abrirEditar(p)}
                  className="p-1.5 hover:bg-crema rounded text-piedra transition-colors"
                  title="Editar"
                >
                  <Pencil size={14} />
                </button>
                <button
                  onClick={() => publicarInstagram(p)}
                  disabled={publicando === p.id}
                  className="p-1.5 hover:bg-crema rounded text-piedra transition-colors"
                  title="Publicar en Instagram"
                >
                  <Instagram size={14} />
                </button>
                <button
                  onClick={() => { if (confirm('¿Eliminar esta propiedad?')) eliminar.mutate(p.id) }}
                  className="p-1.5 hover:bg-red-50 rounded text-red-400 transition-colors ml-auto"
                  title="Eliminar"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {propiedades.length === 0 && !isLoading && (
        <div className="card p-12 text-center">
          <Building2 size={32} className="text-muted mx-auto mb-3" />
          <p className="text-piedra mb-4">No hay propiedades cargadas</p>
          <button onClick={abrirNueva} className="btn-primary">Crear primera propiedad</button>
        </div>
      )}

      {modalForm && <FormPropiedad propiedad={editando} onClose={cerrarForm} />}
    </div>
  )
}
