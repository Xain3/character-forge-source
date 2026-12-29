// Serve the built app with isolated responses. No API server or worker is needed.
export const longName = 'NorthernGuardian'.repeat(6);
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
const tags = ['winter', 'OrderOfTheSilverLanternAndTheSevenStars'];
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
  snapshot: {prompt: longName.repeat(4)},
}));
const assets = cards.map(({title, id}, i) => ({
  id: 'a' + i,
  name: title + '.png',
  path: 'image.png',
  role: i % 8 === 0 ? 'output' : 'source',
  card_id: i % 8 === 0 ? id : null,
  image_tag_ids: ['winter'],
}));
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
export async function openStudio(page, origin) {
  const data = {
    '/frontend-config': {frontend_language: 'en', developer_mode: false},
    '/settings': {open_character_on_startup: false},
    '/presets': {},
    '/projects': profiles,
    '/projects/p0': {...profiles[0], instructions: '', cards, runs, assets},
    '/folders/characters': folders(profiles),
    '/folders/p0': folders(assets),
    '/character-tags': {
      version: '1',
      tags: tags.map((name) => ({name, id: name, members: ['p0', 'p1'], trashed: 0})),
    },
    '/image-tags': [{id: 'winter', name: 'winter', count: assets.length}],
    '/saved-cards': cards.map((card) => ({
      id: card.id,
      card,
      revision: 1,
      revisions: [{revision: 1, card}],
    })),
    '/card-templates': sets,
    '/card-templates/one': {...sets[0], revision: 1, cards, revisions: [{revision: 1, cards}]},
  };
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.slice(4);
    if (path.endsWith('/file')) {
      const width = [120, 240, 360][Number(path.match(/a(\d+)/)?.[1] ?? 0) % 3];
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
    return route.fulfill({json: data[path] ?? []});
  });
  await page.goto(origin);
}
