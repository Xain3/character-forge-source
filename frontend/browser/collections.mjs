// Serve the built app with isolated responses. No API server or worker is needed.
export const longName = 'NorthernGuardian'.repeat(6);
export const longTag = 'OrderOfTheSilverLanternAndTheSevenStars';
const statuses = [
  'completed',
  'running',
  'failed',
  'waiting',
  'blocked',
  'cancelled',
  'queued',
  'interrupted',
];
const tags = ['winter', longTag];
const profiles = Array.from({length: 12}, (_, i) => ({
  id: 'p' + i,
  name: i === 0 ? 'Selene' : i === 1 ? longName : 'Ranger ' + i,
}));
const cards = profiles.map(({name}, i) => ({
  id: 'c' + i,
  title: i === 0 ? longName : name + ' portrait',
  prompt: 'A ranger at the northern gate. '.repeat(8),
  tags: i % 2 ? ['portrait'] : tags,
  provider: 'openai',
  parameters: {n: 1},
  parent_id: null,
  workflow_id: null,
}));
const runs = cards.map(({id, title}, i) => ({
  id: 'r' + i,
  card_id: id,
  title,
  status: statuses[i % statuses.length],
  outputs: i % 8 === 0 ? ['a' + i] : [],
  selected: i % 8 === 0 ? 'a' + i : null,
  created: '2026-01-10T12:30:00Z',
  message: i === 2 ? 'Error'.repeat(28) : '',
  snapshot: {
    prompt: longName.repeat(4),
    references: i % 2 === 0 ? [{id: 'a0', role: 'source'}] : [],
  },
}));
const assets = cards.map(({title, id}, i) => ({
  id: 'a' + i,
  name: title + '.png',
  path: 'image.png',
  role: i % 8 === 0 ? 'output' : 'source',
  card_id: i % 8 === 0 ? id : null,
  project_id: 'p0',
  project_name: 'Selene',
  image_tag_ids: i === 11 ? [] : i % 2 ? ['portrait'] : ['winter', longTag],
}));
const modelStatuses = ['current', 'retiring', 'deprecated'];
const models = Array.from({length: 12}, (_, i) => ({
  id: i === 0 ? 'gpt-image-' + longName.toLowerCase() : 'gpt-image-model-' + i,
  label: i === 0 ? longName : 'Studio Image Model ' + i,
  alias: i === 1 ? 'Warm Portrait Alias' : '',
  status: modelStatuses[i % modelStatuses.length],
  active: i % 3 !== 2,
  catalogued: true,
  capabilities: {
    text_to_image: true,
    image_editing: i % 2 === 0,
    transparent_background: i % 3 === 0,
  },
  parameters: {},
}));
const imageTags = [
  {id: 'winter', name: 'winter', count: 6},
  {id: longTag, name: longTag, count: 6},
  {id: 'portrait', name: 'portrait', count: 5},
];
const sets = [
  {id: 'one', name: longName, builtin: false, card_count: cards.length},
  {id: 'two', name: 'Night watch', builtin: false, card_count: 2},
];
const folders = (items) =>
  [0, 1].map((i) => ({
    id: 'f' + i,
    name: i ? 'Portraits' : longName,
    item_ids: items.filter((_, index) => index % 2 === i).map((item) => item.id),
  }));
export async function openStudio(page, origin, overrides = {}) {
  const data = {
    '/frontend-config': {frontend_language: 'en', developer_mode: false},
    '/settings': {open_character_on_startup: false},
    '/providers': [{id: 'openai', configured: true, default_model: models[0].id, models}],
    '/presets': {},
    '/projects': profiles,
    '/projects/p0': {...profiles[0], instructions: '', cards, runs, assets},
    '/folders/characters': folders(profiles),
    '/folders/p0': folders(assets),
    '/character-tags': {
      version: '1',
      tags: tags.map((name) => ({name, id: name, members: ['p0', 'p1'], trashed: 0})),
    },
    '/image-tags': imageTags,
    '/image-tags/assets?include_trashed=false': assets,
    '/image-tags/assets?include_trashed=true': assets,
    '/saved-cards': cards.map((card) => ({
      id: card.id,
      card,
      revision: 1,
      revisions: [{revision: 1, card}],
    })),
    '/saved-cards?include_archived=true': cards.map((card) => ({
      id: card.id,
      card,
      revision: 1,
      revisions: [{revision: 1, card}],
    })),
    '/card-templates': sets,
    '/card-templates/one': {...sets[0], revision: 1, cards, revisions: [{revision: 1, cards}]},
  };
  Object.assign(data, overrides);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.slice(4) + url.search;
    if (url.pathname.endsWith('/file')) {
      const width = [120, 240, 360][Number(url.pathname.match(/a(\d+)/)?.[1] ?? 0) % 3];
      return route.fulfill({
        contentType: 'image/svg+xml',
        body:
          '<svg xmlns="http://www.w3.org/2000/svg" width="' +
          width +
          '" height="240"><rect width="100%" height="100%" fill="teal"/></svg>',
      });
    }
    if (route.request().resourceType() === 'eventsource')
      return route.fulfill({contentType: 'text/event-stream', body: 'retry: 60000\n\n'});
    if (route.request().method() !== 'GET') return route.fulfill({json: {ok: true}});
    return route.fulfill({json: data[path] ?? data[url.pathname.slice(4)] ?? []});
  });
  await page.goto(origin);
}
