import { Request } from 'express'

/**
 * Límite de intentos en memoria (una sola instancia de la API, alcanza).
 * Cuenta por clave (email o IP) dentro de una ventana; al pasar el máximo bloquea hasta que vence.
 */
interface Registro { cuenta: number; desde: number }

export class LimiteIntentos {
  private registros = new Map<string, Registro>()
  constructor(private maximo: number, private ventanaMs: number) {
    // Limpieza periódica para que el mapa no crezca indefinidamente
    setInterval(() => {
      const ahora = Date.now()
      for (const [k, r] of this.registros) if (ahora - r.desde > this.ventanaMs) this.registros.delete(k)
    }, this.ventanaMs).unref()
  }

  /** Minutos que faltan si la clave está bloqueada; 0 si puede intentar. */
  bloqueado(clave: string): number {
    const r = this.registros.get(clave)
    if (!r) return 0
    const pasado = Date.now() - r.desde
    if (pasado > this.ventanaMs) { this.registros.delete(clave); return 0 }
    return r.cuenta >= this.maximo ? Math.ceil((this.ventanaMs - pasado) / 60_000) : 0
  }

  sumar(clave: string) {
    const ahora = Date.now()
    const r = this.registros.get(clave)
    if (!r || ahora - r.desde > this.ventanaMs) this.registros.set(clave, { cuenta: 1, desde: ahora })
    else r.cuenta++
  }

  limpiar(clave: string) { this.registros.delete(clave) }
}

/**
 * IP del cliente. Cadena en producción: cliente → Traefik (agrega la IP del cliente) → nginx (agrega
 * la de Traefik) → API. Se toma la anteúltima: la que puso Traefik, que el cliente no puede falsear.
 */
export function ipDe(req: Request): string {
  const xff = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return (xff.length >= 2 ? xff[xff.length - 2] : xff[0]) || req.socket.remoteAddress || 'desconocida'
}
