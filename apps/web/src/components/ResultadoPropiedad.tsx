import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, LineChart } from 'recharts'
import { api, formatARS } from '../lib/api'

interface Resultado {
  meses: { mes: string; cobrado: number; costos: number; neto: number; alquiler: number | null }[]
  cobrado: number
  honorarios: number
  honorariosPct: number
  gastos: { categoria: string; etiqueta: string; total: number; detalle: { descripcion: string; monto: number; fecha: string }[] }[]
  totalGastos: number
  neto: number
  netoUSD: number | null
  promedioMensual: number
  mesesAlquilada: number
  mesesTotales: number
  deCada100: { teQueda: number; honorarios: number; porCategoria: Record<string, number> }
  alquiler: { inicial: number | null; final: number | null; variacionPct: number | null }
  inflacionPct: number | null
  comparacion: { netoAnterior: number; variacionPct: number } | null
}

const MESES = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
const GRISES = ['#6b7280', '#a3a3a3', '#c7c9cc', '#e0dfdc', '#ececea']
const pct = (n: number) => `${String(n).replace('.', ',')} %`

/** "Resultado de tu propiedad": lo cobrado, lo que quedó, gastos, ocupación y ajustes vs. inflación (12 meses) */
export default function ResultadoPropiedad({ propiedadId, puedeEnviar = false }: { propiedadId: string; puedeEnviar?: boolean }) {
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState('')
  const { data: r, isLoading } = useQuery<Resultado>({
    queryKey: ['resultado', propiedadId],
    queryFn: async () => (await api.get(`/propiedades/${propiedadId}/resultado`)).data,
  })

  async function enviar() {
    setEnviando(true); setAviso('')
    try {
      const { data } = await api.post(`/propiedades/${propiedadId}/resultado/enviar`)
      setAviso(data.enviados ? 'Resumen enviado al propietario por WhatsApp.' : `No se envió: ${data.omitidos.join(' · ')}`)
    } catch { setAviso('No se pudo enviar el resumen.') } finally { setEnviando(false) }
  }

  if (isLoading) return <p className="text-xs text-piedra p-4">Calculando el resultado…</p>
  if (!r) return null
  if (!r.cobrado) {
    return <p className="text-xs text-piedra p-4">Todavía no hay alquileres cobrados en los últimos 12 meses para mostrar el resultado.</p>
  }

  const meses = r.meses.map((m) => ({ ...m, etiqueta: MESES[Number(m.mes.slice(5)) - 1] }))
  const segmentos = [
    { texto: 'Honorarios de administración', valor: r.deCada100.honorarios },
    ...r.gastos.map((g) => ({ texto: g.etiqueta, valor: r.deCada100.porCategoria[g.categoria] ?? 0 })),
  ].filter((s) => s.valor > 0)
  // Alquiler vs inflación: índice 100 al primer mes alquilado
  const conAlquiler = meses.filter((m) => m.alquiler)
  const base = conAlquiler[0]?.alquiler ?? 1
  const serieAlquiler = conAlquiler.map((m) => ({ etiqueta: m.etiqueta, alquiler: Math.round((m.alquiler! / base) * 1000) / 10 }))
  const leGano = r.alquiler.variacionPct != null && r.inflacionPct != null ? r.alquiler.variacionPct >= r.inflacionPct : null

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="text-xs font-semibold text-piedra uppercase tracking-wider">Resultado de tu propiedad · últimos 12 meses</p>
          {r.comparacion && (
            <p className={`text-xs mt-1 ${r.comparacion.variacionPct >= 0 ? 'text-green-700' : 'text-red-600'}`}>
              {r.comparacion.variacionPct >= 0 ? '▲' : '▼'} {pct(Math.abs(r.comparacion.variacionPct))} {r.comparacion.variacionPct >= 0 ? 'más' : 'menos'} que en el mismo período del año anterior ({formatARS(r.comparacion.netoAnterior)})
            </p>
          )}
        </div>
        {puedeEnviar && (
          <button onClick={enviar} disabled={enviando} className="btn-secondary text-xs">
            {enviando ? 'Enviando…' : 'Enviar resumen del cuatrimestre por WhatsApp'}
          </button>
        )}
      </div>
      {aviso && <p className="text-xs text-piedra">{aviso}</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl p-4 bg-carbon text-white">
          <p className="text-[10px] uppercase tracking-wider text-white/60">Te quedó en el período</p>
          <p className="text-xl font-display mt-1">{formatARS(r.neto)}</p>
          {r.netoUSD != null && <p className="text-[11px] text-white/60 mt-0.5">US$ {r.netoUSD.toLocaleString('es-AR')} al dólar de cada mes</p>}
        </div>
        <div className="card p-4">
          <p className="text-[10px] uppercase tracking-wider text-piedra">Alquiler cobrado</p>
          <p className="text-xl font-display text-carbon mt-1">{formatARS(r.cobrado)}</p>
          <p className="text-[11px] text-piedra mt-0.5">antes de honorarios y gastos</p>
        </div>
        <div className="card p-4">
          <p className="text-[10px] uppercase tracking-wider text-piedra">Promedio por mes</p>
          <p className="text-xl font-display text-carbon mt-1">{formatARS(r.promedioMensual)}</p>
          <p className="text-[11px] text-piedra mt-0.5">lo que te quedó, por mes alquilado</p>
        </div>
        <div className="card p-4">
          <p className="text-[10px] uppercase tracking-wider text-piedra">Ocupación</p>
          <p className="text-xl font-display text-carbon mt-1">{r.mesesAlquilada} / {r.mesesTotales}</p>
          <p className="text-[11px] text-piedra mt-0.5">meses alquilada</p>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-3">
        <div className="card p-4">
          <p className="text-sm font-medium text-carbon">De cada $100 cobrados, ¿cuánto te queda?</p>
          <div className="flex h-8 rounded-lg overflow-hidden mt-3 text-[11px] font-medium">
            <div className="bg-carbon text-white flex items-center justify-center" style={{ width: `${Math.max(r.deCada100.teQueda, 0)}%` }}>${r.deCada100.teQueda} te quedan</div>
            {segmentos.map((s, i) => (
              <div key={s.texto} className="flex items-center justify-center" style={{ width: `${s.valor}%`, background: GRISES[i % GRISES.length], color: i < 2 ? '#fff' : '#121212' }}>{s.valor}</div>
            ))}
          </div>
          <div className="mt-3 space-y-1.5 text-sm">
            <div className="flex justify-between"><span>Te queda</span><b>${r.deCada100.teQueda}</b></div>
            {segmentos.map((s) => <div key={s.texto} className="flex justify-between text-piedra"><span>{s.texto}</span><span>${s.valor}</span></div>)}
          </div>
        </div>

        <div className="card p-4">
          <p className="text-sm font-medium text-carbon">Ingresos y costos, mes a mes</p>
          <ResponsiveContainer width="100%" height={170}>
            <ComposedChart data={meses} margin={{ top: 10, right: 6, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F0EDE8" />
              <XAxis dataKey="etiqueta" tick={{ fontSize: 10, fill: '#9B9B9B' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 10, fill: '#9B9B9B' }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => formatARS(Number(v ?? 0))} />
              <Bar dataKey="cobrado" name="Cobrado" fill="#121212" radius={[3, 3, 0, 0]} />
              <Line dataKey="costos" name="Costos" stroke="#b45309" strokeWidth={2} dot={{ r: 2 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-3">
        <div className="card p-4">
          <p className="text-sm font-medium text-carbon">Tu alquiler y la inflación</p>
          <p className="text-[11px] text-piedra">Ajustes del contrato frente al aumento de precios (IPC, INDEC)</p>
          {serieAlquiler.length >= 2 && (
            <ResponsiveContainer width="100%" height={140}>
              <LineChart data={serieAlquiler} margin={{ top: 10, right: 6, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F0EDE8" />
                <XAxis dataKey="etiqueta" tick={{ fontSize: 10, fill: '#9B9B9B' }} axisLine={false} tickLine={false} />
                <YAxis domain={['dataMin - 5', 'dataMax + 5']} tick={{ fontSize: 10, fill: '#9B9B9B' }} axisLine={false} tickLine={false} />
                <Line type="stepAfter" dataKey="alquiler" name="Tu alquiler (base 100)" stroke="#121212" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
          {r.alquiler.variacionPct != null && (
            <div className={`mt-2 rounded-lg p-3 text-sm ${leGano === false ? 'bg-amber-50 text-amber-800' : 'bg-green-50 text-green-800'}`}>
              Tu alquiler subió <b>{pct(r.alquiler.variacionPct)}</b>
              {r.inflacionPct != null ? <> y la inflación fue <b>{pct(r.inflacionPct)}</b>{leGano ? ': le ganó a la inflación.' : '.'}</> : ' (todavía sin datos oficiales de inflación del período).'}
            </div>
          )}
        </div>

        <div className="card p-4">
          <p className="text-sm font-medium text-carbon">Gastos del período</p>
          <p className="text-[11px] text-piedra">Lo que gestionamos y se descontó de tus liquidaciones</p>
          <div className="mt-2 text-sm divide-y divide-crema">
            <div className="flex justify-between py-1.5"><span>Honorarios de administración ({r.honorariosPct} %)</span><b>{formatARS(r.honorarios)}</b></div>
            {r.gastos.flatMap((g) => g.detalle.map((d, i) => (
              <div key={`${g.categoria}-${i}`} className="flex justify-between py-1.5"><span>{d.descripcion}</span><b>{formatARS(d.monto)}</b></div>
            )))}
            <div className="flex justify-between py-1.5 font-semibold"><span>Total</span><span>{formatARS(r.honorarios + r.totalGastos)}</span></div>
          </div>
          <p className="text-[11px] text-piedra mt-2">Solo incluye lo que pasó por la administración.</p>
        </div>
      </div>
    </div>
  )
}
