"""Distribute collected pytest cases across independent CI jobs."""

import pytest


def pytest_addoption(parser):
    parser.addoption("--ci-shard", help="Run one CI shard as INDEX/TOTAL (one-based).")


def pytest_collection_modifyitems(config, items):
    shard = config.getoption("--ci-shard")
    if not shard:
        return

    try:
        index, total = (int(value) for value in shard.split("/"))
        if not 1 <= index <= total:
            raise ValueError
    except ValueError as exc:
        raise pytest.UsageError("--ci-shard must be INDEX/TOTAL with 1 <= INDEX <= TOTAL") from exc

    selected = []
    deselected = []
    for position, item in enumerate(items):
        (selected if position % total == index - 1 else deselected).append(item)
    config.hook.pytest_deselected(items=deselected)
    items[:] = selected
