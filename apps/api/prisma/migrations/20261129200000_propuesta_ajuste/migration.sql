-- Propuestas de ajuste automático por índice (2026-11-29)
CREATE TYPE "EstadoPropuestaAjuste" AS ENUM ('PENDIENTE', 'APLICADA', 'ANULADA');

CREATE TABLE "PropuestaAjuste" (
    "id" TEXT NOT NULL,
    "vinculoId" TEXT NOT NULL,
    "fechaAjuste" TIMESTAMP(3) NOT NULL,
    "indice" "Indice" NOT NULL,
    "porcentajeCalculado" DOUBLE PRECISION,
    "porcentaje" DOUBLE PRECISION,
    "editadoManual" BOOLEAN NOT NULL DEFAULT false,
    "montoActual" DOUBLE PRECISION NOT NULL,
    "detalle" TEXT,
    "aplicarEl" TIMESTAMP(3),
    "estado" "EstadoPropuestaAjuste" NOT NULL DEFAULT 'PENDIENTE',
    "aplicadaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PropuestaAjuste_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PropuestaAjuste_vinculoId_fechaAjuste_key" ON "PropuestaAjuste"("vinculoId", "fechaAjuste");

ALTER TABLE "PropuestaAjuste" ADD CONSTRAINT "PropuestaAjuste_vinculoId_fkey" FOREIGN KEY ("vinculoId") REFERENCES "Vinculo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
