"""Allocate distinct shape sequences under the caller's SQLite write lock."""
from typing import get_args

from .db import Record, records
from .domain import MarkerColor, MarkerShape

SHAPES = get_args(MarkerShape)
COLORS = get_args(MarkerColor)


def available_markers(used, shape=None, color=None):
    # Enumerate single shapes first, then pairs, then triples. Colour is never
    # needed to distinguish two markers, even after a custom colour change.
    index = SHAPES.index(shape) if shape else 0
    while True:
        value = index
        symbols = []
        while value >= 0:
            symbols.append(SHAPES[value % len(SHAPES)])
            value = value // len(SHAPES) - 1
        if tuple(symbols) not in used:
            yield {'shapes': symbols, 'color': color or COLORS[index % len(COLORS)]}
        index += len(SHAPES) if shape else 1


def new_marker(session, shape=None, color=None):
    markers = session.query(Record.body['marker']).filter(Record.kind == 'project')
    used = {tuple(marker['shapes']) for marker, in markers if marker}
    return next(available_markers(used, shape, color))


def assign_missing(session_factory):
    with session_factory.begin() as session:
        session.connection().exec_driver_sql('BEGIN IMMEDIATE')
        projects = records(session, 'project')
        used = {tuple(p.body['marker']['shapes']) for p in projects if p.body.get('marker')}
        available = available_markers(used)
        for project in projects:
            if not project.body.get('marker'):
                project.body = {**project.body, 'marker': next(available)}
