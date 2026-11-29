-- El usuario de demostración pasa al dominio nuevo (el anterior se dio de baja el 2026-11-29)
UPDATE "Usuario" SET "email" = 'demo.propietario@gutleberyco.com' WHERE "email" = 'demo.propietario@gutleberyasociados.com';
UPDATE "Persona" SET "email" = 'demo.propietario@gutleberyco.com' WHERE "email" = 'demo.propietario@gutleberyasociados.com';
