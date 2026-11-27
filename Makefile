PY := ./.venv/bin/python
STUDIO := $(PY) ./common/scripts/studio.py
RUN_TEST := $(PY) ./common/scripts/run_test.py

.DEFAULT_GOAL := help
.PHONY: help run build start start-build stop clean-start \
	test \
	install-deps install-deps-node install-all-deps worktree-setup

help: ## Show this help
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-18s %s\n", $$1, $$2}'

# Run
run: ## Start the worker only
	bash ./run.sh

build: ## Build frontend, migrate, start the API only
	$(STUDIO)

start: ## Migrate and start API + worker (existing frontend build)
	$(STUDIO) --with-worker --skip-build

start-build: ## Build frontend, migrate, start API + worker
	$(STUDIO) --with-worker

stop: ## Stop this checkout's processes
	python3 ./common/scripts/stop_studio.py

clean-start: ## Stop all processes and start fresh
	$(MAKE) stop
	$(MAKE) start-build

# Test
test: ## Run tests: all by default; ARGS="--backend", "--frontend" or file paths
	$(RUN_TEST) $(ARGS)

# Dependencies
worktree-setup: ## Install isolated worktree dependencies from lockfiles
	sh ./common/scripts/setup_worktree.sh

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
