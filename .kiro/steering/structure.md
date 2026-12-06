---
inclusion: fileMatch
fileMatchPattern: '{backend/src/**,shared/src/**,infra/cdk/lib/**,frontend/src/lib/**}'
---

# Dominios, modelo de datos y dónde va cada cosa

Árbol de carpetas → mirar el repo. Convenciones de handlers → `conventions.md`.

## Dominios (un handler Lambda cada uno; `backend/src/handlers/`)

- **`profile`** (`/profile` GET/PUT, `/profile/import` POST, `/profile/sync` POST): `Profile` único por usuario. Determinista EXCEPTO `import` (draftea el perfil desde texto/CV con Bedrock; no persiste, solo prellena) y `sync` (re-fetch LIVE del fichero fuente y refresca el perfil). Usa el parámetro SSM SecureString `profile-tokens` (token privado por usuario para repos privados).
- **`imports`** (`/imports`, `/imports/{batchId}`): crea batches, canonicaliza+dedup, encola a SQS, sirve progreso. Nunca llama a Bedrock.
- **`documents`** (`/documents`, `/documents/{id}` GET/PATCH/DELETE, `/documents/{id}/reanalyze` POST): library (agrupada, counts, paginación) y detalle. `reanalyze` resetea el doc a pending, ajusta COUNTS, crea un batch de un doc y re-encola; no llama a Bedrock.
- **`analysis-worker`**: disparado por SQS. Pipeline por doc: fetch → readability → extracción Bedrock → MKV determinista → explicación Bedrock → persiste → counters atómicos. **Único que escribe en el bucket S3 de contenido.**
- **`digest`** y **`defer-processor`**: disparados por EventBridge (cron), no son rutas API. `digest` envía los email digests por slot horario UTC.
- **`users`** (`/users`, `/users/me`, `/users/{username}`): gestión Cognito; todo exige rol ADMIN salvo `/users/me`.
- **`pre-signup`**: trigger Cognito. Auto-confirma (`autoConfirmUser=true`) pero deja `email_verified=false` a propósito: la verificación es un banner no bloqueante in-app. El sign-up es público (`selfSignUpEnabled: true`), no invite-only; MFA off.

## Dónde va cada cosa

- Tipos/schemas/constantes + lógica pura → `shared/src`.
- Helpers backend → `backend/src/lib/` (`handler-utils`, `response`, `dynamo`, `ids`, `bedrock-converse` = wrapper Converse con reintentos con jitter, copiado igual en las otras apps con Bedrock, `retrieve` = fetch + Readability). No inlinear en handlers.
- Infra: tablas + bucket en `storage-stack.ts`; rutas, Lambdas, SQS/DLQ, SSM `profile-tokens`, IAM, GSIs y policy Bedrock en `api-stack.ts`; Cognito en `auth-stack.ts`. Recursos AWS: `{project}-{domain}-{env}` (`naming.standard()`).
- Front: backend vía `lib/api.ts`, sesión vía `context/AuthContext.tsx`, rutas en `App.tsx`.

## Modelo de datos (una tabla por entidad, PAY_PER_REQUEST, PITR, RETAIN)

`users`, `profiles`, `batches`, `documents` + SSM `profile-tokens` + bucket S3.

- **`profiles`**: PK `userId` (Cognito `sub`). Sin SK ni GSI.
- **`batches`**: PK `batchId`. GSI `byOwner` (PK `ownerId`, SK `createdAt`). Líneas rechazadas en un array acotado dentro del item.
- **`documents`**: PK `documentId` = `sha256(ownerId#canonicalUrl)` → re-import = upsert idempotente. GSIs: `byOwner` (library+cursor, SK `documentId`), `byOwnerState` (SK `stateKey`), `byBatch` (worker+progreso). Item agregado `documentId="COUNTS#<ownerId>"` con `ADD` atómico → counts O(1) independientes de la paginación.
- **`users`**: perfil de app (auth vive en Cognito). PK `userId`, GSI `byEmail`.
- **Bucket de contenido** (`{project}-content-{env}`, BLOCK_ALL, SSE-S3, RETAIN): offload de texto extraído >300 KB. Key `{ownerId}/{documentId}.txt`; el doc guarda `s3ContentRef`.
