---
id: '0003'
title: 'Sin base vectorial y coste en reposo cero'
status: 'accepted'
date: '2026-10-01'
evidence: 'code'
---

# Decisión

## Contexto

Dimensionado para decenas o cientos de documentos por usuario, con una app alojada gratuita y financiada por su propietario.

## Decisión

DynamoDB bajo demanda, Lambda ARM64, SQS y S3; sin vector DB. La novedad por embeddings queda tras `EMBEDDINGS_ENABLED`, desactivado.

## Alternativas

OpenSearch o base vectorial (coste fijo, innecesario a esta escala) [inference]. Embeddings siempre activos (coste por llamada).

## Consecuencias y trade-offs

La comparación de conocimiento previo es por cadenas normalizadas, menos precisa que los embeddings.

## Cuándo revisarla

Si los usuarios acumulan miles de documentos o la novedad por cadenas resulta insuficiente en la evaluación.

## Evidencia

`infra/cdk/lib/storage-stack.ts:26-30`, `infra/cdk/lib/api-stack.ts:356`, `INSTALL.md:8`.
