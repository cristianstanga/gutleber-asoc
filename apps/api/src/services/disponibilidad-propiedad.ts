/**
 * Qué operaciones sigue ofreciendo una propiedad. `enAlquiler` / `enVenta` dicen a qué se dedica, no si
 * está libre: una casa alquilada sigue con enAlquiler=true. Está libre si no tiene un contrato activo de ese tipo.
 */
interface ConContratos { enAlquiler: boolean; enVenta: boolean; vinculos: { tipo: string }[] }

/** Deja solo las propiedades libres, con enAlquiler / enVenta en true únicamente para lo que se puede ofrecer hoy */
export function soloDisponibles<T extends ConContratos>(propiedades: T[]): T[] {
  return propiedades
    .map((p) => ({
      ...p,
      enAlquiler: p.enAlquiler && !p.vinculos.some((v) => v.tipo === 'ALQUILER'),
      enVenta: p.enVenta && !p.vinculos.some((v) => v.tipo === 'VENTA'),
    }))
    .filter((p) => p.enAlquiler || p.enVenta)
}
