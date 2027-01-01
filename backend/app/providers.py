"""Provider adapters. Secrets are read only by the backend process."""
import asyncio
import base64
import os
import time
import json
from uuid import uuid4
from websockets.sync.client import connect
from contextlib import ExitStack
import httpx
from PIL import Image
from .db import DATA
from .domain import map_workflow
from .model_resolution import (
    ProviderUnavailableError,
    ResolvedTarget,
    get_provider,
    resolve_snapshot_target,
)

class Cancelled(Exception): pass
class ProviderError(Exception): pass


def validate(snapshot):
    return resolve_snapshot_target(snapshot, require_credentials=False)


def generate(snapshot, progress, cancelled):
    try:
        resolved = resolve_snapshot_target(snapshot, require_credentials=True)
    except ProviderUnavailableError as exc:
        raise ProviderError(str(exc)) from None
    if cancelled():
        raise Cancelled()
    spec = get_provider(resolved.provider_id)
    return spec.image_adapter(resolved, snapshot, progress, cancelled)


async def chat_completions(target: ResolvedTarget, request: dict) -> str:
    """Send a Chat Completions text request using a server-resolved target."""
    if not target.endpoint or not target.credential or not target.model_id:
        raise ProviderError('Prompt assistance is not configured.')
    user_content = request['user_text']
    if request.get('image_b64') is not None:
        user_content = [
            {'type': 'text', 'text': user_content},
            {'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,' + request['image_b64']}},
        ]
    payload = {
        'model': target.model_id,
        'messages': [
            {'role': 'system', 'content': request['system_instruction']},
            {'role': 'user', 'content': user_content},
        ],
        'max_completion_tokens': request.get('max_completion_tokens', 8192),
    }
    effort = target.options.get('reasoning_effort', '')
    if effort:
        payload['reasoning_effort'] = effort
    headers = {'Authorization': 'Bearer ' + target.credential}
    try:
        # Never route unencrypted loopback requests through an environment proxy.
        async with asyncio.timeout(30), httpx.AsyncClient(
            timeout=30, trust_env=target.endpoint.scheme == 'https'
        ) as client:
            async with client.stream(
                'POST', target.endpoint, headers=headers, json=payload
            ) as response:
                response.raise_for_status()
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > 1_000_000:
                        raise ProviderError('The prompt provider response was too large.')
                    data.extend(chunk)
    except (TimeoutError, httpx.TimeoutException):
        raise ProviderError('The prompt provider timed out.') from None
    except (httpx.HTTPError, httpx.InvalidURL, ValueError):
        raise ProviderError('The prompt provider request failed.') from None

    try:
        choice = json.loads(data)['choices'][0]
        message = choice['message']
        if choice['finish_reason'] != 'stop' or message.get('refusal'):
            raise ProviderError('The prompt provider did not return a complete suggestion.')
        suggestion = message['content'].strip()
        if not suggestion:
            raise ValueError
        return suggestion
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, RecursionError):
        raise ProviderError('The prompt provider returned an invalid suggestion.') from None


def reference_mime_type(stream):
    """Gallery links can point to WebP tokens. Leave the stream ready for upload."""
    try:
        with Image.open(stream, formats=['PNG', 'JPEG', 'WEBP']) as image:
            mime_type = Image.MIME[image.format]
        stream.seek(0)
        return mime_type
    except (OSError, ValueError, Image.DecompressionBombError):
        raise ProviderError('A reference image is invalid. Replace it and retry.') from None


