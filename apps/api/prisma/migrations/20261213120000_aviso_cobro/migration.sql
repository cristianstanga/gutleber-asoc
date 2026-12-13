CREATE TABLE "AvisoCobro" (
    "id" TEXT NOT NULL,
    "pagoId" TEXT NOT NULL,
    "enviadoPor" TEXT NOT NULL,
    "automatico" BOOLEAN NOT NULL DEFAULT false,
    "total" DOUBLE PRECISION NOT NULL,
    "detalle" JSONB NOT NULL,
    "wamid" TEXT,
    "estado" TEXT NOT NULL DEFAULT 'enviado',
    "pdfUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AvisoCobro_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AvisoCobro_pagoId_idx" ON "AvisoCobro"("pagoId");
CREATE INDEX "AvisoCobro_wamid_idx" ON "AvisoCobro"("wamid");
ALTER TABLE "AvisoCobro" ADD CONSTRAINT "AvisoCobro_pagoId_fkey" FOREIGN KEY ("pagoId") REFERENCES "Pago"("id") ON DELETE CASCADE ON UPDATE CASCADE;
