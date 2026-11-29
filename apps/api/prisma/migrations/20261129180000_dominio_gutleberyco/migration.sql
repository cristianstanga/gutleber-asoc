-- Mudanza de dominio (2026-11-29): app.gutleberyasociados.com → app.gutleberyco.com
-- Las URLs de archivos se guardan absolutas; se reescribe solo el prefijo del dominio viejo.
UPDATE "PropiedadImagen"  SET "url" = replace("url", 'https://app.gutleberyasociados.com/', 'https://app.gutleberyco.com/') WHERE "url" LIKE 'https://app.gutleberyasociados.com/%';
UPDATE "PropiedadVideo"   SET "url" = replace("url", 'https://app.gutleberyasociados.com/', 'https://app.gutleberyco.com/') WHERE "url" LIKE 'https://app.gutleberyasociados.com/%';
UPDATE "PropiedadTour360" SET "url" = replace("url", 'https://app.gutleberyasociados.com/', 'https://app.gutleberyco.com/') WHERE "url" LIKE 'https://app.gutleberyasociados.com/%';
UPDATE "BlogPost" SET "imagenPortada" = replace("imagenPortada", 'https://app.gutleberyasociados.com/', 'https://app.gutleberyco.com/') WHERE "imagenPortada" LIKE 'https://app.gutleberyasociados.com/%';

-- Instagram nuevo (@gutleberyco) si quedó guardado el handle viejo en la configuración del sitio
UPDATE "ConfigSistema" SET "valor" = 'gutleberyco', "updatedAt" = now() WHERE "clave" = 'instagram_usuario' AND "valor" IN ('gutleberasociados', '@gutleberasociados');
