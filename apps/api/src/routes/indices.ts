import { Router } from 'express'
import { prisma, logger } from '../index'
import { Indice } from '@prisma/client'
import { calcularVariacion, calcularAjusteContrato } from '../services/indices-api'
import { aplicarAjuste } from '../services/ajustes'

const formatARS = (n: number) =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n)

const router = Router()

/**
 * GET /api/indices/:indice/preview
 *
 * Consulta las APIs públicas y devuelve, para cada contrato activo
 * con ese índice, el porcentaje de variación real del período
 * transcurrido desde el último ajuste hasta hoy.
 */
router.get('/:indice/preview', async (req, res) => {
  const indice = req.params.indice.toUpperCase() as Indice

  const vinculos = await prisma.vinculo.findMany({
    where: { activo: true, indice },
    include: { propiedad: true, persona: true },
  })

  if (vinculos.length === 0) {
    return res.json({ contratos: [], indice, mensaje: 'Sin contratos activos para este índice' })
  }

  // Para cada contrato calculamos la variación desde su último ajuste
  const contratos = await Promise.all(
    vinculos.map(async (v) => {
      // Fecha de inicio del período: proximaActualizacion - periodicidad meses
      // = cuándo se hizo el último ajuste
      const proximaAct = v.proximaActualizacion ? new Date(v.proximaActualizacion) : new Date()
      const ultimoAjuste = new Date(proximaAct)
      ultimoAjuste.setMonth(ultimoAjuste.getMonth() - (v.periodicidad || 3))

      const resultado = await calcularVariacion(indice, ultimoAjuste)
      // % propio del contrato según SUS fechas (inicio del período → fecha de ajuste)
      let porcentajeSugerido: number | null = null
      let detalleCalculo: string | null = null
      try {
        const c = await calcularAjusteContrato(indice, ultimoAjuste, proximaAct)
        porcentajeSugerido = c.porcentaje
        detalleCalculo = c.detalle + (c.aproximado ? ' (aproximado)' : '')
      } catch (err) {
        detalleCalculo = err instanceof Error ? err.message : 'Sin cálculo automático'
      }

      const nuevoMonto = v.alquilerActual
        ? Math.round(v.alquilerActual * (1 + resultado.variacionPct / 100))
        : null

      const diasParaAjuste = v.proximaActualizacion
        ? Math.ceil((new Date(v.proximaActualizacion).getTime() - Date.now()) / 86400000)
        : null

      return {
        vinculoId: v.id,
        propiedad: { id: v.propiedadId, direccion: v.propiedad.direccion },
        persona: { id: v.personaId, nombre: v.persona.nombre, apellido: v.persona.apellido },
        alquilerActual: v.alquilerActual,
        nuevoMonto,
        ultimoAjuste: ultimoAjuste.toISOString().slice(0, 10),
        proximaActualizacion: v.proximaActualizacion?.toISOString().slice(0, 10),
        diasParaAjuste,
        vencido: diasParaAjuste !== null && diasParaAjuste < 0,
        porcentajeSugerido,
        detalleCalculo,
        resultado,
      }
    })
  )

  // El porcentaje "oficial" para esta pasada es el promedio de los contratos
  // (en la práctica todos tienen el mismo índice así que es igual)
  const pctOficial = contratos[0]?.resultado.variacionPct ?? 0

  res.json({ indice, contratos, pctOficial, fuente: contratos[0]?.resultado.fuente })
})

/**
 * POST /api/indices/:indice/ajustar
 * Body: { porcentajes: { [vinculoId]: number } } — un % por contrato (cada uno tiene sus fechas).
 * Aplica el ajuste a esos contratos y avisa a cada inquilino.
 */
router.post('/:indice/ajustar', async (req, res) => {
  const indice = req.params.indice.toUpperCase() as Indice
  const { porcentajes } = req.body as { porcentajes?: Record<string, number> }
  const entradas = Object.entries(porcentajes ?? {}).filter(([, pct]) => typeof pct === 'number' && pct > 0 && pct < 500)
  if (entradas.length === 0) return res.status(400).json({ error: 'Elegí al menos un contrato con un porcentaje válido' })

  const ids = entradas.map(([id]) => id)
  const validos = await prisma.vinculo.findMany({ where: { id: { in: ids }, activo: true, indice }, select: { id: true, proximaActualizacion: true } })
  const actualizados = []
  for (const v of validos) {
    const pct = porcentajes![v.id]
    const r = await aplicarAjuste(v.id, pct)
    // Si había una propuesta automática para esa fecha, queda resuelta
    if (v.proximaActualizacion) {
      await prisma.propuestaAjuste.updateMany({
        where: { vinculoId: v.id, fechaAjuste: v.proximaActualizacion, estado: 'PENDIENTE' },
        data: { estado: 'APLICADA', aplicadaAt: new Date(), porcentaje: pct, editadoManual: true },
      })
    }
    actualizados.push({ vinculoId: v.id, porcentaje: pct, ...r })
  }
  logger.info(`📈 Ajuste ${indice} aplicado a ${actualizados.length} contratos`)
  res.json({ ok: true, actualizados })
})

