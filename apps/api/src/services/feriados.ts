/**
 * Feriados nacionales desde argentinadatos.com (año actual y siguiente). Se cargan al arrancar y
 * cada día a las 6; actualizan la lista que usa la regla de mora (services/mora.ts).
 * Si la fuente no responde, queda la lista base de mora.ts.
 */
import axios from 'axios'
import { logger } from '../index'
import { actualizarFeriados } from './mora'

export async function refrescarFeriados(): Promise<void> {
  const anio = new Date().getUTCFullYear()
  const fechas: string[] = []
  for (const a of [anio, anio + 1]) {
    try {
      const r = await axios.get<{ fecha: string }[]>(`https://api.argentinadatos.com/v1/feriados/${a}`, { timeout: 15_000 })
      if (Array.isArray(r.data) && r.data.length) fechas.push(...r.data.map((f) => f.fecha).filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)))
    } catch (err) {
      logger.warn({ err: String(err) }, `⚠️ No se pudieron traer los feriados de ${a} — queda la lista base`)
    }
  }
  if (fechas.length) actualizarFeriados(fechas)
}
