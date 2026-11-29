/**
 * Consulta APIs públicas argentinas para obtener valores de índices.
 *
 * IPC  → datos.gob.ar (INDEC), mensual — ACTIVO ✅
 * ICL  → API BCRA v4.0 (Monetarias, variable 40), diario — ACTIVO ✅ (verificado 2026-11-29)
 * UVA  → sin fuente automática → ingreso manual.
 *
 * Las versiones v2 y v3 de la API del BCRA devuelven 410; la v4.0 es la vigente.
 */

import axios from 'axios'
import { logger } from '../index'

const DATOS_GOB = 'https://apis.datos.gob.ar/series/api/series'

// Serie IPC nivel general nacional, mensual (INDEC vía datos.gob.ar)
const IPC_SERIES = '148.3_INIVELNAL_DICI_M_26'

export interface ValorIndice {
  fecha: string
  valor: number
}

export interface ResultadoIndice {
  indice: string
  valorActual: ValorIndice
  valorAnterior: ValorIndice
  variacionPct: number
  fuente: string
  error?: string
  requiereManual?: boolean
}

function pct(anterior: number, actual: number): number {
  if (!anterior || !actual) return 0
  return Math.round(((actual - anterior) / anterior) * 10000) / 100
}

// ─── IPC (INDEC vía datos.gob.ar) ────────────────────────────────────────────

async function calcularIPC(fechaDesde: Date, fechaHasta: Date): Promise<ResultadoIndice> {
  try {
    const desdeStr = fechaDesde.toISOString().slice(0, 7)
    const hastaStr = fechaHasta.toISOString().slice(0, 7)

    const { data } = await axios.get(DATOS_GOB, {
      params: {
        ids:        IPC_SERIES,
        start_date: desdeStr,
        end_date:   hastaStr,
        sort:       'asc',
        limit:      50,
      },
      timeout:      12000,
      maxRedirects: 5,
    })

    const series: Array<[string, number]> = data.data
    if (!series || series.length < 2) throw new Error('Datos insuficientes de IPC')

    const anterior: ValorIndice = { fecha: series[0][0],                  valor: series[0][1] }
    const actual: ValorIndice   = { fecha: series[series.length - 1][0],  valor: series[series.length - 1][1] }

    return {
      indice: 'IPC',
      valorAnterior: anterior,
      valorActual:   actual,
      variacionPct:  pct(anterior.valor, actual.valor),
      fuente:        'INDEC vía datos.gob.ar (serie 148.3_INIVELNAL_DICI_M_26)',
    }
  } catch (err) {
    logger.warn({ err }, 'datos.gob.ar error para IPC')
    return {
      indice:        'IPC',
      valorAnterior: { fecha: fechaDesde.toISOString().slice(0, 7), valor: 0 },
      valorActual:   { fecha: fechaHasta.toISOString().slice(0, 7), valor: 0 },
      variacionPct:  0,
      fuente:        'INDEC vía datos.gob.ar (sin datos)',
      error:         err instanceof Error ? err.message : 'Error desconocido',
      requiereManual: true,
    }
  }
}

// ─── ICL (BCRA API v4.0, variable 40, diaria) ─────────────────────────────────

const BCRA_ICL = 'https://api.bcra.gob.ar/estadisticas/v4.0/Monetarias/40'
const isoDia = (d: Date) => d.toISOString().slice(0, 10)

/** Valor del ICL en una fecha (si ese día no tiene dato, el último anterior disponible). */
export async function valorICL(fecha: Date): Promise<ValorIndice> {
  const desde = new Date(fecha.getTime() - 10 * 86_400_000)
  const { data } = await axios.get(BCRA_ICL, { params: { desde: isoDia(desde), hasta: isoDia(fecha) }, timeout: 15000 })
  const detalle: Array<{ fecha: string; valor: number }> = data?.results?.[0]?.detalle ?? []
  const objetivo = isoDia(fecha)
  const candidato = detalle.filter((d) => d.fecha <= objetivo).sort((a, b) => b.fecha.localeCompare(a.fecha))[0]
  if (!candidato) throw new Error(`El BCRA todavía no publicó el ICL del ${objetivo}`)
  return { fecha: candidato.fecha, valor: candidato.valor }
}

async function calcularICL(desde: Date, hasta: Date): Promise<ResultadoIndice> {
  try {
    const [anterior, actual] = await Promise.all([valorICL(desde), valorICL(hasta)])
    return { indice: 'ICL', valorAnterior: anterior, valorActual: actual, variacionPct: pct(anterior.valor, actual.valor), fuente: 'BCRA — API v4.0, ICL (variable 40)' }
  } catch (err) {
    logger.warn({ err }, 'BCRA error para ICL')
    return {
      indice: 'ICL',
      valorAnterior: { fecha: isoDia(desde), valor: 0 },
      valorActual: { fecha: isoDia(hasta), valor: 0 },
      variacionPct: 0,
      fuente: 'BCRA — API v4.0 (sin datos)',
      error: err instanceof Error ? err.message : 'Error desconocido',
      requiereManual: true,
    }
  }
}

