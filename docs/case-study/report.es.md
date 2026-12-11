---
schemaVersion: '1.0'
id: 'read-worthy'
slug: 'read-worthy'
reviewStatus: 'approved'
lastReviewedAt: '2026-12-11'
---

# Read Worthy

> Esto es un case study, no un tutorial. Está escrito para ingenieros que quieren juzgar cómo un producto serverless pequeño combina código determinista con un modelo de lenguaje y cuánto esfuerzo de diseño supuso. Tras leerlo podrás valorar la arquitectura, el enfoque de scoring, la operación y las debilidades conocidas. Las afirmaciones sobre código citan el repositorio en el commit `main` a 10 de diciembre de 2026.

## 1. Resumen

Read Worthy es una aplicación web serverless que reduce el backlog de lectura. El usuario describe una vez qué sabe ya, qué está aprendiendo y qué le interesa, y después pega hasta 500 enlaces por lote (`backend/src/handlers/imports.ts:42`). Cada enlace se descarga, se analiza y recibe un veredicto (Read, Skim o Skip), una puntuación de prioridad de 0 a 100 y una razón escrita, en lugar de limitarse a guardarse. El objetivo del producto es ahorrar atención, no almacenar contenido (`README.md:5`).

La versión actual es la 2.0.0 (`package.json:3`), etiquetada el 10 de diciembre de 2026. Añade una segunda capa sobre el scoring: objetivos de aprendizaje, exploración de temas, planes de lectura y exportación a Markdown (`docs/v2-roadmap.md:3-14`). El repositorio incluye una PWA en React, una API HTTP, un worker de análisis asíncrono, resúmenes por correo, un servidor MCP con diez herramientas para agentes, en local o como endpoint remoto, y una extensión opcional de navegador (`mcp-server/src/tools.ts:419-530`, `browser-extension/manifest.json:2-4`). El código es de código abierto con licencia MIT y además funciona como app alojada en `read.playingaws.com` (`README.md:9`). Este informe refleja el repositorio a 11 de diciembre de 2026. Los costes y el uso se leyeron de AWS en solo lectura (sección 7).

## 2. Problema y motivación

Una lista de lectura para más tarde crece más rápido de lo que se lee, y la mayoría de herramientas juzgan un enlace por sí mismo. Un gran artículo sobre algo que el lector ya domina sigue pareciendo valioso. Read Worthy puntúa cada documento frente al perfil y al conocimiento previo de una persona, de modo que un artículo bien escrito que no aporta nada nuevo a esa persona se descarta (`README.md:29`). La idea central es el Marginal Knowledge Value (MKV): lo que un documento aporta a este usuario dado lo que ya sabe. [inference]

El producto es deliberadamente estrecho. No es un gestor de marcadores, ni una app de leer más tarde, ni un lector RSS, ni una base de conocimiento general, y los cambios que lo acerquen a alguna de esas cosas quedan fuera de alcance (`README.md:86-88`). Solo la señal explícita «Already read / I know this» añade conceptos al conocimiento adquirido del usuario. Importar, marcar como favorito o archivar un documento nunca lo hace (`README.md:44`).

## 3. Objetivos y restricciones

Objetivos comprobables en el repositorio:

- Responder a una importación en pocos segundos y no mantener nunca una petición abierta: los lotes de URL se encolan y se analizan en segundo plano (`infra/cdk/lib/api-stack.ts:94-98`, `infra/cdk/lib/api-stack.ts:419-424`).
- Dar a cada documento un veredicto, una puntuación y una explicación, incluso cuando falla la descarga o el modelo (`backend/src/handlers/analysis-worker.ts:257-259`, `backend/src/handlers/analysis-worker.ts:276`).
- Permitir que el usuario oriente las recomendaciones a un objetivo de aprendizaje actual sin cambiar ninguna puntuación almacenada: un objetivo puede promover un enlace que en general es Skip, e indica por qué (`shared/src/focus.ts:270`, `docs/v2-roadmap.md:7-8`).
- Mantener los datos de cada usuario privados para su identidad de Cognito (`backend/src/handlers/documents.ts:38`, `backend/src/handlers/documents.ts:203`).
- No costar nada cuando nadie la usa: DynamoDB bajo demanda, Lambdas ARM64 y ningún cómputo siempre encendido (`infra/cdk/lib/storage-stack.ts:26-30`, `infra/cdk/lib/api-stack.ts:180`).

