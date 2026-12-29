import {preview} from 'vite';
import {test as base, expect} from '@playwright/test';
import {openStudio, longName, longTag} from './collections.mjs';

async function fits(page, selector) {
  const items = page.locator(selector);
  await expect(items.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const overflow = await items.evaluateAll((roots) => {
    const failures = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) failures.push('page');
    for (const root of roots) {
      for (const el of [
        root,
        ...root.querySelectorAll(
          'h2,h3,button,summary,.card-content,.card-tag,.run-message,.modal-heading',
        ),
      ]) {
        if (!el.clientWidth || getComputedStyle(el).textOverflow === 'ellipsis') continue;
        const rect = el.getBoundingClientRect();
        if (rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
          failures.push(el.tagName + '.' + el.className + ' ' + el.textContent.slice(0, 35));
      }
    }
    return failures;
  });
  expect(overflow, selector).toEqual([]);
}
const button = (page, name) => page.getByRole('button', {name, exact: typeof name === 'string'});
const test = base.extend({
  origin: [
    async ({}, use) => {
      const server = await preview({preview: {host: '127.0.0.1', port: 0}});
      try {
        await use('http://127.0.0.1:' + server.httpServer.address().port);
      } finally {
        await server.close();
      }
    },
    {scope: 'worker'},
  ],
});
test.beforeEach(async ({page, origin}) => openStudio(page, origin));

test('library keeps visible selections when clearing hidden characters', async ({page}) => {
  await button(page.getByRole('main'), 'View all').click();
  const boxes = page.locator('.character-bulk-select input');
  await expect(boxes).toHaveCount(12);
  await fits(page, '.library-controls, .full-character-list .project-row');
  await button(page, 'List').click();
  await fits(page, '.full-character-list.list .project-row');
  await page.getByLabel('Select Selene', {exact: true}).check();
  await page.getByLabel('Select ' + longName, {exact: true}).check();
  const search = page.getByLabel('Search characters');
  await search.fill('Selene');
  await expect(page.getByRole('status', {name: 'Character selection'})).toContainText(
    '2 selected · 1 hidden',
  );
  await button(page, 'Clear hidden selections').click();
  await expect(button(page, 'Review 1 character')).toBeEnabled();
  await search.fill('missing');
  await expect(boxes).toHaveCount(0);
  await search.clear();
  await expect(page.getByLabel('Select Selene', {exact: true})).toBeChecked();
  await expect(page.getByLabel('Select ' + longName, {exact: true})).not.toBeChecked();
});

test('board and gallery keep names, images and expanded actions accessible', async ({page}) => {
  await button(page, 'Open Selene').click();
  await expect(page.locator('.generation-card')).toHaveCount(12);
  await fits(page, '.board-toolbar-container, .generation-card');
  const search = page.getByRole('searchbox', {name: 'Search workspace by name'});
  const first = page.locator('.generation-card').first();
  await page.getByLabel('Select ' + longName, {exact: true}).check();
  await page.locator('.generation-card input[type=checkbox]').nth(1).check();
  await search.fill('Ranger 11');
  await page.locator('.generation-card input[type=checkbox]').first().check();
  await expect(page.getByRole('status', {name: 'Bulk selection'})).toContainText(
    '3 selected · 2 hidden by filters',
  );
  await fits(page, '#board-hidden-selection');
  await button(page, 'Clear hidden selections').click();
  await expect(button(page, 'Run selected (1)')).toBeEnabled();
  await search.clear();
  await expect(page.locator('.generation-card input[type=checkbox]:checked')).toHaveCount(1);
  await page.locator('.generation-card input[type=checkbox]:checked').uncheck();
  const originalWidth = (await first.boundingBox()).width;
  await search.fill('Ranger 11');
  await expect(page.locator('.generation-card')).toHaveCount(1);
  expect((await first.boundingBox()).width).toBeLessThanOrEqual(originalWidth + 1);
  await search.clear();
  await expect(page.locator('.generation-card')).toHaveCount(12);
  await page.locator('.generation-version').first().click();
  await fits(page, '.version-history');
  await page.keyboard.press('Escape');
  await button(page, 'List').click();
  await page.locator('.generation-card summary').first().click();
  await fits(page, '.item-list .generation-card');
  await button(page, /Asset gallery/).click();
  await expect(page.locator('.project-gallery article')).toHaveCount(12);
  await expect
    .poll(() =>
      page
        .locator('.gallery-image img')
        .evaluateAll((imgs) => new Set(imgs.map((img) => img.naturalWidth).filter(Boolean)).size),
    )
    .toBe(3);
  await fits(page, '.gallery-toolbar, .project-gallery article');
  await button(page, 'List').click();
  await page.locator('.project-gallery .item-view-details summary').first().click();
  await fits(page, '.project-gallery.item-list article');
  await page.locator('.project-gallery input[type=checkbox]').first().check();
  await search.fill('no matching image');
  await expect(page.locator('.project-gallery article')).toHaveCount(0);
  await button(page, 'Clear hidden selections').click();
  await search.clear();
  await expect(page.locator('.project-gallery article')).toHaveCount(12);
  await expect(page.locator('.project-gallery input:checked')).toHaveCount(0);
});

test('saved cards, set configuration and filtered history reflow', async ({page}) => {
  await button(page, 'Open Selene').click();
  await button(page, 'Saved cards').click();
  await expect(page.locator('.saved-library-card')).toHaveCount(12);
  await page.locator('.library-prompt summary').first().click();
  await fits(page, '.saved-library, .saved-library-card');
  await button(page, 'Card sets').click();
  await button(
    page.getByRole('navigation', {name: 'Available card sets'}),
    new RegExp(longName),
  ).click();
  await page.getByText('Card configuration', {exact: true}).first().click();
  await fits(page, '.layout-inspect, .layout-configuration, .template-controls');
  await button(page, /Run history/).click();
  await expect(page.locator('.history article')).toHaveCount(12);
  await fits(page, '.history-toolbar, .history article');
  await page.getByLabel('Filter by run status').selectOption('failed');
  await expect(page.locator('.history article')).toHaveCount(2);
  await page.locator('.history summary').first().click();
  await fits(page, '.history article, .history pre');
});

test('model manager wraps long names, filters capabilities, and discloses configuration', async ({
  page,
}) => {
  await button(page, 'Settings').click();
  await button(page, 'Manage models').click();
  const dialog = page.getByRole('dialog', {name: 'Manage models'});
  await expect(dialog.locator('.model-manager-row')).toHaveCount(12);
  await fits(page, '.modal.wide, .model-manager-row, .model-manager-actions');
  await dialog.locator('.model-manager-details summary').first().click();
  await expect(dialog.getByLabel('Friendly alias for ' + longName)).toBeVisible();
  await fits(page, '.model-manager-row');
  await dialog.getByLabel('Filter by capability').selectOption('transparency');
  await expect(dialog.locator('.model-manager-row')).toHaveCount(4);
  await expect(dialog.getByRole('group', {name: 'Active filters'})).toContainText(
    'Transparent background',
  );
  await fits(page, '.active-filter-summary');
  await dialog.getByLabel('Search models').fill('missing-model');
  await expect(dialog.getByText('No models match your search.')).toBeVisible();
  await fits(page, '.model-manager-empty');
  await dialog.getByRole('group', {name: 'Active filters'}).getByRole('button', {name: 'Clear filters'}).click();
  await expect(dialog.locator('.model-manager-row')).toHaveCount(12);
  await button(dialog, 'Close dialog').click();
});

test('card filters, advanced boolean rules, and active filter summaries stay responsive', async ({
  page,
}) => {
  await button(page, 'Open Selene').click();
  await button(page, 'Filter search results').click();
  const panel = page.locator('#workspace-filter-panel');
  await expect(panel).toBeVisible();
  await fits(page, '#workspace-filter-panel');
  await panel.getByText('Any', {exact: true}).click();
  await expect(panel.getByRole('radio', {name: 'Any'})).toBeChecked();
  await panel.getByLabel(longTag).check();
  await button(panel, 'Advanced').click();
  const advanced = page.getByRole('dialog', {name: 'Advanced'});
  await expect(advanced).toBeVisible();
  await advanced.getByLabel('Enable advanced search').check();
  await button(advanced, 'Add rule').click();
  await advanced.getByLabel('Operation').nth(2).selectOption('not');
  await fits(page, '.image-tag-dialog, .tag-rule-editor');
  await button(advanced, 'Reset rules').click();
  await page.keyboard.press('Escape');
  await expect(advanced).toBeHidden();
  await expect(panel).toBeVisible();
  await button(page, 'Filter search results').click();
  const summary = page.getByRole('group', {name: 'Active filters'});
  await expect(summary).toContainText(longTag);
  await fits(page, '.workspace-active-filters');
  await button(summary, 'Clear filters').click();
  await expect(page.locator('.generation-card')).toHaveCount(12);
});

test('image tags dialogs, standalone image search, and asset usage fit across widths', async ({
  page,
}) => {
  await button(page, 'Open Selene').click();
  await button(page, 'Manage tags').click();
  const manage = page.getByRole('dialog', {name: 'Manage tags'});
  await expect(manage).toBeVisible();
  await fits(page, '.image-tag-dialog, .manage-tag-row');
  await manage.getByRole('tab', {name: 'Images'}).click();
  await expect(
    manage.getByRole('tabpanel', {name: 'Images'}).getByText(longTag + ' (6)'),
  ).toBeVisible();
  await fits(page, '.image-tag-dialog, .manage-tag-row');
  await page.keyboard.press('Escape');
  await expect(manage).toBeHidden();

  await button(page, /Asset gallery/).click();
  const firstArticle = page.locator('.project-gallery article').first();
  await firstArticle.getByRole('button', {name: 'Manage tags for ' + longName + '.png'}).click();
  const singleTag = page.getByRole('dialog', {name: 'Manage tags for ' + longName + '.png'});
  await expect(singleTag).toBeVisible();
  await fits(page, '.image-tag-dialog, .image-tag-choices');
  await page.keyboard.press('Escape');

  const usageTrigger = firstArticle.getByRole('button', {
    name: 'Show cards using ' + longName + '.png as input; 6 in their latest generation',
  });
  await usageTrigger.click();
  const usageDialog = page.getByRole('dialog', {
    name: 'Cards using ' + longName + '.png as input',
  });
  await expect(usageDialog).toBeVisible();
  await expect(usageDialog.locator('.asset-usage-item')).toHaveCount(6);
  await fits(page, '.asset-usage-dialog, .asset-usage-item');
  await page.keyboard.press('Escape');
  await expect(usageTrigger).toBeFocused();

  await button(page, 'Search all images').click();
  const searchDialog = page.getByRole('dialog', {name: 'Search all images'});
  await expect(searchDialog.locator('.gallery article')).toHaveCount(12);
  await fits(
    page,
    '.image-search-modal, .image-search-modal .image-tag-controls, .image-search-modal .gallery article',
  );
  await searchDialog.getByLabel('Select ' + longName + '.png').check();
  await searchDialog.getByLabel('Select ' + longName + ' portrait.png').check();
  await searchDialog.locator('.image-tag-filter summary').click();
  await searchDialog.getByLabel(longTag).check();
  await expect(searchDialog.getByRole('status', {name: 'Bulk selection'})).toContainText(
    '2 images selected',
  );
  await fits(page, '.image-tag-hidden-selection, .image-tag-active');
  await button(searchDialog, 'Clear hidden selections').click();
  await button(searchDialog.getByRole('group', {name: 'Active filters'}), 'Clear filters').click();
  await expect(searchDialog.locator('.gallery article')).toHaveCount(12);
  await expect(searchDialog.locator('.gallery input[type=checkbox]:checked')).toHaveCount(1);
  await button(searchDialog, 'Close image search').click();
});

test('model controls stay above the sticky actions while tabbing', async ({page}) => {
  await button(page, 'Settings').click();
  await button(page, 'Manage models').click();
  const dialog = page.getByRole('dialog', {name: 'Manage models'});
  await dialog.getByLabel('Search models').focus();
  const footer = dialog.locator('.model-manager-actions');
  const back = button(footer, 'Back to settings');
  for (let step = 0; step < 100; step++) {
    await page.keyboard.press('Tab');
    if (await back.evaluate((el) => el === document.activeElement)) break;
    const focused = dialog.locator(':focus');
    await expect(focused).toBeInViewport({ratio: 1});
    const box = await focused.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual((await footer.boundingBox()).y + 1);
  }
  await expect(back).toBeFocused();
});

test('opening image filters keeps search at the top of the toolbar', async ({page}) => {
  await button(page, 'Open Selene').click();
  await button(page, 'Search all images').click();
  const dialog = page.getByRole('dialog', {name: 'Search all images'});
  await expect(dialog.locator('.gallery article')).toHaveCount(12);
  await dialog.locator('.image-tag-filter summary').click();
  await expect(dialog.getByLabel(longTag)).toBeVisible();
  const controls = await dialog.locator('.image-tag-controls').boundingBox();
  const search = await dialog.locator('.image-tag-toolbar').boundingBox();
  expect(search.y).toBeLessThanOrEqual(controls.y + 1);
});

test('every Clear filters action resets image search and tags while preserving selection', async ({
  page,
}) => {
  await button(page, 'Open Selene').click();
  await button(page, 'Search all images').click();
  const dialog = page.getByRole('dialog', {name: 'Search all images'});
  const results = dialog.locator('.gallery article');
  const search = dialog.getByRole('searchbox');
  const selected = dialog.getByLabel('Select ' + longName + '.png');
  await selected.check();
  await dialog.locator('.image-tag-filter summary').click();

  for (const scope of [
    dialog.getByRole('group', {name: 'Active filters'}),
    dialog.locator('.image-tag-filter'),
    dialog.locator('.image-tag-empty'),
  ]) {
    await dialog.getByLabel(longTag).check();
    await expect(results).toHaveCount(6);
    await search.fill('no matching image');
    await expect(results).toHaveCount(0);
    await button(scope, 'Clear filters').click();
    await expect(search).toHaveValue('');
    await expect(dialog.getByLabel(longTag)).not.toBeChecked();
    await expect(results).toHaveCount(12);
    await expect(selected).toBeChecked();
  }
});

test('saved tag removal refreshes the library and preserves board tags and earlier revisions', async ({
  page,
}) => {
  const entry = {tag: longTag, expected_revisions: {one: 1}};
  const card = {title: 'Winter scout', tags: [longTag], prompt: 'At the gate', provider: 'openai'};
  const updated = {...card, tags: []};
  await page.route('**/api/saved-card-tags', (route) => route.fulfill({json: [entry]}));
  await page.route('**/api/saved-cards', (route) =>
    route.fulfill({
      json: [
        {
          id: 'one',
          card,
          revision: 1,
          revisions: [{revision: 1, card}],
        },
      ],
    }),
  );
  await button(page, 'Open Selene').click();
  await button(page, 'Saved cards').click();
  const library = page.locator('.saved-library');
  const first = library.locator('.saved-library-card').first();
  await expect(first.getByText(longTag)).toBeVisible();
  const trigger = button(library, 'Manage tags');
  await trigger.click();
  const dialog = page.getByRole('dialog', {name: 'Manage tags'});
  await expect(dialog.getByRole('tab', {name: 'Saved cards'})).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(dialog.getByText(longTag + ' (1)')).toBeVisible();
  await fits(page, '.image-tag-dialog, .manage-tag-tabs, .manage-tag-row');
  await page.route('**/api/saved-card-tags/remove', (route) => route.fulfill({json: []}));
  await page.route('**/api/saved-cards', (route) =>
    route.fulfill({
      json: [
        {
          id: 'one',
          card: updated,
          revision: 2,
          revisions: [
            {revision: 1, card},
            {revision: 2, card: updated},
          ],
        },
      ],
    }),
  );
  const removal = page.waitForRequest('**/api/saved-card-tags/remove');
  page.once('dialog', (confirmation) => confirmation.accept());
  await button(dialog, 'Remove').click();
  expect((await removal).postDataJSON()).toEqual(entry);
  await expect(dialog.getByText('No tags on active saved cards.')).toBeVisible();
  await dialog.getByRole('tab', {name: 'Cards', exact: true}).click();
  await expect(
    dialog.getByRole('tabpanel', {name: 'Cards', exact: true}).getByText(longTag + ' (6)'),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(first.getByText('Winter scout')).toBeVisible();
  await expect(first.getByText(longTag)).toHaveCount(0);
  await first.locator('select').selectOption('1');
  await expect(first.getByText(longTag)).toBeVisible();
});
