"""Advanced provider setup endpoints, limited to trusted loopback access."""
import os
import secrets
from ipaddress import ip_address

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

from ..domain import CustomProviderIn
from ..services import custom_providers

LOOPBACK_ONLY_ENV = 'CHARFORGE_LOOPBACK_ONLY'
TRUSTED_HOSTS = ('localhost', '127.0.0.1', '::1')


def management_block_reason(request: Request) -> str | None:
    try:
        host = httpx.URL('http://' + request.headers.get('host', '')).host
    except (httpx.InvalidURL, ValueError):
        host = ''
    if host not in TRUSTED_HOSTS:
        return 'Open Character Forge through localhost or 127.0.0.1 to manage providers.'
    if os.getenv(LOOPBACK_ONLY_ENV, '').lower() in ('true', '1'):
        return None
    try:
        address = ip_address(request.client.host if request.client else '')
        loopback = (getattr(address, 'ipv4_mapped', None) or address).is_loopback
    except ValueError:
        loopback = False
    if not loopback:
        return (
            'Provider setup is only available over a loopback connection. If the app is published only '
            f'on loopback, such as the default Docker Compose port, set {LOOPBACK_ONLY_ENV}=true.'
        )
    return None


def require_management(request: Request):
    reason = management_block_reason(request)
    if reason:
        raise HTTPException(403, reason)


def create_router(session_factory):
    router = APIRouter(prefix='/api/custom-providers')
    csrf_token = secrets.token_urlsafe(32)

    def require_mutation(request: Request):
        require_management(request)
        expected = f'{request.url.scheme}://{request.headers["host"]}'
        if request.headers.get('origin') != expected:
            raise HTTPException(403, 'Provider changes require a same-origin request.')
        if not secrets.compare_digest(request.headers.get('x-csrf-token', '').encode(), csrf_token.encode()):
            raise HTTPException(403, 'Reload the provider setup page and try again.')
        if request.method in ('POST', 'PUT') and not request.url.path.endswith('/check'):
            if request.headers.get('content-type', '').split(';')[0].strip().lower() != 'application/json':
                raise HTTPException(415, 'Send provider settings as JSON.')

    mutation = [Depends(require_mutation)]

    @router.get('')
    def list_providers(request: Request):
        reason = management_block_reason(request)
        if reason:
            return {'management': {'enabled': False, 'reason': reason}, 'providers': []}
        return {
            'management': {'enabled': True, 'reason': None},
            'csrf_token': csrf_token,
            'providers': custom_providers.list_providers(session_factory()),
        }

    @router.post('', dependencies=mutation)
    def create_provider(body: CustomProviderIn):
        return custom_providers.create_provider(session_factory(), body)

    @router.put('/{provider_id}', dependencies=mutation)
    def update_provider(provider_id: str, body: CustomProviderIn):
        return custom_providers.update_provider(session_factory(), provider_id, body)

    @router.delete('/{provider_id}', dependencies=mutation)
    def delete_provider(provider_id: str):
        return custom_providers.delete_provider(session_factory(), provider_id)

    @router.post('/{provider_id}/check', dependencies=mutation)
    def check_provider(provider_id: str):
        return custom_providers.check_provider(session_factory(), provider_id)

    return router