Restricciones que moldearon el diseño:

- Un nivel gratuito alojado con un límite diario de 100 URL nuevas por usuario (`shared/src/constants.ts:16`). Las duplicadas y las que el usuario ya posee no consumen cuota (`backend/src/handlers/imports.ts:225-229`).
- Dimensionado para decenas o cientos de documentos por usuario, sin base de datos vectorial. Los embeddings están tras un flag desactivado (`infra/cdk/lib/api-stack.ts:413`).
- Los modelos Amazon Nova en `eu-south-2` solo se pueden invocar mediante un inference profile, así que el id del modelo es el de un perfil (`infra/cdk/lib/api-stack.ts:25-36`).
- Una sola persona desarrolladora. El tamaño del equipo y el presupuesto de tiempo no constan en el repositorio. [inference]

## 4. Arquitectura

![Read Worthy AWS architecture](architecture/architecture.png)

El sistema tiene cinco partes, todas definidas con AWS CDK (`infra/cdk/lib/`).

1. **Frontend.** Una PWA en React se sirve desde un bucket S3 privado a través de CloudFront con origin access control, una función de respuesta que añade cabeceras de seguridad y un fallback a la página base de la app para las rutas del cliente (`infra/cdk/lib/frontend-stack.ts:35-75`). El service worker se actualiza bajo confirmación del usuario (`frontend/vite.config.ts:35`).
2. **Autenticación.** Un user pool de Cognito con registro público, contraseñas de 12 caracteres y MFA desactivado (`infra/cdk/lib/auth-stack.ts:70-82`). El acceso con Google solo se configura si se aportan las credenciales OAuth (`infra/cdk/lib/auth-stack.ts:23-25`). Un trigger de pre-signup autoconfirma las cuentas nativas y deja `email_verified` en falso a propósito, de modo que la verificación es un aviso no bloqueante (`backend/src/handlers/pre-signup.ts:9-19`).
3. **API síncrona.** Una HTTP API de API Gateway con authorizer JWT de Cognito y un límite de 50 peticiones por segundo con ráfaga de 100 por ruta (`infra/cdk/lib/api-stack.ts:137-166`). La atienden ocho Lambdas, una por dominio: profile, imports, documents y users, más focus, topics, plans y export, que se añadieron después de la versión 1.3.0 (`infra/cdk/lib/api-stack.ts:294-390`, `infra/cdk/lib/api-stack.ts:440`). Una novena Lambda sirve el endpoint MCP remoto para agentes que no pueden lanzar un proceso local, como ChatGPT. Reenvía cada llamada a la misma API con el token de quien llama y adapta el inicio de sesión de Cognito a lo que esperan los clientes MCP (`infra/cdk/lib/api-stack.ts:209-243`, `mcp-server/src/remote.ts:1-25`). La Lambda de focus hace una llamada a Bedrock por cada objetivo creado o editado, y la de topics una llamada para organizar temas, con un timeout de 25 s. Plans y export son deterministas (`backend/src/handlers/focus.ts:30-38`, `backend/src/handlers/topics.ts:22-30`, `backend/src/handlers/plans.ts:29-31`).
4. **Análisis asíncrono.** La Lambda de imports canonicaliza y deduplica las URL y las encola en SQS. Un worker con 1024 MB, 120 s de timeout y concurrencia reservada de 5 consume la cola en lotes de 5 con informe de fallos parciales. Los mensajes pasan a una cola de mensajes fallidos tras 3 recepciones (`infra/cdk/lib/api-stack.ts:89-98`, `infra/cdk/lib/api-stack.ts:392-424`). Por documento descarga, extrae con Amazon Bedrock, puntúa, explica, persiste y actualiza contadores (`backend/src/handlers/analysis-worker.ts:190`, `backend/src/handlers/analysis-worker.ts:242`).
5. **Tareas programadas.** Reglas de EventBridge ejecutan el resumen por correo en franjas fijas a las 00:00, 08:00 y 16:00 UTC y una tarea diaria a las 00:30 UTC que reimporta las URL que el límite diario aplazó (`infra/cdk/lib/api-stack.ts:511-527`, `infra/cdk/lib/api-stack.ts:565-569`). Los correos salen por Amazon SES en `eu-west-1` (`infra/cdk/lib/api-stack.ts:465-467`).

