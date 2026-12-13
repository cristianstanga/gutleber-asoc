import { Router } from 'express'
import { prisma } from '../index'
import { EstadoPago } from '@prisma/client'

const router = Router()

// ─── Búsqueda rápida ──────────────────────────────────────────────────────────

router.get('/buscar', async (req, res) => {
  const q = ((req.query.q as string) || '').trim()
  if (q.length < 2) return res.json([])
  // También sin tildes ("Moritán" encuentra "Moritan") y por propietario de la propiedad
  const sinTilde = q.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  const terminos = [...new Set([q, sinTilde])]
  const contiene = (t: string) => ({ contains: t, mode: 'insensitive' as const })

  const vinculos = await prisma.vinculo.findMany({
    where: {
      activo: true,
      tipo: 'ALQUILER',
      OR: terminos.flatMap(t => [
        { persona: { nombre: contiene(t) } },
        { persona: { apellido: contiene(t) } },
        { propiedad: { direccion: contiene(t) } },
        { propiedad: { propietario: { nombre: contiene(t) } } },
        { propiedad: { propietario: { apellido: contiene(t) } } },
        { propiedad: { vinculos: { some: { tipo: 'ADMINISTRACION' as const, activo: true, persona: { OR: [{ nombre: contiene(t) }, { apellido: contiene(t) }] } } } } },
      ]),
    },
    include: {
      persona: true,
      propiedad: { include: { propietario: true } },
      pagos: {
        where: { estado: { in: [EstadoPago.PENDIENTE, EstadoPago.VENCIDO, EstadoPago.MORA] } },
        select: { id: true, estado: true, monto: true, fechaVencimiento: true },
        orderBy: { fechaVencimiento: 'asc' },
        take: 1,
      },
    },
    take: 8,
  })

  res.json(vinculos.map(v => ({
    vinculoId: v.id,
    nombre: `${v.persona.nombre} ${v.persona.apellido}`,
    propiedad: v.propiedad.direccion,
    propietario: v.propiedad.propietario ? `${v.propiedad.propietario.nombre} ${v.propiedad.propietario.apellido ?? ''}`.trim() : null,
    alquiler: v.alquilerActual ?? v.alquilerInicial ?? 0,
    pagoUrgente: v.pagos[0] ?? null,
  })))
})

// ─── Dashboard principal ──────────────────────────────────────────────────────

