# Gutleber & Co.

Este archivo se carga automáticamente cuando Claude Code trabaja en este proyecto.

## Marca vigente (2026-09-17) — no usar versiones anteriores

- **Nombre completo**: "Gutleber & Co." — reemplaza por completo a "Gutleber & Asociados" (retirado). Nunca confundir con "Gutleber Propiedades", la firma familiar que opera aparte.
- **Paleta**: monocromática. Negro `#121212` (primario) + Gris Oscuro `#2B2B2B` + Gris Medio `#A0A0A0` (acento) + Gris Claro `#E9E9E7` (fondo neutro) + Blanco Roto `#F7F7F5` (fondo claro, sin cambios). No usar ninguna paleta anterior: azul Petróleo `#0D3B4E`/Acero `#7FA1BB` (2026-07 a 2026-09), navy `#0F172A`/copper `#B45309`, tierra Carbón/Piedra/Arena/Crema del brief original, ni dorado/champagne (retirado 2026-07-06, sigue retirado).
- **Colores funcionales del panel interno** (`apps/web`, NO son de marca): verde/rojo/ámbar estándar de Tailwind para alertas y estados de pago (al día/vencido/pendiente) — esto no cambia con el rebrand, es semántica funcional separada de la identidad visual.
- **Tipografía**: Poppins (display y cuerpo) — reemplaza a Georgia+Arial. Se carga vía Google Fonts. Sigue siendo una aproximación: la fuente real del wordmark (ver abajo) no fue identificada todavía, y el cliente decidió (2026-09-19) no invertir tiempo en igualarla por ahora — Poppins se queda.
- **Logo**: **versión 2 (2026-11-27)** — vector oficial del diseñador (`brand/logo/wordmark-oficial/fuente-logo-gutleber-2.pdf`, exportado de CorelDRAW). Reemplaza al wordmark de septiembre ("BIENES RAÍCES" fino y espaciado). Variantes derivadas sin redibujar (solo se quitaron paths y se cambió el color) en `brand/logo/wordmark-oficial/`: `logo-principal-{negro,blanco}.svg` (con "BIENES RAÍCES") y `logo-reducido-{negro,blanco}.svg` (sin descriptor). Es un **wordmark puro sin ícono**.
  - Dónde se usa: `logo-login.svg` (principal blanco, login/forgot/reset), `emblema_oscuro.svg` (reducido blanco: Sidebar, MobileHeader, TarjetaBuilder), `emblema.svg`/`favicon.svg` (reducido negro), `apps/web-publico/public/logo-horizontal.svg` (reducido blanco, header/footer del sitio). Backend: `apps/api/assets/img/emblema_{claro,oscuro}.png` (reducido) y `logo-wordmark-{blanco,negro}.png` (principal) para PDFs, placas y página de compartir — regenerar con `sharp` desde los SVG si cambia el logo.
  - El ícono "&" solo **no se usa**: el cliente prefiere el logo completo porque "la gente todavía no entiende el ampersand". Foto de perfil de Instagram: `brand/redes/instagram-perfil/`.
- **Descriptor**: "Bienes Raíces" (reemplaza a "Negocios Inmobiliarios"; tampoco usar "Inmobiliaria Boutique" ni "Gestión · Inversión · Patrimonio", ambos descartados de antes).
- **Tokens machine-readable**: `brand/brand.config.json` — usar esto como fuente de verdad al tocar estilos/colores del frontend.
- **Documento madre**: `brand/manual/Gutleber_Co_Manual_de_Marca_V2.pdf` (V2.0, 2026-12-11) — actualiza el Manual V1.0 del diseñador (sept. 2026) con el logo v2, negro #121212, Poppins, placas de redes y datos oficiales. El PDF azul de julio se borró.

## Rebrand del backend (completado 2026-09-19)

Los mensajes de WhatsApp (agente IA, cron jobs de pagos/visitas/índices), los PDFs (contratos y liquidaciones/recibos), el generador de placas para Instagram/WhatsApp (`tarjeta.ts` + `TarjetaBuilder.tsx`, con fuente Poppins real vía `.ttf` licenciadas) y los emails ya dicen "Gutleber & Co." — se completó en una sesión posterior a la del 09-17, ver `[[project-rebrand-gutleber-co]]` en memoria para el detalle. De paso se corrigió un bug real: el PDF de recibos decía "GUTLEBER / PROPIEDADES", confundiéndose con la firma familiar separada.

**Plantillas de WhatsApp**: las 4 (`gutleber_contacto`, `gutleber_recibo`, `gutleber_transferencia`, `gutleber_pago_cobrado`) quedaron **aprobadas por Meta con el texto "Gutleber & Co."** (confirmado 2026-11-27). `apps/api/src/routes/inbox.ts` ya espeja el texto nuevo.

