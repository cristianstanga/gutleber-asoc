-- Limpieza de operaciones de dinero antes de arrancar con datos reales (diciembre 2026).
-- BORRA: cobros/pagos (con sus recibos, liquidaciones y avisos de cobro enviados), gastos y propuestas de ajuste.
-- NO TOCA: propiedades, fotos, personas, contratos, usuarios, conversaciones, visitas, configuración.
-- Los números de recibo vuelven a empezar desde 1001.
-- Todo va en una transacción: si algo falla, no se borra nada.

BEGIN;

SELECT 'ANTES' AS momento,
  (SELECT count(*) FROM "Pago")            AS pagos,
  (SELECT count(*) FROM "AvisoCobro")      AS avisos_cobro,
  (SELECT count(*) FROM "Gasto")           AS gastos,
  (SELECT count(*) FROM "PropuestaAjuste") AS propuestas_ajuste,
  (SELECT count(*) FROM "Propiedad")       AS propiedades,
  (SELECT count(*) FROM "Vinculo")         AS contratos;

DELETE FROM "Gasto";
DELETE FROM "AvisoCobro"; -- constancia de avisos de prueba (igual se borraría en cascada con el pago)
DELETE FROM "Pago";
DELETE FROM "PropuestaAjuste";
-- Contador de recibos (services/numeracion-recibos.ts): sin esto seguiría desde el último número emitido
DELETE FROM "ConfigSistema" WHERE "clave" = 'NRO_RECIBO_ULTIMO';

SELECT 'DESPUES' AS momento,
  (SELECT count(*) FROM "Pago")            AS pagos,
  (SELECT count(*) FROM "AvisoCobro")      AS avisos_cobro,
  (SELECT count(*) FROM "Gasto")           AS gastos,
  (SELECT count(*) FROM "PropuestaAjuste") AS propuestas_ajuste,
  (SELECT count(*) FROM "Propiedad")       AS propiedades,
  (SELECT count(*) FROM "Vinculo")         AS contratos;

COMMIT;
