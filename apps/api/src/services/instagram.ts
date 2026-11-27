import axios from 'axios'
import { logger } from '../index'

const BASE = 'https://graph.facebook.com/v25.0'

function getCreds() {
  const token = process.env.INSTAGRAM_ACCESS_TOKEN
  const accountId = process.env.INSTAGRAM_ACCOUNT_ID
  if (!token || !accountId) throw new Error('Variables INSTAGRAM_ACCESS_TOKEN e INSTAGRAM_ACCOUNT_ID no configuradas')
  return { token, accountId }
}

export interface PublicarPayload {
  imagenUrl: string          // URL pública accesible por Meta
  caption: string
  imagenesExtra?: string[]   // Para carrusel
}

// Meta procesa cada imagen en forma asíncrona: publicar antes de que el container esté
// FINISHED falla (sobre todo en carruseles). Espera hasta ~60s.
async function esperarContainer(id: string, token: string): Promise<void> {
  for (let i = 0; i < 30; i++) {
    const { data } = await axios.get(`${BASE}/${id}`, { params: { fields: 'status_code,status', access_token: token } })
    if (data.status_code === 'FINISHED') return
    if (data.status_code === 'ERROR' || data.status_code === 'EXPIRED') {
      throw new Error(`Instagram rechazó la imagen (${data.status_code}): ${data.status ?? ''}`)
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  throw new Error('Instagram tardó demasiado en procesar las imágenes')
}

/** Lectura de solo lectura del perfil — para mostrar en el panel si la conexión anda. */
export async function estadoInstagram(): Promise<
  { ok: true; username: string; nombre?: string; seguidores?: number; publicaciones?: number } | { ok: false; error: string }
> {
  try {
    const { token, accountId } = getCreds()
    const { data } = await axios.get(`${BASE}/${accountId}`, {
      params: { fields: 'username,name,followers_count,media_count', access_token: token },
    })
    return { ok: true, username: data.username, nombre: data.name, seguidores: data.followers_count, publicaciones: data.media_count }
  } catch (err: unknown) {
    const e = err as { response?: { data?: { error?: { message?: string } } }; message?: string }
    return { ok: false, error: e.response?.data?.error?.message ?? e.message ?? 'Error desconocido' }
  }
}

// Publicar imagen simple
async function publicarImagen(payload: PublicarPayload): Promise<string> {
  const { token, accountId } = getCreds()

  // 1. Crear media container
  const { data: media } = await axios.post(
    `${BASE}/${accountId}/media`,
    {
      image_url: payload.imagenUrl,
      caption: payload.caption,
      access_token: token,
    }
  )

  // 2. Publicar (cuando Meta terminó de procesar la imagen)
  await esperarContainer(media.id, token)
  const { data: published } = await axios.post(
    `${BASE}/${accountId}/media_publish`,
    { creation_id: media.id, access_token: token }
  )

  logger.info(`📸 Instagram: post publicado ${published.id}`)
  return published.id as string
}

// Publicar carrusel (múltiples fotos)
async function publicarCarrusel(payload: PublicarPayload): Promise<string> {
  const { token, accountId } = getCreds()
  const todasLasUrls = [payload.imagenUrl, ...(payload.imagenesExtra || [])]

  // 1. Crear containers individuales para cada foto
  const containerIds = await Promise.all(
    todasLasUrls.map((url) =>
      axios
        .post(`${BASE}/${accountId}/media`, {
          image_url: url,
          is_carousel_item: true,
          access_token: token,
        })
        .then((r) => r.data.id as string)
    )
  )

  // 2. Crear container del carrusel
  const { data: carousel } = await axios.post(
    `${BASE}/${accountId}/media`,
    {
      media_type: 'CAROUSEL',
      children: containerIds.join(','),
      caption: payload.caption,
      access_token: token,
    }
  )

  // 3. Publicar (cuando Meta terminó de procesar todo)
  await Promise.all(containerIds.map((id) => esperarContainer(id, token)))
  await esperarContainer(carousel.id, token)
  const { data: published } = await axios.post(
    `${BASE}/${accountId}/media_publish`,
    { creation_id: carousel.id, access_token: token }
  )

  logger.info(`📸 Instagram: carrusel publicado ${published.id}`)
  return published.id as string
}

/**
 * Borra una publicación. Si Meta responde que ya no existe (por ejemplo, se borró a mano
 * desde la app), se informa como yaNoExiste para que el sistema limpie su registro.
 */
export async function eliminarPublicacion(mediaId: string): Promise<{ ok: boolean; yaNoExiste?: boolean; error?: string }> {
  const { token } = getCreds()
  try {
    await axios.delete(`${BASE}/${mediaId}`, { params: { access_token: token } })
    logger.info(`🗑️ Instagram: publicación ${mediaId} eliminada`)
    return { ok: true }
  } catch (err: unknown) {
    const e = err as { response?: { data?: { error?: { message?: string; code?: number; error_subcode?: number } } }; message?: string }
    const meta = e.response?.data?.error
    // code 100 + subcode 33: el objeto no existe / ya fue borrado
    if (meta?.code === 100 && meta?.error_subcode === 33) return { ok: false, yaNoExiste: true }
    return { ok: false, error: meta?.message ?? e.message ?? 'Error desconocido' }
  }
}

/** Publica una historia (imagen 9:16). Requiere cuenta profesional. */
export async function publicarHistoria(imagenUrl: string): Promise<string> {
  const { token, accountId } = getCreds()
  const { data: media } = await axios.post(`${BASE}/${accountId}/media`, {
    image_url: imagenUrl,
    media_type: 'STORIES',
    access_token: token,
  })
  await esperarContainer(media.id, token)
  const { data: published } = await axios.post(`${BASE}/${accountId}/media_publish`, {
    creation_id: media.id,
    access_token: token,
  })
  logger.info(`📸 Instagram: historia publicada ${published.id}`)
  return published.id as string
}

export async function publicarPropiedad(payload: PublicarPayload): Promise<string> {
  const esCarrusel = payload.imagenesExtra && payload.imagenesExtra.length > 0
  return esCarrusel ? publicarCarrusel(payload) : publicarImagen(payload)
}