Los datos viven en cuatro tablas de DynamoDB (users, profiles, batches y documents). Los objetivos, las fusiones de temas y los planes de lectura no son tablas nuevas: cada uno es un ítem de la tabla users con clave `FOCUS#<propietario>`, `TOPICS#<propietario>` o `PLANS#<propietario>` (`backend/src/handlers/focus.ts:38`, `backend/src/handlers/topics.ts:30`, `backend/src/handlers/plans.ts:34`). Las tablas son todas bajo demanda, con recuperación a un punto en el tiempo y política de retención. La tabla documents tiene tres índices secundarios globales: por propietario, por propietario y estado, y por lote (`infra/cdk/lib/storage-stack.ts:26-30`, `infra/cdk/lib/storage-stack.ts:64-80`). El id del documento es un hash del propietario y la URL canónica, así que reimportar es un upsert idempotente (`shared/src/url.ts:60-67`). El texto extraído de más de 300 KB se descarga a un bucket S3 privado (`backend/src/handlers/analysis-worker.ts:54`, `infra/cdk/lib/storage-stack.ts:85-90`).

Los límites de confianza son sencillos. Toda ruta de la API está tras el authorizer JWT, cada handler filtra por el subject de Cognito de quien llama, y el código que descarga URL aportadas por el usuario está en dos sitios: el worker de análisis y el handler de profile, que importa o sincroniza un perfil desde una URL (`backend/src/lib/retrieve.ts:14`, `backend/src/lib/retrieve.ts:444`, `backend/src/handlers/profile.ts:59`, `backend/src/handlers/profile.ts:125`). Ambos pasan por una única función de descarga protegida, que solo acepta http y https en los puertos por defecto, rechaza nombres de host internos y cualquier host que resuelva a una dirección privada, comprueba cada redirección a mano y elimina la cabecera Authorization cuando una redirección sale del origen inicial (`backend/src/lib/safe-fetch.ts:24`, `backend/src/lib/safe-fetch.ts:59`, `shared/src/url.ts:161-171`). Resuelve el DNS una vez para comprobar y otra para descargar, de modo que un host que cambie de respuesta entre las dos no queda cubierto; las Lambdas funcionan fuera de una VPC. El diagrama muestra la vista lógica derivada de los stacks de CDK, sin datos de cuenta.

## 5. Decisiones clave y compromisos

**Scoring híbrido: el modelo lee, el código decide.** Bedrock extrae temas, conceptos y afirmaciones y puntúa de forma semántica la relevancia, la novedad y la redundancia. La frescura, la prioridad final y el mapeo a Read/Skim/Skip son funciones puras del paquete compartido (`shared/src/scoring.ts:83-90`, `shared/src/scoring.ts:262-285`). La prioridad es `0,45 × relevancia + 0,35 × novedad + 0,2 × (100 − redundancia)`, de modo que la frescura nunca penaliza el material atemporal. La alternativa de dejar que el modelo emita el veredicto final sería más simple pero ni reproducible ni comprobable con tests de propiedades. El coste son dos caminos de scoring que mantener. Conviene revisarlo si las puntuaciones del modelo resultan lo bastante estables como para prescindir de los umbrales.

