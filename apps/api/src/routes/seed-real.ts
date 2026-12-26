import { Router } from 'express'
import bcrypt from 'bcryptjs'
import crypto from 'crypto'
import { prisma } from '../index'

const router = Router()

const EMAIL_ADMIN   = 'cintiamgut@gmail.com'
const EMAIL_PROP    = 'cristianstanga@gmail.com'

// POST /api/seed-real — crea usuarios reales + 8 propiedades Stanganelli
// Idempotente: limpia y recrea si ya existen.
router.post('/', async (_req, res) => {
  try {
    // ── Limpieza total ───────────────────────────────────────────────────────
    // Borra toda la data operativa; preserva solo la cuenta admin de Cintia.
    await prisma.visita.deleteMany({})
    await prisma.gasto.deleteMany({})
    await prisma.pago.deleteMany({})
    await prisma.vinculo.deleteMany({})
    await prisma.propiedad.deleteMany({})
    await prisma.inboxItem.deleteMany({})
    await prisma.conversacion.deleteMany({})
    // Usuarios que no son Cintia
    await prisma.usuario.deleteMany({ where: { email: { not: EMAIL_ADMIN } } })
    // Personas: borrar todas las de tipo PROPIETARIO/INQUILINO (data operativa)
    await prisma.persona.deleteMany({ where: { tipo: { in: ['PROPIETARIO', 'INQUILINO'] } } }).catch(() => {})

    // ── Cintia Gutleber — ADMIN (siempre resetea contraseña) ────────────────
    // Claves al azar: se devuelven una sola vez en la respuesta
    const claveAdmin = crypto.randomBytes(9).toString('base64url')
    const claveProp = crypto.randomBytes(9).toString('base64url')
    const hashAdmin = await bcrypt.hash(claveAdmin, 10)
    await prisma.usuario.upsert({
      where: { email: EMAIL_ADMIN },
      update: { password: hashAdmin, rol: 'ADMIN', nombre: 'Cintia Gutleber', activo: true },
      create: { nombre: 'Cintia Gutleber', email: EMAIL_ADMIN, password: hashAdmin, rol: 'ADMIN' },
    })

    // ── Cristian Stanganelli — PROPIETARIO ───────────────────────────────────
    const hashProp = await bcrypt.hash(claveProp, 10)
    const personaProp = await prisma.persona.create({
      data: {
        nombre: 'Cristian',
        apellido: 'Stanganelli',
        email: EMAIL_PROP,
        tipo: 'PROPIETARIO',
        notas: 'Propietario — cartera de 8 propiedades en Posadas',
      },
    })
    await prisma.usuario.create({
      data: {
        nombre: 'Cristian Stanganelli',
        email: EMAIL_PROP,
        password: hashProp,
        rol: 'PROPIETARIO',
        personaId: personaProp.id,
      },
    })

    // ── 8 Propiedades reales ─────────────────────────────────────────────────
    // Datos exactos de la planilla de administración
    const propsData = [
      { direccion: 'Herrera 4090',                  tipo: 'CASA'         as const, dormitorios: 3, banos: 2, superficie: 120, alquilerBase: 800000,  indiceActual: 'ICL' as const, inicio: new Date('2026-08-01'), fin: new Date('2028-07-31'), proximaActualizacion: new Date('2026-12-01'), inquilino: { apellido: 'Herrera',    nombre: 'Inquilino',    dni: '41001001' } },
      { direccion: 'Calle 34a N°6488',            tipo: 'CASA'         as const, dormitorios: 3, banos: 1, superficie: 110, alquilerBase: 1095200, indiceActual: 'ICL' as const, inicio: new Date('2025-12-01'), fin: new Date('2027-11-30'), proximaActualizacion: new Date('2026-12-01'), inquilino: { apellido: 'Jauretche',  nombre: 'Inquilino',    dni: '41001002' } },
      { direccion: 'Morcillo N°1243',              tipo: 'CASA'         as const, dormitorios: 3, banos: 2, superficie: 130, alquilerBase: 900000,  indiceActual: 'ICL' as const, inicio: new Date('2025-02-01'), fin: new Date('2027-01-31'), proximaActualizacion: new Date('2026-10-01'), inquilino: { apellido: 'Morcillo',   nombre: 'Inquilino',    dni: '41001003' } },
      { direccion: 'Bolívar N°1212, Depto 4B',    tipo: 'DEPARTAMENTO' as const, dormitorios: 2, banos: 1, superficie: 65,  alquilerBase: 800000,  indiceActual: 'ICL' as const, inicio: new Date('2026-07-01'), fin: new Date('2028-06-30'), proximaActualizacion: new Date('2026-11-01'), inquilino: { apellido: 'Alto Bolívar', nombre: 'Inquilino',  dni: '41001004' } },
      { direccion: 'Troazzi N°1011, Depto 1 dorm', tipo: 'DEPARTAMENTO' as const, dormitorios: 1, banos: 1, superficie: 42, alquilerBase: 445000,  indiceActual: 'IPC' as const, inicio: new Date('2025-02-01'), fin: new Date('2027-01-31'), proximaActualizacion: new Date('2026-10-01'), inquilino: { apellido: 'García',     nombre: 'Ana Laura',    dni: '41001005' } },
      { direccion: 'Moritan N°1787, Depto 1 dorm', tipo: 'DEPARTAMENTO' as const, dormitorios: 1, banos: 1, superficie: 40, alquilerBase: 475200,  indiceActual: 'IPC' as const, inicio: new Date('2026-01-01'), fin: new Date('2027-12-31'), proximaActualizacion: new Date('2026-09-01'), inquilino: { apellido: 'Brizueña',   nombre: 'Malka',        dni: '41001006' } },
      { direccion: 'Moritan N°1781, Depto 2 dorm', tipo: 'DEPARTAMENTO' as const, dormitorios: 2, banos: 1, superficie: 55, alquilerBase: 595140,  indiceActual: 'IPC' as const, inicio: new Date('2024-12-01'), fin: new Date('2026-11-30'), proximaActualizacion: new Date('2026-12-01'), inquilino: { apellido: 'Yacopino',   nombre: 'María Laura',  dni: '41001007' } },
      { direccion: 'Moritan N°1799, Depto 2 dorm', tipo: 'DEPARTAMENTO' as const, dormitorios: 2, banos: 1, superficie: 58, alquilerBase: 600000,  indiceActual: 'ICL' as const, inicio: new Date('2026-06-01'), fin: new Date('2028-05-31'), proximaActualizacion: new Date('2026-10-01'), inquilino: { apellido: 'Quintana',   nombre: 'Natalia',      dni: '41001008' } },
    ]

    for (const p of propsData) {
      const { inicio, fin, proximaActualizacion, inquilino, ...propFields } = p

      const prop = await prisma.propiedad.create({
        data: {
          ...propFields,
          enAlquiler: true,
          administrada: true,
          propietarioId: personaProp.id,
        },
      })

      const inq = await prisma.persona.create({
        data: { nombre: inquilino.nombre, apellido: inquilino.apellido, dni: inquilino.dni, tipo: 'INQUILINO' },
      })

      const vinculo = await prisma.vinculo.create({
        data: {
          propiedadId: prop.id,
          personaId: inq.id,
          tipo: 'ALQUILER',
          fechaInicio: inicio,
          fechaFin: fin,
          duracionMeses: 24,
          alquilerInicial: prop.alquilerBase,
          alquilerActual: prop.alquilerBase,
          indice: prop.indiceActual,
          periodicidad: 4,
          proximaActualizacion,
          activo: true,
          honorariosPct: 8,
        },
      })

      // Solo agosto 2026 pendiente — el sistema arranca hoy, sin historial anterior
      await prisma.pago.create({
        data: {
          tipo: 'ALQUILER',
          concepto: 'Alquiler 2026-08',
          monto: prop.alquilerBase!,
          periodo: '2026-08',
          estado: 'PENDIENTE',
          fechaVencimiento: new Date('2026-08-10'),
          totalConExtras: prop.alquilerBase!,
          pagadoAlPropietario: false,
          propiedadId: prop.id,
          personaId: inq.id,
          vinculoId: vinculo.id,
        },
      })
    }

    return res.json({
      ok: true,
      mensaje: '✅ Usuarios y propiedades reales creados correctamente.',
      usuarios: {
        admin:      { email: EMAIL_ADMIN, password: claveAdmin, rol: 'ADMIN',       nombre: 'Cintia Gutleber'      },
        propietario: { email: EMAIL_PROP, password: claveProp,   rol: 'PROPIETARIO', nombre: 'Cristian Stanganelli' },
      },
      propiedades: propsData.length,
      totalAlquiler: propsData.reduce((s, p) => s + p.alquilerBase, 0).toLocaleString('es-AR'),
      advertencia: 'Brizueña Moritan 1787 tiene ajuste ICL el 01/09/2026 (en 3 semanas)',
    })
  } catch (err: unknown) {
    return res.status(500).json({ ok: false, error: String(err) })
  }
})

export default router
