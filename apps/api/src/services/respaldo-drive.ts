/**
 * Copia de respaldo fuera del servidor, en Google Drive (2026-12-13).
 *
 * - Se conecta una vez desde el panel (Usuarios → "Conectar Google Drive") con la cuenta de la
 *   inmobiliaria. Se guarda el token en ConfigSistema; no hay claves que copiar.
 * - Permiso mínimo `drive.file`: la app solo ve y toca los archivos que crea ella misma.
 * - Cada noche (después del respaldo local de las 3): sube la copia de la base a
 *   "Respaldos Gutleber & Co./base" (se guardan 30 días) y las fotos/PDF nuevos a ".../archivos"
 *   (no se borra nada de ahí).
 *
 * Usa el mismo cliente OAuth de Google que el calendario (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET);
 * en Google Cloud ese cliente tiene que tener la API de Drive habilitada y la URL de retorno
 * https://app.gutleberyco.com/api/respaldo/google/callback autorizada.
 */
import fs from 'fs'
import path from 'path'
import jwt from 'jsonwebtoken'
import { google, drive_v3 } from 'googleapis'
import { prisma, logger } from '../index'

const APP_URL = process.env.APP_URL || 'https://app.gutleberyco.com'
const REDIRECT = `${APP_URL}/api/respaldo/google/callback`
const UPLOADS_DIR = path.join(process.cwd(), 'uploads')
const RETENER_DIAS_BASE = 30

const C = {
  TOKEN: 'drive_refresh_token',
  CUENTA: 'drive_cuenta',
  CARPETA: 'drive_carpeta',
  ULTIMO: 'drive_ultimo_respaldo',
  ERROR: 'drive_ultimo_error',
} as const

async function leer(clave: string) {
  return (await prisma.configSistema.findUnique({ where: { clave } }))?.valor ?? null
}
async function guardar(clave: string, valor: string) {
  await prisma.configSistema.upsert({ where: { clave }, update: { valor }, create: { clave, valor } })
}

function clienteOAuth() {
  const id = process.env.GOOGLE_CLIENT_ID, secreto = process.env.GOOGLE_CLIENT_SECRET
  if (!id || !secreto) throw new Error('Faltan GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET')
  return new google.auth.OAuth2(id, secreto, REDIRECT)
}

/** URL de Google para dar permiso. El state firmado evita que otro complete la conexión. */
export function urlConexion(usuarioId: string): string {
  const state = jwt.sign({ sub: usuarioId, p: 'drive' }, process.env.JWT_SECRET!, { expiresIn: '15m' })
  return clienteOAuth().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // fuerza a Google a devolver el token permanente aunque ya se haya dado permiso antes
    scope: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/userinfo.email'],
    state,
  })
}

export async function completarConexion(code: string, state: string): Promise<string> {
  const datos = jwt.verify(state, process.env.JWT_SECRET!) as { p?: string }
  if (datos.p !== 'drive') throw new Error('state inválido')
  const oauth = clienteOAuth()
  const { tokens } = await oauth.getToken(code)
  if (!tokens.refresh_token) throw new Error('Google no devolvió el token permanente')
  oauth.setCredentials(tokens)
  const info = await google.oauth2({ version: 'v2', auth: oauth }).userinfo.get()
  const cuenta = info.data.email ?? 'cuenta de Google'
  await guardar(C.TOKEN, tokens.refresh_token)
  await guardar(C.CUENTA, cuenta)
  await prisma.configSistema.deleteMany({ where: { clave: { in: [C.CARPETA, C.ERROR] } } })
  logger.info(`☁️ Google Drive conectado para respaldos: ${cuenta}`)
  return cuenta
}

export async function desconectar() {
  await prisma.configSistema.deleteMany({ where: { clave: { in: [C.TOKEN, C.CUENTA, C.CARPETA] } } })
}

export async function estadoRespaldo() {
  const [token, cuenta, ultimo, error] = await Promise.all([leer(C.TOKEN), leer(C.CUENTA), leer(C.ULTIMO), leer(C.ERROR)])
  return {
    conectado: !!token,
    cuenta,
    ultimo: ultimo ? JSON.parse(ultimo) as { fecha: string; base: string; archivosNuevos: number; archivosTotal: number } : null,
    error: error ? JSON.parse(error) as { fecha: string; mensaje: string } : null,
  }
}

