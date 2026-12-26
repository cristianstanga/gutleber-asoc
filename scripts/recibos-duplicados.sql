-- Recibos con número repetido — SOLO LECTURA (no cambia nada).
-- Correr en el VPS contra la base de producción, por ejemplo:
--   docker exec -i <contenedor de gutleber-postgres> psql -U gutleber -d gutleber_db < scripts/recibos-duplicados.sql
--
-- Muestra cada número repetido con todos sus pagos, del más viejo al más nuevo, y si ya se le
-- mandó el recibo al inquilino (comprobanteEnviado) o se le liquidó al propietario.

SELECT
  p."nroRecibo",
  p."id",
  p."tipo",
  p."estado",
  p."concepto",
  p."periodo",
  p."fechaPago",
  p."createdAt",
  p."comprobanteEnviado",
  p."pagadoAlPropietario",
  per."nombre" AS "inquilino",
  pr."direccion" AS "propiedad"
FROM "Pago" p
LEFT JOIN "Persona" per ON per."id" = p."personaId"
LEFT JOIN "Propiedad" pr ON pr."id" = p."propiedadId"
WHERE p."nroRecibo" IN (
  SELECT "nroRecibo" FROM "Pago"
  WHERE "nroRecibo" IS NOT NULL
  GROUP BY "nroRecibo" HAVING COUNT(*) > 1
)
ORDER BY p."nroRecibo", p."createdAt";

-- Resumen: cuántos números repetidos hay y el número más alto emitido.
SELECT
  (SELECT COUNT(*) FROM (
     SELECT "nroRecibo" FROM "Pago" WHERE "nroRecibo" IS NOT NULL
     GROUP BY "nroRecibo" HAVING COUNT(*) > 1) d) AS "numeros_repetidos",
  (SELECT MAX("nroRecibo") FROM "Pago") AS "ultimo_numero";
