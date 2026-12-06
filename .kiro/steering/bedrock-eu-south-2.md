---
inclusion: fileMatch
fileMatchPattern: '{backend/src/lib/bedrock*.ts,backend/src/handlers/{analysis-worker,profile}.ts,infra/cdk/lib/{api-stack,bedrock-profile}.ts}'
---

# Bedrock en eu-south-2 (gotchas que causaron bugs reales)

- La familia Nova en eu-south-2 **no es invocable on-demand**: requiere un inference profile. El id sin prefijo (`amazon.nova-2-lite-v1:0`) da `ValidationException`. Verifica con `list-foundation-models` (inferenceTypesSupported) + `list-inference-profiles`.
- Default real: perfil GLOBAL `global.amazon.nova-2-lite-v1:0` (`BEDROCK_MODEL_ID` en `api-stack.ts`, overridable por env). Se eligió `global.*` sobre `eu.*` para que AWS enrute a la región menos cargada y reduzca throttling.
- **Un inference profile enruta a cualquiera de sus regiones**: la policy IAM debe cubrir el `foundation-model` ARN de todas o falla con `AccessDenied` intermitente. `api-stack.ts` lo resuelve por prefijo:
  - `global.*` → `arn:aws:bedrock:*::foundation-model/<id>` + `arn:aws:bedrock:*:<acct>:inference-profile/<id>`.
  - `eu.*` → `arn:aws:bedrock:eu-*::foundation-model/<id>` (una lista hardcodeada omitió eu-south-1).
  - Sin prefijo → ARN regional único (no funciona para Nova aquí).
  - Regiones reales: `get-inference-profile --query models[].modelArn`.
- Worker «silenciosamente degradado» (fetch y extracción OK con creds admin, pero la Lambda degrada el mismo input) suele ser el rol de ejecución, no el código. Añade logging estructurado en los puntos de fallo y persiste el `failureReason` real.
