---
inclusion: always
---

# Tech Stack y comandos

Versiones exactas → `package.json`. Solo lo no obvio.

## Build

- npm workspaces: `shared`, `frontend`, `backend`, `infra/cdk`, `mcp-server`. `browser-extension` se empaqueta aparte (no es workspace).
- Node >= 26 (Lambdas en Node 26, ARM64), TypeScript + ESM (`"type": "module"`), `tsconfig.base.json` compartido.
- `shared` se construye ANTES que backend/frontend. Prefiere los targets `make` (envuelven npm scripts y `scripts/`).

## Por workspace

- **frontend**: React + Vite + Tailwind 3, PWA vía `vite-plugin-pwa` (`registerType: "prompt"`), Amplify (Cognito), `react-router-dom` v7, cliente API con retry + backoff. Tests Vitest + Testing Library.
- **backend**: Lambda TS ESM, AWS SDK v3, `zod`, `aws-jwt-verify`. Extracción con `@mozilla/readability` + `jsdom` (NO headless browser). Tests Jest + ts-jest, property tests con `fast-check`.
- **infra/cdk**: `NodejsFunction`/esbuild. Stacks `storage`, `auth`, `api` (HTTP API v2 + Lambdas + SQS/DLQ + SSM + IAM Bedrock) y `frontend` (S3 + CloudFront).

## Runtime

- API Gateway HTTP API v2 con authorizer JWT de Cognito. Memoria y timeout por Lambda → `api-stack.ts`.
- `analysis-worker`: 1024 MB, 120 s, concurrencia reservada 5, partial-batch-failure. Cola con visibility timeout 720 s (≥6× el timeout del worker); DLQ tras `maxReceiveCount = 3`.
- Bedrock: modelo único vía `BEDROCK_MODEL_ID` (default `global.amazon.nova-2-lite-v1:0`, inference profile GLOBAL; detalle en `bedrock-eu-south-2.md`). `EMBEDDINGS_ENABLED` default `false`.

## Calidad y CI

- ESLint (flat config), Prettier, Stylelint para CSS. Pre-commit: git secrets + husky/lint-staged (eslint --fix + prettier).
- CI `.github/workflows/pipeline.yml`: `lint → test → build` (incluye `cdk synth`); deploy a `prod` en `main` vía OIDC. El job de deploy `test` está comentado (entorno retirado).

## Comandos (raíz; `make help` lista todo)

```bash
make install            # npm ci
make dev                # frontend local (Vite, sin creds AWS)
make dev-env            # genera frontend/.env desde SSM (una vez tras el deploy)
make build              # shared + backend + frontend
make validate           # build shared + lint + css + typecheck + format check + tests
make quality-check      # validate sin tests
make test | lint | fix | typecheck
make deploy ENV=prod            # infra + frontend (deploy.sh salta lo que no cambió; FORCE_DEPLOY=true lo fuerza)
make deploy-backend ENV=prod    # solo CDK
make deploy-frontend ENV=prod   # build + S3 sync + invalidación
make create-admin EMAIL=you@email.com PASSWORD='Temp.123!' ENV=prod
make create-user  EMAIL=x@email.com PASSWORD='Temp.123!' ROLE=USER ENV=prod
make set-password EMAIL=x@email.com PASSWORD='New.Secure123!' ENV=prod
make mcp-login ENV=prod                  # login por navegador del servidor MCP (guarda token en ~/.config/read-worthy)
make logs-lambdas ENV=prod TYPE=errors   # MINS=30 por defecto
```

El sign-up es público; los scripts de usuario son para altas admin/manuales. Usar siempre `ENV=prod`.

## Kiro

- MCP `aws-docs` (`.kiro/settings/mcp.json`, requiere `uvx`): úsalo para confirmar guía AWS vigente (p. ej. Converse vs `InvokeModel` antes de tocar `backend/src/lib/bedrock.ts`).
- Agente `serverless-reviewer` (`.kiro/agents/serverless-reviewer.md`): revisor read-only; invócalo tras un slice vertical.
