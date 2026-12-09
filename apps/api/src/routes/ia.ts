import { Router } from 'express'
import Anthropic from '@anthropic-ai/sdk'
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema'
import sharp from 'sharp'
import { prisma } from '../index'
import { leerFoto } from '../services/placas-ig'

const router = Router()

// Cuántas fotos mira Claude como máximo (las primeras, en el orden cargado)
const MAX_FOTOS_IA = 8

const TIPO_LABEL: Record<string, string> = {
  DEPARTAMENTO: 'Departamento', MONOAMBIENTE: 'Monoambiente', CASA: 'Casa', LOCAL: 'Local comercial',
  TERRENO: 'Terreno', OFICINA: 'Oficina',
}

// Formato de respuesta garantizado por la API (structured outputs) — no hace falta limpiar markdown
const FORMATO = jsonSchemaOutputFormat({
  type: 'object',
  properties: {
    descripcion: { type: 'string' },
    instagram: { type: 'string' },
    whatsapp: { type: 'string' },
  },
  required: ['descripcion', 'instagram', 'whatsapp'],
  additionalProperties: false,
} as const)

/** Achica cada foto (lado mayor 1568px, el máximo que Claude aprovecha) y la pasa a base64 */
async function fotosComoBloques(urls: string[]): Promise<Anthropic.ImageBlockParam[]> {
  const bloques: Anthropic.ImageBlockParam[] = []
  for (const url of urls.slice(0, MAX_FOTOS_IA)) {
    try {
      const buf = await sharp(await leerFoto(url))
        .rotate()
        .resize(1568, 1568, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer()
      bloques.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: buf.toString('base64') } })
    } catch {
      // Una foto ilegible no frena la generación: se describe con las demás
    }
  }
  return bloques
}

router.post('/generar-descripcion', async (req, res) => {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) {
    return res.status(503).json({ error: 'ANTHROPIC_API_KEY no configurada en el servidor.' })
  }

  const {
    propiedadId,
    tipo, direccion, barrio, superficie, dormitorios, banos,
    cochera, piso, antiguedad, enAlquiler, enVenta,
    alquilerBase, valorVenta, caracteristicas = [],
  } = req.body

  // Si la propiedad ya está guardada, Claude también mira sus fotos
  let imagenes: Anthropic.ImageBlockParam[] = []
  if (typeof propiedadId === 'string' && propiedadId) {
    const fotos = await prisma.propiedadImagen.findMany({
      where: { propiedadId },
      orderBy: { orden: 'asc' },
      select: { url: true },
    })
    imagenes = await fotosComoBloques(fotos.map((f) => f.url))
  }

  const detalles = [
    `Tipo: ${TIPO_LABEL[tipo] ?? tipo}`,
    `Dirección: ${direccion}${barrio ? `, ${barrio}` : ''}, Posadas, Misiones`,
    superficie ? `Superficie: ${superficie} m²` : null,
    dormitorios ? `Dormitorios: ${dormitorios}` : null,
    banos ? `Baños: ${banos}` : null,
    cochera ? 'Cochera incluida' : null,
    piso ? `Piso/Unidad: ${piso}` : null,
    antiguedad ? `Antigüedad: ${antiguedad} años` : null,
    enAlquiler && alquilerBase ? `Alquiler: $${Number(alquilerBase).toLocaleString('es-AR')} ARS/mes` : null,
    enVenta && valorVenta ? `Precio de venta: USD ${Number(valorVenta).toLocaleString('es-AR')}` : null,
    caracteristicas.length ? `Características: ${caracteristicas.join(', ')}` : null,
  ].filter(Boolean).join('\n')

  const operacion = enAlquiler && enVenta ? 'alquiler y venta' : enAlquiler ? 'alquiler' : 'venta'

  const sobreFotos = imagenes.length
    ? `Te paso ${imagenes.length} foto${imagenes.length > 1 ? 's' : ''} de la propiedad. Usalas para describir lo que realmente se ve: ambientes, luz natural, pisos, terminaciones, cocina, patio o vistas. Mencioná solo lo que se ve con claridad en las fotos o figura en los datos; si una foto no deja claro algo, no lo afirmes. No describas personas ni objetos personales.`
    : 'No hay fotos: basate solo en los datos.'

  const prompt = `Sos el redactor de "Gutleber & Co.", una inmobiliaria de Posadas, Misiones. Tu estilo es elegante, sobrio y directo: sin frases hechas, sin adjetivos vacíos y sin exagerar.

Escribí los textos para una propiedad en ${operacion}.

DATOS DE LA PROPIEDAD:
${detalles}

${sobreFotos}

Los datos cargados (superficie, dormitorios, precio, etc.) mandan sobre lo que parezca en las fotos.

Textos:
- descripcion: descripción pública de 3 a 5 oraciones. Resaltá lo más valioso de la propiedad y la zona, tono boutique pero accesible. No repitas el precio.
- instagram: texto para el posteo, máximo 220 caracteres, tono aspiracional y elegante, pocos emojis.
- whatsapp: mensaje directo e informativo, máximo 300 caracteres, con los datos clave y un cierre que invite a consultar.

Escribí en español rioplatense, tratando de "vos" al lector.`

  try {
    const client = new Anthropic({ apiKey: key })
    const msg = await client.messages.parse({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      output_config: { effort: 'medium', format: FORMATO },
      messages: [{ role: 'user', content: [...imagenes, { type: 'text', text: prompt }] }],
    })

    if (msg.stop_reason === 'refusal') {
      return res.status(502).json({ error: 'La IA no pudo generar el texto para estas fotos. Probá de nuevo o escribilo a mano.' })
    }
    if (!msg.parsed_output) {
      return res.status(502).json({ error: 'La IA devolvió una respuesta incompleta. Probá de nuevo.' })
    }
    res.json({ ...msg.parsed_output, fotosAnalizadas: imagenes.length })
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ error: 'La IA está saturada en este momento. Probá en un minuto.' })
    }
    if (err instanceof Anthropic.AuthenticationError) {
      return res.status(503).json({ error: 'La clave ANTHROPIC_API_KEY del servidor no es válida.' })
    }
    const detalle = err instanceof Error ? err.message : 'Error desconocido'
    res.status(500).json({ error: `Error al generar descripción: ${detalle}` })
  }
})

export default router
