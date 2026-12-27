from test_project_lifecycle import new_project, studio as studio
from app.prompt_variables import labels, render, values_for


def test_unicode_labels_escapes_and_single_pass_rendering():
    prompt = r'<²> \<²> <Ⅲ> <Épée²> <武器> \<Hero> <武器> <Hero> <b/> <open'
    assert list(labels(prompt)) == ['Épée²', '武器', 'Hero']
    values = values_for(prompt, {'Épée²': '<武器>', '武器': 'bow', 'Hero': ' '})
    assert render({'prompt': prompt, 'prompt_values': values}) == (
        r'<²> \<²> <Ⅲ> <武器> bow <Hero> bow <Hero> <b/> <open'
    )


def test_linked_variables_freeze_and_reset(request):
    client, _, _ = request.getfixturevalue('studio')
    root = new_project(client)
    card = {'title': 'Portrait', 'prompt': '<Hero>', 'prompt_values': {'Hero': 'Elara'}}
    origin = client.post(f'/api/projects/{root}/cards', json=card).json()['id']
    child = client.post(f'/api/projects/{root}/linked-variants', json={'name': 'Child'}).json()['id']
    path = f'/api/projects/{child}'
    inherited = client.get(path).json()['cards'][0]['id']

    def change(action):
        version = client.get(path).json()['linked_version']
        response = client.post(f'{path}/linked-cards/{inherited}/fields/prompt_values',
                               json={'action': action, 'expected_version': version})
        assert response.status_code == 200, response.text

    change('freeze')
    card['prompt_values'] = {'Hero': 'Thalia'}
    assert client.put(f'/api/projects/{root}/cards/{origin}', json=card).status_code == 200
    assert client.get(path).json()['cards'][0]['prompt_values'] == {'Hero': 'Elara'}
    change('reset')
    assert client.get(path).json()['cards'][0]['prompt_values'] == {'Hero': 'Thalia'}
    run = client.post(f'{path}/cards/{inherited}/generate').json()[0]
    assert run['snapshot']['card']['prompt'] == 'Thalia'


def test_template_answers_are_independent(request):
    client, _, _ = request.getfixturevalue('studio')
    cards = [{'id': key, 'title': key, 'prompt': '<Hero>'} for key in ('pose', 'portrait')]
    template = client.post('/api/card-templates/drafts', json={'name': 'Set', 'cards': cards}).json()
    path = f'/api/projects/{new_project(client)}'
    url = f"{path}/card-templates/{template['id']}"
    selection = {'revision': 1, 'card_ids': ['pose', 'portrait']}
    copies = client.post(url, json={**selection, 'prompt_values': {'Hero': 'Elara'}}).json()
    assert [card['prompt_values'] for card in copies] == [{'Hero': 'Elara'}] * 2
    first = f"{path}/cards/{copies[0]['id']}"
    assert client.put(first, json={'title': 'pose', 'prompt': '<Hero>', 'prompt_values': {}}).is_success
    values = {card['id']: card['prompt_values'] for card in client.get(path).json()['cards']}
    assert values == {copies[0]['id']: {}, copies[1]['id']: {'Hero': 'Elara'}}
    assert all(not card['prompt_values'] for card in client.post(url, json=selection).json())