**Un fallback determinista en lugar de fallar.** Cuando falla la extracción o el scoring con el LLM, el worker puntúa a partir de metadatos y coincidencia de cadenas y aun así devuelve un veredicto (`backend/src/handlers/analysis-worker.ts:257-259`, `backend/src/handlers/analysis-worker.ts:276`). Los documentos degradados se marcan, de modo que la interfaz no presenta un veredicto débil como si fuera seguro. El compromiso es una calidad menor en esos documentos.

**SQS y un worker acotado para el análisis.** La API nunca llama a Bedrock para los lotes. La concurrencia reservada de 5 limita la carga sobre Bedrock y sobre el host, y un visibility timeout de 720 s equivale a seis veces el timeout del worker (`infra/cdk/lib/api-stack.ts:93-98`, `infra/cdk/lib/api-stack.ts:407`). Las importaciones grandes terminan más tarde, pero nunca bloquean una petición. Un mensaje entregado dos veces se salta cuando su documento ya está completo, así que los contadores no vuelven a incrementarse (`backend/src/handlers/analysis-worker.ts:131-136`).

**Los objetivos como lente, no como nueva puntuación.** Un objetivo de aprendizaje se expande en palabras clave con una llamada a Bedrock, y después una función determinista ordena los documentos del propio usuario a partir de metadatos almacenados. Un Skip general puede pasar a Read para un objetivo, con la razón visible, y no cambia ninguna puntuación almacenada. Los enlaces archivados y los que el usuario marcó como conocidos nunca vuelven (`shared/src/focus.ts:180`, `shared/src/focus.ts:270`, `docs/v2-roadmap.md:16`). La alternativa de puntuar de nuevo cada documento por objetivo con el modelo costaría una llamada por documento y objetivo. El compromiso es una coincidencia por palabras clave con fallos conocidos (ver sección 8). Conviene revisarlo cuando exista un conjunto de referencia por objetivo. Un chat sobre la biblioteca, «Ask Read Worthy», se diseñó y se decidió no construirlo, porque las pantallas de objetivos, planes y temas ya responden a las preguntas que recibiría (`docs/v2-roadmap.md:18-40`).

**Una Lambda por dominio, cuatro tablas y sin base de datos vectorial.** Los handlers despachan por método y ruta dentro de un único fichero por dominio. Los recuentos de la biblioteca salen de un ítem agregado atómico, así que no dependen de la paginación (`backend/src/handlers/documents.ts:58-64`). La novedad semántica mediante embeddings se aplazó tras un flag de configuración desactivado (`infra/cdk/lib/api-stack.ts:413`). El compromiso es comparar los conceptos previos por cadenas. Conviene revisarlo si los usuarios acumulan miles de documentos.

**Application inference profile para atribuir costes.** Las llamadas a Bedrock pasan por un application inference profile para poder separar el gasto por etiquetas de proyecto y entorno en Cost Explorer (`infra/cdk/lib/bedrock-profile.ts:19-27`, `infra/cdk/lib/api-stack.ts:275-281`). Se crea con un custom resource porque el tipo de recurso de CloudFormation no está disponible en `eu-south-2`.

**Registro público sin verificación previa de correo.** Autoconfirmar las cuentas reduce la fricción, pero quita la verificación del correo como barrera (`backend/src/handlers/pre-signup.ts:9-19`). Las protecciones son el límite diario y el límite de la ruta. [inference]

## 6. Ingeniería y operación

