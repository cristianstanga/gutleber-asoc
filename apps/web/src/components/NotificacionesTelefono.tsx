import { useEffect, useState } from 'react'
import { Bell, BellOff, Smartphone, Share, PlusSquare, Loader2, Check } from 'lucide-react'
import { api } from '../lib/api'

const TIPOS: { id: string; texto: string }[] = [
  { id: 'prioridad', texto: '⭐ Prioritarios: compra, propietarios e inversores' },
  { id: 'humano', texto: 'Mensajes en conversaciones atendidas por una persona' },
  { id: 'adjunto', texto: 'Audios, fotos y documentos de clientes' },
  { id: 'visita', texto: 'Pedidos de visita' },
  { id: 'catalogo', texto: 'Consultas nuevas desde el catálogo' },
  { id: 'agente', texto: 'Cuando el agente no puede responder' },
  { id: 'sistema', texto: 'Otros avisos (ajustes, backups)' },
  { id: 'mensaje', texto: 'Cada mensaje nuevo de clientes (aunque lo atienda el agente)' },
]
const APAGADOS = ['mensaje']

function base64ToUint8(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)))
}

const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
const instalada = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true
const soporta = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function nombreEquipo() {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Mac/.test(ua)) return 'Mac'
  return 'Computadora'
}

/** Tarjeta para activar las notificaciones en ESTE teléfono/navegador */
export default function NotificacionesTelefono() {
  const [estado, setEstado] = useState<'cargando' | 'inactivo' | 'activo'>('cargando')
  const [prefs, setPrefs] = useState<Record<string, boolean>>(Object.fromEntries(TIPOS.map((t) => [t.id, !APAGADOS.includes(t.id)])))
  const [abierto, setAbierto] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [msg, setMsg] = useState('')

  async function suscripcionActual() {
    const reg = await navigator.serviceWorker.getRegistration()
    return reg ? reg.pushManager.getSubscription() : null
  }

  useEffect(() => {
    if (!soporta) { setEstado('inactivo'); return }
    ;(async () => {
      const sub = await suscripcionActual()
      if (!sub) { setEstado('inactivo'); return }
      const { data } = await api.post('/push/estado', { endpoint: sub.endpoint })
      if (data.prefs) setPrefs(data.prefs)
      setEstado(data.suscripto ? 'activo' : 'inactivo')
    })().catch(() => setEstado('inactivo'))
  }, [])

  async function activar(nuevasPrefs = prefs) {
    setOcupado(true); setMsg('')
    try {
      const permiso = await Notification.requestPermission()
      if (permiso !== 'granted') { setMsg('No se dio permiso. Revisalo en Configuración → Notificaciones.'); return }
      const reg = await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        const { data } = await api.get('/push/clave')
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64ToUint8(data.clave) })
      }
      await api.post('/push/suscribir', { subscription: sub.toJSON(), prefs: nuevasPrefs, equipo: nombreEquipo() })
      setEstado('activo')
      setMsg('Listo: este teléfono recibe avisos.')
    } catch {
      setMsg('No se pudieron activar. Probá de nuevo.')
    } finally { setOcupado(false) }
  }

  async function desactivar() {
    setOcupado(true)
    try {
      const sub = await suscripcionActual()
      if (sub) { await api.post('/push/desuscribir', { endpoint: sub.endpoint }); await sub.unsubscribe() }
      setEstado('inactivo'); setMsg('')
    } finally { setOcupado(false) }
  }

  async function probar() {
    setOcupado(true)
    try { await api.post('/push/probar'); setMsg('Enviada. Debería llegarte en unos segundos.') }
    finally { setOcupado(false) }
  }

  function cambiarPref(id: string, v: boolean) {
    const nuevas = { ...prefs, [id]: v }
    setPrefs(nuevas)
    if (estado === 'activo') activar(nuevas)
  }

  if (estado === 'cargando') return null

  // iPhone sin instalar: primero hay que agregarla a la pantalla de inicio
  if (esIOS && !instalada) {
    return (
      <div className="card p-4 flex gap-3 items-start">
        <Smartphone size={20} className="text-carbon shrink-0 mt-0.5" />
        <div className="text-sm text-carbon">
          <p className="font-medium">Instalá el panel en este iPhone para recibir avisos</p>
          <p className="text-xs text-piedra mt-1 leading-relaxed">
            Tocá <Share size={12} className="inline -mt-0.5" /> <b>Compartir</b> abajo en Safari → <PlusSquare size={12} className="inline -mt-0.5" /> <b>Agregar a pantalla de inicio</b>.
            Después abrí el panel desde ese ícono y activá las notificaciones acá.
          </p>
        </div>
      </div>
    )
  }

  if (!soporta) return null

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {estado === 'activo' ? <Bell size={18} className="text-green-600 shrink-0" /> : <BellOff size={18} className="text-piedra shrink-0" />}
          <div className="min-w-0">
            <p className="text-sm font-medium text-carbon">
              {estado === 'activo' ? 'Notificaciones activas en este equipo' : 'Recibí avisos en este equipo'}
            </p>
            <p className="text-xs text-piedra">Cuando un cliente necesita que lo atiendan, te llega una notificación.</p>
          </div>
        </div>
        {estado === 'activo' ? (
          <button onClick={() => setAbierto(!abierto)} className="btn-secondary text-xs shrink-0">Configurar</button>
        ) : (
          <button onClick={() => activar()} disabled={ocupado} className="btn-primary text-xs shrink-0 flex items-center gap-1.5">
            {ocupado ? <Loader2 size={12} className="animate-spin" /> : <Bell size={12} />} Activar
          </button>
        )}
      </div>

      {estado === 'activo' && abierto && (
        <div className="mt-3 pt-3 border-t border-crema space-y-2">
          {TIPOS.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm text-carbon cursor-pointer">
              <input type="checkbox" checked={APAGADOS.includes(t.id) ? prefs[t.id] === true : prefs[t.id] !== false} onChange={(e) => cambiarPref(t.id, e.target.checked)} className="accent-carbon" />
              {t.texto}
            </label>
          ))}
          <div className="flex gap-2 pt-2">
            <button onClick={probar} disabled={ocupado} className="btn-secondary text-xs">Mandar una de prueba</button>
            <button onClick={desactivar} disabled={ocupado} className="text-xs text-red-600 hover:underline">Desactivar en este equipo</button>
          </div>
        </div>
      )}
      {msg && <p className="text-xs text-piedra mt-2 flex items-center gap-1"><Check size={12} /> {msg}</p>}
    </div>
  )
}
