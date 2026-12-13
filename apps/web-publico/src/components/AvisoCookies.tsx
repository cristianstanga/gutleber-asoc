import { useState } from 'react'
import { Link } from 'react-router-dom'
import { consentimiento, guardarConsentimiento } from '../lib/pixel'

/** Aviso de cookies de medición (píxel de Meta). Hasta que acepte, no se mide nada. */
export default function AvisoCookies() {
  const [visible, setVisible] = useState(() => consentimiento() === null)
  if (!visible) return null
  const elegir = (v: 'si' | 'no') => { guardarConsentimiento(v); setVisible(false) }
  return (
    <div className="fixed bottom-0 inset-x-0 z-50 p-3 sm:p-4">
      <div className="max-w-3xl mx-auto bg-white border border-crema shadow-lg rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <p className="text-xs text-petroleo/80 leading-relaxed flex-1">
          Usamos cookies para medir cómo se usa el sitio y mejorar nuestros anuncios (Meta).
          Podés aceptarlas o seguir navegando sin ellas. <Link to="/privacidad" className="underline">Más información</Link>.
        </p>
        <div className="flex gap-2 shrink-0">
          <button onClick={() => elegir('no')} className="text-xs px-3 py-2 rounded-lg border border-crema text-petroleo/70 hover:text-petroleo">No, gracias</button>
          <button onClick={() => elegir('si')} className="text-xs px-4 py-2 rounded-lg bg-petroleo text-white font-semibold">Aceptar</button>
        </div>
      </div>
    </div>
  )
}
