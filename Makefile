.PHONY: run build

run:
	bash ./run.sh

build:
	./.venv/bin/python ./common/scripts/build-and-update.py