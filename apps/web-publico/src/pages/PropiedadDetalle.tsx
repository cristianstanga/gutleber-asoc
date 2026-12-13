import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MapContainer, TileLayer, Marker } from 'react-leaflet'
import { BedDouble, Bath, Ruler, Car, Calendar, MessageCircle, Check, MapPin, Share2, Link2 } from 'lucide-react'
import { getPropiedad, getConfig, TIPO_LABEL, precioPropiedad, waLink } from '../lib/api'
import Tour360Viewer from '../components/Tour360Viewer'
import PropiedadCard from '../components/PropiedadCard'
import { tituloPropiedad, idDesdeSlug } from '../lib/empresa'
import { evento, setPropiedadActual } from '../lib/pixel'
import { useEffect } from 'react'

/** 20.66 → "20,66" */
const fmtM = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 })

export default function PropiedadDetalle() {
  // Acepta la dirección legible (/propiedad/<titulo>-<id>) y la vieja (/propiedades/<id>)
  const { id: idParam, slug } = useParams<{ id?: string; slug?: string }>()
  const id = idParam ?? (slug ? idDesdeSlug(slug) : undefined)
  const [fotoActiva, setFotoActiva] = useState(0)
  const [videoActivo, setVideoActivo] = useState(0)
  const [copiado, setCopiado] = useState(false)
  const [tab, setTab] = useState<'fotos' | 'video' | '360'>('fotos')

  const { data: prop, isLoading, isError } = useQuery({
    queryKey: ['propiedad', id],
    queryFn: () => getPropiedad(id!),
    enabled: !!id,
  })

  // Píxel: vio esta propiedad (el id coincide con el catálogo de Meta/WhatsApp)
  useEffect(() => {
    if (!prop) return
    const venta = prop.enVenta && prop.valorVenta
    const valor = venta ? prop.valorVenta : prop.alquilerBase
    const moneda = venta ? 'USD' : 'ARS'
    setPropiedadActual({ id: prop.id, valor: valor ?? undefined, moneda })
    evento('ViewContent', {
      content_ids: [prop.id], content_type: 'product', content_category: prop.enVenta ? 'venta' : 'alquiler',
      ...(valor ? { value: valor, currency: moneda } : {}),
    })
    return () => setPropiedadActual(null)
  }, [prop?.id])
  const { data: config } = useQuery({ queryKey: ['config'], queryFn: getConfig })

  if (isLoading) return <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 text-petroleo/60">Cargando…</div>
  if (isError || !prop) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 text-center">
        <p className="text-petroleo/60 mb-3">No encontramos esta propiedad (puede que ya no esté disponible).</p>
        <Link to="/propiedades" className="text-acero hover:underline">Ver todas las propiedades →</Link>
      </div>
    )
  }

  const whatsapp = config?.contacto_whatsapp || '5493764716705'
  const titulo = tituloPropiedad(prop)
  const waHref = waLink(whatsapp, `Hola! Me interesa la propiedad "${titulo}" (${prop.direccion}) que vi en ${window.location.href} — ¿me pasan más información?`)
  // Compartir con un contacto: WhatsApp abre el selector de chats (sin número fijo)
  const urlFicha = `${window.location.origin}${window.location.pathname}`
  const compartirHref = `https://wa.me/?text=${encodeURIComponent(`Mirá esta propiedad: ${titulo} — ${precioPropiedad(prop)}\n${urlFicha}`)}`
  const copiarLink = async () => {
    try { await navigator.clipboard.writeText(urlFicha); setCopiado(true); setTimeout(() => setCopiado(false), 2000) } catch { /* sin portapapeles */ }
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <nav className="text-xs text-petroleo/50 mb-4">
        <Link to="/" className="hover:underline">Inicio</Link> / <Link to="/propiedades" className="hover:underline">Propiedades</Link> / {titulo}
      </nav>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Columna principal */}
        <div className="lg:col-span-2 min-w-0">
          {(prop.videos.length > 0 || prop.tours360.length > 0) && (
            <div className="flex gap-2 mb-3">
              <button
                onClick={() => setTab('fotos')}
                className={`text-sm px-3 py-1.5 rounded-full border ${tab === 'fotos' ? 'bg-petroleo text-white border-petroleo' : 'border-crema text-petroleo/70'}`}
              >
                Fotos
              </button>
              {prop.videos.length > 0 && (
                <button
                  onClick={() => setTab('video')}
                  className={`text-sm px-3 py-1.5 rounded-full border ${tab === 'video' ? 'bg-petroleo text-white border-petroleo' : 'border-crema text-petroleo/70'}`}
                >
                  Video
                </button>
              )}
              {prop.tours360.length > 0 && (
                <button
                  onClick={() => setTab('360')}
                  className={`text-sm px-3 py-1.5 rounded-full border ${tab === '360' ? 'bg-petroleo text-white border-petroleo' : 'border-crema text-petroleo/70'}`}
                >
                  Tour 360°
                </button>
              )}
            </div>
          )}

          {tab === 'fotos' ? (
            <div>
              <div className="aspect-[4/3] bg-crema rounded-xl overflow-hidden">
                {prop.imagenes[fotoActiva] ? (
                  <img src={prop.imagenes[fotoActiva].url} alt={prop.direccion} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-acero">Sin fotos cargadas</div>
                )}
              </div>
              {prop.imagenes.length > 1 && (
                <div className="flex gap-2 mt-3 overflow-x-auto pb-1">
                  {prop.imagenes.map((img, i) => (
                    <button
                      key={img.id}
                      onClick={() => setFotoActiva(i)}
                      className={`shrink-0 w-20 aspect-[4/3] rounded-lg overflow-hidden border-2 ${i === fotoActiva ? 'border-acero' : 'border-transparent'}`}
                    >
                      <img src={img.url} alt="" className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'video' ? (
            <div>
              <div className="aspect-[4/3] bg-black rounded-xl overflow-hidden">
                {prop.videos[videoActivo] ? (
                  <video
                    key={prop.videos[videoActivo].id}
                    controls
                    className="w-full h-full"
                    src={prop.videos[videoActivo].url}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-acero">Sin video cargado</div>
                )}
              </div>
              {prop.videos.length > 1 && (
                <div className="flex gap-2 mt-3 overflow-x-auto pb-1">
                  {prop.videos.map((v, i) => (
                    <button
                      key={v.id}
                      onClick={() => setVideoActivo(i)}
                      className={`shrink-0 text-xs px-3 py-1.5 rounded-full border ${i === videoActivo ? 'bg-petroleo text-white border-petroleo' : 'border-crema text-petroleo/70'}`}
                    >
                      {v.titulo || `Video ${i + 1}`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <Tour360Viewer tours={prop.tours360} />
          )}

          <div className="mt-8">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              {prop.enVenta && <span className="bg-petroleo text-white text-xs font-semibold px-2 py-0.5 rounded-full">En venta</span>}
              {prop.enAlquiler && <span className="bg-acero text-petroleo text-xs font-semibold px-2 py-0.5 rounded-full">En alquiler</span>}
              <span className="text-xs text-acero font-semibold uppercase tracking-wide">{TIPO_LABEL[prop.tipo]}</span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <h1 className="font-display text-2xl sm:text-3xl text-petroleo min-w-0">{titulo}</h1>
              <a href={compartirHref} target="_blank" rel="noopener noreferrer" aria-label="Compartir por WhatsApp"
                className="shrink-0 mt-1 flex items-center gap-1.5 text-sm text-petroleo border border-crema rounded-full px-3 py-1.5 hover:border-petroleo/40 transition">
                <Share2 size={15} /> Compartir
              </a>
            </div>
            <p className="text-petroleo/60 mt-1 flex items-center gap-1"><MapPin size={14} /> {prop.direccion}{prop.barrio ? `, ${prop.barrio}` : ''}, Posadas, Misiones</p>

            <div className="flex flex-wrap gap-5 mt-5 py-4 border-y border-crema text-sm text-petroleo/80">
              {!!prop.dormitorios && <span className="flex items-center gap-1.5"><BedDouble size={17} /> {prop.dormitorios} dormitorios</span>}
              {!!prop.banos && <span className="flex items-center gap-1.5"><Bath size={17} /> {prop.banos} {prop.banos > 1 ? 'baños' : 'baño'}</span>}
              {!!prop.superficie && <span className="flex items-center gap-1.5"><Ruler size={17} /> {prop.superficie} m²</span>}
              {!!prop.loteFrente && !!prop.loteFondo && (
                <span className="flex items-center gap-1.5"><Ruler size={17} /> Lote {fmtM(prop.loteFrente)} × {fmtM(prop.loteFondo)} m</span>
              )}
              {prop.cochera && <span className="flex items-center gap-1.5"><Car size={17} /> Cochera</span>}
              {!!prop.antiguedad && <span className="flex items-center gap-1.5"><Calendar size={17} /> {prop.antiguedad} años</span>}
            </div>

            {prop.descripcion && (
              <div className="mt-5">
                <h2 className="font-display text-lg text-petroleo mb-2">Descripción</h2>
                <p className="text-petroleo/80 whitespace-pre-line leading-relaxed">{prop.descripcion}</p>
              </div>
            )}

            {prop.amenities.length > 0 && (
              <div className="mt-6">
                <h2 className="font-display text-lg text-petroleo mb-2">Comodidades</h2>
                <ul className="grid grid-cols-2 gap-2">
                  {prop.amenities.map((a) => (
                    <li key={a} className="flex items-center gap-2 text-sm text-petroleo/80">
                      <Check size={15} className="text-acero shrink-0" /> {a}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {prop.entorno && (
              <div className="mt-6">
                <h2 className="font-display text-lg text-petroleo mb-2">Ubicación y entorno</h2>
                <p className="text-petroleo/80 whitespace-pre-line leading-relaxed">{prop.entorno}</p>
              </div>
            )}

            <p className="mt-8 text-[11px] text-petroleo/50 leading-relaxed border-t border-crema pt-4">
              La información, medidas y superficies son aproximadas y fueron provistas por el propietario. El precio y la disponibilidad
              están sujetos a confirmación. Las imágenes son ilustrativas. Ver <Link to="/terminos" className="underline">términos y condiciones</Link>.
            </p>
          </div>
        </div>

        {/* Sidebar */}
        <aside className="min-w-0">
          <div className="sticky top-24 space-y-4">
          <div className="bg-white border border-crema rounded-xl p-5">
            <p className="text-2xl font-display text-petroleo">{precioPropiedad(prop)}</p>
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 w-full bg-[#25D366] text-white font-semibold rounded-lg py-3 flex items-center justify-center gap-2 hover:brightness-105 transition"
            >
              <MessageCircle size={18} /> Consultar por WhatsApp
            </a>
            <p className="text-xs text-petroleo/60 mt-2 text-center">Consultá disponibilidad, visitas y condiciones.</p>
            <a
              href={compartirHref}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 w-full border border-[#25D366] text-[#128C7E] font-semibold rounded-lg py-2.5 flex items-center justify-center gap-2 hover:bg-[#25D366]/5 transition"
            >
              <Share2 size={17} /> Compartir con un contacto
            </a>
            <button onClick={copiarLink}
              className="mt-2 w-full text-xs text-petroleo/60 hover:text-petroleo flex items-center justify-center gap-1.5 py-1">
              {copiado ? <><Check size={13} /> Link copiado</> : <><Link2 size={13} /> Copiar link</>}
            </button>
          </div>

          {/* Mapa al costado (en el celular queda debajo de todo) */}
          {prop.lat != null && prop.lng != null && (
            <div className="bg-white border border-crema rounded-xl overflow-hidden">
              <div className="h-64">
                <MapContainer center={[prop.lat, prop.lng]} zoom={15} scrollWheelZoom={false} style={{ height: '100%', width: '100%' }}>
                  <TileLayer attribution='&copy; OpenStreetMap contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                  <Marker position={[prop.lat, prop.lng]} />
                </MapContainer>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <p className="text-xs text-petroleo/70 flex items-center gap-1 min-w-0"><MapPin size={12} className="shrink-0" /> <span className="truncate">{prop.barrio?.trim() || 'Posadas, Misiones'}</span></p>
                <a href={`https://www.google.com/maps/search/?api=1&query=${prop.lat},${prop.lng}`} target="_blank" rel="noopener noreferrer"
                  className="text-xs text-petroleo underline shrink-0">Abrir en Google Maps</a>
              </div>
            </div>
          )}
          </div>
        </aside>
      </div>

      {prop.similares.length > 0 && (
        <section className="mt-14">
          <h2 className="font-display text-2xl text-petroleo mb-5">Propiedades similares</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {prop.similares.map((s) => <PropiedadCard key={s.id} p={s} />)}
          </div>
        </section>
      )}
    </div>
  )
}
