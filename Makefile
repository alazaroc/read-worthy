# ─────────────────────────────────────────────────────────────────────────────
# read-worthy — Makefile
# Thin wrappers over the npm scripts and the scripts/ helpers.
# Environments: test | prod.  Default is prod (test env retired for now).
# Overridable variables:  make deploy ENV=prod FORCE_DEPLOY=true
# ─────────────────────────────────────────────────────────────────────────────

PROJECT      := read-worthy
REGION       ?= eu-south-2
PROFILE      ?= webs
ENV          ?= prod
FORCE_DEPLOY ?= false

# create-user / create-admin (create-user.sh uses positional args: EMAIL PASSWORD ROLE)
EMAIL    ?=
PASSWORD ?=
ROLE     ?= USER

# logs-lambdas
MINS ?= 30
TYPE ?= all   # all | errors

# Base names of the Lambdas (functionName = $(PROJECT)-<base>-$(ENV))
LAMBDAS := profile imports documents analysis-worker users

.DEFAULT_GOAL := help
.PHONY: help install dev dev-env build build-shared \
        test lint lint-fix fix typecheck format quality-check validate \
        deploy deploy-backend deploy-frontend \
        mcp-login create-user create-admin set-password logs-lambdas aws-credentials clean \
        extension-package release

# release (empty BUMP → interactive; BUMP=patch|minor|major → non-interactive)
BUMP ?=

## help: show this help
help:
	@echo "$(PROJECT) — available commands:"
	@echo ""
	@grep -E '^## ' $(MAKEFILE_LIST) | sed -E 's/^## /  /'
	@echo ""
	@echo "Examples:"
	@echo "  make deploy ENV=prod FORCE_DEPLOY=true"
	@echo "  make create-admin EMAIL=x@y.com PASSWORD=Secret123!"
	@echo "  make logs-lambdas MINS=30 TYPE=errors"

# ── Development ──────────────────────────────────────────────────────────────

## install: install dependencies from the lockfile (clean, reproducible)
install:
	npm ci

## dev: run the frontend locally (Vite, reads frontend/.env — no AWS credentials)
dev:
	npm run dev -w frontend

## dev-env: fill frontend/.env with endpoints from SSM (needs credentials; run once after deploying)
dev-env:
	ENV=$(ENV) ./scripts/dev-frontend.sh

## mcp-login: sign the MCP server in via the browser (saves a token in ~/.config/read-worthy)
mcp-login:
	ENV=$(ENV) ./scripts/mcp-login.sh

## build: build shared + backend + frontend
build:
	npm run build

## build-shared: build only the shared package (required before the rest)
build-shared:
	npm run build:shared

# ── Quality ──────────────────────────────────────────────────────────────────

## test: run tests (backend + frontend)
test:
	npm test

## lint: run the linter across all workspaces
lint:
	npm run lint

## lint-fix: auto-fix lint problems
lint-fix:
	npm run lint:fix

## fix: lint:fix + css:fix + format (auto-fix everything fixable)
fix:
	npm run fix

## typecheck: type-check all workspaces
typecheck:
	npm run typecheck

## format: format the code with Prettier
format:
	npm run format

## quality-check: lint + css + typecheck + format check (no tests)
quality-check:
	npm run quality:check

## validate: build shared + lint + css + typecheck + format check + test
validate:
	npm run validate

# ── Deployment ───────────────────────────────────────────────────────────────
# deploy.sh detects changes by hash; skips unchanged components unless FORCE_DEPLOY=true.

## deploy: deploy everything (infra + frontend)
deploy:
	AWS_PROFILE=$(PROFILE) AWS_REGION=$(REGION) ENV=$(ENV) FORCE_DEPLOY=$(FORCE_DEPLOY) ./scripts/deploy.sh

## deploy-backend: deploy backend+infra only (CDK)
deploy-backend:
	AWS_PROFILE=$(PROFILE) AWS_REGION=$(REGION) ENV=$(ENV) FORCE_DEPLOY=$(FORCE_DEPLOY) ./scripts/deploy.sh backend

