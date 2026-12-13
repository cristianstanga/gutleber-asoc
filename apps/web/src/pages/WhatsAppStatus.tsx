import { useQuery } from '@tanstack/react-query'
import { Wifi, WifiOff, FlaskConical, RefreshCw } from 'lucide-react'
import { api } from '../lib/api'

interface WAStatus { connected: boolean; phoneNumberId: string | null; modoPrueba: string | null }
interface Plantilla { nombre: string; idioma: string; estado: string; categoria: string; texto: string }

const ESTADO: Record<string, { texto: string; clase: string }> = {
  APPROVED: { texto: 'Aprobada', clase: 'bg-green-100 text-green-800' },
  PENDING: { texto: 'En revisión', clase: 'bg-amber-100 text-amber-800' },
  REJECTED: { texto: 'Rechazada', clase: 'bg-red-100 text-red-800' },
  PAUSED: { texto: 'Pausada', clase: 'bg-red-100 text-red-800' },
  DISABLED: { texto: 'Deshabilitada', clase: 'bg-red-100 text-red-800' },
}

/** Para qué se usa cada plantilla (las que no figuran acá no las manda el sistema). */
const USO: Record<string, string> = {
  gutleber_aviso_cobro: 'Aviso de cobro del mes con PDF (botón "Enviar aviso")',
  gutleber_vence_hoy_v2: 'Recordatorio el día de vencimiento, 9 hs',
  gutleber_vence_hoy: 'Respaldo del recordatorio de vencimiento',
  gutleber_estado_deuda: 'Día de vencimiento, si arrastra meses impagos',
  gutleber_impago_propietario: 'Al propietario, si el inquilino no pagó',
  gutleber_recibo_pdf: 'Recibo con el PDF adjunto',
  gutleber_recibo: 'Respaldo del recibo (saludo + PDF aparte)',
  gutleber_pago_cobrado: 'Al propietario: se cobró el alquiler',
  gutleber_transferencia: 'Al propietario: transferencia procesada',
  gutleber_ajuste_alquiler_v2: 'Ajuste por índice aplicado',
  gutleber_visita_confirmada: 'Visita confirmada',
  gutleber_resumen_cuatrimestral: 'Resumen cuatrimestral al propietario',
  gutleber_contacto: 'Iniciar conversación desde el CRM',
  gutleber_alerta_interna: 'Avisos al equipo (Cintia / Cristian)',
}

export default function WhatsAppStatus() {
  const { data: status } = useQuery<WAStatus>({
    queryKey: ['wa-status'],
    queryFn: () => api.get('/whatsapp/status').then((r) => r.data),
  })
  const { data: plantillas = [], isFetching, refetch, error } = useQuery<Plantilla[]>({
    queryKey: ['wa-plantillas'],
    queryFn: () => api.get('/whatsapp/templates').then((r) => r.data),
  })

  const enRevision = plantillas.filter((p) => p.estado === 'PENDING').length

  return (
    <div className="p-6 md:p-8 max-w-4xl">
      <div className="mb-6">
        <h1 className="font-display text-2xl text-carbon">WhatsApp</h1>
        <p className="text-piedra text-sm mt-1">Número oficial 376 541-0765 · API oficial de Meta</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 mb-6">
        <div className="card p-5 flex items-center gap-4">
          <div className={`w-11 h-11 rounded-full flex items-center justify-center ${status?.connected ? 'bg-green-100' : 'bg-red-100'}`}>
            {status?.connected ? <Wifi size={22} className="text-green-600" /> : <WifiOff size={22} className="text-red-500" />}
          </div>
          <div>
            <p className="font-semibold text-carbon">{status?.connected ? 'Conectado' : 'Sin configurar'}</p>
            <p className="text-piedra text-sm">
              {status?.connected ? 'Envía y recibe mensajes por la API oficial' : 'Faltan los datos de Meta en el servidor'}
            </p>
          </div>
        </div>

        <div className={`card p-5 flex items-center gap-4 ${status?.modoPrueba ? 'border-l-4 border-l-amber-400' : ''}`}>
          <div className={`w-11 h-11 rounded-full flex items-center justify-center ${status?.modoPrueba ? 'bg-amber-100' : 'bg-green-100'}`}>
            <FlaskConical size={22} className={status?.modoPrueba ? 'text-amber-600' : 'text-green-600'} />
          </div>
          <div>
            <p className="font-semibold text-carbon">{status?.modoPrueba ? 'Modo prueba activo' : 'Modo real'}</p>
            <p className="text-piedra text-sm">
              {status?.modoPrueba
                ? `Los mensajes a inquilinos y propietarios van al número terminado en ${status.modoPrueba}`
                : 'Los mensajes llegan a cada inquilino y propietario'}
            </p>
          </div>
        </div>
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-display text-lg text-carbon">Plantillas</h2>
          <button className="btn-secondary flex items-center gap-2 text-sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} /> Actualizar
          </button>
        </div>
        <p className="text-piedra text-xs mb-4">
          Mensajes aprobados por Meta: son los únicos que llegan aunque la persona no haya escrito en las últimas 24 hs.
          {enRevision > 0 && ` Hay ${enRevision} en revisión: mientras tanto se manda texto común (solo llega si escribieron hace poco).`}
        </p>
        {error ? (
          <p className="text-sm text-red-700">No se pudieron leer las plantillas de Meta.</p>
        ) : (
          <div className="divide-y divide-arena/30">
            {plantillas.map((p) => {
              const e = ESTADO[p.estado] ?? { texto: p.estado, clase: 'bg-gray-100 text-gray-700' }
              return (
                <details key={`${p.nombre}-${p.idioma}`} className="py-2.5 group">
                  <summary className="flex items-center gap-3 cursor-pointer list-none">
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded shrink-0 ${e.clase}`}>{e.texto}</span>
                    <span className="text-sm text-carbon">
                      {USO[p.nombre] ?? <span className="text-piedra">Sin uso en el sistema</span>}
                    </span>
                    <span className="ml-auto text-xs text-piedra font-mono hidden md:inline">{p.nombre}</span>
                  </summary>
                  <p className="mt-2 text-xs text-carbon whitespace-pre-line bg-crema/60 rounded p-3">{p.texto}</p>
                </details>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
