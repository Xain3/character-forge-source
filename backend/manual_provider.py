"""Interactive, one-submission provider check. See docs/live-model-checks.md."""

import argparse
import asyncio
import io
import json
import os
import re
import sys
import tempfile
from pathlib import Path

import httpx
from PIL import Image


def lookup(url, headers):
    response = httpx.get(url, headers=headers, timeout=5, follow_redirects=False,
                         trust_env=url.scheme == 'https')
    if response.status_code != 200:
        raise SystemExit(f'Model lookup returned HTTP {response.status_code}. Check key and access.')
    info = response.json()
    if not isinstance(info, dict):
        raise SystemExit('Invalid model metadata.')
    return info


def check_google(target):
    from app.gemini import request_options

    options = request_options(target)
    info = lookup(httpx.URL(options['url'].removesuffix(':generateContent')), options['headers'])
    methods = info.get('supportedGenerationMethods')
    if (info.get('name') != f'models/{target.model_id}' or not isinstance(methods, list)
            or 'generateContent' not in methods):
        raise SystemExit('Model identity or generateContent support could not be verified.')


def check_chat_api(target):
    from app.model_resolution import OPENAI_API_BASE

    headers = {'Authorization': f'Bearer {target.credential}'}
    if target.provider_id == 'openai':
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:-]*', target.model_id):
            raise SystemExit('Invalid OpenAI model ID.')
        info = lookup(httpx.URL(f'{OPENAI_API_BASE}/models/{target.model_id}'), headers)
        if info.get('id') == target.model_id:
            return
    else:
        base = target.endpoint.path.removesuffix('/chat/completions')
        url = target.endpoint.copy_with(path=base + '/models')
        # A public catalog cannot distinguish a valid token from a rejected one.
        anonymous = httpx.get(url, timeout=5, follow_redirects=False, trust_env=url.scheme == 'https')
        if anonymous.status_code not in (401, 403):
            raise SystemExit('Custom /models must reject anonymous requests to verify access.')
        info = lookup(url, headers)
        if any(isinstance(m, dict) and m.get('id') == target.model_id for m in info.get('data', [])):
            return
    raise SystemExit('Could not verify access to this model.')


def check_comfy(target):
    from app.providers import inspect_workflow

    if target.endpoint.host not in ('127.0.0.1', 'localhost', '::1'):
        raise SystemExit('Use a local ComfyUI server for this unauthenticated check.')
    if inspect_workflow(str(target.endpoint), target.workflow, strict=True):
        raise SystemExit('ComfyUI workflow has missing nodes, invalid outputs or unavailable inputs.')


# New providers must explicitly supply a read-only preflight before they can submit.
CHECKS = {
    'google': check_google,
    'openai': check_chat_api,
    'custom_chat': check_chat_api,
    'comfyui': check_comfy,
}


def resolve(args, spec):
    from app import model_resolution as models
    from app.domain import WorkflowIn

    if args.kind == 'text':
        if args.size or args.ratio:
            raise SystemExit('Size and ratio apply only to images.')
        return models.resolve_prompt_target(provider_id=spec.id, model_id=args.model), None

    snapshot = {
        'provider': spec.id, 'references': [], 'card': {'parameters': {}},
        'prompt': 'Watercolor of an orange fox wearing a red scarf on white paper.',
    }
    if spec.uses_workflows:
        if args.size or args.ratio:
            raise SystemExit('Set image dimensions in the workflow.')
        data = json.loads(Path(args.model).read_bytes())
        if isinstance(data, dict):  # Bundled presets also carry license and file notes.
            data = {key: value for key, value in data.items() if key not in ('license', 'files')}
        workflow = WorkflowIn.model_validate(data).model_dump()
        if 'prompt' not in workflow['mappings'] or not all(
            node in workflow['graph'] for node in workflow['outputs']
        ):
            raise SystemExit('Check the workflow prompt mapping and output nodes.')
        snapshot['workflow'] = workflow
    else:
        snapshot['model'] = args.model
        params = snapshot['card']['parameters']
        if args.size:
            params['image_size' if spec.id == 'google' else 'size'] = args.size
        if args.ratio:
            if spec.id != 'google':
                raise SystemExit('Only Google accepts --ratio. Use --size for OpenAI.')
            params['aspect_ratio'] = args.ratio
    return models.resolve_snapshot_target(snapshot, require_credentials=True), snapshot


def run(args):
    from app import model_resolution as models

    spec = models.get_provider(args.provider)
    target, snapshot = resolve(args, spec)
    print(f'Checking {spec.name} at {target.endpoint.host} for {args.model!r}')
    CHECKS[spec.id](target)
    print('Preflight passed. Generation permissions and quota remain unverified.')
    if not args.generate:
        return
    print(f'One potentially billable {args.kind} submission to {spec.name}.')
    if snapshot:
        print('Image settings:', snapshot['card']['parameters'] or 'provider or workflow defaults')
    if input('Type the exact model ID or workflow path to proceed: ') != args.model:
        raise SystemExit('Cancelled before generation.')
    if args.kind == 'text':
        text = asyncio.run(spec.text_adapter(target, {
            'system_instruction': 'Respond in one short sentence.',
            'user_text': 'Describe a fox wearing a red scarf.',
            'max_completion_tokens': 512,
        }))
        print(repr(text.replace(target.credential, '[redacted]')))
    else:
        images = spec.image_adapter(target, snapshot, lambda *_: None, lambda: False)
        if not images:
            raise SystemExit('No images returned.')
        output = Path(tempfile.mkdtemp(prefix='provider-check-'))
        for index, data in enumerate(images):
            with Image.open(io.BytesIO(data)) as image:
                image.load()
                path = output / f'{index}.{image.format.lower()}'
                path.write_bytes(data)
                print(path, image.size)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('provider', choices=CHECKS)
    parser.add_argument('kind', choices=['text', 'image'])
    parser.add_argument('model', help='Model ID or path to a trusted ComfyUI workflow JSON file')
    parser.add_argument('--size')
    parser.add_argument('--ratio')
    parser.add_argument('--generate', action='store_true', help='Request one submission after confirmation')
    args = parser.parse_args(argv)
    if os.getenv('CI') or not sys.stdin.isatty() or not sys.stdout.isatty():
        parser.error('Run manually in an interactive terminal outside CI.')
    if not args.model.strip() or args.model != args.model.strip() or not args.model.isprintable():
        parser.error('Provide a nonempty model ID or workflow path.')
    with tempfile.TemporaryDirectory() as folder:
        os.environ['DATA_DIR'] = folder
        from app.model_resolution import ResolutionError
        from app.providers import ProviderError

        try:
            run(args)
        except ResolutionError as exc:
            parser.error(str(exc))
        except (httpx.HTTPError, ProviderError, ValueError, OSError, TypeError, KeyError, EOFError):
            parser.error('Provider check failed. Check access, input and service status before retrying.')


if __name__ == '__main__':
    main()
