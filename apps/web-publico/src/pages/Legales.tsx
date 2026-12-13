import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { EMPRESA } from '../lib/empresa'

const Seccion = ({ titulo, children }: { titulo: string; children: ReactNode }) => (
  <section className="mt-8">
    <h2 className="font-display text-xl text-petroleo mb-2">{titulo}</h2>
    <div className="text-petroleo/80 leading-relaxed space-y-3 text-sm">{children}</div>
  </section>
)

const Pie = () => (
  <p className="mt-10 text-xs text-petroleo/50">
    Última actualización: noviembre de 2026. Responsable: {EMPRESA.responsable} — CUIT {EMPRESA.cuit} — {EMPRESA.direccion}, {EMPRESA.ciudad} — {EMPRESA.email}.
  </p>
)

export function Terminos() {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
      <h1 className="font-display text-3xl text-petroleo">Términos y condiciones</h1>
      <Seccion titulo="1. Sobre este sitio">
        <p>Este sitio es operado por {EMPRESA.nombre}, con domicilio en {EMPRESA.direccion}, {EMPRESA.ciudad}. La corredora responsable es {EMPRESA.responsable}, Corredora Pública Inmobiliaria ({EMPRESA.matricula}). Al navegar el sitio aceptás estos términos.</p>
      </Seccion>
      <Seccion titulo="2. Información de las propiedades">
        <p id="propiedades">Las publicaciones tienen carácter informativo y no constituyen una oferta vinculante. Las medidas, superficies, características y fotografías son aproximadas y provistas por los propietarios. Los precios, condiciones y la disponibilidad están sujetos a confirmación y pueden cambiar sin previo aviso.</p>
        <p>Antes de cualquier operación, recomendamos visitar la propiedad y verificar la documentación correspondiente.</p>
      </Seccion>
      <Seccion titulo="3. Consultas y comunicaciones">
        <p>Las consultas realizadas por WhatsApp, email o los formularios del sitio se responden en el horario de atención. El envío de una consulta no genera obligación para ninguna de las partes.</p>
      </Seccion>
      <Seccion titulo="4. Honorarios">
        <p>Los honorarios profesionales por intermediación, tasación o administración se informan antes de cada operación, conforme a la normativa vigente en la Provincia de Misiones.</p>
      </Seccion>
      <Seccion titulo="5. Propiedad intelectual">
        <p>La marca {EMPRESA.nombre}, los textos, diseños y fotografías de este sitio no pueden reproducirse sin autorización.</p>
      </Seccion>
      <Seccion titulo="6. Defensa del consumidor">
        <p>Si sos consumidor, podés realizar consultas o reclamos ante la autoridad de Defensa del Consumidor: <a className="underline" href={EMPRESA.defensaConsumidor} target="_blank" rel="noopener noreferrer">formulario de reclamos de Defensa del Consumidor</a>.</p>
      </Seccion>
      <p className="mt-6 text-sm">Ver también la <Link to="/privacidad" className="underline">política de privacidad</Link>.</p>
      <Pie />
    </div>
  )
}

export function Privacidad() {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
      <h1 className="font-display text-3xl text-petroleo">Política de privacidad y cookies</h1>
      <Seccion titulo="1. Qué datos usamos">
        <p>Solo los datos que nos enviás al hacer una consulta (nombre, teléfono, email y el contenido de tu mensaje) y, si sos cliente, los necesarios para la gestión de tu operación o contrato.</p>
      </Seccion>
      <Seccion titulo="2. Para qué los usamos">
        <p>Para responder tus consultas, coordinar visitas, gestionar contratos de alquiler, cobros y liquidaciones, y enviarte avisos relacionados con tu operación (por ejemplo, recordatorios de vencimiento o ajustes). No vendemos ni cedemos tus datos a terceros con fines comerciales.</p>
      </Seccion>
      <Seccion titulo="3. Tus derechos">
        <p>Podés solicitar el acceso, la rectificación o la supresión de tus datos escribiendo a {EMPRESA.email}. El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley N° 25.326.</p>
        <p>La Agencia de Acceso a la Información Pública, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.</p>
      </Seccion>
      <Seccion titulo="4. Cookies">
        <p>Si aceptás las cookies de medición en el aviso del sitio, usamos el píxel de Meta (Facebook / Instagram) y su API de conversiones para saber qué propiedades se miran, qué búsquedas se hacen y cuándo alguien nos escribe por WhatsApp, y así mejorar nuestros anuncios. Meta puede asociar esa información a tu cuenta según su propia política de privacidad. Si no aceptás, no se carga ni se envía nada de esto. Podés cambiar tu elección borrando los datos de este sitio en tu navegador.</p>
        <p>Además, el sitio puede guardar en tu navegador información técnica necesaria para su funcionamiento. Los mapas se cargan desde OpenStreetMap, que puede registrar datos técnicos de la conexión.</p>
      </Seccion>
      <Pie />
    </div>
  )
}