## deploy-frontend: deploy frontend only (build + S3 sync + invalidation)
deploy-frontend:
	AWS_PROFILE=$(PROFILE) AWS_REGION=$(REGION) ENV=$(ENV) FORCE_DEPLOY=$(FORCE_DEPLOY) ./scripts/deploy.sh frontend

# ── Users (Cognito) ──────────────────────────────────────────────────────────

## create-user: create a user (EMAIL, PASSWORD, [ROLE=USER])
create-user:
	@test -n "$(EMAIL)"    || (echo "Missing EMAIL=..."    && exit 1)
	@test -n "$(PASSWORD)" || (echo "Missing PASSWORD=..." && exit 1)
	ENV=$(ENV) ./scripts/create-user.sh "$(EMAIL)" "$(PASSWORD)" "$(ROLE)"

## create-admin: create a user with the ADMIN role (EMAIL, PASSWORD)
create-admin:
	@test -n "$(EMAIL)"    || (echo "Missing EMAIL=..."    && exit 1)
	@test -n "$(PASSWORD)" || (echo "Missing PASSWORD=..." && exit 1)
	ENV=$(ENV) ./scripts/create-user.sh "$(EMAIL)" "$(PASSWORD)" ADMIN

## set-password: set a PERMANENT password for an existing user (EMAIL, PASSWORD)
set-password:
	@test -n "$(EMAIL)"    || (echo "Missing EMAIL=..."    && exit 1)
	@test -n "$(PASSWORD)" || (echo "Missing PASSWORD=..." && exit 1)
	ENV=$(ENV) ./scripts/set-password.sh "$(EMAIL)" "$(PASSWORD)"

# ── Operations / AWS ─────────────────────────────────────────────────────────

## logs-lambdas: tail the Lambda logs (MINS=30, TYPE=all|errors)
logs-lambdas:
	@for fn in $(LAMBDAS); do \
	  group="/aws/lambda/$(PROJECT)-$$fn-$(ENV)"; \
	  echo "── $$group ──"; \
	  if [ "$(TYPE)" = "errors" ]; then \
	    aws logs tail "$$group" --since $(MINS)m --region $(REGION) \
	      --filter-pattern '?ERROR ?Error ?error ?Exception ?Timeout' 2>/dev/null || true; \
	  else \
	    aws logs tail "$$group" --since $(MINS)m --region $(REGION) 2>/dev/null || true; \
	  fi; \
	done

## aws-credentials: propagate AWS_ACCESS_KEY_ID/SECRET/TOKEN from env to a profile (Usage: make aws-credentials [profile])
aws-credentials:
	@echo "💡 Recommended: use AWS SSO instead of static keys:"
	@echo "     aws sso login --sso-session personal"
	@echo "   and run with the associated profile (webs | management | blog | audit | logarchive), e.g.:"
	@echo "     AWS_PROFILE=webs make deploy"
	@echo "   Use this target ONLY if you need to dump temporary credentials to a profile."
	@echo ""
	@if [ -z "$$AWS_ACCESS_KEY_ID" ] || [ -z "$$AWS_SECRET_ACCESS_KEY" ]; then \
		echo "❌ Export the variables first:"; \
		echo "  export AWS_ACCESS_KEY_ID=\"...\""; \
		echo "  export AWS_SECRET_ACCESS_KEY=\"...\""; \
		echo "  export AWS_SESSION_TOKEN=\"...\""; \
		exit 1; \
	fi
	@mkdir -p ~/.aws
	@PROF="$(word 2,$(MAKECMDGOALS))"; PROF=$${PROF:-default}; \
	aws configure set aws_access_key_id "$$AWS_ACCESS_KEY_ID" --profile "$$PROF"; \
	aws configure set aws_secret_access_key "$$AWS_SECRET_ACCESS_KEY" --profile "$$PROF"; \
	if [ -n "$$AWS_SESSION_TOKEN" ]; then \
		aws configure set aws_session_token "$$AWS_SESSION_TOKEN" --profile "$$PROF"; \
	fi; \
	echo "✅ Credentials saved to ~/.aws/credentials (profile $$PROF)"

