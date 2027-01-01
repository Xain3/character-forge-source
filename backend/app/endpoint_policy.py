"""Network trust policy and redirect-free HTTP for user-configured API endpoints.

A user-supplied base URL is a server-side request forgery boundary. Every request
resolves the host once, checks every returned address, and connects to a checked
address, so a later DNS change cannot redirect the request elsewhere.
"""
import ipaddress
import os
import re
import socket
import time
from urllib.parse import unquote, urlsplit

import httpx

LOCAL_HOSTS_ENV = 'CUSTOM_PROVIDER_LOCAL_HOSTS'
REMOTE_HOSTS_ENV = 'CUSTOM_PROVIDER_REMOTE_HOSTS'
NETWORKS = ('local', 'remote')

# Cloud metadata and platform services. Never reachable, even when explicitly listed.
BLOCKED_ADDRESSES = frozenset(map(ipaddress.ip_address, (
    '169.254.169.254', '169.254.170.2', '100.100.100.200', '168.63.129.16', '192.0.0.192',
    'fd00:ec2::254',
)))
BLOCKED_NAMES = ('metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data')
# IPv6 ranges that tunnel or translate to IPv4 destinations.
TRANSLATION_NETWORKS = tuple(map(ipaddress.ip_network, ('64:ff9b::/96', '64:ff9b:1::/48', '2002::/16', '2001::/32')))
HOSTNAME = re.compile(r'[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?)*')


class EndpointError(ValueError):
    """The endpoint is not allowed, or a request to it failed. Messages contain no secrets."""


def _entries(name):
    return [item.strip().lower().rstrip('.') for item in os.getenv(name, '').split(',') if item.strip()]


def _address(value):
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return None
    return getattr(address, 'ipv4_mapped', None) or address


def _approved_local():
    hosts, networks = set(), []
    for entry in _entries(LOCAL_HOSTS_ENV):
        try:
            networks.append(ipaddress.ip_network(entry, strict=False))
        except ValueError:
            hosts.add(entry)
    return hosts, networks


def _forbidden(address):
    return (
        address in BLOCKED_ADDRESSES
        or address.is_link_local
        or address.is_multicast
        or address.is_unspecified
        or any(address.version == 6 and address in network for network in TRANSLATION_NETWORKS)
    )


def address_allowed(host, address, network):
    """Check one resolved address of `host` against the local or remote policy."""
    address = getattr(address, 'ipv4_mapped', None) or address
    if _forbidden(address):
        return False
    if network == 'remote':
        return address.is_global and not address.is_reserved
    if address.is_loopback:
        return True
    hosts, networks = _approved_local()
    if any(address.version == item.version and address in item for item in networks):
        return True
    # An approved name such as host.docker.internal may resolve to a private address only.
    return host in hosts and address.is_private


