---
inclusion: always
---

# Product

**Read Worthy** reduce el backlog de lectura. Dado un montón de URLs y un perfil de conocimiento persistente, identifica el subconjunto que merece atención y explica por documento **qué es materialmente nuevo** y **por qué le importa a ESTE usuario ahora**. Optimiza atención ahorrada, no contenido almacenado.

Idea central, **Marginal Knowledge Value (MKV)**: el valor de un doc es lo que añade a este usuario dado lo que ya sabe, investiga y ha procesado. No es un bookmark manager, read-it-later, lector RSS ni knowledge base general.

## Flujo (V1)

1. Perfil de conocimiento: intereses altos/medios, temas en investigación, temas ya conocidos, tipos a evitar, contexto libre.
2. El usuario pega URLs en un batch persistente. Cuota diaria de 100 URLs nuevas por rol USER (`DAILY_IMPORT_LIMIT_USER`; ADMIN ilimitado). El exceso es un hard-block que devuelve las URLs sin procesar; duplicadas, ya poseídas o rechazadas no consumen cuota.
3. Cada URL se canonicaliza, deduplica, se descarga best-effort y se analiza (topics, concepts, claims, difficulty, summary).
4. Scoring MKV contra el perfil y los conceptos previos (relevance, novelty, redundancy, freshness).
5. Cada documento recibe un estado (`READ` / `SKIM` / `SKIP`), un priority score, tags advisory (`REDUNDANT`, `OUTDATED`, `REFERENCE`, `FRESH`; ortogonales, cero o más) y una explicación escrita.
6. Señales personales independientes: **Favorite**, **More/Less like this** (ranking futuro) y **Already read / I know this** (conocimiento adquirido). Solo la última alimenta el conjunto de conceptos conocidos del MKV; importar, favoritear, archivar o recibir un veredicto nunca implica conocimiento.
7. La vista **For you** da una recomendación de arranque; la library guarda todo y muestra un resumen honesto de «no necesita lectura completa», sin afirmar tiempo ahorrado.

## Tiers

- **A (V1, hecho):** perfil, import por URLs, análisis async, MKV por documento, recomendación + explicación, library persistente, UI web, privacidad por usuario.
- **B (stretch, tras flags):** import de bookmarks HTML en cliente, novedad semántica por embeddings (`EMBEDDINGS_ENABLED`), guía por secciones, modelo Bedrock elegible.
- **C (fuera de V1):** bookmark manager completo, reader/anotaciones, RSS/newsletters, apps móviles, extensiones, librerías sociales, chatbot sobre la library, knowledge graphs, vector infra a escala.

## Comportamientos a preservar

- **Deterministic-first, scoring híbrido.** Canonicalización, dedup, metadata, freshness, MKV final y ajuste por preferencias son deterministas; Bedrock hace extracción, scoring semántico y explicación. El scorer determinista de `@app/shared` es el fallback si el LLM falla o el doc está degradado.
- **Nunca mantener una request abierta.** El import responde en <3 s; el análisis va por SQS + worker y la UI hace polling.
- **Degradación elegante.** Una URL mala no rompe el batch; siempre hay recomendación con lo obtenido (incluso solo metadata).
- **Privacidad por usuario.** Toda lectura/escritura se acota al `sub` de Cognito.

## Entorno

Solo `prod` (el entorno `test` está retirado), región `eu-south-2`. Los placeholders `read-worthy` y `eu-south-2` siguen en todo el repo; los paquetes internos usan el scope fijo `@app/*` y no se renombran.