def openai(snapshot, progress, cancelled, *, target: ResolvedTarget | None = None):
    key = target.credential if target and target.credential else os.getenv('OPENAI_API_KEY')
    if not key: raise ProviderError('OpenAI is not configured. Add OPENAI_API_KEY to the backend environment.')
    model_id = (target or resolve_snapshot_target(snapshot)).model_id
    payload = {**snapshot['card']['parameters'], 'model': model_id, 'prompt': snapshot['prompt']}
    refs = snapshot['references']
    if refs:
        payload['prompt'] += '\n\nReference image order: ' + ', '.join(f"{i+1}: {r['role']}" for i, r in enumerate(refs))
        if any(ref['role'] == 'composition' for ref in refs):
            payload['prompt'] += '\nUse the composition reference to guide framing, layout, and spatial arrangement.'
    progress('Generating image; this provider does not report percentage progress.', None)
    with httpx.Client(timeout=600) as client, ExitStack() as stack:
        if refs:
            files = []
            for ref in refs:
                stream = stack.enter_context((DATA / 'assets' / ref['path']).open('rb'))
                mime_type = reference_mime_type(stream)
                filename = ref['role'] + '.' + mime_type.removeprefix('image/')
                files.append(('image[]', (filename, stream, mime_type)))
            response = client.post('https://api.openai.com/v1/images/edits', headers={'Authorization': f'Bearer {key}'}, data=payload, files=files)
        else:
            response = client.post('https://api.openai.com/v1/images/generations', headers={'Authorization': f'Bearer {key}'}, json=payload)
        if cancelled(): raise Cancelled()
        if response.is_error:
            raise ProviderError(f'OpenAI request failed (HTTP {response.status_code}). Check model access, billing, and your request settings.')
        result = response.json().get('data', [])
        if not result or any('b64_json' not in r for r in result): raise ProviderError('OpenAI returned no supported image data.')
        return [base64.b64decode(r['b64_json']) for r in result]

def inspect_workflow(url, wf, *, strict=False, parameters=None):
    with httpx.Client(timeout=15) as c:
        response = c.get(url.rstrip('/') + '/object_info'); response.raise_for_status()
        info = response.json()
    # Mapped images are uploaded per run, so their saved placeholders need not exist on the server.
    replaced = {tuple(target) for key, target in wf.get('mappings', {}).items()
                if key != 'prompt' and not key.startswith('param:')}
    values = {tuple(wf['mappings']['param:' + name]): value
              for name, value in (parameters or {}).items() if 'param:' + name in wf.get('mappings', {})}
    issues = []
    for node_id, node in wf['graph'].items():
        cls = node.get('class_type')
        if cls not in info: issues.append(f'Node {node_id}: missing custom node {cls}') ; continue
        output_node = info[cls].get('output_node')
        if node_id in wf['outputs'] and (output_node is not True if strict else output_node is False):
            issues.append(f'Node {node_id}: not a verified output node')
        declared = info[cls].get('input', {})
        required = declared.get('required', {})
        inputs = node.get('inputs', {})
        for field, spec in {**declared.get('optional', {}), **required}.items():
            val = values.get((node_id, field), inputs.get(field))
            kind = spec[0] if isinstance(spec, list) and spec else None
            if val is None:
                # ComfyUI's dynamic input types are expanded under other field names.
                if field in required and not str(kind).startswith('COMFY_'):
                    issues.append(f'Node {node_id}: missing required input {field}')
                continue
            if (node_id, field) in replaced or isinstance(val, list):
                continue
            options = spec[1] if isinstance(spec, list) and len(spec) > 1 and isinstance(spec[1], dict) else {}
            choices = kind if isinstance(kind, list) else options.get('options') if kind == 'COMBO' else None
            if choices is not None and val not in choices:
                issues.append(f'Node {node_id} ({cls}): unavailable {field} ({val})')
            elif kind in ('INT', 'FLOAT') and type(val) in (int, float) and not (
                    options.get('min', val) <= val <= options.get('max', val)):
                issues.append(f'Node {node_id} ({cls}): {field} is outside the server limits ({val})')
    return issues

def comfy_rejection(node_errors):
    details = []
    for node_id, node in (node_errors or {}).items():
        for error in node.get('errors', []) if isinstance(node, dict) else []:
            text = ' '.join(str(error.get(key) or '') for key in ('message', 'details')).strip()
            details.append(f"Node {node_id} ({node.get('class_type', 'unknown')}): {text}")
    message = 'ComfyUI rejected workflow node inputs.'
    return ProviderError((message + ' ' + '; '.join(details))[:1000].strip())

