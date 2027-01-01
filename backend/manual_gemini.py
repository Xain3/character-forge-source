"""Interactive, one-request Gemini check. See docs/live-model-checks.md."""

import argparse
import asyncio
import io
import os
import sys
import tempfile
from pathlib import Path

import httpx
from PIL import Image


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('kind', choices=['text', 'image'])
    parser.add_argument('model')
    parser.add_argument('--size')
    parser.add_argument('--ratio')
    parser.add_argument('--generate', action='store_true', help='Request one paid call after confirmation')
    args = parser.parse_args()
    if not os.getenv('GEMINI_API_KEY', '').strip():
        parser.error('Set GEMINI_API_KEY in this process environment.')
    if os.getenv('CI') or not sys.stdin.isatty() or not sys.stdout.isatty():
        parser.error('Run manually in an interactive terminal outside CI.')
    if args.kind == 'text' and (args.size or args.ratio):
        parser.error('Size and ratio apply only to images.')

    with tempfile.TemporaryDirectory() as folder:
        os.environ['DATA_DIR'] = folder
        from app import gemini, model_resolution as models

        try:
            if args.kind == 'text':
                target = models.resolve_prompt_target(provider_id='google', model_id=args.model)
            else:
                params = {'image_size': args.size, 'aspect_ratio': args.ratio}
                snapshot = {
                    'provider': 'google', 'model': args.model, 'references': [],
                    'card': {'parameters': {k: v for k, v in params.items() if v is not None}},
                    'prompt': 'Watercolor of an orange fox wearing a red scarf on white paper.',
                }
                target = models.resolve_snapshot_target(snapshot, require_credentials=True)
            options = gemini.request_options(target)
        except (models.ResolutionError, gemini.ProviderError) as exc:
            parser.error(str(exc))

        try:
            response = httpx.get(options['url'].removesuffix(':generateContent'),
                                 headers=options['headers'], timeout=5, follow_redirects=False)
            if response.status_code != 200:
                parser.error(f'Model lookup returned HTTP {response.status_code}. Check key and access.')
            info = response.json()
            methods = info.get('supportedGenerationMethods') if isinstance(info, dict) else None
            if (not isinstance(info, dict) or info.get('name') != f'models/{args.model}'
                    or not isinstance(methods, list) or 'generateContent' not in methods):
                parser.error('Model identity or generateContent support could not be verified.')
        except (httpx.HTTPError, ValueError, TypeError):
            parser.error('Model lookup failed. Check connectivity and authentication.')
        print('Model lookup passed. Generation permissions and quota remain unverified.')
        if not args.generate:
            return
        print(f'One billable {args.kind} request for {args.model}.')
        if args.kind == 'image':
            print('Image settings:', snapshot['card']['parameters'] or 'provider defaults')
        if input('Type the exact model ID to proceed: ') != args.model:
            parser.error('Cancelled before generation.')
        try:
            if args.kind == 'text':
                text = asyncio.run(gemini.write(target, {
                    'system_instruction': 'Respond in one short sentence.',
                    'user_text': 'Describe a fox wearing a red scarf.',
                    'max_completion_tokens': 512,
                }))
                print(repr(text))
            else:
                images = gemini.generate(target, snapshot, lambda *_: None, lambda: False)
                output = Path(tempfile.mkdtemp(prefix='gemini-check-'))
                for index, data in enumerate(images):
                    with Image.open(io.BytesIO(data)) as image:
                        image.load()
                        path = output / f'{index}.{image.format.lower()}'
                        path.write_bytes(data)
                        print(path, image.size)
        except gemini.ProviderError as exc:
            parser.error(str(exc))


if __name__ == '__main__':
    main()
