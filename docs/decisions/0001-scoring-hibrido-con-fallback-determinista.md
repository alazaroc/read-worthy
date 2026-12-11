---
id: '0001'
title: 'Scoring híbrido con fallback determinista'
status: 'accepted'
date: '2026-10-01'
evidence: 'code'
---

# Decisión

## Contexto

El producto debe explicar por qué recomienda un documento y seguir funcionando cuando Bedrock falla o el documento no se puede descargar.

## Decisión

Bedrock extrae y puntúa relevancia, novedad y redundancia; frescura, prioridad final y mapeo Read/Skim/Skip son funciones puras en `@app/shared`. Si el LLM falla, un scorer determinista produce el veredicto.

## Alternativas

Dejar que el LLM emita el veredicto final (no reproducible ni comprobable con tests de propiedades). Scorer solo determinista (menos calidad semántica). Motivación histórica exacta: [inference], no consta en un ADR.

## Consecuencias y trade-offs

Dos caminos de scoring que mantener. A cambio, veredictos siempre disponibles y lógica crítica con tests de propiedades.

## Cuándo revisarla

Si las puntuaciones del modelo resultan estables en la evaluación con Bedrock y compensa simplificar los umbrales.

## Evidencia

`shared/src/scoring.ts:83-90`, `shared/src/scoring.ts:262-285`, `backend/src/handlers/analysis-worker.ts:257-259`, `backend/src/handlers/analysis-worker.ts:276`.
