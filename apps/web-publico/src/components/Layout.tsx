import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import AvisoCookies from './AvisoCookies'
import { evento, escucharClicsWhatsApp } from '../lib/pixel'

let escuchando = false
import { useQuery } from '@tanstack/react-query'
import { Menu, X, MessageCircle, Instagram } from 'lucide-react'
import { getConfig, waLink } from '../lib/api'
import { EMPRESA } from '../lib/empresa'

const NAV = [
  { to: '/propiedades', label: 'Propiedades' },
  { to: '/tasaciones', label: 'Tasaciones' },
  { to: '/servicios', label: 'Servicios' },
  { to: '/nosotros', label: 'Nosotros' },
  { to: '/contacto', label: 'Contacto' },
]
// El pie lleva además las secciones secundarias
const NAV_PIE = [...NAV, { to: '/preguntas-frecuentes', label: 'Preguntas frecuentes' }, { to: '/blog', label: 'Blog' }]

export default function Layout() {
  const [menuAbierto, setMenuAbierto] = useState(false)
  const location = useLocation()
  // Medición (solo si aceptó cookies): una visita por página y los toques a WhatsApp
  useEffect(() => { if (!escuchando) { escuchando = true; escucharClicsWhatsApp() } }, [])
  useEffect(() => { evento('PageView') }, [location.pathname])
  const { data: config } = useQuery({ queryKey: ['config'], queryFn: getConfig })

  const whatsapp = config?.contacto_whatsapp || '5493764716705'
  const waHref = waLink(whatsapp, 'Hola! Quiero más información sobre sus propiedades.')

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-petroleo text-blancoRoto sticky top-0 z-40 shadow-sm">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center shrink-0">
            <img src="/logo-horizontal.svg" alt="Gutleber & Co." className="h-8 w-auto" />
          </Link>

          <nav className="hidden md:flex items-center gap-6">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `text-sm transition-colors hover:text-acero ${isActive ? 'text-acero font-semibold' : 'text-blancoRoto/90'}`
                }
              >
                {item.label}
              </NavLink>
            ))}
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 bg-acero text-petroleo text-sm font-semibold px-3 py-1.5 rounded-full hover:brightness-110 transition"
            >
              <MessageCircle size={16} /> WhatsApp
            </a>
          </nav>

          <button className="md:hidden" onClick={() => setMenuAbierto((v) => !v)} aria-label="Abrir menú">
            {menuAbierto ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>

        {menuAbierto && (
          <nav className="md:hidden bg-petroleo border-t border-acero/20 px-4 py-3 flex flex-col gap-3">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMenuAbierto(false)}
                className={({ isActive }) => `text-sm ${isActive ? 'text-acero font-semibold' : 'text-blancoRoto/90'}`}
              >
                {item.label}
              </NavLink>
            ))}
            <a href={waHref} target="_blank" rel="noopener noreferrer" className="text-acero text-sm font-semibold">
              WhatsApp
            </a>
          </nav>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="bg-petroleo text-blancoRoto/80 mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 grid gap-8 sm:grid-cols-3">
          <div>
            <img src="/logo-horizontal.svg" alt="Gutleber & Co." className="h-7 w-auto mb-3" />
            <p className="text-sm">Bienes Raíces — Posadas, Misiones.</p>
            <p className="text-xs mt-3 text-blancoRoto/60 leading-relaxed">
              Corredora responsable: Cintia Gutleber<br />
              Corredora Pública Inmobiliaria · Mat. CCPIM N° 56
            </p>
          </div>
          <div>
            <h3 className="text-blancoRoto font-semibold mb-2 text-sm uppercase tracking-wide">Navegación</h3>
            <ul className="space-y-1.5 text-sm">
              {NAV_PIE.map((item) => (
                <li key={item.to}>
                  <Link to={item.to} className="hover:text-acero transition-colors">{item.label}</Link>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-blancoRoto font-semibold mb-2 text-sm uppercase tracking-wide">Contacto</h3>
            <ul className="space-y-1.5 text-sm">
              <li>
                <a href={waHref} target="_blank" rel="noopener noreferrer" className="hover:text-acero transition-colors flex items-center gap-1.5">
                  <MessageCircle size={14} /> {config?.contacto_telefono || '+54 9 3764 71-6705'}
                </a>
              </li>
              <li><a href={`mailto:${config?.contacto_email || EMPRESA.email}`} className="hover:text-acero transition-colors">{config?.contacto_email || EMPRESA.email}</a></li>
              <li>
                <a href={EMPRESA.mapsUrl} target="_blank" rel="noopener noreferrer" className="hover:text-acero transition-colors">
                  {EMPRESA.direccion} · {EMPRESA.ciudad}
                </a>
              </li>
              <li>
                <a
                  href={`https://instagram.com/${config?.instagram_usuario || 'gutleberyco'}`}
                  target="_blank" rel="noopener noreferrer"
                  className="hover:text-acero transition-colors flex items-center gap-1.5"
                >
                  <Instagram size={14} /> @{config?.instagram_usuario || 'gutleberyco'}
                </a>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-blancoRoto/10 text-xs py-5 px-4 text-center space-y-2 text-blancoRoto/60">
          <p className="space-x-3">
            <Link to="/terminos" className="hover:text-acero">Términos y condiciones</Link>
            <Link to="/privacidad" className="hover:text-acero">Privacidad y cookies</Link>
            <a href={EMPRESA.defensaConsumidor} target="_blank" rel="noopener noreferrer" className="hover:text-acero">Defensa del Consumidor</a>
          </p>
          <p>
            © {new Date().getFullYear()} {EMPRESA.nombre} · {EMPRESA.responsable}, Corredora Pública Inmobiliaria {EMPRESA.matricula} · CUIT {EMPRESA.cuit}
          </p>
          <p className="max-w-3xl mx-auto text-[10px] leading-relaxed text-blancoRoto/40">
            La Agencia de Acceso a la Información Pública, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de
            atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas
            vigentes en materia de protección de datos personales.
          </p>
        </div>
      </footer>
      <AvisoCookies />

      <a
        href={waHref}
        target="_blank"
        rel="noopener noreferrer"
        className="fixed bottom-5 right-5 z-50 bg-[#25D366] text-white rounded-full p-3.5 shadow-lg hover:scale-105 transition"
        aria-label="Escribinos por WhatsApp"
      >
        <MessageCircle size={26} />
      </a>
    </div>
  )
}
