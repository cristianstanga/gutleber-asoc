/**
 * Monto a transferir al propietario — cuenta ÚNICA:
 *   alquiler − honorarios ± ítems del propietario + mora (si no quedó para la inmobiliaria) − gastos
 */
export interface ItemCobro { descripcion?: string; monto: number; esInmobiliaria?: boolean }

export interface CuentaPropietario {
  alquiler: number
  honorarios: number
  items?: ItemCobro[] | null
  mora?: number | null
  moraParaInmobiliaria?: boolean
  gastos?: number | null
}

const itemsDelPropietario = (items?: ItemCobro[] | null) =>
  (items ?? []).filter((i) => !i.esInmobiliaria && Number(i.monto))

const moraDelPropietario = (c: CuentaPropietario) => (c.moraParaInmobiliaria ? 0 : Number(c.mora) || 0)

export function calcularMontoPropietario(c: CuentaPropietario): number {
  const items = itemsDelPropietario(c.items).reduce((s, i) => s + Number(i.monto), 0)
  return c.alquiler - c.honorarios + items + moraDelPropietario(c) - (Number(c.gastos) || 0)
}

/** Lo que se suma o resta además de alquiler y honorarios, para que la cuenta cierre a la vista en el aviso. */
export function ajustesPropietario(c: CuentaPropietario): { descripcion: string; monto: number }[] {
  const ajustes = itemsDelPropietario(c.items).map((i) => ({
    descripcion: i.descripcion?.trim() || (Number(i.monto) < 0 ? 'Descuento' : 'Cargo'),
    monto: Number(i.monto),
  }))
  const mora = moraDelPropietario(c)
  if (mora) ajustes.push({ descripcion: 'Mora', monto: mora })
  if (Number(c.gastos)) ajustes.push({ descripcion: 'Gastos', monto: -Number(c.gastos) })
  return ajustes
}
