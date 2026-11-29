import { useState, type ChangeEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MessageCircle } from 'lucide-react'
import { getConfig, waLink, TIPO_LABEL } from '../lib/api'
import { EMPRESA } from '../lib/empresa'

/** Pedido de tasación: arma el mensaje y lo abre en WhatsApp (sin guardar datos en el sitio) */
export default function Tasaciones() {
  const { data: config } = useQuery({ queryKey: ['config'], queryFn: getConfig })
  const whatsapp = config?.contacto_whatsapp || '5493765410765'
  const [f, setF] = useState({ nombre: '', direccion: '', barrio: '', tipo: 'CASA', objetivo: 'Vender', detalle: '' })
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }))

  const mensaje =
    `Hola! Quiero pedir una tasación.\n` +
    `• Nombre: ${f.nombre || '-'}\n` +
    `• Propiedad: ${TIPO_LABEL[f.tipo as keyof typeof TIPO_LABEL]} en ${f.direccion || '-'}${f.barrio ? `, ${f.barrio}` : ''}\n` +
    `• Para: ${f.objetivo}\n` +
    (f.detalle ? `• Detalle: ${f.detalle}\n` : '')
  const listo = f.nombre.trim() && f.direccion.trim()
  const campo = 'w-full border border-crema rounded-lg px-3 py-2 text-sm bg-white'

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 grid md:grid-cols-2 gap-10">
      <div>
        <p className="text-xs uppercase tracking-[0.2em] text-petroleo/60 mb-2">Tasaciones</p>
        <h1 className="font-display text-3xl text-petroleo mb-4">¿Cuánto vale tu propiedad?</h1>
        <p className="text-petroleo/80 leading-relaxed mb-4">
          Hacemos tasaciones profesionales basadas en el mercado real de Posadas y la región, a cargo de corredora matriculada
          ({EMPRESA.responsable}, {EMPRESA.matricula}).
        </p>
        <ul className="text-sm text-petroleo/80 space-y-2 list-disc pl-5">
          <li>Para vender: un valor de publicación realista para cerrar en buenos plazos.</li>
          <li>Para alquilar: el canon de mercado y las condiciones de ajuste recomendadas.</li>
          <li>Si la alquilás con nosotros, la administramos: cobros, ajustes por índice y liquidaciones con información en línea.</li>
        </ul>
      </div>
      <div className="bg-white border border-crema rounded-xl p-6">
        <h2 className="font-display text-xl text-petroleo mb-4">Pedí tu tasación</h2>
        <div className="space-y-3">
          <input className={campo} placeholder="Tu nombre" value={f.nombre} onChange={set('nombre')} />
          <input className={campo} placeholder="Dirección de la propiedad" value={f.direccion} onChange={set('direccion')} />
          <input className={campo} placeholder="Barrio (opcional)" value={f.barrio} onChange={set('barrio')} />
          <div className="grid grid-cols-2 gap-3">
            <select className={campo} value={f.tipo} onChange={set('tipo')}>
              {Object.entries(TIPO_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select className={campo} value={f.objetivo} onChange={set('objetivo')}>
              <option>Vender</option><option>Alquilar</option><option>Conocer su valor</option>
            </select>
          </div>
          <textarea className={campo} rows={3} placeholder="Algo más que quieras contarnos (m², estado, etc.)" value={f.detalle} onChange={set('detalle')} />
          <a
            href={listo ? waLink(whatsapp, mensaje) : undefined}
            target="_blank" rel="noopener noreferrer"
            aria-disabled={!listo}
            className={`w-full font-semibold rounded-lg py-3 flex items-center justify-center gap-2 transition ${listo ? 'bg-[#25D366] text-white hover:brightness-105' : 'bg-crema text-petroleo/40 pointer-events-none'}`}
          >
            <MessageCircle size={18} /> Enviar por WhatsApp
          </a>
          <p className="text-[11px] text-petroleo/50">Se abre WhatsApp con tu consulta lista para enviar. No guardamos estos datos en el sitio.</p>
        </div>
      </div>
    </div>
  )
}