// ─── Ajuste de un contrato según SUS fechas ───────────────────────────────────

export interface CalculoAjuste {
  porcentaje: number
  detalle: string
  aproximado: boolean
}

const mesAnio = (d: Date) => d.toLocaleDateString('es-AR', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const fmtValor = (v: number) => v.toLocaleString('es-AR', { maximumFractionDigits: 2 })

/**
 * Calcula el % de ajuste de un contrato para el período [inicioPeriodo, fechaAjuste].
 *  - ICL: ICL(fecha de ajuste) / ICL(inicio del período)  — valores diarios del BCRA
 *  - IPC: IPC(mes anterior al ajuste) / IPC(mes anterior al inicio) — si el último mes todavía
 *         no está publicado se usa el último disponible y se marca como aproximado
 * Se calibra contra la calculadora de FIRA (ARquiler) con ejemplos reales de Cintia.
 */
export async function calcularAjusteContrato(indice: string, inicioPeriodo: Date, fechaAjuste: Date): Promise<CalculoAjuste> {
  if (indice === 'ICL') {
    const [a, b] = await Promise.all([valorICL(inicioPeriodo), valorICL(fechaAjuste)])
    return {
      porcentaje: pct(a.valor, b.valor),
      detalle: `ICL ${a.fecha.split('-').reverse().join('/')}: ${fmtValor(a.valor)} → ICL ${b.fecha.split('-').reverse().join('/')}: ${fmtValor(b.valor)}`,
      aproximado: a.fecha !== isoDia(inicioPeriodo) || b.fecha !== isoDia(fechaAjuste),
    }
  }
  if (indice === 'IPC') {
    const mesBase = new Date(Date.UTC(inicioPeriodo.getUTCFullYear(), inicioPeriodo.getUTCMonth() - 1, 1))
    const mesFin = new Date(Date.UTC(fechaAjuste.getUTCFullYear(), fechaAjuste.getUTCMonth() - 1, 1))
    const { data } = await axios.get(DATOS_GOB, {
      params: { ids: IPC_SERIES, start_date: isoDia(mesBase).slice(0, 7), end_date: isoDia(mesFin).slice(0, 7), sort: 'asc', limit: 50 },
      timeout: 15000, maxRedirects: 5,
    })
    const serie: Array<[string, number]> = data?.data ?? []
    if (serie.length < 2 || !serie[0][0].startsWith(isoDia(mesBase).slice(0, 7))) throw new Error('El INDEC todavía no tiene datos de IPC para ese período')
    const ultimo = serie[serie.length - 1]
    return {
      porcentaje: pct(serie[0][1], ultimo[1]),
      detalle: `IPC ${mesAnio(mesBase)}: ${fmtValor(serie[0][1])} → IPC ${mesAnio(new Date(ultimo[0]))}: ${fmtValor(ultimo[1])}`,
      aproximado: !ultimo[0].startsWith(isoDia(mesFin).slice(0, 7)),
    }
  }
  throw new Error(`No hay fuente automática para ${indice}: cargá el porcentaje a mano`)
}

// ─── UVA — sin fuente automática, entrada manual requerida ────────────────────

function fallbackManual(indice: 'ICL' | 'UVA', desde: Date, hasta: Date): ResultadoIndice {
  const links: Record<string, string> = {
    ICL: 'https://www.bcra.gob.ar/PublicacionesEstadisticas/Indice_para_Contratos_de_Locacion.asp',
    UVA: 'https://www.bcra.gob.ar/PublicacionesEstadisticas/Cuadros_estadisticos.asp',
  }
  const descripciones: Record<string, string> = {
    ICL: 'Índice para Contratos de Locación (Ley 27.551)',
    UVA: 'Unidad de Valor Adquisitivo',
  }
  return {
    indice,
    valorAnterior: { fecha: desde.toISOString().slice(0, 10), valor: 0 },
    valorActual:   { fecha: hasta.toISOString().slice(0, 10), valor: 0 },
    variacionPct:  0,
    fuente:        `BCRA — ${descripciones[indice]} (API deprecada — ingreso manual requerido)`,
    error:         `La API del BCRA para ${indice} fue deprecada. Consultá el valor actual en ${links[indice]} e ingresalo manualmente.`,
    requiereManual: true,
  }
}

// ─── Punto de entrada ─────────────────────────────────────────────────────────

export async function calcularVariacion(
  indice: string,
  desde:  Date,
  hasta:  Date = new Date()
): Promise<ResultadoIndice> {
  switch (indice.toUpperCase()) {
    case 'IPC': return calcularIPC(desde, hasta)
    case 'ICL': return calcularICL(desde, hasta)
    case 'UVA': return fallbackManual('UVA', desde, hasta)
    default:
      return {
        indice,
        valorAnterior:  { fecha: '', valor: 0 },
        valorActual:    { fecha: '', valor: 0 },
        variacionPct:   0,
        fuente:         'Desconocido',
        error:          `Índice ${indice} no reconocido`,
        requiereManual: true,
      }
  }
}
