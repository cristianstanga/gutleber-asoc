import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MessageCircle, Check, BadgeCheck, LineChart, BellRing, FileText, Smartphone, RefreshCw } from 'lucide-react'
import { getConfig, waLink } from '../lib/api'
import { EMPRESA } from '../lib/empresa'

const PASOS = [
  ['Tasación', 'Valuamos tu propiedad según el mercado real de Posadas.'],
  ['Publicación', 'Fotos, placas para redes, sitio web y difusión por WhatsApp.'],
  ['Inquilino', 'Coordinamos visitas y verificamos requisitos y garantías.'],
  ['Contrato', 'Redactado según la normativa vigente, con índice y ajustes pactados.'],
  ['Cobro mensual', 'Recordatorios automáticos al inquilino y seguimiento de cada pago.'],
  ['Liquidación', 'Te transferimos y te avisamos al instante, con el detalle de cada concepto.'],
]

function Bloque({ icono, titulo, children, img, alt, invertido, angosta }: {
  icono: ReactNode; titulo: string; children: ReactNode; img: string; alt: string; invertido?: boolean; angosta?: boolean
}) {
  return (
    <div className={`grid md:grid-cols-2 gap-8 md:gap-12 items-center ${invertido ? 'md:[&>*:first-child]:order-2' : ''}`}>
      <div>
        <div className="w-10 h-10 rounded-full bg-petroleo text-blancoRoto flex items-center justify-center mb-3">{icono}</div>
        <h3 className="font-display text-2xl text-petroleo mb-3">{titulo}</h3>
        <div className="text-petroleo/80 leading-relaxed space-y-3">{children}</div>
      </div>
      <figure className={angosta ? 'max-w-xs mx-auto w-full' : ''}>
        <img src={img} alt={alt} loading="lazy" className="w-full rounded-xl border border-crema shadow-lg" />
      </figure>
    </div>
  )
}

const Item = ({ children }: { children: ReactNode }) => (
  <li className="flex items-start gap-2"><Check size={16} className="text-petroleo mt-1 shrink-0" /> <span>{children}</span></li>
)