def normalize_base_url(raw, network):
    """Validate the URL shape and host policy without resolving names."""
    if network not in NETWORKS:
        raise EndpointError('Choose a local or remote connection.')
    if not isinstance(raw, str) or len(raw) > 2000 or any(c <= ' ' or c in '\\\x7f' for c in raw.strip()):
        raise EndpointError('Enter a valid base URL, such as http://localhost:11434/v1.')
    try:
        url = httpx.URL(raw.strip())
        host = url.raw_host.decode('ascii').lower().rstrip('.')
        url.port  # Reject malformed ports.
    except (httpx.InvalidURL, ValueError, UnicodeError):
        raise EndpointError('Enter a valid base URL, such as http://localhost:11434/v1.') from None
    if url.scheme not in ('http', 'https') or not host or url.userinfo or url.query or url.fragment or '%' in host:
        raise EndpointError('The base URL must use http or https, without credentials, query or fragment.')
    if url.port == 0:
        raise EndpointError('Enter a valid port number.')
    literal = _address(host)
    if literal is None and not HOSTNAME.fullmatch(host):
        raise EndpointError('Enter a valid host name or IP address.')
    if host in BLOCKED_NAMES or literal is not None and _forbidden(literal):
        raise EndpointError('Link-local, multicast and cloud metadata destinations are never allowed.')
    if network == 'local':
        hosts, _ = _approved_local()
        local_name = host == 'localhost' or host in hosts
        if not local_name and (literal is None or not address_allowed(host, literal, 'local')):
            raise EndpointError(
                'Local connections accept localhost, loopback addresses, or targets listed in '
                f'{LOCAL_HOSTS_ENV}.'
            )
    else:
        if url.scheme != 'https':
            raise EndpointError('Remote API hosts must use https.')
        allowed = _entries(REMOTE_HOSTS_ENV)
        if allowed and host not in allowed:
            raise EndpointError(f'This host is not listed in {REMOTE_HOSTS_ENV}.')
        if host == 'localhost' or host.endswith(('.localhost', '.local', '.internal')):
            raise EndpointError('Use a local connection for local network names.')
        if literal is not None and not address_allowed(host, literal, 'remote'):
            raise EndpointError('Remote connections require a public destination.')
    path = url.path.rstrip('/')
    # httpx collapses dot segments, so check the path exactly as it was typed.
    if any(part in ('.', '..') for part in unquote(urlsplit(raw.strip()).path).split('/')):
        raise EndpointError('The base URL path must not contain . or .. segments.')
    return str(url.copy_with(path=path or '/')).rstrip('/')


def resolve_addresses(url, network):
    host = url.raw_host.decode('ascii').lower()
    port = url.port or (443 if url.scheme == 'https' else 80)
    try:
        records = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        raise EndpointError('The host name could not be resolved. Check the base URL and your network.') from None
    addresses = list(dict.fromkeys(record[4][0] for record in records))
    name = host.rstrip('.')
    # Reject the whole answer if any record leaves the allowed destination.
    if not addresses or any(
        '%' in item or not address_allowed(name, ipaddress.ip_address(item), network) for item in addresses
    ):
        raise EndpointError(
            'The host resolves to an address that this connection type does not allow.'
        )
    return addresses


def send(method, base_url, path, network, *, headers=None, max_bytes, timeout, transport=None, **content):
    """Send one request to `base_url + path` and return (status, body).

    Redirects and environment proxies are never followed, so credentials in
    `headers` only reach the validated destination.
    """
    normalized = httpx.URL(normalize_base_url(base_url, network))
    addresses = resolve_addresses(normalized, network)
    url = normalized.copy_with(path=normalized.path.rstrip('/') + path)
    request_headers = {**(headers or {}), 'Host': normalized.netloc.decode('ascii'), 'Accept-Encoding': 'identity'}
    extensions = {'sni_hostname': normalized.raw_host.decode('ascii')} if url.scheme == 'https' else {}
    deadline = time.monotonic() + timeout
    with httpx.Client(timeout=timeout, trust_env=False, follow_redirects=False, transport=transport) as client:
        for index, address in enumerate(addresses):
            try:
                with client.stream(
                    method, url.copy_with(host=address), headers=request_headers,
                    extensions=extensions, **content,
                ) as response:
                    if response.is_redirect:
                        raise EndpointError(
                            'The server tried to redirect the request, which is not allowed. '
                            'Enter the final API base URL.'
                        )
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        if len(body) + len(chunk) > max_bytes:
                            raise EndpointError('The server response was too large.')
                        if time.monotonic() > deadline:
                            raise EndpointError('The server did not respond in time.')
                        body.extend(chunk)
                    return response.status_code, bytes(body)
            except (httpx.ConnectError, httpx.ConnectTimeout):
                # Nothing was sent, so trying another validated address is safe.
                if index + 1 < len(addresses):
                    continue
                raise EndpointError(
                    'Could not connect to the server. Check that it is running, the URL and port, '
                    'and that its TLS certificate is valid.'
                ) from None
            except EndpointError:
                raise
            except httpx.TimeoutException:
                raise EndpointError('The server did not respond in time.') from None
            except (httpx.HTTPError, httpx.InvalidURL, ValueError):
                raise EndpointError('The request to the server failed.') from None
