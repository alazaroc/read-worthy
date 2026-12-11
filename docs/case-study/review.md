---
schemaVersion: '1.0'
id: 'read-worthy'
reviewStatus: 'approved'
reviewer: 'Alejandro Lázaro'
reviewedAt: '2026-12-11'
approvedVisibility: 'public'
contentHash: 'sha256:0fad2eab68f4f39bd9f4096616483883425a935adcfa5db65925e4f13a53c517'
sourceHash: 'sha256:6fdc108f172d0376e24a08825e8c80f8ccd183b7764a0fd27bae8e1b6935b677'
sourceCommit: '4a914a1b071baeac85bb4bd50050e19be6451069'
---

# Revisión interna del Project Case Study

Documento operativo interno. No forma parte del paquete público.

## Checklist de revisión

- [x] He contrastado las afirmaciones técnicas con código (`path:line`) o con confirmación del propietario.
- [x] No quedan marcadores de contenido pendiente en el contenido aprobado.
- [x] Las inferencias están etiquetadas como `[inference]` y no se presentan como hechos.
- [x] Los diagramas y assets referenciados existen y se pueden publicar.
- [x] El `.drawio` queda versionado en el repositorio y solo la imagen exportada va a la web.
- [x] He revisado que no se filtran secretos, PII ni datos internos.
- [x] `approvedVisibility` coincide con `caseStudyVisibility` y con lo que quiero publicar.
- [x] He verificado que `contentHash` corresponde al contenido revisado y que `sourceHash` identifica el código revisado.
- [x] Si existe `report.es.md`, conserva las mismas evidencias, inferencias e imágenes que `report.md`.
- [x] He revisado los cambios de código desde la revisión anterior antes de volver a aprobar.

## Notas de revisión

Preparado por el agente el 2026-12-09 sobre el commit `98fed7f`. Sin aprobar.

Alcance revisado: código, IaC (`infra/cdk/lib/`), pipeline, tests, README, INSTALL y historial Git. No se ha accedido a producción, facturación ni analítica.

Qué debes revisar antes de aprobar:

1. Las tres inferencias de `report.md` y `report.es.md`: motivación del MKV (sección 2), tamaño del equipo y tiempo (sección 3) y registro público sin verificación de correo (sección 5). Confírmalas con `[owner-confirmed: YYYY-MM-DD]` o déjalas como `[inference]`.
2. Sección 7: no hay cifras de coste ni de uso. Si quieres publicarlas, aporta el dato y el periodo.
3. Sección 9: el estado de roadmap se basa en `.kiro/steering/product.md`, que describe Tier B como opcional. Confirma que sigue vigente.
4. La visibilidad `public` (el repositorio es público y el blog ya tiene una ficha manual de Read Worthy).
5. El diagrama `architecture/architecture.svg` y `.png` coinciden con `architecture.drawio` y con los stacks CDK.
6. La ficha manual del blog (`_data/projects_{en,es}.yml`) sigue diciendo «Worth it / Maybe / Skip» y «Nov 2026»; el código usa Read / Skim / Skip. No se ha tocado: la importación solo enlaza el case study.

Las decisiones `0001` a `0004` llevan como fecha la de la primera aparición del código en Git, no la de una decisión documentada.

## Revisión del 2026-12-10 (pendiente de aprobar)

El código cambió tras la aprobación del 2026-12-09 (48 ficheros, commits `9b40bcf` a `2115efe`: objetivos de aprendizaje, planes de lectura, Explore topics, exportación a Markdown y cinco herramientas MCP nuevas). Se actualizaron `report.md`, `report.es.md`, `project.yaml`, `blog.json`, la decisión `0005`, las referencias `path:line` de `api-stack.ts` y el diagrama (8 Lambdas de API).

Qué revisar de nuevo: secciones 1, 3, 4, 5 (decisión de objetivos como lente), 6 (tests nuevos), 7 (llamadas a Bedrock por objetivo y por organizar temas), 8 (defectos medidos de la coincidencia por palabras clave) y 9 (línea temporal y backlog). Corrección de un dato anterior: la descarga de URL aportadas por el usuario también ocurre en el handler de profile, no solo en el worker.

Fuera del case study, `docs/mcp.md`, `mcp-server/README.md` y `power/skills/connect-to-read-worthy/SKILL.md` siguen diciendo cuatro herramientas, y el código tiene diez.

Revisión del 2026-12-10 (segunda parte): aplicado el P1 de SSRF (`backend/src/lib/safe-fetch.ts`, comprobaciones puras en `shared/src/url.ts`, usado en retrieve, profile y analysis-worker, con tests en `backend/src/__tests__/safe-fetch.test.ts`) y actualizada la documentación MCP a diez herramientas (`docs/mcp.md`, `README.md`, `mcp-server/README.md`, Skill del Power y guard del hook). Las secciones 4 y 6 del informe recogen el cambio; las referencias `path:line` de worker, retrieve y profile se desplazaron una línea. Aprobado por Alejandro el 2026-12-10 tras su revisión.

