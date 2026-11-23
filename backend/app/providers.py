"""Provider adapters. Secrets are read only by the backend process."""
import base64
import os
import time
import json
from uuid import uuid4
from websockets.sync.client import connect
from contextlib import ExitStack
import httpx
from .db import DATA
from .domain import map_workflow
from .model_catalog import default_openai_model, model_metadata, validate_parameters

class Cancelled(Exception): pass
class ProviderError(Exception): pass

def validate(snapshot):
    p = snapshot['card']['parameters']
    if snapshot['card']['provider'] == 'openai':
        model_id = snapshot.get('model') or default_openai_model()
        metadata = snapshot.get('model_metadata') or model_metadata('openai', model_id)
        capabilities = metadata.get('capabilities', {})
        references = snapshot['references']
        if references and not capabilities.get('image_editing', True):
            raise ValueError(f'Model {model_id!r} does not support image editing.')
        max_references = capabilities.get('max_reference_images')
        if max_references is not None and len(references) > max_references:
            raise ValueError(f'Model {model_id!r} supports at most {max_references} reference images.')
        if not references and not capabilities.get('text_to_image', True):
            raise ValueError(f'Model {model_id!r} does not support text-to-image generation.')
        validate_parameters('openai', model_id, p, metadata.get('parameters', {}))
    else:
        wf = snapshot.get('workflow')
        if not wf: raise ValueError('Choose an imported ComfyUI workflow.')
        allowed = {k[6:] for k in wf['mappings'] if k.startswith('param:')}
        if set(p) - allowed: raise ValueError('Parameters must be mapped in this workflow: ' + ', '.join(set(p) - allowed))
        for ref in snapshot['references']:
            if ref['role'] not in wf['mappings']: raise ValueError(f"Workflow has no mapping for {ref['role']}.")
        map_workflow(wf, snapshot['prompt'], {r['role']: r['path'] for r in snapshot['references']}, p)

def generate(snapshot, progress, cancelled):
    validate(snapshot)
    if cancelled(): raise Cancelled()
    if snapshot['card']['provider'] == 'openai': return openai(snapshot, progress, cancelled)
    return comfy(snapshot, progress, cancelled)

def openai(snapshot, progress, cancelled):
    key = os.getenv('OPENAI_API_KEY')
    if not key: raise ProviderError('OpenAI is not configured. Add OPENAI_API_KEY to the backend environment.')
    payload = {'model': snapshot.get('model') or default_openai_model(), 'prompt': snapshot['prompt'], **snapshot['card']['parameters']}
    refs = snapshot['references']
    if refs:
        payload['prompt'] += '\n\nReference image order: ' + ', '.join(f"{i+1}: {r['role']}" for i, r in enumerate(refs))
    progress('Generating image; this provider does not report percentage progress.', None)
    with httpx.Client(timeout=600) as client, ExitStack() as stack:
        if refs:
            files = [('image[]', (r['role'] + '.png', stack.enter_context(open(DATA / 'assets' / r['path'], 'rb')), 'image/png')) for r in refs]
            response = client.post('https://api.openai.com/v1/images/edits', headers={'Authorization': f'Bearer {key}'}, data=payload, files=files)
        else:
            response = client.post('https://api.openai.com/v1/images/generations', headers={'Authorization': f'Bearer {key}'}, json=payload)
        if cancelled(): raise Cancelled()
        if response.is_error:
            raise ProviderError(f'OpenAI request failed (HTTP {response.status_code}). Check model access, billing, and your request settings.')
        result = response.json().get('data', [])
        if not result or any('b64_json' not in r for r in result): raise ProviderError('OpenAI returned no supported image data.')
        return [base64.b64decode(r['b64_json']) for r in result]

def inspect_workflow(url, wf):
    with httpx.Client(timeout=15) as c:
        response = c.get(url.rstrip('/') + '/object_info'); response.raise_for_status()
        info = response.json()
    issues = []
    for node_id, node in wf['graph'].items():
        cls = node.get('class_type')
        if cls not in info: issues.append(f'Node {node_id}: missing custom node {cls}') ; continue
        required = info[cls].get('input', {}).get('required', {})
        for field, spec in required.items():
            val = node.get('inputs', {}).get(field)
            if isinstance(spec, list) and spec and isinstance(spec[0], list) and val is not None and not isinstance(val, list) and val not in spec[0]:
                issues.append(f'Node {node_id}: unavailable {field} ({val})')
    return issues

def comfy(snapshot, progress, cancelled):
    url = snapshot['comfyui_url'].rstrip('/')
    wf = snapshot['workflow']
    issues = inspect_workflow(url, wf)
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
                r = c.post(url + '/upload/image', files={'image': (ref['path'], f, 'image/png')}, data={'overwrite': 'false'})
            r.raise_for_status(); uploaded = r.json()
            images[ref['role']] = '/'.join(x for x in [uploaded.get('subfolder'), uploaded['name']] if x)
        graph = map_workflow(wf, snapshot['prompt'], images, snapshot['card']['parameters'])
        r = c.post(url + '/prompt', json={'prompt': graph, 'client_id': client_id}); r.raise_for_status()
        result = r.json()
        if result.get('node_errors'): raise ProviderError('ComfyUI rejected workflow node inputs.')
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
                if history.get('status', {}).get('status_str') == 'error': raise ProviderError('ComfyUI workflow execution failed; check server logs and node inputs.')
                output = []
                for node in wf['outputs']:
                    for im in history.get('outputs', {}).get(node, {}).get('images', []):
                        r = c.get(url + '/view', params=im); r.raise_for_status(); output.append(r.content)
                if not output: raise ProviderError('Workflow completed without images at the mapped output nodes.')
                return output
            time.sleep(1)
        raise ProviderError('ComfyUI timed out after 30 minutes. Remote work may still be running.')
