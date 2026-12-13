/**
 * Mora — regla ÚNICA del contrato (2026-12-13). La usan el panel (copia en apps/web/src/lib/mora.ts,
 * que tiene que ser idéntica: las pruebas de apps/api/test/mora.test.ts controlan las dos),
 * el tablero, el aviso del día de vencimiento y las respuestas por WhatsApp.
 *
 * - Vence el 10 (o la fecha cargada en el cobro). Si cae sábado, domingo o FERIADO nacional,
 *   vence el siguiente día hábil (decisión 2026-12-13: "feriado se perdona, pasa al otro día").
 * - Si paga hasta el vencimiento (inclusive): sin mora.
 * - Si no: 1 % del alquiler por cada día contado DESDE EL DÍA 1 DEL MES del vencimiento
 *   (paga el 11 → 11 %, el 14 → 14 %). Sobre el alquiler, no sobre los ítems extra.
 *   Deuda de meses anteriores: sigue sumando sin tope; el monto final se negocia al cobrar.
 * - Si al cobrar se acordó otro monto (moraMontoFinal), manda ese.
 * - Todo con la fecha de Argentina.
 *
 * Feriados: lista base acá (oficial, argentinadatos.com) + el servidor la actualiza todos los días
 * desde esa misma fuente (puentes y trasladables que se decretan durante el año) y el panel la pide
 * a la API — ambos llaman a actualizarFeriados().
 */

const DIA = 86_400_000

/** Fecha de hoy en Argentina, como medianoche UTC (para comparar solo días). */
export function hoyArgentina(ahora: Date = new Date()): Date {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
    .format(ahora).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

/** Día del vencimiento (medianoche UTC). Acepta Date o texto ISO; usa la fecha tal como se cargó. */
function soloDia(f: Date | string): Date {
  const iso = typeof f === 'string' ? f : f.toISOString()
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

/** Feriados nacionales (inamovibles, trasladables y puentes) — base, por si no hay conexión. */
const FERIADOS_BASE = [
  // 2026
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-03-23', '2026-03-24', '2026-04-02', '2026-04-03',
  '2026-05-01', '2026-05-25', '2026-06-15', '2026-06-20', '2026-07-09', '2026-07-10', '2026-08-17',
  '2026-10-12', '2026-11-09', '2026-11-23', '2026-12-07', '2026-12-08', '2026-12-25',
  // 2027 (sin los puentes, que se decretan durante el año)
  '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-24', '2027-03-26', '2027-04-02', '2027-05-01',
  '2027-05-25', '2027-06-17', '2027-06-20', '2027-07-09', '2027-08-17', '2027-10-12', '2027-11-20',
  '2027-12-08', '2027-12-25',
]
let feriados = new Set(FERIADOS_BASE)

/**
 * Reemplaza los feriados de los años que vienen en `fechas` (YYYY-MM-DD) y mantiene la base del resto.
 * Así, si un trasladable se movió, la fecha vieja deja de contar.
 */
export function actualizarFeriados(fechas: string[]): void {
  const anios = new Set(fechas.map((f) => f.slice(0, 4)))
  feriados = new Set([...FERIADOS_BASE.filter((f) => !anios.has(f.slice(0, 4))), ...fechas])
}
export function listaFeriados(): string[] { return [...feriados].sort() }

/** Lunes a viernes y no feriado. */
export function esDiaHabil(f: Date): boolean {
  const dow = f.getUTCDay()
  return dow !== 0 && dow !== 6 && !feriados.has(f.toISOString().slice(0, 10))
}

/** Vencimiento efectivo: si cae sábado, domingo o feriado, el siguiente día hábil. */
export function vencimientoEfectivo(fechaVencimiento: Date | string): Date {
  let f = soloDia(fechaVencimiento)
  while (!esDiaHabil(f)) f = new Date(f.getTime() + DIA)
  return f
}

/** Días de mora (= % a cobrar). 0 si todavía está dentro del plazo. */
export function diasDeMora(fechaVencimiento: Date | string, hoy: Date = hoyArgentina()): number {
  const venc = vencimientoEfectivo(fechaVencimiento)
  if (hoy.getTime() <= venc.getTime()) return 0
  const original = soloDia(fechaVencimiento)
  const inicioMes = Date.UTC(original.getUTCFullYear(), original.getUTCMonth(), 1)
  return Math.round((hoy.getTime() - inicioMes) / DIA) + 1
}

/** Mora sugerida sobre el alquiler: 1 % por día. */
export function montoMora(alquiler: number, dias: number): number {
  return dias > 0 ? Math.round((alquiler * dias) / 100) : 0
}

export interface PagoParaMora {
  monto: number
  fechaVencimiento: Date | string
  estado?: string
  moraMontoFinal?: number | null
}

/**
 * Mora de un cobro: { dias, monto, acordada }. Si está pagado, 0.
 * Si hay un monto acordado (moraMontoFinal, incluso 0 = perdonada), se usa ese.
 */
export function moraDePago(p: PagoParaMora, hoy: Date = hoyArgentina()): { dias: number; monto: number; acordada: boolean } {
  if (p.estado === 'PAGADO' || p.estado === 'ANULADO') return { dias: 0, monto: 0, acordada: false }
  const dias = diasDeMora(p.fechaVencimiento, hoy)
  if (p.moraMontoFinal != null) return { dias, monto: p.moraMontoFinal, acordada: true }
  return { dias, monto: montoMora(p.monto, dias), acordada: false }
}