**Entrega.** Un único workflow de GitHub Actions ejecuta Lint, Tests y Build en las pull requests y en los push a `main`, y despliega a producción solo desde `main` o con un lanzamiento manual sobre `main`. El camino de `develop` y `test` existe en el workflow, pero el entorno de test no está en uso (`.github/workflows/pipeline.yml:3-8`, `.github/workflows/pipeline.yml:163-166`). El despliegue se autentica en AWS con OIDC y ejecuta un script de despliegue que omite los stacks cuyas entradas no han cambiado (`.github/workflows/pipeline.yml:192-203`, `scripts/deploy.sh:11`). Toda la infraestructura es CDK y los stacks se etiquetan por tipo (`infra/cdk/bin/app.ts:45`).

**Tests.** En CI se ejecutan cuatro tipos de test en cada pull request y cada push a `main` (`.github/workflows/pipeline.yml:54-74`): tests unitarios del backend y del frontend; tests basados en propiedades para lo que debe cumplirse con cualquier entrada, como el scoring, la canonicalización de URL y los contadores del worker ; tests de permisos que comprueban que cada usuario solo accede a sus documentos; y un conjunto fijo de casos de lectura con el veredicto que esperaría una persona, que comprueba que las recomendaciones siguen siendo útiles (`backend/src/__tests__/recommendation-quality.test.ts:9`). Los mismos casos se pueden lanzar a mano contra Bedrock; esa ejecución no forma parte de CI (`backend/package.json:11`).

**Controles locales.** Un hook de pre-push ejecuta `npm run validate` (build de shared, lint, lint de CSS, typecheck, comprobación de formato y tests) sobre los commits que se suben, en un worktree temporal cuando el árbol de trabajo tiene cambios locales (`.husky/pre-push:3`, `package.json:32`).

**Resiliencia.** El cliente de Bedrock reintenta los errores de throttling y los transitorios hasta 5 veces con backoff exponencial y jitter completo (`backend/src/lib/bedrock-converse.ts:20-30`, `backend/src/lib/bedrock-converse.ts:70-76`). Las descargas de página expiran a los 15 segundos y degradan a metadatos (`backend/src/lib/retrieve.ts:14`).

**Observabilidad.** Las Lambdas tienen trazado activo con X-Ray (`infra/cdk/lib/api-stack.ts:181`). El repositorio no define paneles, alarmas ni runbooks propios. La monitorización es central: el proyecto de observabilidad, aparte, incluye las Lambdas de esta app por el prefijo de nombre `read-worthy-`.

**Sin automatizar.** El SSM SecureString que guarda los tokens de repositorio privado por usuario se crea a mano una vez (`infra/cdk/lib/api-stack.ts:100-107`). El rollback consiste en redesplegar un commit anterior. El repositorio no incluye automatización de rollback.

## 7. Costes y uso

**Los costes salen de AWS Cost Explorer y el uso de Cognito, DynamoDB y CloudWatch, todo en solo lectura, consultado el 10 de diciembre de 2026 con permiso del propietario [owner-confirmed: 2026-12-10].**

Las cifras cubren los recursos con la etiqueta `project=read-worthy`, como coste sin mezclar antes de créditos, en USD:

| Periodo                                       | Coste               |
| --------------------------------------------- | ------------------- |
| Octubre de 2026                               | $0.12               |
| Noviembre de 2026                             | $0.45               |
| Del 1 al 9 de diciembre de 2026               | $0.04 (provisional) |
| Total, del 30 de septiembre al 9 de diciembre | $0.61               |

Por servicio en el mismo periodo: Secrets Manager $0.51, SQS $0.07, DynamoDB $0.02 y Bedrock $0.01. API Gateway y S3 están por debajo de $0.01 cada uno, y Lambda, CloudFront y Cognito se redondean a $0.00. La partida mayor es un secreto de Secrets Manager que guardaba los tokens de repositorios privados hasta que un despliegue de CloudFormation lo sustituyó por un parámetro de SSM el 2 de diciembre de 2026. Ya no existe (`infra/cdk/lib/api-stack.ts:100-107`).

