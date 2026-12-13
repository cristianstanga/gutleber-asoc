/**
 * "Resultado de tu propiedad" — lo que se le muestra al propietario (panel + resumen cuatrimestral).
 *
 * Solo usa datos que pasan por la administración: alquiler cobrado, honorarios, gastos gestionados.
 * NO calcula rentabilidad sobre el valor de la propiedad (no sabemos cuánto la pagó ni cuánto vale).
 * Valor agregado: cruce con la inflación (IPC, INDEC) y el dólar oficial de cada mes.
 */
import axios from 'axios'
import { prisma, logger } from '../index'

// ── Categorías de gastos ──────────────────────────────────────────────────────
export const CATEGORIAS_GASTO = ['IMPUESTOS', 'EXPENSAS', 'ARREGLOS', 'SERVICIOS', 'OTROS'] as const
export type CategoriaGasto = (typeof CATEGORIAS_GASTO)[number]
export const ETIQUETA_CATEGORIA: Record<CategoriaGasto, string> = {
  IMPUESTOS: 'Impuestos y tasas',
  EXPENSAS: 'Expensas a cargo del propietario',
  ARREGLOS: 'Arreglos y mantenimiento',
  SERVICIOS: 'Servicios (luz, agua, gas)',
  OTROS: 'Otros gastos',
}

/** Deduce la categoría por la descripción ("ABL marzo" → impuestos, "arreglo calefón" → arreglos…) */
export function categorizarGasto(descripcion: string): CategoriaGasto {
  const t = descripcion.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  if (/impuesto|inmobiliario|\babl\b|tasa|municipal|rentas|contribuci/.test(t)) return 'IMPUESTOS'
  if (/expensa|consorcio/.test(t)) return 'EXPENSAS'
  if (/arregl|repar|pintur|plomer|electric|gasista|mantenim|cambio de|instalaci|calefon|termotanque|aire acond|cerraj|vidri|techo|humedad|limpieza|fumig/.test(t)) return 'ARREGLOS'
  if (/\bluz\b|energia|emsa|\bagua\b|samsa|\bgas\b|internet|cable|servicio/.test(t)) return 'SERVICIOS'
  return 'OTROS'
}

// ── Dólar oficial (venta) por mes — argentinadatos.com, cacheado 12 hs ────────
let dolarCache: { at: number; porMes: Map<string, number> } | null = null
async function dolarPorMes(): Promise<Map<string, number>> {
  if (dolarCache && Date.now() - dolarCache.at < 12 * 60 * 60_000) return dolarCache.porMes
  const porMes = new Map<string, number>()
  try {
    const { data } = await axios.get<{ fecha: string; venta: number }[]>(
      'https://api.argentinadatos.com/v1/cotizaciones/dolares/oficial', { timeout: 12000 },
    )
    for (const d of data) porMes.set(d.fecha.slice(0, 7), d.venta) // queda el último valor de cada mes
  } catch (err) {
    logger.warn({ err: String(err) }, 'No se pudo leer la cotización del dólar')
  }
  dolarCache = { at: Date.now(), porMes }
  return porMes
}

// ── IPC (INDEC vía datos.gob.ar): variación entre dos meses ───────────────────
async function variacionIPC(desdeMes: string, hastaMes: string): Promise<number | null> {
  try {
    const { data } = await axios.get('https://apis.datos.gob.ar/series/api/series', {
      params: { ids: '148.3_INIVELNAL_DICI_M_26', start_date: desdeMes, end_date: hastaMes, sort: 'asc', limit: 60 },
      timeout: 12000,
    })
    const s: [string, number][] = data.data
    if (!s || s.length < 2) return null
    return Math.round(((s[s.length - 1][1] - s[0][1]) / s[0][1]) * 1000) / 10
  } catch (err) {
    logger.warn({ err: String(err) }, 'No se pudo leer el IPC')
    return null
  }
}

const mesKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`

export interface ResultadoPeriodo {
  desde: string
  hasta: string
  meses: { mes: string; cobrado: number; costos: number; neto: number; alquiler: number | null }[]
  cobrado: number
  honorarios: number
  honorariosPct: number
  gastos: { categoria: CategoriaGasto; etiqueta: string; total: number; detalle: { descripcion: string; monto: number; fecha: string }[] }[]
  totalGastos: number
  neto: number
  netoUSD: number | null
  promedioMensual: number
  mesesAlquilada: number
  mesesTotales: number
  deCada100: { teQueda: number; honorarios: number; porCategoria: Partial<Record<CategoriaGasto, number>> }
  alquiler: { inicial: number | null; final: number | null; variacionPct: number | null }
  inflacionPct: number | null
}

/** Resultado de una propiedad entre dos fechas (mes de inicio y fin incluidos) */
export async function calcularResultado(propiedadId: string, desde: Date, hasta: Date): Promise<ResultadoPeriodo> {
  // El período no empieza antes de que la propiedad esté en el sistema (si no, los meses previos
  // parecerían "sin alquilar"). Se usa el primer cobro registrado.
  const primero = await prisma.pago.findFirst({ where: { propiedadId, tipo: 'ALQUILER' }, orderBy: { fechaVencimiento: 'asc' }, select: { fechaVencimiento: true } })
  if (primero) {
    const inicio = new Date(Date.UTC(primero.fechaVencimiento.getUTCFullYear(), primero.fechaVencimiento.getUTCMonth(), 1))
    if (inicio > desde) desde = inicio
  }
  if (desde >= hasta) desde = new Date(Date.UTC(hasta.getUTCFullYear(), hasta.getUTCMonth() - 1, 1))
  const [pagos, gastosDB, vinculo, dolar] = await Promise.all([
    prisma.pago.findMany({
      where: { propiedadId, tipo: 'ALQUILER', fechaVencimiento: { gte: desde, lt: hasta } },
      orderBy: { fechaVencimiento: 'asc' },
    }),
    prisma.gasto.findMany({
      where: { propiedadId, estado: 'APLICADO', fecha: { gte: desde, lt: hasta } },
      orderBy: { fecha: 'asc' },
    }),
    prisma.vinculo.findFirst({ where: { propiedadId, tipo: 'ALQUILER' }, orderBy: { fechaInicio: 'desc' }, select: { honorariosPct: true } }),
    dolarPorMes(),
  ])
  const pct = vinculo?.honorariosPct ?? 8

  // Meses del período
  const meses: ResultadoPeriodo['meses'] = []
  for (let d = new Date(Date.UTC(desde.getUTCFullYear(), desde.getUTCMonth(), 1)); d < hasta; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    meses.push({ mes: mesKey(d), cobrado: 0, costos: 0, neto: 0, alquiler: null })
  }
  const porMes = new Map(meses.map((m) => [m.mes, m]))

  let cobrado = 0, honorarios = 0
  for (const p of pagos) {
    const m = porMes.get(mesKey(p.fechaVencimiento))
    if (m) m.alquiler = p.monto
    if (p.estado !== 'PAGADO') continue
    const extras = ((p.conceptosExtra as { monto: number; esInmobiliaria?: boolean }[] | null) ?? [])
      .filter((c) => !c.esInmobiliaria).reduce((s, c) => s + (Number(c.monto) || 0), 0)
    const c = p.monto + extras
    const h = p.honorariosAplicados ?? Math.round(p.monto * pct / 100)
    cobrado += c; honorarios += h
    if (m) { m.cobrado += c; m.costos += h }
  }

  const grupos = new Map<CategoriaGasto, ResultadoPeriodo['gastos'][number]>()
  let totalGastos = 0
  for (const g of gastosDB) {
    const cat = (CATEGORIAS_GASTO as readonly string[]).includes(g.categoria ?? '') ? g.categoria as CategoriaGasto : categorizarGasto(g.descripcion)
    if (!grupos.has(cat)) grupos.set(cat, { categoria: cat, etiqueta: ETIQUETA_CATEGORIA[cat], total: 0, detalle: [] })
    const gr = grupos.get(cat)!
    gr.total += g.monto
    gr.detalle.push({ descripcion: g.descripcion, monto: g.monto, fecha: g.fecha.toISOString().slice(0, 10) })
    totalGastos += g.monto
    const m = porMes.get(mesKey(g.fecha))
    if (m) m.costos += g.monto
  }
  for (const m of meses) m.neto = m.cobrado - m.costos

  const neto = cobrado - honorarios - totalGastos
  // Neto en dólares: cada mes al dólar oficial de ese mes
  let netoUSD: number | null = 0
  for (const m of meses) {
    if (!m.neto) continue
    const cot = dolar.get(m.mes) ?? [...dolar.entries()].filter(([k]) => k <= m.mes).at(-1)?.[1]
    if (!cot) { netoUSD = null; break }
    netoUSD! += m.neto / cot
  }

  const mesesAlquilada = meses.filter((m) => m.alquiler != null).length
  const conAlquiler = meses.filter((m) => m.alquiler != null)
  const inicial = conAlquiler[0]?.alquiler ?? null
  const final = conAlquiler.at(-1)?.alquiler ?? null
  const variacionAlquiler = inicial && final ? Math.round(((final - inicial) / inicial) * 1000) / 10 : null
  const inflacionPct = conAlquiler.length >= 2 ? await variacionIPC(conAlquiler[0].mes, conAlquiler.at(-1)!.mes) : null

  const base = cobrado || 1
  const porCategoria: Partial<Record<CategoriaGasto, number>> = {}
  for (const g of grupos.values()) porCategoria[g.categoria] = Math.round(g.total / base * 100)
  return {
    desde: desde.toISOString().slice(0, 10),
    hasta: hasta.toISOString().slice(0, 10),
    meses,
    cobrado, honorarios, honorariosPct: pct,
    gastos: [...grupos.values()].sort((a, b) => b.total - a.total),
    totalGastos, neto,
    netoUSD: netoUSD == null ? null : Math.round(netoUSD),
    promedioMensual: mesesAlquilada ? Math.round(neto / mesesAlquilada) : 0,
    mesesAlquilada, mesesTotales: meses.length,
    deCada100: { teQueda: cobrado ? Math.round(neto / base * 100) : 0, honorarios: Math.round(honorarios / base * 100), porCategoria },
    alquiler: { inicial, final, variacionPct: variacionAlquiler },
    inflacionPct,
  }
}

/** Últimos N meses completos + el mismo período del año anterior */
export async function resultadoConComparacion(propiedadId: string, meses = 12) {
  const hoy = new Date()
  const hasta = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() + 1, 1)) // incluye el mes en curso
  const desde = new Date(Date.UTC(hasta.getUTCFullYear(), hasta.getUTCMonth() - meses, 1))
  const desdeAnt = new Date(Date.UTC(desde.getUTCFullYear() - 1, desde.getUTCMonth(), 1))
  const hastaAnt = new Date(Date.UTC(hasta.getUTCFullYear() - 1, hasta.getUTCMonth(), 1))
  const [actual, anterior] = await Promise.all([
    calcularResultado(propiedadId, desde, hasta),
    calcularResultado(propiedadId, desdeAnt, hastaAnt),
  ])
  const comparacion = anterior.cobrado > 0
    ? { netoAnterior: anterior.neto, variacionPct: Math.round(((actual.neto - anterior.neto) / Math.abs(anterior.neto || 1)) * 1000) / 10 }
    : null
  return { ...actual, comparacion }
}

// ── Resumen cuatrimestral por WhatsApp al propietario ─────────────────────────
import { sendTemplate, destinoWA } from './whatsapp-meta'

const MESES_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const fmtARS = (n: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)

/** Propietario a quien se le manda: vínculo de administración activo, o el propietario de la ficha */
async function propietarioDe(propiedadId: string) {
  const vAdmin = await prisma.vinculo.findFirst({ where: { propiedadId, tipo: 'ADMINISTRACION', activo: true }, include: { persona: true } })
  if (vAdmin?.persona) return vAdmin.persona
  return (await prisma.propiedad.findUnique({ where: { id: propiedadId }, include: { propietario: true } }))?.propietario ?? null
}

/**
 * Manda el resumen de los últimos 4 meses completos a cada propietario (una por propiedad con alquiler cobrado).
 * Con propiedadId, solo esa (botón del panel). Devuelve cuántos se mandaron y a quién no se pudo.
 */
export async function enviarResumenesCuatrimestrales(propiedadId?: string): Promise<{ enviados: number; omitidos: string[] }> {
  const hoy = new Date()
  const hasta = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1))
  const desde = new Date(Date.UTC(hasta.getUTCFullYear(), hasta.getUTCMonth() - 4, 1))
  const ultimoMes = new Date(Date.UTC(hasta.getUTCFullYear(), hasta.getUTCMonth() - 1, 1))
  const periodo = `${MESES_ES[desde.getUTCMonth()]} a ${MESES_ES[ultimoMes.getUTCMonth()]} de ${ultimoMes.getUTCFullYear()}`

  const props = propiedadId
    ? await prisma.propiedad.findMany({ where: { id: propiedadId }, select: { id: true, direccion: true } })
    : await prisma.propiedad.findMany({
        where: { pagos: { some: { tipo: 'ALQUILER', estado: 'PAGADO', fechaVencimiento: { gte: desde, lt: hasta } } } },
        select: { id: true, direccion: true },
      })

  let enviados = 0
  const omitidos: string[] = []
  for (const p of props) {
    try {
      const r = await calcularResultado(p.id, desde, hasta)
      if (!r.cobrado) { omitidos.push(`${p.direccion}: sin alquiler cobrado en el período`); continue }
      const dueno = await propietarioDe(p.id)
      const tel = destinoWA(dueno?.whatsapp)
      if (!dueno || !tel) { omitidos.push(`${p.direccion}: propietario sin WhatsApp cargado`); continue }
      const inflacion = r.alquiler.variacionPct != null && r.inflacionPct != null
        ? `su alquiler subió ${String(r.alquiler.variacionPct).replace('.', ',')} % y la inflación ${String(r.inflacionPct).replace('.', ',')} %`
        : 'todavía no hay datos oficiales de inflación de todo el período'
      await sendTemplate(tel, 'gutleber_resumen_cuatrimestral', [
        dueno.nombre, periodo, p.direccion, fmtARS(r.cobrado), fmtARS(r.honorarios + r.totalGastos), fmtARS(r.neto), inflacion,
      ])
      enviados++
    } catch (err) {
      logger.error({ err, propiedad: p.id }, '❌ Resumen cuatrimestral')
      omitidos.push(`${p.direccion}: ${err instanceof Error ? err.message : 'error'}`)
    }
  }
  return { enviados, omitidos }
}
