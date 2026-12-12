CREATE TABLE "MensajePuente" (
    "id" TEXT NOT NULL,
    "wamid" TEXT NOT NULL,
    "conversacionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MensajePuente_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MensajePuente_wamid_key" ON "MensajePuente"("wamid");
