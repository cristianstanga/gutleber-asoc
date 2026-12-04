import { Router } from 'express'
import { prisma } from '../index'
import { generarContratoPDF } from '../services/contrato'
import { AuthRequest } from '../middleware/auth'
import { EstadoPago, TipoPago, Moneda } from '@prisma/client'
import { hoyAR, diaHabilDesde } from '../services/cron'

const router = Router()

// Vista inquilino — su contrato activo con pagos recientes
router.get('/mi-contrato', async (req: AuthRequest, res) => {
  if (!req.userPersonaId) return res.status(400).json({ error: 'Sin persona vinculada a este usuario' })
  const vinculo = await prisma.vinculo.findFirst({
    where: { personaId: req.userPersonaId, tipo: 'ALQUILER', activo: true },
    include: {
      propiedad: { include: { imagenes: { orderBy: { orden: 'asc' }, take: 1 }, propietario: true } },
      persona: true,
    },
  })
  if (!vinculo) return res.status(404).json({ error: 'No tenés un contrato activo' })

  const pagos = await prisma.pago.findMany({
    where: { vinculoId: vinculo.id },
    orderBy: { fechaVencimiento: 'desc' },
    take: 12,
  })

  res.json({ vinculo, pagos })
})

router.get('/', async (req, res) => {
  const { activo, tipo } = req.query
  const where: Record<string, unknown> = {}
  if (activo !== undefined) where.activo = activo === 'true'
  if (tipo) where.tipo = tipo

  const vinculos = await prisma.vinculo.findMany({
    where,
    include: { propiedad: true, persona: true },
    orderBy: { fechaInicio: 'desc' },
  })
  res.json(vinculos)
})

router.get('/:id', async (req, res) => {
  const vinculo = await prisma.vinculo.findUnique({
    where: { id: req.params.id },
    include: {
      propiedad: true,
      persona: true,
      pagos: { orderBy: { fechaVencimiento: 'desc' } },
    },
  })
  if (!vinculo) return res.status(404).json({ error: 'Vínculo no encontrado' })
  res.json(vinculo)
})

router.post('/', async (req, res) => {
  const { propiedadId, personaId, tipo, fechaInicio, duracionMeses, alquilerInicial, indice, periodicidad, honorariosPct, administrado, notas } = req.body

  if (tipo === 'ALQUILER') {
    const vigente = await prisma.vinculo.findFirst({ where: { propiedadId, tipo: 'ALQUILER', activo: true }, include: { persona: true } })
    if (vigente) return res.status(400).json({ error: `Esta propiedad ya tiene un contrato de alquiler vigente (${vigente.persona.nombre} ${vigente.persona.apellido ?? ''}). Finalizalo antes de crear uno nuevo.` })
  }

  const alquilerActual = alquilerInicial
  const inicio = new Date(fechaInicio)

  // Calcular fecha fin a partir de duración en meses
  let fechaFin: Date | undefined
  if (duracionMeses) {
    fechaFin = new Date(inicio)
    fechaFin.setMonth(fechaFin.getMonth() + Number(duracionMeses))
  }

  const proximaActualizacion = new Date(inicio)
  proximaActualizacion.setMonth(proximaActualizacion.getMonth() + (periodicidad || 3))

  const vinculo = await prisma.vinculo.create({
    data: {
      propiedadId,
      personaId,
      tipo,
      fechaInicio: inicio,
      fechaFin,
      duracionMeses: duracionMeses ? Number(duracionMeses) : undefined,
      administrado: administrado === true || administrado === 'true',
      alquilerInicial,
      alquilerActual,
      indice,
      periodicidad: periodicidad || 3,
      honorariosPct: honorariosPct != null ? Number(honorariosPct) : 8,
      proximaActualizacion,
      notas,
      activo: true,
    },
    include: { propiedad: true, persona: true },
  })

  if (tipo === 'ALQUILER') {
    await prisma.propiedad.update({
      where: { id: propiedadId },
      data: { enAlquiler: true, administrada: administrado === true || administrado === 'true' },
    })

    // Solo se genera el cobro del MES EN CURSO (si el contrato ya empezó). Los meses anteriores no se
    // crean: el sistema arrancó a operar en diciembre 2026 y lo anterior se cobró por fuera.
    // (Si algún mes viejo quedó realmente impago, se carga a mano desde Pagos.)
    const hoy = new Date()
    const inicioMesActual = new Date(hoy.getFullYear(), hoy.getMonth(), 1)
    if (new Date(inicio.getFullYear(), inicio.getMonth(), 1) <= inicioMesActual) {
      const periodo = inicioMesActual.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' })
        .replace(' ', '-').toLowerCase()
      const yaExiste = await prisma.pago.findFirst({ where: { vinculoId: vinculo.id, periodo } })
      if (!yaExiste) {
        await prisma.pago.create({
          data: {
            tipo: TipoPago.ALQUILER,
            concepto: `Alquiler ${periodo} — ${vinculo.propiedad?.direccion}`,
            monto: alquilerInicial || 0,
            moneda: Moneda.ARS,
            periodo,
            estado: EstadoPago.PENDIENTE,
            fechaVencimiento: diaHabilDesde(hoyAR(), 10),
            propiedadId,
            personaId,
            vinculoId: vinculo.id,
          },
        })
      }
    }
  }

  res.status(201).json(vinculo)
})