Se aplican tres límites. Lo que no lleva la etiqueta del proyecto no está incluido. El gasto de Bedrock se atribuye al proyecto solo desde el 14 de noviembre de 2026, cuando se desplegó el application inference profile, así que el uso anterior del modelo no está separado (`infra/cdk/lib/bedrock-profile.ts:19-27`). El periodo corresponde a una sola app con poco uso, así que los totales no deben extrapolarse.

Uso en la misma fecha:

| Medida                                                   | Valor                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------- |
| Cuentas en el user pool                                  | 2, una de ellas de pruebas                                    |
| Enlaces analizados, sin la cuenta de pruebas             | 33, todos de una persona                                      |
| Invocaciones de Lambda, todas las funciones              | 638 en octubre, 858 en noviembre, 852 del 1 al 9 de diciembre |
| Invocaciones del worker de análisis desde el lanzamiento | 109                                                           |

Hoy la app la usa su propietario. No tiene analítica web, así que las visitas a la landing no se miden.

El código muestra qué impulsa el coste:

- Bedrock es el coste variable: por documento analizado hay una llamada de extracción, una de scoring y una de explicación, con reintentos. Los objetivos añaden una llamada pequeña por objetivo creado o editado, y organizar temas añade una llamada por petición. Las recomendaciones por objetivo, los planes y la exportación a Markdown son deterministas y no hacen llamadas al modelo (`docs/v2-roadmap.md:7-13`, `backend/src/handlers/analysis-worker.ts:190`, `backend/src/handlers/analysis-worker.ts:242`). El modelo es Amazon Nova 2 Lite mediante un inference profile global (`infra/cdk/lib/api-stack.ts:36`).
- Todo lo demás es de pago por petición: DynamoDB bajo demanda, Lambda en ARM64, SQS, S3 y CloudFront (`infra/cdk/lib/storage-stack.ts:26-30`).
- Las protecciones que acotan el gasto: 100 URL nuevas por usuario y día, 500 URL por lote, concurrencia reservada de 5 en el worker, un límite de 50 peticiones por segundo en la API y un id de documento que deduplica (`shared/src/constants.ts:16`, `backend/src/handlers/imports.ts:42`, `infra/cdk/lib/api-stack.ts:164-166`, `shared/src/url.ts:60-67`).

La app alojada se describe como gratuita con límite diario y financiada por su propietario, mientras que una copia autoalojada se ejecuta con la factura de AWS de quien la instala (`INSTALL.md:8`).

## 8. Retos y lecciones aprendidas

Cada punto siguiente consta en comentarios del código o en tests, no está reconstruido de memoria.

- **Acceso al modelo en `eu-south-2`.** El id de modelo Nova bajo demanda devuelve un error de validación en esa región. Solo funciona un inference profile, y se eligió el perfil global en lugar del de la UE para que AWS pueda enrutar a la región menos cargada (`infra/cdk/lib/api-stack.ts:25-36`).
- **IAM para perfiles entre regiones.** Una lista fija de regiones de la UE omitía una a la que enruta el perfil y provocó errores de acceso denegado, así que la política usa comodines de región acotados a un único modelo (`infra/cdk/lib/api-stack.ts:246-273`).
- **Soporte ausente en CloudFormation.** El tipo de recurso del application inference profile no existe en `eu-south-2`, así que se crea mediante la API de Bedrock en un custom resource (`infra/cdk/lib/bedrock-profile.ts:24-27`).
- **Contadores ante reentregas.** SQS entrega al menos una vez, así que un mensaje puede volver a llegar cuando el documento ya está analizado. En la versión 2.0.0 y anteriores esa segunda entrega contaba el documento dos veces. La corrección fue una comprobación antes de mover ningún contador: un documento ya completado se confirma y se salta, sin tocar el modelo de contadores que cubre el test de propiedades. Un test unitario entrega el mismo mensaje dos veces y comprueba que ningún contador cambia (`backend/src/handlers/analysis-worker.ts:131-136`).
- **La coincidencia por palabras clave necesitó medirse sobre una biblioteca real.** El repositorio registra una comprobación de la coincidencia por objetivo sobre la biblioteca del propio propietario, de 32 enlaces, que encontró dos defectos: una sola palabra clave expandida y genérica, como «architecture», coincidía con enlaces sin relación, y la palabra corta «AI» coincidía con casi toda la biblioteca. La corrección exige dos coincidencias que concuerden cuando ninguna palabra del objetivo aparece, da menos peso a las palabras muy cortas y mantiene en el plan los elementos con una relevancia de al menos 40. La muestra es pequeña y de un solo usuario (`docs/v2-roadmap.md:50-60`, `shared/src/plans.ts:30`).
- **Que los tests pasen no es calidad.** Los tests unitarios demuestran los caminos de código, así que un conjunto de referencia aparte comprueba si los veredictos son útiles, incluido que el contenido novedoso pero irrelevante se descarta en lugar de hojearse (`backend/src/__tests__/recommendation-quality.test.ts:39-45`).