// ─── Propuestas automáticas (las genera el sistema 15 días antes de cada ajuste) ───

router.get('/propuestas', async (_req, res) => {
  const desde = new Date(Date.now() - 30 * 86_400_000)
  const propuestas = await prisma.propuestaAjuste.findMany({
    where: { OR: [{ estado: 'PENDIENTE' }, { aplicadaAt: { gte: desde } }] },
    include: { vinculo: { include: { propiedad: { select: { direccion: true } }, persona: { select: { nombre: true, apellido: true } } } } },
    orderBy: [{ estado: 'asc' }, { fechaAjuste: 'asc' }],
  })
  res.json(propuestas)
})

// Cintia cambia el % (por ejemplo con el de FIRA)
router.patch('/propuestas/:id', async (req, res) => {
  const { porcentaje } = req.body as { porcentaje?: number }
  if (typeof porcentaje !== 'number' || porcentaje <= 0 || porcentaje >= 500) return res.status(400).json({ error: 'Porcentaje inválido' })
  const p = await prisma.propuestaAjuste.findUnique({ where: { id: req.params.id } })
  if (!p || p.estado !== 'PENDIENTE') return res.status(404).json({ error: 'Propuesta no encontrada o ya resuelta' })
  // Si no tenía fecha de aplicación (no se había podido calcular) y el ajuste todavía no pasó, se programa
  const aplicarEl = p.aplicarEl ?? (p.fechaAjuste > new Date() ? new Date(p.fechaAjuste.getTime() - 10 * 86_400_000) : null)
  const actualizada = await prisma.propuestaAjuste.update({ where: { id: p.id }, data: { porcentaje, editadoManual: true, aplicarEl } })
  res.json(actualizada)
})

router.post('/propuestas/:id/aplicar', async (req, res) => {
  const p = await prisma.propuestaAjuste.findUnique({ where: { id: req.params.id } })
  if (!p || p.estado !== 'PENDIENTE') return res.status(404).json({ error: 'Propuesta no encontrada o ya resuelta' })
  if (p.porcentaje == null) return res.status(400).json({ error: 'Cargá el porcentaje antes de aplicar' })
  const r = await aplicarAjuste(p.vinculoId, p.porcentaje)
  await prisma.propuestaAjuste.update({ where: { id: p.id }, data: { estado: 'APLICADA', aplicadaAt: new Date() } })
  res.json({ ok: true, ...r })
})

router.post('/propuestas/:id/anular', async (req, res) => {
  const p = await prisma.propuestaAjuste.findUnique({ where: { id: req.params.id } })
  if (!p || p.estado !== 'PENDIENTE') return res.status(404).json({ error: 'Propuesta no encontrada o ya resuelta' })
  await prisma.propuestaAjuste.update({ where: { id: p.id }, data: { estado: 'ANULADA' } })
  res.json({ ok: true })
})

/**
 * GET /api/indices/resumen
 * Devuelve el estado de los 3 índices con contratos activos.
 */
router.get('/resumen', async (_req, res) => {
  const indices = ['ICL', 'IPC', 'UVA'] as const
  const resumen = await Promise.all(
    indices.map(async (ind) => {
      const count = await prisma.vinculo.count({ where: { activo: true, indice: ind } })
      // Próximo ajuste más cercano
      const proximo = await prisma.vinculo.findFirst({
        where: { activo: true, indice: ind, proximaActualizacion: { not: null } },
        orderBy: { proximaActualizacion: 'asc' },
        select: { proximaActualizacion: true },
      })
      const diasProximo = proximo?.proximaActualizacion
        ? Math.ceil((new Date(proximo.proximaActualizacion).getTime() - Date.now()) / 86400000)
        : null

      return { indice: ind, contratos: count, diasProximoAjuste: diasProximo }
    })
  )
  res.json(resumen)
})

export default router
