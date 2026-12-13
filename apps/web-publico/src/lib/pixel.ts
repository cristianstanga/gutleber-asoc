/**
 * Píxel de Meta + API de conversiones (gutleberyco.com).
 *
 * - Solo se carga si la persona acepta las cookies de medición (aviso abajo de todo).
 * - Cada evento se manda dos veces con el mismo event_id: desde el navegador (píxel) y desde
 *   nuestro servidor (API de conversiones). Meta los une, así no se pierden por bloqueadores ni iPhone.
 * - content_ids = id de la propiedad = mismo id que el catálogo de WhatsApp/Meta.
 */
export const PIXEL_ID = '1632336601543491'
const CLAVE_CONSENTIMIENTO = 'gyc-cookies'

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue?: unknown[]; loaded?: boolean; version?: string; push?: unknown }
declare global { interface Window { fbq?: Fbq; _fbq?: Fbq } }

export function consentimiento(): 'si' | 'no' | null {
  try { const v = localStorage.getItem(CLAVE_CONSENTIMIENTO); return v === 'si' || v === 'no' ? v : null } catch { return null }
}
export function guardarConsentimiento(v: 'si' | 'no') {
  try { localStorage.setItem(CLAVE_CONSENTIMIENTO, v) } catch { /* sin almacenamiento */ }
  if (v === 'si') cargarPixel()
}

let cargado = false
function cargarPixel() {
  if (cargado || typeof window === 'undefined') return
  cargado = true
  /* Código oficial de Meta (equivalente), sin el PageView automático: lo mandamos por ruta */
  const n: Fbq = function (...args: unknown[]) {
    if (n.callMethod) n.callMethod(...args)
    else n.queue!.push(args)
  } as Fbq
  if (!window.fbq) {
    window.fbq = n; window._fbq = n
    n.push = n; n.loaded = true; n.version = '2.0'; n.queue = []
    const s = document.createElement('script')
    s.async = true
    s.src = 'https://connect.facebook.net/en_US/fbevents.js'
    document.head.appendChild(s)
  }
  window.fbq!('init', PIXEL_ID)
}

function leerCookie(nombre: string): string | undefined {
  return document.cookie.split('; ').find((c) => c.startsWith(`${nombre}=`))?.split('=')[1]
}

/** Manda un evento (píxel + servidor). Sin consentimiento no hace nada. */
export function evento(nombre: string, datos: Record<string, unknown> = {}, personalizado = false) {
  if (consentimiento() !== 'si') return
  cargarPixel()
  const eventId = `${nombre}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  window.fbq?.(personalizado ? 'trackCustom' : 'track', nombre, datos, { eventID: eventId })
  // API de conversiones (desde nuestro servidor)
  fetch('/api/public/evento', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      nombre, eventId, datos, url: window.location.href,
      fbp: leerCookie('_fbp'), fbc: leerCookie('_fbc'),
    }),
  }).catch(() => {})
}

// ── Contexto de la página actual (para saber qué propiedad estaba mirando al tocar WhatsApp) ──
let propiedadActual: { id: string; valor?: number; moneda?: string; operacion?: string } | null = null
export function setPropiedadActual(p: typeof propiedadActual) { propiedadActual = p }

/**
 * Toques a cualquier link de WhatsApp del sitio:
 *  - wa.me/?text=…            → "Compartir" (personalizado)
 *  - en /propietarios o /tasaciones → "Lead" (propietario potencial: prioridad para la campaña)
 *  - en una ficha              → "Contact" con la propiedad
 *  - el resto                  → "Contact"
 */
export function escucharClicsWhatsApp() {
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement | null)?.closest?.('a') as HTMLAnchorElement | null
    if (!a?.href || !/^https:\/\/(wa\.me|api\.whatsapp\.com)\//.test(a.href)) return
    const ruta = window.location.pathname
    if (/^https:\/\/wa\.me\/\?text=/.test(a.href)) {
      evento('Compartir', propiedadActual ? { content_ids: [propiedadActual.id], content_type: 'product' } : {}, true)
    } else if (ruta.startsWith('/propietarios') || ruta.startsWith('/tasaciones')) {
      evento('Lead', { content_category: ruta.startsWith('/tasaciones') ? 'tasacion' : 'propietario' })
    } else if (propiedadActual && (ruta.startsWith('/propiedad'))) {
      evento('Contact', {
        content_ids: [propiedadActual.id], content_type: 'product',
        ...(propiedadActual.valor ? { value: propiedadActual.valor, currency: propiedadActual.moneda } : {}),
      })
    } else {
      evento('Contact', { content_category: ruta === '/' ? 'inicio' : ruta.slice(1) })
    }
  }, { capture: true })
}

// Si ya aceptó en una visita anterior, se carga al entrar
if (typeof window !== 'undefined' && consentimiento() === 'si') cargarPixel()
