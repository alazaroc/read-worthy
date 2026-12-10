---
id: '0005'
title: 'Objetivos de aprendizaje como lente determinista sobre los metadatos'
status: 'accepted'
date: '2026-12-09'
evidence: 'code'
---

# Decisión

## Contexto

Un documento que es Skip en general puede ser útil para lo que el usuario está aprendiendo ahora. El usuario quería orientar las recomendaciones sin cambiar las puntuaciones almacenadas ni pagar una llamada al modelo por documento.

## Decisión

Un objetivo se guarda como un ítem de la tabla users (`FOCUS#<propietario>`), se expande en palabras clave con una llamada a Bedrock y `recommendForGoal` ordena los documentos del usuario de forma determinista a partir de los metadatos guardados. No se modifica ninguna puntuación. Los archivados y los marcados como conocidos nunca se promueven. Los planes de lectura y la exportación a Markdown también son deterministas.

## Alternativas

Puntuar de nuevo cada documento por objetivo con el modelo (una llamada por documento y objetivo). Crear una tabla propia para objetivos y planes (más infraestructura sin necesidad a este tamaño) [inference]. Un chat «Ask Read Worthy»: se diseñó y se decidió no construirlo todavía.

## Consecuencias y trade-offs

Coste de modelo acotado (una llamada pequeña por objetivo creado o editado y una por organizar temas). La coincidencia por palabras clave tuvo dos defectos medidos sobre una biblioteca real de 32 enlaces y se corrigieron, pero la muestra es pequeña y de un solo usuario.

## Cuándo revisarla

Cuando exista un conjunto de referencia por objetivo, o si tras unas semanas de uso siguen apareciendo preguntas libres que las pantallas de objetivos, planes y temas no responden.

## Evidencia

`shared/src/focus.ts:180`, `shared/src/focus.ts:270`, `backend/src/handlers/focus.ts:30-38`, `backend/src/handlers/plans.ts:29-34`, `shared/src/plans.ts:30`, `docs/v2-roadmap.md:16-40`, `docs/v2-roadmap.md:50-60`.
