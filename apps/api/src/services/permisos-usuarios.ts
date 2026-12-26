/**
 * Qué puede hacer cada rol con las cuentas de usuario.
 * - ADMIN: todo.
 * - OPERADOR: crear y editar cuentas de propietarios e inquilinos, y cambiar su propio nombre y contraseña.
 *   No toca cuentas del equipo, ni cambia roles o estados.
 */
export interface CuentaUsuario { id: string; email: string; rol: string; activo: boolean; personaId: string | null }
export interface CambiosUsuario { email?: string; rol?: string; activo?: boolean; personaId?: string | null }

const CLIENTES = ['PROPIETARIO', 'INQUILINO']

/** Devuelve el motivo si no está permitido, o null si puede. */
export function motivoNoPuedeCrear(rolDeQuien: string | undefined, rolNuevo: string): string | null {
  if (rolDeQuien === 'ADMIN') return null
  if (rolDeQuien === 'OPERADOR' && CLIENTES.includes(rolNuevo)) return null
  return 'Solo un administrador puede crear cuentas del equipo'
}

export function motivoNoPuedeEditar(
  quien: { id?: string; rol?: string }, cuenta: CuentaUsuario, cambios: CambiosUsuario,
): string | null {
  if (quien.rol === 'ADMIN') return null
  if (quien.rol !== 'OPERADOR') return 'Acceso no autorizado'
  const propia = quien.id === cuenta.id
  if (!propia && !CLIENTES.includes(cuenta.rol)) return 'Solo un administrador puede modificar cuentas del equipo'
  // El formulario manda todos los campos: solo importa lo que cambia
  const cambia = (k: keyof CambiosUsuario) => cambios[k] !== undefined && (cambios[k] ?? null) !== cuenta[k]
  if (cambia('rol') || cambia('activo')) return 'Solo un administrador puede cambiar el rol o el estado'
  if (propia && (cambia('email') || cambia('personaId'))) return 'Solo un administrador puede cambiar el email de una cuenta del equipo'
  return null
}
