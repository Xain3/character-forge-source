.PHONY: run build start start-build stop

run:
	bash ./run.sh

build:
	./.venv/bin/python ./common/scripts/studio.py

start:
	./.venv/bin/python ./common/scripts/studio.py --with-worker --skip-build

start-build:
	./.venv/bin/python ./common/scripts/studio.py --with-worker

stop:
	python3 ./common/scripts/stop_studio.py