Lo que no se hizo: el repositorio no tiene prueba de carga, medición de costes ni registro de incidentes en producción, así que no se informa de ninguno.

## 9. Evolución y hoja de ruta

Lo entregado, según el historial de Git (no según telemetría de producción): el primer commit es del 30 de septiembre de 2026, la versión 1.0.0 se etiquetó el 5 de octubre de 2026 y la 1.3.0 el 2 de diciembre de 2026. Los commits por mes son 27 en octubre, 16 en noviembre y 55 en diciembre hasta el día 10. La extensión de navegador (3 de octubre), el servidor MCP y el Kiro Power (4 de octubre), el resumen semanal por correo (25 de octubre), la cola de importaciones aplazadas (29 de octubre) y la atribución de costes de Bedrock (14 de noviembre) tienen cada uno su commit. La versión 1.3.0 añadió la herramienta MCP `organize_document` y un resumen por correo rediseñado.

La versión 2.0.0, etiquetada el 10 de diciembre de 2026, trajo el trabajo de objetivos de aprendizaje: objetivos de aprendizaje en la página For you, acciones rápidas, edición de temas, Explore topics y planes de lectura, exportación a Markdown y una coincidencia por objetivo más estricta basada en mediciones sobre una biblioteca real, y una segunda ronda de cambios de coincidencia y agrupación de temas. El 10 de diciembre el servidor MCP ganó además un endpoint remoto con inicio de sesión en el navegador. En conjunto se añadieron cinco Lambdas y seis herramientas MCP (`infra/cdk/lib/api-stack.ts:342-390`, `mcp-server/src/tools.ts:468-530`).

Planificado o aplazado, según consta en el repositorio: el backlog ordenado de la hoja de ruta incluye un conjunto de referencia por objetivo, sugerencias de fusión de temas, más peso para las etiquetas y correcciones de temas del usuario, dependencias entre elementos del plan a partir de requisitos explícitos, el chat Ask Read Worthy y una descarga en zip o sincronización con un vault para la exportación a Markdown. La novedad semántica con embeddings sigue tras un flag de configuración desactivado (`docs/v2-roadmap.md:62-69`, `infra/cdk/lib/api-stack.ts:413`). Son intenciones, no compromisos. Las recomendaciones de esta revisión están en la auditoría interna, no en este informe.

## 10. Recursos

- Aplicación: [read.playingaws.com](https://read.playingaws.com)
- Repositorio: [github.com/alazaroc/read-worthy](https://github.com/alazaroc/read-worthy)
- Guía de autoalojamiento: [INSTALL.md](https://github.com/alazaroc/read-worthy/blob/main/INSTALL.md)
- Servidor MCP y Kiro Power: [docs/mcp.md](https://github.com/alazaroc/read-worthy/blob/main/docs/mcp.md)
- Releases: [github.com/alazaroc/read-worthy/releases](https://github.com/alazaroc/read-worthy/releases)
