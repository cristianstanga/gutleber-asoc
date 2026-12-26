/** Texto con lo que debe el inquilino (respuesta del bot de WhatsApp): todos los cobros impagos, con sus ítems y la mora. */
export interface CobroImpago {
  periodo?: string | null
  direccion?: string | null
  alquiler: number
  items?: { descripcion?: string; monto: number }[] | null
  /** Resultado de moraDePago (regla única: services/mora.ts) */
  mora: { dias: number; monto: number; acordada: boolean }
  /** Vencimiento efectivo (hábil) */
  vence: Date
}

const fmt = (n: number) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('es-AR')}`

export function totalCobro(c: CobroImpago): number {
  const items = (c.items ?? []).reduce((s, i) => s + (Number(i.monto) || 0), 0)
  return c.alquiler + items + (c.mora.dias > 0 ? c.mora.monto : 0)
}

export function textoDeuda(cobros: CobroImpago[]): string {
  const bloques = cobros.map((c) => {
    const vencido = c.mora.dias > 0
    const lineas = [
      `📍 ${c.direccion ?? ''}`,
      `📅 Período: ${c.periodo ?? 'N/D'}`,
      vencido ? '⚠️ *En mora*' : `🕐 *Pendiente de pago* — vence el ${c.vence.toLocaleDateString('es-AR', { timeZone: 'UTC' })}`,
      `Alquiler: ${fmt(c.alquiler)}`,
    ]
    for (const i of c.items ?? []) {
      const monto = Number(i.monto)
      if (monto) lineas.push(`${i.descripcion?.trim() || (monto < 0 ? 'Descuento' : 'Otro concepto')}: ${fmt(monto)}`)
    }
    if (vencido) {
      lineas.push(c.mora.acordada
        ? `Mora acordada: ${fmt(c.mora.monto)}`
        : `Mora estimada (${c.mora.dias} días desde el 1 del mes × 1%): ${fmt(c.mora.monto)}`)
    }
    lineas.push(`*${vencido && !c.mora.acordada ? 'Total estimado' : 'Total'}: ${fmt(totalCobro(c))}*`)
    return lineas.join('\n')
  })
  let texto = bloques.join('\n\n')
  if (cobros.length > 1) texto += `\n\n*Total de los ${cobros.length} períodos: ${fmt(cobros.reduce((s, c) => s + totalCobro(c), 0))}*`
  if (cobros.some((c) => c.mora.dias > 0 && !c.mora.acordada)) texto += `\n_El monto final se acuerda con la inmobiliaria._`
  return texto
}