async function driveConectado(): Promise<drive_v3.Drive | null> {
  const token = await leer(C.TOKEN)
  if (!token) return null
  const oauth = clienteOAuth()
  oauth.setCredentials({ refresh_token: token })
  return google.drive({ version: 'v3', auth: oauth })
}

async function carpeta(drive: drive_v3.Drive, nombre: string, padre?: string): Promise<string> {
  const q = [`name = '${nombre.replace(/'/g, "\\'")}'`, `mimeType = 'application/vnd.google-apps.folder'`, 'trashed = false']
  if (padre) q.push(`'${padre}' in parents`)
  const r = await drive.files.list({ q: q.join(' and '), fields: 'files(id)', pageSize: 1 })
  if (r.data.files?.[0]?.id) return r.data.files[0].id
  const c = await drive.files.create({
    requestBody: { name: nombre, mimeType: 'application/vnd.google-apps.folder', parents: padre ? [padre] : undefined },
    fields: 'id',
  })
  return c.data.id!
}

async function listar(drive: drive_v3.Drive, padre: string, campos = 'id, name, createdTime') {
  const todos: drive_v3.Schema$File[] = []
  let pageToken: string | undefined
  do {
    const r = await drive.files.list({
      q: `'${padre}' in parents and trashed = false`, fields: `nextPageToken, files(${campos})`, pageSize: 1000, pageToken,
    })
    todos.push(...(r.data.files ?? []))
    pageToken = r.data.nextPageToken ?? undefined
  } while (pageToken)
  return todos
}

async function subir(drive: drive_v3.Drive, archivo: string, padre: string) {
  await drive.files.create({
    requestBody: { name: path.basename(archivo), parents: [padre] },
    media: { body: fs.createReadStream(archivo) },
    fields: 'id',
  })
}

/**
 * Sube la copia de la base (si se pasa) y los archivos nuevos. Devuelve null si Drive no está conectado.
 * Errores: se guardan para mostrarlos en el panel y se relanzan.
 */
export async function respaldarEnDrive(archivoBase?: string) {
  const drive = await driveConectado()
  if (!drive) return null
  try {
    let raiz = await leer(C.CARPETA)
    if (raiz) {
      // Si la borraron desde Drive, se vuelve a crear
      const r = await drive.files.get({ fileId: raiz, fields: 'id, trashed' }).catch(() => null)
      if (!r || r.data.trashed) raiz = null
    }
    if (!raiz) { raiz = await carpeta(drive, 'Respaldos Gutleber & Co.'); await guardar(C.CARPETA, raiz) }
    const dirBase = await carpeta(drive, 'base', raiz)
    const dirArchivos = await carpeta(drive, 'archivos', raiz)

    // 1) Base de datos + rotación
    if (archivoBase) {
      await subir(drive, archivoBase, dirBase)
      const limite = Date.now() - RETENER_DIAS_BASE * 86_400_000
      for (const f of await listar(drive, dirBase)) {
        if (f.id && f.createdTime && new Date(f.createdTime).getTime() < limite) {
          await drive.files.delete({ fileId: f.id }).catch(() => {})
        }
      }
    }

    // 2) Fotos y PDF: solo los que todavía no están
    const yaSubidos = new Set((await listar(drive, dirArchivos, 'name')).map((f) => f.name))
    const locales = fs.existsSync(UPLOADS_DIR)
      ? fs.readdirSync(UPLOADS_DIR).filter((n) => fs.statSync(path.join(UPLOADS_DIR, n)).isFile())
      : []
    let nuevos = 0
    for (const n of locales) {
      if (yaSubidos.has(n)) continue
      await subir(drive, path.join(UPLOADS_DIR, n), dirArchivos)
      nuevos++
    }

    const resumen = {
      fecha: new Date().toISOString(),
      base: archivoBase ? path.basename(archivoBase) : '',
      archivosNuevos: nuevos,
      archivosTotal: yaSubidos.size + nuevos,
    }
    await guardar(C.ULTIMO, JSON.stringify(resumen))
    await prisma.configSistema.deleteMany({ where: { clave: C.ERROR } })
    logger.info(`☁️ Respaldo en Drive: ${resumen.base || 'sin base'} + ${nuevos} archivos nuevos`)
    return resumen
  } catch (err) {
    const mensaje = (err as { message?: string })?.message ?? String(err)
    await guardar(C.ERROR, JSON.stringify({ fecha: new Date().toISOString(), mensaje }))
    throw err
  }
}
