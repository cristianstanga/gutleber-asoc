import { Response, NextFunction } from 'express'
import { AuthRequest } from './auth'

/**
 * Las rutas del panel son del equipo (ADMIN / OPERADOR). Propietarios e inquilinos solo pueden
 * usar lo que muestran "Mis propiedades" y "Mi contrato" — todo lo demás responde 403.
 * (Antes solo se escondía en el frontend: con su sesión podían pedir contratos, pagos o
 * conversaciones de otros directamente a la API.)
 *
 * Si se agrega una pantalla nueva para propietarios o inquilinos, sumar acá sus rutas.
 * Las rutas por propiedad además verifican que la propiedad sea del propietario.
 */
const PERMITIDAS: Record<string, { metodo: string; ruta: RegExp }[]> = {
  PROPIETARIO: [
    { metodo: 'GET', ruta: /^\/api\/propiedades\/mis$/ },
    { metodo: 'GET', ruta: /^\/api\/propiedades\/[^/]+\/(analytics|resumen-pdf|resultado)$/ },
  ],
  INQUILINO: [
    { metodo: 'GET', ruta: /^\/api\/vinculos\/mi-contrato$/ },
  ],
}

export function soloEquipo(req: AuthRequest, res: Response, next: NextFunction) {
  const rol = req.userRol ?? ''
  if (rol === 'ADMIN' || rol === 'OPERADOR') return next()
  const ruta = req.originalUrl.split('?')[0].replace(/\/+$/, '')
  const ok = (PERMITIDAS[rol] ?? []).some((p) => p.metodo === req.method && p.ruta.test(ruta))
  if (ok) return next()
  return res.status(403).json({ error: 'Acceso no autorizado' })
}
