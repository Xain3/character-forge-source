"""Helpers for building project-scoped card API paths in integration tests."""


def card_api_path(client, card_id: str, suffix: str = "") -> str:
    for project in client.get('/api/projects').json():
        detail = client.get(f"/api/projects/{project['id']}").json()
        if any(card['id'] == card_id for card in detail.get('cards', [])):
            return f"/api/projects/{project['id']}/cards/{card_id}{suffix}"
    raise AssertionError(f'Card {card_id!r} was not found in any project')
