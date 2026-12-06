---
inclusion: always
---

# Conventions & Cost Guardrails

Mantén cada slice con `make build` + `make validate` verdes.

## Backend handlers (un fichero por dominio)

- `backend/src/handlers/<dominio>.ts` exporta un único `handler`; NO partir un dominio en varias Lambdas. Dispatch interno por `event.httpMethod` + path params.
- `authenticate(event)` de `lib/handler-utils`; corta con `'error' in auth`. `ctx.sub` = owner id. V1 sin sharing: autorización = ownership (`ownerId` = Cognito `sub` en CADA acceso a datos).
- Cuerpos con `parseBody(event, <zodSchema>)`; corta con `'error' in body`.
- Respuestas SOLO con `lib/response` (`ok`, `created`, `noContent`, `badRequest`, `notFound`, `forbidden`, `serverError`); cuerpo en `try/catch` → `serverError(err)`.
- DynamoDB vía el `ddb` de `lib/dynamo`; tablas vía `TABLE_NAMES` de `@app/shared` (nunca hardcodear); ids/timestamps con `newId()`/`now()` de `lib/ids`.
- ESM: imports locales `.ts` se escriben con extensión `.js` (`../lib/dynamo.js`). Paquetes internos con scope fijo `@app/*`.

## Placement

Lógica determinista pura (canonicalización, dedup, scoring MKV, state mapping) vive en `@app/shared`: property-tested una vez, reusada por API y worker. No duplicar en handlers.

## Cost guardrails (deterministic-first, V1)

- Bedrock solo donde aporta (extracción, scoring semántico, explicación, draft de perfil). Prefiere el camino determinista si evita una llamada LLM sin perder output; el scorer determinista de `@app/shared` es el fallback.
- Sin infra always-on ni coste en reposo. DynamoDB PAY_PER_REQUEST, Lambda ARM64, SQS para trabajo multi-doc.
- Sin vector DB/embeddings: Tier B tras `EMBEDDINGS_ENABLED` (default off).
- Dimensionado para decenas-cientos de docs por usuario, no millones.