def comfy_failure(status):
    for message in status.get('messages') or []:
        if not (isinstance(message, list) and len(message) == 2 and message[0] == 'execution_error'
                and isinstance(message[1], dict)):
            continue
        error = message[1]
        where = f"node {error.get('node_id')} ({error.get('node_type', 'unknown')})"
        reason = str(error.get('exception_message') or '').strip()
        detail = f"{error.get('exception_type')} {reason}".lower()
        if any(marker in detail for marker in ('outofmemory', 'out of memory', 'allocation on device', 'memoryerror')):
            return ProviderError(
                f'ComfyUI ran out of memory at {where}. Free GPU or system memory, or use smaller '
                'dimensions or lower-precision weights, then retry.')
        return ProviderError(f'ComfyUI failed at {where}: {reason}'[:1000])
    return ProviderError('ComfyUI workflow execution failed; check server logs and node inputs.')

def comfy(snapshot, progress, cancelled, *, target: ResolvedTarget | None = None):
    url = (str(target.endpoint) if target and target.endpoint else snapshot['comfyui_url']).rstrip('/')
    wf = target.workflow if target and target.workflow else snapshot['workflow']
    parameters = {**snapshot.get('generated_parameters', {}), **snapshot['card']['parameters']}
    try:
        issues = inspect_workflow(url, wf, parameters=parameters)
    except (httpx.HTTPError, ValueError):
        raise ProviderError('Could not reach ComfyUI. Check the server URL and availability.') from None
    if issues: raise ProviderError('; '.join(issues))
    with httpx.Client(timeout=60) as c, ExitStack() as sockets:
        client_id = uuid4().hex
        ws = None
        try:
            ws = sockets.enter_context(connect(url.replace('http://', 'ws://').replace('https://', 'wss://') + '/ws?clientId=' + client_id, open_timeout=5, max_size=20*1024*1024))
        except Exception:
            pass  # History polling still works on servers without WebSocket access.
        images = {}
        for ref in snapshot['references']:
            with open(DATA / 'assets' / ref['path'], 'rb') as f:
                r = c.post(url + '/upload/image', files={'image': (ref['path'], f, reference_mime_type(f))}, data={'overwrite': 'false'})
            r.raise_for_status(); uploaded = r.json()
            images[ref['role']] = '/'.join(x for x in [uploaded.get('subfolder'), uploaded['name']] if x)
        graph = map_workflow(wf, snapshot['prompt'], images, parameters)
        r = c.post(url + '/prompt', json={'prompt': graph, 'client_id': client_id})
        if r.status_code == 400:
            try: node_errors = r.json().get('node_errors')
            except (ValueError, AttributeError): node_errors = None
            raise comfy_rejection(node_errors)
        r.raise_for_status()
        result = r.json()
        if result.get('node_errors'): raise comfy_rejection(result['node_errors'])
        job = result['prompt_id']
        progress('Submitted to ComfyUI. Waiting for workflow output.', None)
        deadline = time.monotonic() + 1800
        active = False
        while time.monotonic() < deadline:
            if cancelled():
                # Delete queued work by ID. Do not interrupt a shared server's active job.
                c.post(url + '/queue', json={'delete': [job]})
                raise Cancelled()
            if ws:
                try:
                    event = ws.recv(timeout=0.7)
                    if isinstance(event, bytes):
                        if active and len(event)>8: progress('ComfyUI preview updated', None, event[8:])
                    else:
                        event = json.loads(event); data = event.get('data', {})
                        if data.get('prompt_id') == job: active = True
                        if active and (not data.get('prompt_id') or data.get('prompt_id') == job):
                            if event.get('type') == 'progress':
                                maximum = data.get('max', 0)
                                percent = round(100*data.get('value', 0)/maximum) if maximum else None
                                progress('Sampling current node', percent)
                            elif event.get('type') == 'executing' and data.get('node'):
                                progress('Executing node ' + str(data['node']), None)
                except TimeoutError: pass
                except Exception: ws = None
            response = c.get(url + '/history/' + job); response.raise_for_status()
            history = response.json().get(job)
            if history:
                if history.get('status', {}).get('status_str') == 'error': raise comfy_failure(history['status'])
                output = []
                for node in wf['outputs']:
                    for im in history.get('outputs', {}).get(node, {}).get('images', []):
                        r = c.get(url + '/view', params=im); r.raise_for_status(); output.append(r.content)
                if not output: raise ProviderError('Workflow completed without images at the mapped output nodes.')
                return output
            time.sleep(1)
        raise ProviderError('ComfyUI timed out after 30 minutes. Remote work may still be running.')