# ── Browser extension (optional desktop component) ───────────────────────────

## extension-package: zip the browser extension for store upload (not deployed with the app)
extension-package:
	./browser-extension/package.sh

# ── Release ──────────────────────────────────────────────────────────────────
# Bumps the version in package.json (single source of truth), validates, commits, tags and pushes.

## release: validate + bump version + commit + tag + push (+ draft GitHub Release ONLY on minor/major if the repo is public; patch = tag only). No BUMP → interactive 1/2/3 (default minor); BUMP=patch|minor|major → non-interactive.
release:
	@git diff --quiet && git diff --cached --quiet || \
	  (echo "❌ Uncommitted changes. Commit or stash before release." && exit 1)
	@BUMP="$(BUMP)"; \
	if [ -z "$$BUMP" ]; then \
	  echo "Which version bump do you want?"; \
	  echo "  1) major  (x.0.0 — big / breaking change)"; \
	  echo "  2) minor  (0.x.0 — new feature)  [default]"; \
	  echo "  3) patch  (0.0.x — small fix)"; \
	  printf "Option [1/2/3] (Enter = 2): "; \
	  read OPT; \
	  case "$$OPT" in \
	    1) BUMP=major ;; \
	    3) BUMP=patch ;; \
	    *) BUMP=minor ;; \
	  esac; \
	fi; \
	echo "→ Bumping version: $$BUMP"; \
	npm run validate && \
	npm version $$BUMP -m "Release v%s" && \
	git push --follow-tags && \
	TAG=v$$(node -p "require('./package.json').version"); \
	if [ "$$BUMP" != patch ] && gh repo view --json visibility -q .visibility 2>/dev/null | grep -q PUBLIC; then \
	  PREV=$$(git describe --tags --abbrev=0 "$$TAG^" 2>/dev/null); \
	  if [ -n "$$PREV" ]; then RANGE="$$PREV..$$TAG"; else RANGE="$$TAG"; fi; \
	  NOTES=$$(git log --no-merges --pretty='- %s' "$$RANGE" | grep -vE '^- Release v' || true); \
	  if [ -z "$$NOTES" ]; then NOTES="- No notable changes."; fi; \
	  BODY=$$(printf '## What'"'"'s Changed\n\n%s\n' "$$NOTES"); \
	  if [ -n "$$PREV" ]; then \
	    REPO=$$(gh repo view --json nameWithOwner -q .nameWithOwner); \
	    BODY=$$(printf '%s\n\n**Full Changelog**: https://github.com/%s/compare/%s...%s\n' "$$BODY" "$$REPO" "$$PREV" "$$TAG"); \
	  fi; \
	  URL=$$(gh release create "$$TAG" --notes "$$BODY" --draft --title "$$TAG") && \
	  echo "" && \
	  echo "📝 Draft GitHub Release created from commits for public repo: $$TAG" && \
	  echo "   Review and publish it manually at:" && \
	  echo "   $$URL"; \
	else \
	  if [ "$$BUMP" = patch ]; then \
	    echo "✅ Patch $$TAG (tag + push only, no GitHub Release; rolls up into the next minor)"; \
	  else \
	    echo "✅ Private release (tag only): $$TAG"; \
	  fi; \
	fi

# ── Cleanup ──────────────────────────────────────────────────────────────────

## clean: remove build artifacts (dist, cdk.out, deploy hashes)
clean:
	rm -rf shared/dist backend/dist frontend/dist
	rm -rf infra/cdk/cdk.out
	rm -rf .deploy-hashes

# Catch-all: allows positional arguments for targets like aws-credentials
ifneq ($(filter aws-credentials,$(MAKECMDGOALS)),)
%:
	@:
endif