**Dominio e Instagram (2026-11-29)**: dominio oficial **gutleberyco.com** (sitio) y **app.gutleberyco.com** (panel). También se compró **gutleberandco.com**, solo para quien lea el "&" como "and": redirige al oficial y no se publica en ningún lado. Ambos en Hostinger, vencen 2027-11-27. El dominio anterior se **dio de baja** el 2026-11-29 (se quitó de Dokploy y del código; las únicas menciones que quedan son las migraciones SQL que lo reescribieron, que no se editan). Webhook de WhatsApp: `https://app.gutleberyco.com/api/webhooks/whatsapp`. Instagram: **@gutleberyco**.

## Contacto oficial

- **WhatsApp público en todos lados (sitio, Instagram, placas): el OFICIAL 376 541-0765** — decisión del cliente 2026-11-29 (antes las placas usaban el de Cintia, 376 471-6705, que no entra al CRM ni al agente). Constante `WHATSAPP_COMERCIAL` en `apps/api/src/services/placas-ig.ts`. El de Cintia queda para alertas internas (`NOTIF_OPERADORES`).

- WhatsApp: +54 9 3765 41-0765 — integrado vía API oficial de Meta Cloud en `apps/api/src/services/whatsapp-meta.ts` (no confundir con la carpeta vieja `apps/api/baileys_auth_info`, que no está conectada a ningún endpoint activo).
  - Re-registrado el 2026-11-27 → **Phone Number ID `1462462540282792`** (cargado en Dokploy). Negocio Meta "Gutleber & Asoc." (`1975003893122631`), app `1520190126476921`, system user "Employee".
  - Meta usa el esquema nuevo de cuentas (dos cuentas de mensajería: `1748009346185242` "Gutleber y Asoc" y `1942301297139341` "Gutleber & Asoc.", la que cobra). **El número ENVÍA desde la `1942301297139341`: las plantillas tienen que existir ahí** (confirmado 2026-12-12 con error 132001/TEMPLATE_NOT_FOUND: estaban solo en la otra y ninguna plantilla salía desde el re-registro del 27/11; se recrearon las 11 en uso con el mismo nombre/texto). Toda plantilla nueva se crea en la `1942301297139341`. El token del system user tiene que tener asignadas **ambas** — un token guarda la lista de activos del momento en que se generó, así que si se asigna un activo nuevo hay que generar un token nuevo.
  - Para administrar Meta desde Claude Code está el MCP oficial `whatsapp-meta` (`https://mcp.facebook.com/whatsapp_business_tools`, agregado en scope local).
  - `hello_world` ya no se puede mandar desde este número (error 131058).
  - Avisos automáticos con plantillas (2026-11-29): `gutleber_recordatorio_vencimiento` (primer día hábil del mes, 9 hs), `gutleber_vence_hoy` / `gutleber_estado_deuda` (día de vencimiento 8:30: el 10 o el lunes siguiente si cae fin de semana), `gutleber_impago_propietario` (siguiente día hábil), `gutleber_ajuste_alquiler_v2` (al aplicar un ajuste por índice; la v1 quedó sin uso), `gutleber_alerta_interna` (a `NOTIF_OPERADORES`). `gutleber_visita_confirmada` (cuando Cintia confirma la hora; si falla, texto libre). Sigue en texto libre (solo llega dentro de 24 hs): contratos por vencer.
  - **Visitas (2026-12-04)**: el agente NO ofrece horarios. Pregunta día (lunes a viernes, solo los próximos 3 días hábiles; hoy cuenta si es antes de las 15) y si prefiere mañana o tarde, registra el pedido (`Visita.fechaSolicitada` + `franja`) y avisa a Cintia; el equipo le escribe enseguida con la propuesta de horario y la confirma en el panel (Visitas).
  - `WA_MODO_PRUEBA=<número>` desvía a ese número todo mensaje a personas cargadas; fuera de producción no se envía nada (salvo `WA_PERMITIR_LOCAL=true`) y las tareas programadas no corren (salvo `CRON_LOCAL=true`).
  - **Ajustes automáticos por índice** (`services/ajustes.ts`, cron 10 hs): 15 días antes de cada ajuste se calcula el % con el índice oficial (ICL: API BCRA v4.0 variable 40, diaria; IPC: INDEC/datos.gob.ar) según las fechas del contrato y se crea una `PropuestaAjuste`; se avisa a Cintia (alerta interna). Si no hace nada, se aplica sola 10 días antes del ajuste y se avisa al inquilino; si quiere otro % (calculadora de FIRA/ARquiler, sin API) lo edita en Ajuste de índices. Ajustes atrasados o sin cálculo NUNCA se aplican solos. Pendiente calibrar contra ejemplos reales de FIRA.
  - Ajustes de alquiler: Cintia trabaja con **ajustes cuatrimestrales** (4 meses, default en contratos nuevos). Matrícula de Cintia: **CCPIM N° 56**.
- Instagram: **@gutleberyco** (ID `17841425968072712`), vinculado a la Página de Facebook "Gutleber & Co."; token aparte en Dokploy (`INSTAGRAM_ACCESS_TOKEN`).

## Al tocar el frontend (apps/web, apps/web-publico)

Reemplazar cualquier referencia a la paleta anterior por los valores de `brand/brand.config.json`. Confirmar con el cliente antes de aplicar cambios visuales grandes — la dirección de marca puede seguir en ajuste.
