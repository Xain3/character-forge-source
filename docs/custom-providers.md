# Local and custom API providers

Advanced users can connect a local model server, or an API hosted elsewhere,
for writing assistance, image generation and image editing. No terminal or
environment file is needed for a server on the same computer or a public HTTPS
host.

Open **Studio settings → Advanced providers → Set up providers**, or go to
`/provider-setup.html`. Use the build served by the backend (for example
`make start-build`) and open it through `localhost` or `127.0.0.1`. The Vite
development server does not apply the setup page's security headers.

## Supported protocol and limits

Custom endpoints use the **OpenAI-compatible API** protocol. For Gemini, the
built-in Google adapter supports writing and Nano Banana generation and editing
with `GEMINI_API_KEY` on the API and worker. Google also offers an
[OpenAI-compatible endpoint](https://ai.google.dev/gemini-api/docs/openai)
at `https://generativelanguage.googleapis.com/v1beta/openai` for chat and model
listing. Use the native adapter for Gemini images. The custom provider never
inherits the built-in Google key.

Enter the base URL
including the API path, such as `http://127.0.0.1:1234/v1`.

| Use | Request | Response the app requires |
| --- | --- | --- |
| Connection check | `GET {base}/models` | `data[].id` |
| Writing assistance | `POST {base}/chat/completions` with `max_tokens` | `choices[0].message.content` with `finish_reason: "stop"` |
| Image generation | `POST {base}/images/generations` (JSON) | `data[].b64_json` |
| Image editing | `POST {base}/images/edits` (multipart) | `data[].b64_json` |

"Compatible" servers differ. Check these limits before relying on one:

- Images must come back as base64. The app never downloads image URLs chosen by
  a server. It asks for `response_format=b64_json` and, if the server rejects that
  option with HTTP 400, repeats the request without it.
- One reference image is uploaded as `image`; several are uploaded as `image[]`.
- The only image parameters are `n` (1–4) and `size` (`auto` or `WIDTHxHEIGHT`).
  No value is sent unless you set one. The server decides which sizes work.
- Only API key (`Authorization: Bearer`) or no authentication is supported.
  Custom headers, query-string keys and OAuth are not.
- Provider-specific APIs (for example a native, non-compatible API) need their own
  adapter. `ProviderSpec` in `backend/app/model_resolution.py` is the extension
  point. Imported ComfyUI workflows are configured separately.

## Adding and using a provider

1. Choose **Add provider** and enter a name.
2. Choose **Local server** or **Remote host (HTTPS)** and enter the base URL.
3. Choose the authentication and enter the key if needed.
4. Enter model identifiers exactly as the server names them. Text, image
   generation and image editing are separate, and at least one is required.
   The form lists what will not be available before you save.
5. Save, then choose **Check connection**. The check only lists models. It does
   not generate anything, and models it doesn't list are reported.

Opening settings or the setup page never contacts a provider.

In the Studio, choose the provider on a card, as the provider for new cards, or
as a writing model. A card uses the generation model without reference images and
the editing model with them. Edits and revisions use the editing model. A card
model override must be one of the provider's configured models. The provider
name, endpoint and model are shown before you submit.

Each run records the provider name, connection type, local or remote setting,
endpoint origin, a fingerprint of the base URL, and the model. It does not record
the key. A queued run or retry fails, without sending anything, if the provider
was disabled or removed, or its base URL or local/remote setting changed after the
run was prepared.

**Disable** keeps the settings and key but stops all requests. **Remove** deletes
both. Earlier runs and images stay. Cards that used a removed provider ask for a
replacement.

## Network rules

A base URL lets the backend send requests, so it is restricted:

- The URL must use `http` or `https` without credentials, query or fragment.
- **Local server** accepts `localhost` and loopback addresses. Other targets must
  be listed in `CUSTOM_PROVIDER_LOCAL_HOSTS`: list a host name as typed in the
  URL, or an IP address or CIDR range for URLs that use an IP address.
- **Remote host** requires HTTPS and addresses that are all public. Set
  `CUSTOM_PROVIDER_REMOTE_HOSTS` to allow only the listed host names.
- Link-local, multicast, cloud metadata and IPv4-translating IPv6 destinations
  are always refused, even when listed.
- Every request resolves the name, checks every returned address and connects to a
  checked address. A later DNS change cannot move the request elsewhere.
- Redirects are refused. Environment proxies such as `HTTPS_PROXY` are ignored, so
  a network that only permits proxied traffic cannot reach remote hosts.

Set the two lists in the environment or root `.env.local` and restart the API and
worker. Separate entries with commas.

```dotenv
# Names, IP addresses or CIDR ranges you trust on your network.
CUSTOM_PROVIDER_LOCAL_HOSTS=192.168.1.20,model-box.home.arpa
# Optional. Empty allows any public HTTPS host.
CUSTOM_PROVIDER_REMOTE_HOSTS=api.example.com
```

A listed name must resolve only to private, loopback or listed addresses. Plain
HTTP to another machine sends prompts, images and the key unencrypted; use it only
on a network you trust.

## Deployment requirements

Provider setup is for a trusted, single-user installation. It is available only
when the request comes from a loopback address and uses a `localhost`,
`127.0.0.1` or `::1` host name. Developer mode grants no extra access.

Start with `make start-build` on the default loopback binding. The launcher
passes its actual bind address to the API. Only 127.0.0.1 and ::1 are accepted
(localhost is bound to 127.0.0.1). Do not forward this port through a proxy or
tunnel. The launcher cannot detect external forwarding.

### Docker and other launchers

Direct Uvicorn, Docker and wildcard bindings disable browser management. A
container cannot verify its host port publishing rules. The previous
`CHARFORGE_LOOPBACK_ONLY` override no longer grants access. For custom setup,
stop the API and worker and run the Studio launcher locally with the same
protected data directory. For built-in providers, configure backend environment
keys on both services instead.

## Credential handling

- Keys are entered only on the setup page, which loads no third-party resources or
  custom theme CSS and cannot be framed. The field is cleared on submit or cancel.
- Changes require a same-origin request and a token that is renewed on restart.
- The backend never returns a saved key. It only reports whether one is saved.
- Keys are stored in `DATA_DIR/provider_credentials.json`, readable only by the
  backend user. They are not encrypted and no operating system keyring is used.
  Backups of `DATA_DIR` contain them. The Studio database, snapshots, project
  exports and logs do not.
- A key belongs to one provider and base URL. Changing the URL or local/remote
  setting requires entering the key again.
- Environment keys such as `OPENAI_API_KEY` are never used or imported for custom
  providers.

## Troubleshooting

| Message or symptom | What to do |
| --- | --- |
| Provider setup is only available over a loopback connection | Open the app on the same computer. For Docker, see above. |
| Open Character Forge through localhost or 127.0.0.1 | Use one of those host names in the address bar. |
| Reload the provider setup page and try again | The backend restarted. Reload the page. |
| Local connections accept localhost… | Add the host to `CUSTOM_PROVIDER_LOCAL_HOSTS`, restart, and try again. |
| Remote connections require a public destination, or the host resolves to an address that is not allowed | For a server on your network, use **Local server** and the local list. |
| Could not connect to the server | Check the server is running, the port, and the TLS certificate. |
| The server tried to redirect the request | Enter the final API base URL. |
| No `/models` endpoint | Include the API path, such as `/v1`. A server without this endpoint cannot be checked, but may still work. |
| Rejected the API key | Edit the provider and enter a new key. |
| The server doesn't list a model | Compare the identifier with **Listed models**. |
| Returned no supported image data | The server does not return `b64_json` images. |
| A card has no reference slots | Its provider has no editing model or was removed. Choose another provider or add an editing model. Shared references must suit every card. |

## Verification limits

The check reads only `GET /models`. Each configured operation displays the last
server report. Boolean `capabilities` flags (`text_output`, `image_input`,
`text_to_image`, `image_editing`) and explicit `supported_endpoints` paths
can confirm support. Incompatible `architecture.input_modalities` or
`output_modalities` rule out operations. Chat alone cannot confirm vision input.
Explicit mismatches block use until settings change or a new check clears them.
Missing metadata or an unlisted model leaves support unverified and allows use.
These extensions are optional. A server report cannot guarantee quota, parameter
support or successful generation. Generation requests may incur charges.

Automated tests use fake keys, mocked transports and a local stand-in server.
No real local model server or hosted third-party API has been verified.
