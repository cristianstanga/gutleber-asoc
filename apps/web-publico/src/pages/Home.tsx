import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet'
import { Search, MapPin, Mail, MessageCircle, BadgeCheck, Home as HomeIcon } from 'lucide-react'
import { getPropiedades, getConfig, TIPO_LABEL, Propiedad, waLink } from '../lib/api'
import { EMPRESA, urlPropiedad } from '../lib/empresa'
import PropiedadCard from '../components/PropiedadCard'

export default function Home() {
  const navigate = useNavigate()
  const [operacion, setOperacion] = useState<'venta' | 'alquiler'>('venta')
  const [tipo, setTipo] = useState('')

  const { data: propiedades = [] } = useQuery({
    queryKey: ['propiedades', 'home'],
    queryFn: () => getPropiedades(),
  })

  const { data: config } = useQuery({ queryKey: ['config'], queryFn: getConfig })
  const whatsapp = config?.contacto_whatsapp || '5493765410765'
  const telefono = config?.contacto_telefono || '+54 9 3765 41-0765'

  const enVenta = propiedades.filter((p) => p.enVenta)
  const enAlquiler = propiedades.filter((p) => p.enAlquiler)
  const destacadas = (propiedades.some((p) => p.destacada) ? propiedades.filter((p) => p.destacada) : propiedades).slice(0, 6)
  // Foto de portada: la primera destacada (o cualquiera) que tenga foto
  const fotoPortada = (propiedades.find((p) => p.destacada && p.imagenes[0]) ?? propiedades.find((p) => p.imagenes[0]))?.imagenes[0]?.url
  const conUbicacion = propiedades.filter((p) => p.lat != null && p.lng != null)

  const conteoPorTipo = propiedades.reduce<Record<string, number>>((acc, p) => {
    acc[p.tipo] = (acc[p.tipo] || 0) + 1
    return acc
  }, {})

  function buscar() {
    const params = new URLSearchParams()
    params.set('operacion', operacion)
    if (tipo) params.set('tipo', tipo)
    navigate(`/propiedades?${params.toString()}`)
  }

  return (
    <div>
      {/* Hero */}
      <section className="relative bg-petroleo text-blancoRoto overflow-hidden">
        {fotoPortada && (
          <>
            <img src={fotoPortada} alt="" className="absolute inset-0 w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/55 to-black/75" />
          </>
        )}
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-24 text-center">
          <p className="text-xs uppercase tracking-[0.2em] text-blancoRoto/70 mb-3">Posadas · Misiones</p>
          <h1 className="font-display text-3xl sm:text-5xl leading-tight max-w-3xl mx-auto">
            Encontrá tu próxima propiedad en Posadas
          </h1>
          <p className="mt-4 text-blancoRoto/85 max-w-xl mx-auto">
            Más de quince años de trayectoria. Gestión eficiente, transparente y cercana.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link to="/propiedades" className="bg-blancoRoto text-petroleo font-semibold px-5 py-2.5 rounded-lg hover:brightness-95 transition">
              Ver todas las propiedades
            </Link>
            <Link to="/tasaciones" className="border border-blancoRoto/70 text-blancoRoto font-semibold px-5 py-2.5 rounded-lg hover:bg-white/10 transition">
              Tasar mi propiedad
            </Link>
          </div>

          {/* Buscador */}
          <div className="mt-8 bg-white rounded-xl shadow-lg p-3 flex flex-col sm:flex-row gap-2 max-w-2xl mx-auto text-petroleo">
            <div className="flex bg-crema rounded-lg p-1 shrink-0">
              {(['venta', 'alquiler'] as const).map((op) => (
                <button
                  key={op}
                  onClick={() => setOperacion(op)}
                  className={`px-4 py-2 rounded-md text-sm font-semibold transition-colors ${
                    operacion === op ? 'bg-petroleo text-white' : 'text-petroleo/70'
                  }`}
                >
                  {op === 'venta' ? 'Comprar' : 'Alquilar'}
                </button>
              ))}
            </div>
            <select
              value={tipo}
              onChange={(e) => setTipo(e.target.value)}
              className="flex-1 border border-crema rounded-lg px-3 py-2 text-sm"
            >
              <option value="">Todos los tipos</option>
              {Object.entries(TIPO_LABEL).map(([valor, label]) => (
                <option key={valor} value={valor}>{label}</option>
              ))}
            </select>
            <button
              onClick={buscar}
              className="bg-acero text-petroleo font-semibold px-5 py-2 rounded-lg flex items-center justify-center gap-2 hover:brightness-105 transition"
            >
              <Search size={16} /> Buscar
            </button>
          </div>

        </div>
      </section>

      {/* Contadores */}
      <section className="border-b border-crema">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
          {[
            [String(propiedades.length), 'Propiedades disponibles'],
            [String(enVenta.length), 'En venta'],
            [String(enAlquiler.length), 'En alquiler'],
            ['+15', 'Años de trayectoria'],
          ].map(([n, label]) => (
            <div key={label}>
              <p className="font-display text-3xl text-petroleo">{n}</p>
              <p className="text-xs text-petroleo/60 uppercase tracking-wide mt-1">{label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Filtros por tipo */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        <div className="flex flex-wrap gap-3">
          {Object.entries(TIPO_LABEL).map(([valor, label]) => (
            <button
              key={valor}
              onClick={() => navigate(`/propiedades?tipo=${valor}`)}
              className="border border-crema rounded-full px-4 py-2 text-sm hover:border-acero hover:bg-crema/50 transition-colors"
            >
              {label} <span className="text-petroleo/50">({conteoPorTipo[valor] || 0})</span>
            </button>
          ))}
        </div>
      </section>

      {/* Destacadas */}
      {destacadas.length > 0 && (
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <div className="flex items-center justify-between mb-5">
            <h2 className="font-display text-2xl text-petroleo">Propiedades destacadas</h2>
            <a href="/propiedades" className="text-sm text-acero hover:underline">Ver todas →</a>
          </div>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {destacadas.map((p: Propiedad) => <PropiedadCard key={p.id} p={p} />)}
          </div>
        </section>
      )}

      {/* Mapa */}
      {conUbicacion.length > 0 && (
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8 pb-16">
          <h2 className="font-display text-2xl text-petroleo mb-5">Dónde están nuestras propiedades</h2>
          <div className="rounded-xl overflow-hidden border border-crema h-96">
            <MapContainer
              center={[conUbicacion[0].lat!, conUbicacion[0].lng!]}
              zoom={12}
              style={{ height: '100%', width: '100%' }}
            >
              <TileLayer
                attribution='&copy; OpenStreetMap contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              {conUbicacion.map((p) => (
                <Marker key={p.id} position={[p.lat!, p.lng!]}>
                  <Popup>
                    <a href={urlPropiedad(p)} className="font-semibold">{p.direccion}</a>
                  </Popup>
                </Marker>
              ))}
            </MapContainer>
          </div>
        </section>
      )}

      {/* Equipo */}
      <section className="bg-crema/40 border-y border-crema">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 grid md:grid-cols-2 gap-10 items-center">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-petroleo/60 mb-2">Quiénes somos</p>
            <h2 className="font-display text-2xl text-petroleo mb-3">Un equipo con mirada tecnológica y operativa</h2>
            <p className="text-petroleo/80 leading-relaxed">
              Gutleber & Co. es un grupo dedicado a los bienes raíces en Posadas, con más de quince años de trayectoria.
              Cada alquiler, venta y administración se apoya en procesos ordenados y herramientas propias, para que
              propietarios e inquilinos sepan en todo momento en qué punto está su operación.
            </p>
            <p className="mt-4 text-sm text-petroleo/70 flex items-center gap-2">
              <BadgeCheck size={18} className="text-petroleo" /> Corredora responsable: {EMPRESA.responsable} · {EMPRESA.matricula}
            </p>
            <Link to="/nosotros" className="inline-block mt-4 text-sm font-semibold text-petroleo underline underline-offset-4">Conocé más sobre nosotros</Link>
          </div>
          <div className="bg-white rounded-xl border border-crema p-6">
            <h3 className="font-display text-xl text-petroleo mb-1">¿Tenés una propiedad?</h3>
            <p className="text-sm text-petroleo/70 mb-4">
              La tasamos, la publicamos y, si la alquilás, la administramos: cobros, ajustes por índice y liquidaciones con información en línea.
            </p>
            <Link to="/tasaciones" className="inline-flex items-center gap-2 bg-petroleo text-white font-semibold px-4 py-2.5 rounded-lg hover:brightness-110 transition">
              <HomeIcon size={16} /> Pedir una tasación
            </Link>
          </div>
        </div>
      </section>

      {/* Contacto */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
        <h2 className="font-display text-2xl text-petroleo mb-1">¿Necesitás ayuda?</h2>
        <p className="text-petroleo/70 mb-6">Contanos qué estás buscando y te respondemos a la brevedad.</p>
        <div className="grid sm:grid-cols-3 gap-4">
          <a href={waLink(whatsapp, 'Hola! Quiero hacer una consulta.')} target="_blank" rel="noopener noreferrer"
            className="border border-crema rounded-xl p-5 hover:border-petroleo transition-colors">
            <MessageCircle size={20} className="text-petroleo mb-2" />
            <p className="font-semibold text-petroleo">WhatsApp</p>
            <p className="text-sm text-petroleo/70">{telefono}</p>
          </a>
          <a href={`mailto:${config?.contacto_email || EMPRESA.email}`} className="border border-crema rounded-xl p-5 hover:border-petroleo transition-colors">
            <Mail size={20} className="text-petroleo mb-2" />
            <p className="font-semibold text-petroleo">Email</p>
            <p className="text-sm text-petroleo/70 break-all">{config?.contacto_email || EMPRESA.email}</p>
          </a>
          <a href={EMPRESA.mapsUrl} target="_blank" rel="noopener noreferrer" className="border border-crema rounded-xl p-5 hover:border-petroleo transition-colors">
            <MapPin size={20} className="text-petroleo mb-2" />
            <p className="font-semibold text-petroleo">Oficina</p>
            <p className="text-sm text-petroleo/70">{EMPRESA.direccion} · {EMPRESA.ciudad}</p>
          </a>
        </div>
      </section>
    </div>
  )
}
