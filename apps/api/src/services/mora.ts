/**
 * Mora — regla ÚNICA del contrato (2026-12-13). La usan el panel (copia en apps/web/src/lib/mora.ts,
 * que tiene que ser idéntica: las pruebas de apps/api/test/mora.test.ts controlan las dos),
 * el tablero, el aviso del día de vencimiento y las respuestas por WhatsApp.
 *
 * - Vence el 10 (o la fecha cargada en el cobro). Si cae sábado o domingo, vence el lunes siguiente.
 * - Si paga hasta el vencimiento (inclusive): sin mora.
 * - Si no: 1 % del alquiler por cada día contado DESDE EL DÍA 1 DEL MES del vencimiento
 *   (paga el 11 → 11 %, el 14 → 14 %). Sobre el alquiler, no sobre los ítems extra.
 * - Si al cobrar se acordó otro monto (moraMontoFinal), manda ese.
 * - Todo con la fecha de Argentina.
 * Feriados: no se consideran (si el vencimiento cae feriado, ajustar la fecha del cobro a mano).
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

/** Vencimiento efectivo: si cae sábado o domingo, el lunes siguiente. */
export function vencimientoEfectivo(fechaVencimiento: Date | string): Date {
  let f = soloDia(fechaVencimiento)
  while (f.getUTCDay() === 0 || f.getUTCDay() === 6) f = new Date(f.getTime() + DIA)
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
