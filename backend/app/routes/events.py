"""Server-sent run updates for a project."""
import asyncio
import json

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

from ..services import runs


async def stream_events(session_factory, project_id: str, request: Request, compact: bool = False):
    await run_in_threadpool(runs.ensure_event_project, session_factory, project_id)
    read = runs.event_changes if compact else runs.event_snapshot

    async def stream():
        previous = None
        while not await request.is_disconnected():
            try:
                current = await run_in_threadpool(read, session_factory, project_id)
            except HTTPException:
                yield 'data: []\n\n'
                return
            if current != previous:
                if compact:
                    # A reconnect or structural change must also refresh assets and history.
                    payload = json.dumps({'progress': current[1]}) if previous and current[0] == previous[0] else '[]'
                else:
                    payload = await run_in_threadpool(json.dumps, current[0])
                yield f'data: {payload}\n\n'
                previous = current
            else:
                yield ': heartbeat\n\n'
            await asyncio.sleep(1)

    return StreamingResponse(stream(), media_type='text/event-stream', headers={
        'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no',
    })


def create_router(session_factory):
    router = APIRouter()

    @router.get('/api/events/{project_id}')
    async def events(project_id: str, request: Request, compact: bool = False):
        return await stream_events(session_factory(), project_id, request, compact)

    return router