router.get('/', async (_req, res) => {
  const hoy = new Date()
  const inicioMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1)
  const finMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0)
  const inicioHoy = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())
  const finHoy = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1)
  const en90dias = new Date(hoy.getTime() + 90 * 24 * 60 * 60 * 1000)

  const [
    totalPropiedades,
    propEnAlquiler,
    propEnVenta,
    totalInquilinos,
    pagosPendientes,
    pagosEnMora,
    pagosVencidos,
    recaudadoMes,
    recaudadoHoy,
    esperadoMes,
    pagadosMesCuenta,
    contratosVencer,
    inboxNoLeidos,
  ] = await Promise.all([
    prisma.propiedad.count(),
    prisma.propiedad.count({ where: { enAlquiler: true } }),
    prisma.propiedad.count({ where: { enVenta: true } }),
    prisma.persona.count({ where: { tipo: 'INQUILINO' } }),
    prisma.pago.count({ where: { estado: EstadoPago.PENDIENTE } }),
    prisma.pago.count({ where: { estado: EstadoPago.MORA } }),
    prisma.pago.count({ where: { estado: EstadoPago.VENCIDO } }),
    prisma.pago.findMany({
      where: { estado: EstadoPago.PAGADO, fechaPago: { gte: inicioMes, lte: finMes } },
      select: { monto: true, totalConExtras: true, moraMontoFinal: true },
    }),
    prisma.pago.findMany({
      where: { estado: EstadoPago.PAGADO, fechaPago: { gte: inicioHoy, lt: finHoy } },
      select: { monto: true, totalConExtras: true, moraMontoFinal: true },
    }),
    // Total esperado este mes (todos los pagos con vencimiento en el mes)
    prisma.pago.aggregate({
      where: { fechaVencimiento: { gte: inicioMes, lte: finMes }, estado: { not: EstadoPago.ANULADO } },
      _sum: { monto: true },
      _count: true,
    }),
    // Pagos del mes ya cobrados (mismo conjunto que el esperado, para comparar alquiler contra alquiler)
    prisma.pago.findMany({
      where: { estado: EstadoPago.PAGADO, fechaVencimiento: { gte: inicioMes, lte: finMes } },
      select: { monto: true, totalConExtras: true, moraMontoFinal: true },
    }),
    prisma.vinculo.count({
      where: {
        activo: true,
        fechaFin: { gte: hoy, lte: new Date(hoy.getTime() + 60 * 24 * 60 * 60 * 1000) },
      },
    }),
    prisma.inboxItem.count({ where: { leido: false } }),
  ])

  // Deudores: pagos en MORA agrupados por persona con mora acumulada
  const pagosEnMoraDetalle = await prisma.pago.findMany({
    where: { estado: EstadoPago.MORA },
    orderBy: { fechaVencimiento: 'asc' },
    include: { persona: true, propiedad: true, vinculo: { select: { id: true } } },
  })

  const deudoresMap = new Map<string, {
    personaId: string
    nombre: string
    vinculoId?: string
    pagos: Array<{ id: string; periodo?: string | null; monto: number; diasMora: number; montoMora: number }>
    totalDeuda: number
    totalMora: number
  }>()

  for (const p of pagosEnMoraDetalle) {
    if (!p.personaId) continue
    // Mora (según contrato): 1% por día contado desde el día 1 del mes del vencimiento
    const hoyAR = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date()))
    const inicioMes = new Date(Date.UTC(p.fechaVencimiento.getUTCFullYear(), p.fechaVencimiento.getUTCMonth(), 1))
    const diasMora = Math.max(1, Math.round((hoyAR.getTime() - inicioMes.getTime()) / 86400000) + 1)
    const montoMora = Math.round(p.monto * diasMora / 100)

    if (!deudoresMap.has(p.personaId)) {
      deudoresMap.set(p.personaId, {
        personaId: p.personaId,
        nombre: p.persona ? `${p.persona.nombre} ${p.persona.apellido}` : '—',
        vinculoId: p.vinculo?.id,
        pagos: [],
        totalDeuda: 0,
        totalMora: 0,
      })
    }
    const d = deudoresMap.get(p.personaId)!
    d.pagos.push({ id: p.id, periodo: p.periodo, monto: p.monto, diasMora, montoMora })
    d.totalDeuda += p.monto
    d.totalMora += montoMora
  }
  const deudores = Array.from(deudoresMap.values())

  const en30dias = new Date(hoy.getTime() + 30 * 24 * 60 * 60 * 1000)

  const [ultimosPagos, alertas, proximosVencimientos, sinLiquidar, proximosAjustes] = await Promise.all([
    prisma.pago.findMany({
      take: 5,
      orderBy: { createdAt: 'desc' },
      include: { persona: true, propiedad: true },
    }),

    prisma.pago.findMany({
      where: { estado: { in: [EstadoPago.PENDIENTE, EstadoPago.VENCIDO, EstadoPago.MORA] } },
      take: 10,
      orderBy: { fechaVencimiento: 'asc' },
      include: { persona: true, propiedad: true },
    }),

    prisma.vinculo.findMany({
      where: { activo: true, tipo: 'ALQUILER', fechaFin: { gte: hoy, lte: en90dias } },
      orderBy: { fechaFin: 'asc' },
      include: { persona: true, propiedad: true },
      take: 10,
    }),

    prisma.pago.findMany({
      where: { estado: EstadoPago.PAGADO, pagadoAlPropietario: false },
      orderBy: { fechaPago: 'asc' },
      include: {
        persona: true,
        propiedad: true,
        vinculo: { select: { id: true, honorariosPct: true } },
      },
      take: 10,
    }),

    prisma.vinculo.findMany({
      where: { activo: true, tipo: 'ALQUILER', proximaActualizacion: { lte: en30dias } },
      orderBy: { proximaActualizacion: 'asc' },
      include: { persona: true, propiedad: true },
      take: 10,
    }),
  ])

  const sumarPagos = (pagos: { monto: number; totalConExtras: number | null; moraMontoFinal: number | null }[]) =>
    pagos.reduce((s, p) => s + (p.totalConExtras ?? p.monto) + (p.moraMontoFinal ?? 0), 0)

  const totalRecaudadoMes = sumarPagos(recaudadoMes)
  const totalRecaudadoHoy = sumarPagos(recaudadoHoy)
  // Esperado del mes = un alquiler por cada contrato vigente (aunque su cobro del mes todavía no se
  // haya creado): el monto del cobro si existe, si no el alquiler actual del contrato.
  const contratosVigentes = await prisma.vinculo.findMany({
    where: { activo: true, tipo: 'ALQUILER', fechaInicio: { lte: finMes } },
    select: {
      alquilerActual: true, alquilerInicial: true,
      pagos: {
        where: { tipo: 'ALQUILER', fechaVencimiento: { gte: inicioMes, lte: finMes }, estado: { not: EstadoPago.ANULADO } },
        select: { monto: true }, take: 1,
      },
    },
  })
  const esperadoMesTotal = contratosVigentes.reduce((a, v) => a + (v.pagos[0]?.monto ?? v.alquilerActual ?? v.alquilerInicial ?? 0), 0)
    || (esperadoMes._sum.monto || 0)
  const esperadoMesCuenta = contratosVigentes.length || (esperadoMes._count || 0)
  // El % de cobro compara solo el alquiler; los extras (servicios, mora) se informan aparte
  const cobradoAlquileresMes = pagadosMesCuenta.reduce((a, p) => a + p.monto, 0)
  const extrasCobradosMes = sumarPagos(pagadosMesCuenta) - cobradoAlquileresMes

  res.json({
    kpis: {
      totalPropiedades, propEnAlquiler, propEnVenta, totalInquilinos,
      pagosPendientes, pagosEnMora, pagosVencidos,
      recaudadoMes: totalRecaudadoMes,
      recaudadoHoy: totalRecaudadoHoy,
      contratosVencer, inboxNoLeidos,
    },
    cobrosDelMes: {
      esperado: esperadoMesTotal,
      cobrado: cobradoAlquileresMes,
      extras: extrasCobradosMes,
      totalCuenta: esperadoMesCuenta,
      cobradoCuenta: pagadosMesCuenta.length,
      pendienteCuenta: esperadoMesCuenta - pagadosMesCuenta.length,
    },
    estadosPagos: {
      pendiente: pagosPendientes,
      vencido: pagosVencidos,
      mora: pagosEnMora,
    },
    ultimosPagos,
    alertas,
    proximosVencimientos: proximosVencimientos.map(v => ({
      vinculoId: v.id,
      nombre: `${v.persona.nombre} ${v.persona.apellido}`,
      propiedad: v.propiedad.direccion,
      fechaFin: v.fechaFin,
      diasRestantes: Math.ceil((new Date(v.fechaFin!).getTime() - hoy.getTime()) / (24 * 60 * 60 * 1000)),
    })),
    deudores,
    proximosAjustes: proximosAjustes.map(v => ({
      vinculoId: v.id,
      nombre: `${v.persona.nombre} ${v.persona.apellido}`,
      propiedad: v.propiedad.direccion,
      indice: v.indice,
      alquilerActual: v.alquilerActual,
      proximaActualizacion: v.proximaActualizacion,
      diasParaAjuste: v.proximaActualizacion
        ? Math.ceil((new Date(v.proximaActualizacion).getTime() - hoy.getTime()) / 86400000)
        : null,
    })),
    sinLiquidar: sinLiquidar.map(p => ({
      pagoId: p.id,
      vinculoId: p.vinculo?.id,
      nombre: p.persona ? `${p.persona.nombre} ${p.persona.apellido}` : '—',
      propiedad: p.propiedad?.direccion || '—',
      monto: p.totalConExtras ?? p.monto,
      honorariosPct: p.vinculo?.honorariosPct ?? 8,
      fechaPago: p.fechaPago,
      periodo: p.periodo,
    })),
  })
})

export default router