## Revisión editorial del 2026-12-10 (pendiente de aprobar)

`blog.json` migrado a 2.0 (la semilla se eliminó porque el catálogo ya tiene el proyecto) y la revisión volvió a `in-review`: cualquier aprobación anterior queda invalidada. No se ha aprobado nada en tu nombre.

Del catálogo se reutilizan sin copia (`source: catalog`): cabecera, galería de 4 capturas, features, por qué lo construí y qué hace. Bloques nuevos desde el informe: cómo funciona (4 pasos), arquitectura (diagrama único, sin `detailedArchitecture`), decisiones destacadas (0001, 0002, 0005 y 0003), costes (`not-measured`, sin cifras), operación (3), aprendizajes (4), línea temporal (6 hitos de Git) y recursos del proyecto. `relatedArticles` se omite: no hay artículo publicado (existe un borrador con fecha 2026-12-30 sin publicar).

Discrepancias con el catálogo, sin resolver y sin tocar la ficha manual:

1. Inicio: el catálogo dice «Oct 2026» y el primer commit es del 2026-09-30.
2. Tecnologías: el catálogo no lista EventBridge ni SES y usa nombres cortos; el repositorio sí usa ambos.
3. Capturas: las 4 del catálogo son anteriores a objetivos, Explore topics y planes de lectura, así que no muestran la versión 2.0. Hacen falta capturas nuevas con datos ficticios.
4. La descripción de la ficha no menciona objetivos, planes ni exportación; solo se añadió un highlight.

Pendiente fuera del contenido: `_layouts/project.html` del blog aún no lee `_data/case_study_blocks.json`; las tarjetas salen de las secciones del informe. La página `/case-studies/read-worthy/` en producción devuelve 404 (no publicada), así que no se añade el enlace «Behind the Build» en la app. Propuesta preparada, sin aplicar: en `frontend/src/components/Footer.tsx`, junto al enlace de GitHub, un enlace discreto «Behind the Build» a la URL real cuando exista.

## Cierre de la revisión del 2026-12-10 (aprobada por Alejandro Lázaro)

Costes: se consultó AWS Cost Explorer en solo lectura con permiso explícito del propietario (cuenta `webs`, etiqueta `project=read-worthy`, coste sin mezclar antes de créditos). Total 0,61 USD del 30-sep al 9-dic; la partida mayor fue un secreto de Secrets Manager sustituido por SSM el 2-dic (fecha tomada de CloudTrail). No se accedió a analítica de uso. Atribución de Bedrock solo desde el 14-nov.

Discrepancias del catálogo resueltas en `_data/projects_{en,es}.yml`: inicio a «Sep 2026» (primer commit del 30-sep), EventBridge y SES añadidos a las tecnologías, descripción ampliada con objetivos, planes y exportación. Nombres de tecnologías del `project.yaml` alineados con el catálogo. Quedan pendientes las capturas de la versión 2.0 (el catálogo conserva las 4 anteriores).

La sección «Full technical report» no se muestra: se omite el bloque `technicalDeepDive` de `blog.json`.

Versión: `package.json` raíz y etiqueta `v1.3.0`; el documento de hoja de ruta llama «2.0» al trabajo posterior. El informe lo describe como «llamado 2.0 en el documento de hoja de ruta» hasta que se decida la versión.

## Revisión del 2026-12-10, noche (pendiente de aprobar)

Cambios desde la aprobación anterior:

- Uso medido en solo lectura (Cognito, DynamoDB, CloudWatch): 2 cuentas en el pool (una de pruebas), 33 enlaces analizados por una persona, invocaciones de Lambda por mes y 109 ejecuciones del worker. Sin analítica web. Sección 7 y bloque de costes.
- Pensado para un lector sin acceso al código: tests descritos por tipo y no por fichero; sin hashes de commit, nombres de funciones ni variables de entorno en el informe; componentes de arquitectura reducidos a 5 que añaden algo al diagrama.
- Endpoint MCP remoto (Lambda nueva desde el 10-dic): secciones 1, 4 y 9, diagrama con 9 handlers, componente y hito en la línea temporal.
- Galería del catálogo: 3 capturas nuevas con la cuenta de pruebas (objetivo, plan de lectura y Explore topics); `productGallery.maxItems` pasa a 8.
- Referencias `path:line` de `api-stack.ts`, `auth-stack.ts` y `README.md` recalculadas.

## Aprobación del 2026-12-11

Versión 2.0.0 reflejada en el informe (sección 1 y 9) y en la línea temporal. Aprobado por Alejandro Lázaro tras su revisión («Ya lancé la release, actualiza a v2.0.0 y aprueba»).
