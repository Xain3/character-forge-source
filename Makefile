PY := ./.venv/bin/python
STUDIO := $(PY) ./common/scripts/studio.py
RUN_TEST := $(PY) ./common/scripts/run_test.py
DEVELOPER_MODE ?= $(CHARFORGE_DEVELOPER_MODE)
# GNU Make has no lowercase function. Only letters used by accepted values
# need conversion; recursive expansion delays validation until a launch recipe.
mode_lower = $(subst A,a,$(subst E,e,$(subst F,f,$(subst L,l,$(subst N,n,$(subst O,o,$(subst R,r,$(subst S,s,$(subst T,t,$(subst U,u,$(subst Y,y,$(strip $(DEVELOPER_MODE)))))))))))))
DEVELOPER_MODE_FLAG = $(if $(strip $(DEVELOPER_MODE)),$(if $(filter 1,$(words $(mode_lower))),$(if $(filter 1 true yes on,$(mode_lower)),--developer-mode,$(if $(filter 0 false no off,$(mode_lower)),--no-developer-mode,$(error DEVELOPER_MODE must be true or false))),$(error DEVELOPER_MODE must be true or false)))

.DEFAULT_GOAL := help
.PHONY: help run build start start-build stop clean-start \
	test test-startup \
	install-deps install-deps-node install-all-deps worktree-setup \
	check-python-deps check-build-deps

help: ## Show this help
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-18s %s\n", $$1, $$2}'

# Run
run: check-python-deps ## Start the worker only
	bash ./run.sh

build: check-build-deps ## Build frontend, migrate, start the API only
	$(STUDIO) $(DEVELOPER_MODE_FLAG)


start: check-python-deps ## Migrate and start API + worker (existing frontend build)
	$(STUDIO) $(DEVELOPER_MODE_FLAG) --with-worker --skip-build

start-build: check-build-deps ## Build frontend, migrate, start API + worker
	$(STUDIO) $(DEVELOPER_MODE_FLAG) --with-worker

stop: ## Stop this checkout's processes
	python3 ./common/scripts/stop_studio.py

clean-start: ## Stop all processes and start fresh
	$(MAKE) stop
	$(MAKE) start-build

dev: ## Start the development environment (API + worker with frontend build)
	$(MAKE) start-build DEVELOPER_MODE=true

dev-no-build: ## Start the development environment without building the frontend
	$(MAKE) start DEVELOPER_MODE=true

# Test
test: ## Run tests: all by default; ARGS="--backend", "--frontend" or file paths
	$(RUN_TEST) $(ARGS)

test-startup: check-python-deps ## Smoke-test API and worker startup
	bash ./common/scripts/test_startup.sh

# Dependencies
worktree-setup: ## Install isolated worktree dependencies from lockfiles
	sh ./common/scripts/setup_worktree.sh

check-python-deps:
	@if [ ! -x "$(PY)" ]; then \
		printf '%s\n' 'Missing this worktree’s Python environment (.venv).' >&2; \
		printf '%s\n' 'Run "make worktree-setup" to install isolated dependencies for this worktree.' >&2; \
		exit 1; \
	fi

check-build-deps: check-python-deps
	@if [ ! -d frontend/node_modules ]; then \
		printf '%s\n' 'Missing this worktree’s frontend dependencies (frontend/node_modules).' >&2; \
		printf '%s\n' 'Run "make worktree-setup" to install isolated dependencies for this worktree.' >&2; \
		exit 1; \
	fi

install-deps: ## Sync Python deps from uv.lock and report issues
	uv sync --locked
	uv pip check
	-uv pip list --outdated

install-deps-node: ## Install frontend deps and report issues
	cd frontend && npm install
	-cd frontend && npm outdated
	-cd frontend && npm audit
	cd frontend && npm list --depth=0

install-all-deps: install-deps install-deps-node ## Install all dependencies
