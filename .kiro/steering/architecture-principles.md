---
inclusion: always
---

# Architecture Principles

Producto y taxonomía → `product.md`. Guardas de coste y patrones de handlers → `conventions.md`. Gotchas de Bedrock → `bedrock-eu-south-2.md`.

- Serverless-first; reutiliza la arquitectura del repo antes de añadir. Sin ECS/EKS/RDS/OpenSearch ni vector DB sin justificación explícita.
- Procesamiento asíncrono (SQS + worker) para imports multi-documento; nunca mantener abierta una request.
- Infra solo vía CDK (la config a mano por CLI la pisa el siguiente deploy).
- TypeScript estricto, Zod en los límites externos. Construye vertical (slice completo), no todas las capas backend primero.
- Bedrock es la única plataforma AI (sin abstracción multi-proveedor en V1), solo para extracción estructurada, scoring semántico/explicación escrita (worker) y draft de perfil (`POST /profile/import|/sync`). Salidas con esquemas estructurados; recomendaciones explicables, nunca un score opaco.