export default function Propietarios() {
  // Página privada: solo se comparte por link. Se le pide a los buscadores que no la indexen.
  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    return () => { document.head.removeChild(meta) }
  }, [])

  const { data: config } = useQuery({ queryKey: ['config'], queryFn: getConfig })
  const whatsapp = config?.contacto_whatsapp || '5493765410765'
  const waHref = waLink(whatsapp, 'Hola! Tengo una propiedad y me interesa que la administren. ¿Me cuentan cómo trabajan?')

  return (
    <div>
      {/* Hero */}
      <section className="bg-petroleo text-blancoRoto">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 grid md:grid-cols-2 gap-10 items-center">
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-blancoRoto/60 mb-3">Para propietarios</p>
            <h1 className="font-display text-3xl sm:text-4xl leading-tight">
              Tu propiedad, administrada con información en tiempo real
            </h1>
            <p className="mt-4 text-blancoRoto/80 leading-relaxed">
              Cobros, ajustes por índice y liquidaciones con trazabilidad completa. Sabés en todo momento qué pasó con tu
              alquiler, sin tener que llamar a nadie para preguntar.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a href={waHref} target="_blank" rel="noopener noreferrer"
                className="bg-blancoRoto text-petroleo font-semibold px-5 py-2.5 rounded-lg flex items-center gap-2 hover:brightness-95 transition">
                <MessageCircle size={17} /> Quiero que administren mi propiedad
              </a>
              <Link to="/tasaciones" className="border border-blancoRoto/60 font-semibold px-5 py-2.5 rounded-lg hover:bg-white/10 transition">
                Pedir una tasación
              </Link>
            </div>
          </div>
          <img src="/img-propietarios/panel-resumen.jpg" alt="Panel del propietario con sus propiedades" className="rounded-xl shadow-2xl border border-white/10" />
        </div>
      </section>

      {/* Cómo trabajamos */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
        <h2 className="font-display text-2xl text-petroleo mb-8 text-center">Cómo trabajamos</h2>
        <ol className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {PASOS.map(([t, d], i) => (
            <li key={t} className="border border-crema rounded-xl p-5">
              <span className="text-xs font-semibold text-petroleo/50">PASO {i + 1}</span>
              <p className="font-display text-lg text-petroleo mt-1">{t}</p>
              <p className="text-sm text-petroleo/70 mt-1">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Lo que ves */}
      <section className="bg-crema/40 border-y border-crema">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 space-y-16">
          <h2 className="font-display text-2xl text-petroleo text-center">Lo que ves como propietario</h2>

          <Bloque icono={<LineChart size={18} />} titulo="El estado de cada propiedad, mes a mes"
            img="/img-propietarios/panel-analisis.jpg" alt="Análisis de una propiedad: flujo de caja y próximo ajuste">
            <p>Con tu usuario entrás a tu panel y ves todas tus propiedades: inquilino, alquiler vigente, vigencia del contrato y si el pago del mes está al día.</p>
            <ul className="space-y-1.5">
              <Item>Flujo de caja: lo cobrado y lo transferido a tu cuenta, mes a mes.</Item>
              <Item>Lo que está por acreditarse, siempre a la vista.</Item>
              <Item>La fecha del próximo ajuste y el índice que corresponde.</Item>
            </ul>
          </Bloque>

          <Bloque icono={<BellRing size={18} />} titulo="Te enterás sin preguntar" invertido angosta
            img="/img-propietarios/whatsapp.jpg" alt="Avisos por WhatsApp de cobro y transferencia">
            <p>Cuando el inquilino paga, te llega un WhatsApp. Cuando te transferimos, otro, con el detalle: alquiler cobrado, honorarios y total transferido.</p>
            <ul className="space-y-1.5">
              <Item>Aviso de cobro del alquiler.</Item>
              <Item>Aviso de transferencia con el desglose.</Item>
              <Item>Todo queda registrado en tu panel.</Item>
            </ul>
          </Bloque>

          <Bloque icono={<FileText size={18} />} titulo="Resumen y liquidaciones en PDF"
            img="/img-propietarios/resumen-pdf.jpg" alt="Resumen de propiedad en PDF">
            <p>Descargás un resumen de cada propiedad con el detalle de los últimos meses: cobrado, honorarios, neto, transferido y saldo, más el comportamiento de pago del inquilino.</p>
            <p>Ideal para tu contador o para tener todo ordenado.</p>
          </Bloque>

          <Bloque icono={<RefreshCw size={18} />} titulo="Ajustes según contrato, sin olvidos" invertido angosta
            img="/img-propietarios/panel-celular.jpg" alt="Panel del propietario en el celular">
            <p>El sistema calcula cada ajuste con el índice oficial (ICL del Banco Central o IPC del INDEC) según las fechas de tu contrato, lo revisamos y le informamos al inquilino el nuevo monto con anticipación.</p>
            <p className="flex items-center gap-2 text-sm"><Smartphone size={16} /> Y todo esto lo ves también desde el celular.</p>
          </Bloque>

          <p className="text-center text-xs text-petroleo/50">Las imágenes muestran el sistema con datos de ejemplo.</p>
        </div>
      </section>

      {/* Confianza + CTA */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 py-14 text-center">
        <BadgeCheck size={28} className="text-petroleo mx-auto mb-3" />
        <h2 className="font-display text-2xl text-petroleo">Respaldo profesional</h2>
        <p className="text-petroleo/80 mt-3 leading-relaxed">
          Más de quince años de trayectoria en Posadas. Corredora responsable: {EMPRESA.responsable}, Corredora Pública
          Inmobiliaria ({EMPRESA.matricula}). Los honorarios se informan antes de empezar, sin sorpresas.
        </p>
        <a href={waHref} target="_blank" rel="noopener noreferrer"
          className="mt-7 inline-flex items-center gap-2 bg-[#25D366] text-white font-semibold px-6 py-3 rounded-lg hover:brightness-105 transition">
          <MessageCircle size={18} /> Hablemos de tu propiedad
        </a>
        <p className="mt-3 text-sm text-petroleo/60">O visitanos en {EMPRESA.direccion}, {EMPRESA.ciudad}.</p>
      </section>
    </div>
  )
}
