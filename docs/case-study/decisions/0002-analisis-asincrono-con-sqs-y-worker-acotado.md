---
id: '0002'
title: 'Análisis asíncrono con SQS y worker acotado'
status: 'accepted'
date: '2026-10-01'
evidence: 'code'
---

# Decisión

## Contexto

Un lote puede traer hasta 500 URL y cada análisis llama a Bedrock; la API no puede mantener la petición abierta.

## Decisión

La API encola en SQS y responde; un worker con concurrencia reservada 5, lotes de 5, fallo parcial y DLQ tras 3 recepciones procesa los documentos.

## Alternativas

Procesar en la propia petición (timeouts y throttling). Step Functions (más piezas para este tamaño) [inference].

## Consecuencias y trade-offs

Los lotes grandes terminan más tarde. Como SQS entrega al menos una vez, el worker salta los documentos ya completados para no duplicar contadores.

## Cuándo revisarla

Si el volumen exige más de 5 análisis simultáneos o se corrige la idempotencia de los contadores.

## Evidencia

`infra/cdk/lib/api-stack.ts:89-98`, `infra/cdk/lib/api-stack.ts:392-424`, `backend/src/handlers/analysis-worker.ts:119-130`.
