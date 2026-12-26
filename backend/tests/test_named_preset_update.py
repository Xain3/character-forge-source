import test_project_lifecycle as lifecycle
from test_project_lifecycle import new_project

studio = lifecycle.studio


def test_template_preset_update_names_revision(studio):
    client, _, _ = studio
    preset = client.post('/api/primitive-presets', json={'title': 'Starter', 'prompt': 'Old'}).json()
    project = new_project(client)
    card = client.post(f'/api/projects/{project}/cards', json={
        'title': 'Starter', 'prompt': 'Old',
        'preset_source': {'preset_id': preset['id'], 'revision': 1},
    }).json()
    template = client.post('/api/card-templates', json={'name': 'Layout', 'project_id': project}).json()
    response = client.put('/api/primitive-presets/' + preset['id'], json={
        'title': 'Starter', 'prompt': 'New', 'base_revision': 1,
    })
    assert response.status_code == 200, response.text

    target = f"/api/preset-updates/template/{template['id']}?card_id={card['id']}"
    preview = client.get(target).json()
    payload = {
        'base_version': preview['base_version'], 'preset_version': preview['preset_version'],
        'target_revision': 2, 'selected': ['field:prompt'],
    }
    assert client.post(target, json={**payload, 'revision_name': 'x' * 121}).status_code == 422
    response = client.post(target, json={**payload, 'revision_name': '  Updated prompt  '})
    assert response.status_code == 200, response.text
    revision = response.json()['revisions'][-1]
    assert revision['revision'] == 2
    assert revision['name'] == 'Updated prompt'
    detail = client.get('/api/card-templates/' + template['id']).json()
    assert detail['revisions'][-1]['name'] == 'Updated prompt'
