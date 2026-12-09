import { Router } from 'express'
import { prisma } from '../index'
import { estadoInstagram } from '../services/instagram'

const router = Router()

export const CLAVES_CONFIG = {
  REQUISITOS_ALQUILER: 'requisitos_alquiler',
  HORARIOS_ATENCION: 'horarios_atencion',
  // Sitio público (institucional)
  CONTACTO_TELEFONO: 'contacto_telefono',
  CONTACTO_WHATSAPP: 'contacto_whatsapp',
  CONTACTO_EMAIL: 'contacto_email',
  INSTAGRAM_USUARIO: 'instagram_usuario',
  TEXTO_NOSOTROS: 'texto_nosotros',
  TEXTO_SERVICIOS: 'texto_servicios',
} as const

export const DEFAULTS: Record<string, string> = {
  [CLAVES_CONFIG.REQUISITOS_ALQUILER]:
    'DNI vigente. Últimos 3 recibos de sueldo (o constancia de ingresos si es monotributista/autónomo). Garantía propietaria (escritura de inmueble libre de deuda en Misiones) o seguro de caución. Referencias personales y laborales.',
  [CLAVES_CONFIG.HORARIOS_ATENCION]:
    'Lunes a viernes de 9 a 18hs, sábados de 9 a 13hs. No se coordinan visitas domingos ni feriados.',
  [CLAVES_CONFIG.CONTACTO_TELEFONO]: '+54 9 3764 71-6705',
  [CLAVES_CONFIG.CONTACTO_WHATSAPP]: '5493764716705',
  [CLAVES_CONFIG.CONTACTO_EMAIL]: 'contacto@gutleberyco.com',
  [CLAVES_CONFIG.INSTAGRAM_USUARIO]: 'gutleberyco',
  // Textos iniciales del sitio (2026-11-29) — se pueden reemplazar desde Configuración del agente
  [CLAVES_CONFIG.TEXTO_NOSOTROS]:
    'Gutleber & Co. es un grupo dedicado a los bienes raíces en Posadas, Misiones, con más de quince años de trayectoria en el mercado inmobiliario de la región.\n\nEl equipo combina el conocimiento profundo del territorio con una mirada tecnológica y operativa de la gestión. Cada alquiler, venta y administración se apoya en procesos ordenados y herramientas propias que permiten seguir contratos, cobros y liquidaciones en tiempo real, con información clara y disponible para propietarios e inquilinos.\n\nLa búsqueda es constante: una gestión eficiente, transparente y cercana, en la que cada propiedad recibe el cuidado que merece y cada cliente sabe, en todo momento, en qué punto está su operación.\n\nLa firma cuenta con la matriculación profesional de Cintia Gutleber, Corredora Pública Inmobiliaria (Mat. CCPIM N° 56).',
  [CLAVES_CONFIG.TEXTO_SERVICIOS]:
    'Administración de alquileres\nGestión integral de la propiedad alquilada: cobro mensual, liquidación y transferencia al propietario, ajustes por índice según contrato, seguimiento de vencimientos y comunicación directa con los inquilinos. Cada propietario accede en línea al estado de sus propiedades y a sus liquidaciones.\n\nAlquileres\nPublicación y difusión de la propiedad, coordinación de visitas, verificación de requisitos y garantías, y redacción de contratos conforme a la normativa vigente.\n\nVentas\nAcompañamiento en todo el proceso: valuación de la propiedad, publicación, visitas, negociación y coordinación hasta la escritura.\n\nTasaciones\nValuación profesional de inmuebles a cargo de corredora matriculada, basada en el mercado real de Posadas y la región.',
}

// Estado de la conexión con Instagram (solo lectura)
router.get('/instagram/estado', async (_req, res) => {
  res.json(await estadoInstagram())
})

router.get('/', async (_req, res) => {
  const items = await prisma.configSistema.findMany()
  const mapa: Record<string, string> = { ...DEFAULTS }
  for (const item of items) if (item.valor.trim()) mapa[item.clave] = item.valor
  res.json(mapa)
})

router.put('/:clave', async (req, res) => {
  const { valor } = req.body
  if (typeof valor !== 'string') return res.status(400).json({ error: 'valor debe ser texto' })

  const item = await prisma.configSistema.upsert({
    where: { clave: req.params.clave },
    update: { valor },
    create: { clave: req.params.clave, valor },
  })
  res.json(item)
})

export default router
