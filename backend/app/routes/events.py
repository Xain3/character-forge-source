"""Server-sent run updates for a project."""
import asyncio
import json

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from ..db import records, serialize
from ..service import get


async def stream_events(session_factory, project_id: str, request: Request):
    with session_factory() as session:
        get(session, project_id, 'project')

    async def stream():
        previous = ''
        while not await request.is_disconnected():
            with session_factory() as session:
                try:
                    get(session, project_id, 'project')
                except HTTPException:
                    yield 'data: []\n\n'
                    return
                payload = json.dumps([serialize(row) for row in records(session, 'run', project_id)])
                revision = (payload, json.dumps([serialize(row) for row in records(session, 'history_visibility', project_id)]))
            if revision != previous:
                yield f'data: {payload}\n\n'
                previous = revision
            else:
                yield ': heartbeat\n\n'
            await asyncio.sleep(1)

    return StreamingResponse(stream(), media_type='text/event-stream', headers={
        'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no',
    })


def create_router(session_factory):
    router = APIRouter()

    @router.get('/api/events/{project_id}')
    async def events(project_id: str, request: Request):
        return await stream_events(session_factory(), project_id, request)

    return router
