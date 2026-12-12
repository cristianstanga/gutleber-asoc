/**
 * Notificaciones push al panel instalado como app (iPhone: "Agregar a pantalla de inicio", iOS 16.4+).
 * No dependen de Meta: las manda el servidor directo al teléfono.
 *
 * Las claves VAPID se generan solas la primera vez y se guardan en ConfigSistema
 * (no hay que cargar nada en Dokploy). Si se borran, todos los teléfonos tienen que volver a activar.
 */
import webpush from 'web-push'
import { prisma, logger } from '../index'

/** Tipos de aviso: cada teléfono elige cuáles recibir */
export const TIPOS_AVISO = ['prioridad', 'humano', 'adjunto', 'visita', 'catalogo', 'agente', 'sistema', 'mensaje'] as const
/** Avisos que vienen apagados (hay que activarlos a propósito) */
const APAGADOS_POR_DEFECTO: string[] = ['mensaje']
export type TipoAviso = (typeof TIPOS_AVISO)[number]

const CLAVE_VAPID = 'push_vapid_keys'
let claves: { publicKey: string; privateKey: string } | null = null

async function vapid() {
  if (claves) return claves
  const guardadas = await prisma.configSistema.findUnique({ where: { clave: CLAVE_VAPID } })
  if (guardadas) {
    claves = JSON.parse(guardadas.valor)
  } else {
    claves = webpush.generateVAPIDKeys()
    await prisma.configSistema.create({ data: { clave: CLAVE_VAPID, valor: JSON.stringify(claves) } })
    logger.info('🔑 Claves de notificaciones push generadas')
  }
  webpush.setVapidDetails('mailto:contacto@gutleberyco.com', claves!.publicKey, claves!.privateKey)
  return claves!
}

export async function clavePublicaPush(): Promise<string> {
  return (await vapid()).publicKey
}

export interface AvisoPush {
  tipo: TipoAviso
  titulo: string
  cuerpo: string
  /** Ruta del panel que abre al tocar la notificación, ej. /inbox?c=<id> */
  url?: string
}

/** Manda el aviso a todos los teléfonos del equipo (admin/operador) que tengan ese tipo activado */
export async function notificarEquipo(aviso: AvisoPush): Promise<void> {
  try {
    await vapid()
    const subs = await prisma.pushSuscripcion.findMany({
      where: { usuario: { activo: true, rol: { in: ['ADMIN', 'OPERADOR'] } } },
    })
    const payload = JSON.stringify({
      title: aviso.titulo,
      body: aviso.cuerpo.slice(0, 240),
      url: aviso.url ?? '/dashboard',
      tag: aviso.url ?? aviso.tipo, // agrupa avisos de la misma conversación
    })
    await Promise.allSettled(
      subs
        .filter((s) => {
          const prefs = (s.prefs as Partial<Record<TipoAviso, boolean>> | null) ?? {}
          return APAGADOS_POR_DEFECTO.includes(aviso.tipo) ? prefs[aviso.tipo] === true : prefs[aviso.tipo] !== false
        })
        .map((s) =>
          webpush
            .sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 6 })
            .catch(async (err: { statusCode?: number }) => {
              // 404/410: el teléfono desinstaló la app o revocó el permiso → se borra
              if (err?.statusCode === 404 || err?.statusCode === 410) {
                await prisma.pushSuscripcion.delete({ where: { id: s.id } }).catch(() => {})
              } else {
                logger.warn({ err: String(err), sub: s.id }, '⚠️ Push no enviado')
              }
            }),
        ),
    )
  } catch (err) {
    logger.error({ err }, '❌ Error mandando notificaciones push')
  }
}
