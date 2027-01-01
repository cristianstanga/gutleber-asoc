import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Bot, Check, X, Save } from 'lucide-react'
import { api, formatARS, formatFecha } from '../lib/api'

interface Propuesta {
  id: string
  fechaAjuste: string
  indice: string
  porcentajeCalculado: number | null
  porcentaje: number | null
  editadoManual: boolean
  montoActual: number
  detalle: string | null
  aplicarEl: string | null
  estado: 'PENDIENTE' | 'APLICADA' | 'ANULADA'
  aplicadaAt: string | null
  vinculo: { propiedad: { direccion: string }; persona: { nombre: string; apellido: string | null } }
}

const fmtPct = (n: number) => `${n.toLocaleString('es-AR', { maximumFractionDigits: 2 })} %`

/**
 * Propuestas de ajuste que genera el sistema 15 días antes de cada ajuste.
 * Si están bien no hay que hacer nada: se aplican solas en la fecha indicada.
 */
export default function PropuestasAjuste({ onToast }: { onToast: (m: string) => void }) {
  const qc = useQueryClient()
  const [editando, setEditando] = useState<Record<string, string>>({})

  const { data: propuestas = [] } = useQuery<Propuesta[]>({
    queryKey: ['propuestas-ajuste'],
    queryFn: () => api.get('/indices/propuestas').then((r) => r.data),
  })

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['propuestas-ajuste'] })
    qc.invalidateQueries({ queryKey: ['indices-preview'] })
    qc.invalidateQueries({ queryKey: ['indices-resumen'] })
    qc.invalidateQueries({ queryKey: ['vinculos'] })
  }
  const errorMsg = (e: unknown, def: string) =>
    (e as { response?: { data?: { error?: string } } })?.response?.data?.error || def

  const guardar = useMutation({
    mutationFn: ({ id, porcentaje }: { id: string; porcentaje: number }) => api.patch(`/indices/propuestas/${id}`, { porcentaje }),
    onSuccess: (_d, v) => { setEditando((p) => { const n = { ...p }; delete n[v.id]; return n }); refrescar(); onToast('✅ Porcentaje guardado') },
    onError: (e) => onToast(errorMsg(e, 'Error al guardar')),
  })
  const aplicar = useMutation({
    mutationFn: (id: string) => api.post(`/indices/propuestas/${id}/aplicar`),
    onSuccess: () => { refrescar(); onToast('✅ Ajuste aplicado y avisado al inquilino') },
    onError: (e) => onToast(errorMsg(e, 'Error al aplicar')),
  })
  const anular = useMutation({
    mutationFn: (id: string) => api.post(`/indices/propuestas/${id}/anular`),
    onSuccess: () => { refrescar(); onToast('Ajuste salteado: el contrato pasa al siguiente') },
    onError: (e) => onToast(errorMsg(e, 'Error al anular')),
  })

  const pendientes = propuestas.filter((p) => p.estado === 'PENDIENTE')
  const recientes = propuestas.filter((p) => p.estado === 'APLICADA')
  if (propuestas.length === 0) return null

  return (
    <div className="card p-5 mb-6">
      <h2 className="font-semibold text-carbon flex items-center gap-2 mb-1">
        <Bot size={16} /> Propuestas automáticas de ajuste
      </h2>
      <p className="text-xs text-piedra mb-4">
        El sistema las calcula 15 días antes de cada ajuste con el índice oficial. <strong>Si dicen "Automático el…" no hay que hacer nada</strong>:
        se aplican solas y se avisa al inquilino. Si dicen <strong>"Revisión manual"</strong>, escribí el % de FIRA, tocá el disquete para guardar y después el ✓ para aplicar.
      </p>

      {pendientes.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-crema border-b border-arena">
              <tr className="text-xs text-piedra uppercase tracking-wide">
                <th className="text-left px-3 py-2">Contrato</th>
                <th className="text-left px-3 py-2">Ajusta</th>
                <th className="text-left px-3 py-2 hidden lg:table-cell">Cálculo</th>
                <th className="text-right px-3 py-2">% a aplicar</th>
                <th className="text-right px-3 py-2">Monto</th>
                <th className="text-left px-3 py-2">Se aplica</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {pendientes.map((p) => {
                const valor = editando[p.id] ?? (p.porcentaje != null ? String(p.porcentaje) : '')
                const pctNum = Number(valor.replace(',', '.'))
                const nuevo = pctNum > 0 ? Math.round(p.montoActual * (1 + pctNum / 100)) : null
                const cambiado = editando[p.id] !== undefined && pctNum !== p.porcentaje
                return (
                  <tr key={p.id} className="border-b border-crema last:border-0 align-top">
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-carbon">{p.vinculo.propiedad.direccion}</p>
                      <p className="text-xs text-piedra">{p.vinculo.persona.nombre} {p.vinculo.persona.apellido ?? ''}</p>
                    </td>
                    <td className="px-3 py-2.5 text-xs">{formatFecha(p.fechaAjuste)}<br /><span className="text-piedra">{p.indice}</span></td>
                    <td className="px-3 py-2.5 text-xs text-piedra hidden lg:table-cell max-w-56">
                      {p.detalle}
                      {p.porcentajeCalculado != null && <span className="block">Sistema: {fmtPct(p.porcentajeCalculado)}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <input
                          type="text" inputMode="decimal"
                          className="form-input bg-white w-20 text-right py-1"
                          value={valor}
                          placeholder="—"
                          onChange={(e) => setEditando((s) => ({ ...s, [p.id]: e.target.value }))}
                        />
                        <span className="text-xs">%</span>
                        {cambiado && pctNum > 0 && (
                          <button title="Guardar" onClick={() => guardar.mutate({ id: p.id, porcentaje: pctNum })}
                            className="p-1 rounded bg-carbon text-white"><Save size={12} /></button>
                        )}
                      </div>
                      {p.editadoManual && <p className="text-[10px] text-piedra mt-0.5">editado a mano</p>}
                    </td>
                    <td className="px-3 py-2.5 text-right text-xs">
                      {formatARS(p.montoActual)}
                      {nuevo && <span className="block font-bold text-green-700">→ {formatARS(nuevo)}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      {p.aplicarEl
                        ? <>Automático el <strong>{formatFecha(p.aplicarEl)}</strong></>
                        : <span className="text-amber-700 font-semibold">Revisión manual{p.porcentaje == null ? ' — falta %' : !p.editadoManual && /INCOMPLETO|aproximado/i.test(p.detalle ?? '') ? ' — % incompleto, cargá el de FIRA' : ' (atrasado)'}</span>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <button
                        onClick={() => { if (confirm('¿Aplicar este ajuste ahora y avisar al inquilino?')) aplicar.mutate(p.id) }}
                        disabled={p.porcentaje == null || cambiado || aplicar.isPending}
                        title={cambiado ? 'Guardá el porcentaje primero' : 'Aplicar ahora'}
                        className="p-1.5 rounded hover:bg-green-50 text-green-700 disabled:opacity-30"
                      ><Check size={15} /></button>
                      <button
                        onClick={() => { if (confirm('¿Saltear este ajuste? El alquiler queda como está, no se avisa al inquilino y el contrato pasa al ajuste siguiente. Usalo si ya estaba ajustado en el sistema anterior.')) anular.mutate(p.id) }}
                        title="Saltear (ya estaba ajustado)"
                        className="p-1.5 rounded hover:bg-red-50 text-red-600"
                      ><X size={15} /></button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {recientes.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-semibold text-piedra uppercase tracking-wide mb-1">Aplicadas (últimos 30 días)</p>
          <ul className="text-xs text-carbon space-y-0.5">
            {recientes.map((p) => (
              <li key={p.id}>
                ✓ {p.vinculo.propiedad.direccion} — {p.porcentaje != null ? fmtPct(p.porcentaje) : ''} · {p.aplicadaAt ? formatFecha(p.aplicadaAt) : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
