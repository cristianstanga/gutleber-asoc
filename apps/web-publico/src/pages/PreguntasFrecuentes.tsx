import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Link } from 'react-router-dom'

const PREGUNTAS: [string, string][] = [
  ['¿Qué necesito para alquilar?',
    'En general: DNI vigente, comprobantes de ingresos (últimos recibos de sueldo o constancia de ingresos si sos monotributista o autónomo) y una garantía: propietaria o seguro de caución. Los requisitos exactos dependen de cada propiedad; consultanos por la que te interese.'],
  ['¿Cómo se actualiza el alquiler?',
    'Según lo que establece cada contrato: el índice pactado (ICL o IPC) y la periodicidad (por ejemplo, cada 4 meses). Antes de cada ajuste te informamos el nuevo monto y el período en que rige.'],
  ['¿Cuándo vence el alquiler y cómo pago?',
    'El alquiler vence el día 10 de cada mes (si cae sábado o domingo, el lunes siguiente). Te enviamos un recordatorio a principio de mes por WhatsApp con el monto. Las formas de pago se acuerdan al firmar el contrato.'],
  ['¿Qué pasa si pago después del vencimiento?',
    'A partir del día siguiente al vencimiento corre la mora prevista en el contrato. Si tenés un inconveniente, escribinos antes del vencimiento.'],
  ['Tengo una propiedad, ¿qué incluye la administración?',
    'Cobro mensual al inquilino, liquidación y transferencia al propietario, ajustes por índice según contrato, seguimiento de vencimientos y comunicación con los inquilinos. Cada propietario accede en línea al estado de sus propiedades y liquidaciones.'],
  ['¿Cuánto cuesta tasar mi propiedad?',
    'Escribinos con los datos de la propiedad y te contamos las condiciones. Podés pedirla desde la sección Tasaciones.'],
  ['¿Cómo coordino una visita?',
    'Por WhatsApp, desde el botón de cada propiedad. Te ofrecemos los horarios disponibles y te confirmamos la visita.'],
  ['¿Las medidas y precios publicados son definitivos?',
    'Son orientativos: los provee el propietario y están sujetos a confirmación. Ante cualquier duda, consultanos antes de visitar.'],
]

export default function PreguntasFrecuentes() {
  const [abierta, setAbierta] = useState<number | null>(0)
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
      <h1 className="font-display text-3xl text-petroleo mb-6">Preguntas frecuentes</h1>
      <div className="divide-y divide-crema border-y border-crema">
        {PREGUNTAS.map(([p, r], i) => (
          <div key={p}>
            <button onClick={() => setAbierta(abierta === i ? null : i)} className="w-full flex items-center justify-between py-4 text-left">
              <span className="font-semibold text-petroleo">{p}</span>
              <ChevronDown size={18} className={`text-petroleo/60 transition-transform ${abierta === i ? 'rotate-180' : ''}`} />
            </button>
            {abierta === i && <p className="pb-4 text-petroleo/80 leading-relaxed">{r}</p>}
          </div>
        ))}
      </div>
      <p className="mt-6 text-sm text-petroleo/70">¿No encontrás tu respuesta? <Link to="/contacto" className="underline">Escribinos</Link>.</p>
    </div>
  )
}