router.put('/:id', async (req, res) => {
  const vinculo = await prisma.vinculo.update({ where: { id: req.params.id }, data: req.body })
  res.json(vinculo)
})

// El ajuste de la fecha pactada ya se hizo por fuera del sistema (el monto actual está bien):
// se mueve la fecha del próximo ajuste a la siguiente que corresponda, sin tocar el monto.
router.patch('/:id/saltar-ajuste', async (req, res) => {
  const v = await prisma.vinculo.findUnique({ where: { id: req.params.id } })
  if (!v?.proximaActualizacion) return res.status(400).json({ error: 'El contrato no tiene fecha de ajuste' })
  const hoy = hoyAR()
  const meses = v.periodicidad || 4
  const prox = new Date(v.proximaActualizacion)
  if (prox >= hoy) return res.status(400).json({ error: 'El ajuste todavía no está atrasado' })
  while (prox < hoy) prox.setUTCMonth(prox.getUTCMonth() + meses)
  const actualizado = await prisma.vinculo.update({ where: { id: v.id }, data: { proximaActualizacion: prox } })
  // Propuestas viejas de ese contrato quedan sin efecto
  await prisma.propuestaAjuste.updateMany({ where: { vinculoId: v.id, estado: 'PENDIENTE' }, data: { estado: 'ANULADA' } })
  res.json(actualizado)
})

router.patch('/:id/cerrar', async (req, res) => {
  const { fechaFin } = req.body
  const vinculo = await prisma.vinculo.update({
    where: { id: req.params.id },
    data: { activo: false, fechaFin: fechaFin ? new Date(fechaFin) : new Date() },
  })
  res.json(vinculo)
})

// ─── Generar contrato PDF ─────────────────────────────────────────────────────
router.get('/:id/contrato', async (req, res) => {
  const vinculo = await prisma.vinculo.findUnique({
    where: { id: req.params.id },
    include: {
      propiedad: true,
      persona: true,
    },
  })
  if (!vinculo) return res.status(404).json({ error: 'Vínculo no encontrado' })
  if (vinculo.tipo !== 'ALQUILER') return res.status(400).json({ error: 'Solo se generan contratos para alquileres' })

  // Buscar propietario: primero desde propiedad.propietario, fallback al vínculo ADMINISTRACION
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore — propietario relation added in latest migration; TS server may need restart
  const propiedadConPropietario = await prisma.propiedad.findUnique({
    where: { id: vinculo.propiedadId },
    include: { propietario: true },
  }) as any
  let propietarioPersona = propiedadConPropietario?.propietario ?? null
  if (!propietarioPersona) {
    const vinculoPropietario = await prisma.vinculo.findFirst({
      where: { propiedadId: vinculo.propiedadId, tipo: { in: ['ADMINISTRACION', 'VENTA'] }, activo: true },
      include: { persona: true },
    })
    propietarioPersona = vinculoPropietario?.persona ?? null
  }

  try {
    const pdf = await generarContratoPDF({
      propiedad: {
        direccion: vinculo.propiedad.direccion,
        tipo: vinculo.propiedad.tipo,
        superficie: vinculo.propiedad.superficie,
        dormitorios: (vinculo.propiedad as any).dormitorios,
        banos: (vinculo.propiedad as any).banos,
        piso: (vinculo.propiedad as any).piso,
        cochera: (vinculo.propiedad as any).cochera,
      },
      inquilino: {
        nombre: vinculo.persona.nombre,
        apellido: vinculo.persona.apellido,
        dni: vinculo.persona.dni,
        whatsapp: vinculo.persona.whatsapp,
        email: vinculo.persona.email,
      },
      propietario: propietarioPersona
        ? {
            nombre: propietarioPersona.nombre,
            apellido: propietarioPersona.apellido,
            dni: propietarioPersona.dni,
          }
        : null,
      contrato: {
        fechaInicio: vinculo.fechaInicio,
        fechaFin: vinculo.fechaFin,
        alquilerInicial: vinculo.alquilerInicial || 0,
        alquilerActual: vinculo.alquilerActual || 0,
        indice: vinculo.indice,
        periodicidad: vinculo.periodicidad,
        notas: vinculo.notas,
      },
    })

    const filename = `contrato-${vinculo.persona.apellido.toLowerCase()}-${vinculo.propiedad.direccion.split(' ')[0].toLowerCase()}.pdf`
    res.set('Content-Type', 'application/pdf')
    res.set('Content-Disposition', `attachment; filename="${filename}"`)
    res.send(pdf)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error generando PDF'
    res.status(500).json({ error: msg })
  }
})

export default router
