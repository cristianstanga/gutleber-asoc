import { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { prisma } from '../index'

export interface AuthRequest extends Request {
  userId?: string
  userEmail?: string
  userRol?: string
  userPersonaId?: string | null
}

/**
 * Valida la sesión y consulta al usuario en cada pedido: si se lo desactivó o borró, queda afuera en el acto
 * (la sesión dura 90 días). El rol y la persona también salen de la base, no de la sesión.
 */
export async function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token requerido' })
  }
  let id: string | undefined
  try {
    id = (jwt.verify(header.slice(7), process.env.JWT_SECRET!) as { sub?: string }).sub
  } catch { /* vencido o alterado */ }
  if (!id) return res.status(401).json({ error: 'Token inválido o expirado' })

  let usuario
  try {
    usuario = await prisma.usuario.findUnique({ where: { id }, select: { id: true, email: true, rol: true, personaId: true, activo: true } })
  } catch {
    // 503 y no 401: una falla de la base no tiene que cerrarle la sesión a nadie
    return res.status(503).json({ error: 'No se pudo validar la sesión. Probá de nuevo.' })
  }
  if (!usuario?.activo) return res.status(401).json({ error: 'Usuario desactivado' })
  req.userId = usuario.id
  req.userEmail = usuario.email
  req.userRol = usuario.rol
  req.userPersonaId = usuario.personaId
  next()
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  if (req.userRol !== 'ADMIN') {
    return res.status(403).json({ error: 'Se requiere rol de administrador' })
  }
  next()
}

export function requireAdminOrOperador(req: AuthRequest, res: Response, next: NextFunction) {
  if (!['ADMIN', 'OPERADOR'].includes(req.userRol ?? '')) {
    return res.status(403).json({ error: 'Acceso no autorizado' })
  }
  next()
}
