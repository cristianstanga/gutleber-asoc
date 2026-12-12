/**
 * Placa de propiedad para WhatsApp (catálogo, CRM, vista previa en el panel).
 * Desde 2026-12-11 usa la MISMA portada que Instagram (placas-ig.ts, 4:5 1080×1350):
 * la plantilla cuadrada anterior se retiró para que todo se vea igual.
 */
import { generarPortadaIG, generarPortadaCuadradaIG, generarFotoIG, OpcionesPlacasIG } from './placas-ig'

/** Propiedad tal como viene de Prisma (campos que usa la placa) */
export interface PropiedadPlaca {
  tipo: string
  direccion: string
  barrio?: string | null
  superficie?: number | null
  loteFrente?: number | null
  loteFondo?: number | null
  dormitorios?: number | null
  banos?: number | null
  cochera?: boolean | null
  amenities?: string[]
  enAlquiler: boolean
  enVenta: boolean
  alquilerBase?: number | null
  valorVenta?: number | null
}

const datos = (p: PropiedadPlaca, fotos: string[]) => ({
  tipo: p.tipo, direccion: p.direccion, barrio: p.barrio,
  superficie: p.superficie, loteFrente: p.loteFrente, loteFondo: p.loteFondo,
  dormitorios: p.dormitorios, banos: p.banos, cochera: p.cochera, amenities: p.amenities ?? [],
  enAlquiler: p.enAlquiler, enVenta: p.enVenta, alquilerBase: p.alquilerBase, valorVenta: p.valorVenta,
  fotos,
})

/** Portada de la propiedad (primera foto + datos) */
export function generarTarjeta(p: PropiedadPlaca, imagenUrl: string, op: OpcionesPlacasIG = {}): Promise<Buffer> {
  return generarPortadaIG(datos(p, [imagenUrl]), op)
}

/** Portada cuadrada (1080×1080) — imagen principal del catálogo de WhatsApp */
export function generarTarjetaCuadrada(p: PropiedadPlaca, imagenUrl: string): Promise<Buffer> {
  return generarPortadaCuadradaIG(datos(p, [imagenUrl]))
}

/** Placa N: la 0 es la portada; las demás, la foto limpia con el logo */
export function generarPlacaN(p: PropiedadPlaca, fotos: string[], n: number): Promise<Buffer> {
  return n === 0 ? generarTarjeta(p, fotos[0]) : generarFotoIG(fotos[n])
}
