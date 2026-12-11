# Mejoras detectadas

Fruto de la revisión del código y de la documentación. Solo lo pendiente: cuando una mejora se aplica, se borra de la lista.
Última revisión: 2026-12-11 (commit `b242157`)

## Prioridad alta

- **Cualquier usuario registrado puede hacerse ADMIN.** El app client de Cognito deja escribir `custom:role` (`writeAttributes`) y el backend decide el rol leyendo ese claim del token; como el registro es público, cualquiera puede llamar a `UpdateUserAttributes` y quitarse el límite diario de importaciones. Quitar `custom:role` de `writeAttributes` (dejarlo solo en `readAttributes`). Evidencia: `infra/cdk/lib/auth-stack.ts:167-169`, `backend/src/lib/auth.ts:24`.

- **Registro público sin verificación de correo.** El pre-signup autoconfirma la cuenta y no verifica el email, así que la verificación no actúa como barrera contra abuso; las únicas protecciones son el límite diario y el de la ruta. Valorar exigir verificación o un control adicional (la decisión de dejarlo así sigue marcada como inferencia, sin confirmar). Evidencia: `backend/src/handlers/pre-signup.ts:29`, `backend/src/handlers/pre-signup.ts:30`.

## Prioridad media

- **Tokens de repositorios privados en un único parámetro SSM creado a mano.** Un solo SecureString con un mapa JSON de tokens de todos los usuarios se crea manualmente (CloudFormation no puede crear SecureString) y queda fuera del IaC; si se pierde o se corrompe, no hay forma automática de recrearlo. Documentar/automatizar su creación y vigilar el radio de impacto. Evidencia: `infra/cdk/lib/api-stack.ts:100`.
- **Sin rollback automatizado.** El rollback consiste en redesplegar un commit anterior; el repositorio no tiene automatización ni alarmas ligadas al deploy. Evidencia: `Makefile`, `.github/workflows/pipeline.yml`.
- **Sin prueba de carga ni registro de incidentes.** El repositorio no tiene prueba de carga y el dimensionado (decenas o cientos de documentos por usuario, lotes de hasta 500 enlaces) no está validado. Evidencia: `backend/src/handlers/imports.ts:42`; fuente: sección 8 del case study.
- **Calidad de la coincidencia por objetivos medida solo en una biblioteca.** La comprobación se hizo con 32 enlaces de un solo usuario y encontró dos defectos ya corregidos; falta revisar a mano los enlaces promovidos por cada objetivo y mantener un conjunto de referencia por objetivo. Evidencia: `docs/v2-roadmap.md:62`, `backend/src/__tests__/recommendation-quality.test.ts:39`.
- **Costes y uso con muestra pequeña.** El gasto de Bedrock se atribuye al proyecto solo desde el 2026-11-14 y los costes cubren 0,61 USD hasta el 2026-12-09; el uso (33 enlaces, 109 ejecuciones del worker, una persona) no tiene analítica web. Repetir la medición en solo lectura cuando haya más tráfico. Fuente: sección 7 del case study.

## Prioridad baja

- **Enlace «Behind the Build» pendiente en el pie de la app.** La propuesta era añadir, junto al enlace de GitHub del footer, un enlace discreto al case study cuando la página `/case-studies/read-worthy/` esté publicada (estaba en 404). Comprobar si ya existe y añadirlo. Evidencia: `frontend/src/components/Footer.tsx:12`.
- **Backlog de producto sin implementar.** Sugerencias de fusión de temas por solapamiento de tokens, más peso a etiquetas y correcciones de temas del usuario, dependencias entre elementos del plan, chat «Ask Read Worthy» y descarga zip o sincronización con un vault para la exportación Markdown. Evidencia: `docs/v2-roadmap.md:62`.
