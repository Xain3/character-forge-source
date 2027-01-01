import {test, expect} from '@playwright/test';
import {preview} from 'vite';
import {openStudio} from './collections.mjs';

let server;
test.beforeAll(async () => {
  server = await preview({preview: {host: '127.0.0.1', port: 0}});
});
test.afterAll(async () => {
  await server.close();
});
const button = (root, name) => root.getByRole('button', {name, exact: true});

test('set up models, switch a draft, override a card and review a replacement', async ({
  page,
}, info) => {
  const calls = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') calls.push(request.url());
  });
  const image = (id, label, editing) => ({
    id,
    label,
    active: true,
    catalogued: true,
    parameters: {},
    capabilities: {text_to_image: true, image_editing: editing},
  });
  const writer = (id, label, images) => ({
    id,
    label,
    image_input: images,
    availability_reason: null,
  });
  const provider = {
    id: 'openai',
    name: 'OpenAI Images',
    configured: true,
    operations: {},
    default_model: 'base',
    models: [image('base', 'Studio portrait', false), image('edit', 'Portrait editor', true)],
    prompt_model: 'writer',
    prompt_models: [writer('writer', 'Writer', false)],
  };
  const card = {
    id: 'c0',
    title: 'Winter portrait',
    prompt: 'A courier in a red cloak',
    parameters: {},
    provider: 'openai',
    parent_id: null,
    workflow_id: null,
  };
  const run = {
    id: 'r0',
    title: card.title,
    card_id: card.id,
    status: 'completed',
    message: 'Complete',
    outputs: ['a0'],
    selected: 'a0',
    snapshot: {model: 'base', card, references: []},
  };
  const review = {
    provider: provider.name,
    label: 'Studio portrait',
    roles: ['source'],
    parameters: {size: '1024x1024'},
    reason: 'This model cannot edit images.',
    choices: [
      {
        provider: provider.name,
        label: 'Portrait editor',
        target: {provider: 'openai', model: 'edit'},
        review_version: 'a'.repeat(64),
        parameters: {size: 'auto'},
      },
    ],
  };
  await openStudio(page, 'http://127.0.0.1:' + server.httpServer.address().port, {
    '/frontend-config': {frontend_language: 'en', developer_mode: false, prompt_assistance: true},
    '/settings': {
      instructions: '',
      open_character_on_startup: false,
      openai_model: null,
      comfyui_url: '',
    },
    '/providers': [
      provider,
      {
        id: 'custom_chat',
        name: 'Local chat',
        configured: true,
        prompt_models: [writer('vision', 'Visual writer', true)],
      },
    ],
    '/projects/p0': {
      id: 'p0',
      name: 'Selene',
      instructions: '',
      cards: [card],
      runs: [run],
      assets: [{id: 'a0', role: 'output', name: 'Winter portrait', card_id: 'c0', run_id: 'r0'}],
    },
    '/runs/r0/edit-options': review,
  });
  async function check(name, dialog) {
    expect(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({path: info.outputPath(name + '.png'), animations: 'disabled'});
  }
  await button(page, 'Settings').click();
  const settings = page.getByRole('dialog', {name: 'Studio settings'});
  const writing = settings.getByLabel('Writing model');
  if (page.viewportSize().width <= 720) await button(settings, 'Go to models').click();
  await writing.focus();
  await check('setup', settings);
  await writing.selectOption({label: 'Local chat · Visual writer'});
  expect(calls).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(button(page, 'Settings')).toBeFocused();
  await button(page, 'Open Selene').click();
  const item = page.locator('.generation-card').first();
  await button(item, 'Edit Winter portrait').click();
  const editor = page.getByRole('dialog', {name: 'Card settings'});
  await button(editor, 'Improve prompt').click();
  const wand = page.locator('.prompt-dialog');
  await wand.getByLabel('Writing model').selectOption({label: 'Local chat · Visual writer'});
  await expect(wand.getByLabel('Working draft', {exact:true})).toHaveValue(card.prompt);
  await check('wand', wand);
  await page.keyboard.press('Escape');
  await expect(wand).toHaveCount(0);
  await editor.getByLabel('OpenAI model override').selectOption('edit');
  await check('override', editor);
  await button(editor, 'Close dialog').click();
  await button(item, 'Edit image').click();
  const dialog = page.getByRole('dialog', {name: 'Edit image: Winter portrait'});
  await dialog.getByLabel('Edit instructions', {exact: true}).fill('Make the cloak blue');
  await expect(button(dialog, 'Apply edit')).toBeDisabled();
  await dialog.getByLabel('Replacement for this revision').selectOption({index: 1});
  await expect(button(dialog, 'Apply edit')).toBeEnabled();
  await expect(dialog).toContainText('Portrait editor');
  await check('revision', dialog);
  await page.keyboard.press('Escape');
  await expect(button(item, 'Edit image')).toBeFocused();
  expect(
    calls.filter(
      (url) =>
        url.includes('prompt-suggestion') || url.endsWith('/revise') || url.endsWith('/runs'),
    ),
  ).toEqual([]);
  await button(item, 'Edit image').click();
  const replacement = dialog.getByLabel('Replacement for this revision');
  await expect(replacement).toHaveValue('');
  await replacement.selectOption({index: 1});
  await dialog.getByLabel('Edit instructions', {exact: true}).fill('Make the cloak blue');
  const stale = 'The edit destination or inputs changed. Review the edit again.';
  await page.route('**/api/runs/r0/revise', (route) =>
    route.fulfill({status: 409, json: {detail: stale}}), {times: 1});
  const sent = page.waitForRequest('**/api/runs/r0/revise');
  await button(dialog, 'Apply edit').click();
  expect((await sent).postDataJSON()).toEqual({
    asset_id: 'a0', feedback: 'Make the cloak blue', request_only: true, replacement: review.choices[0].target,
    review_version: review.choices[0].review_version,
  });
  await expect(dialog.getByRole('alert')).toHaveText(stale);
  await expect(replacement).toHaveValue('');
  await expect(button(dialog, 'Apply edit')).toBeDisabled();
  await expect(dialog.getByLabel('Edit instructions', {exact: true})).toHaveValue('Make the cloak blue');
  await check('review-again', dialog);
  await replacement.selectOption({index: 1});
  await button(dialog, 'Apply edit').click();
  await expect(dialog).toHaveCount(0);
  expect(calls.filter((url) => url.endsWith('/revise'))).toHaveLength(2);
});

for (const configured of [false, true]) {
  test('keyboard setup with ' + (configured ? 'one provider' : 'no configured providers'), async ({page}) => {
    const writes = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET') writes.push(req.url());
    });
    await openStudio(page, 'http://127.0.0.1:' + server.httpServer.address().port, {
      '/providers': [{id:'openai',name:'OpenAI Images',configured,operations:{},prompt_models:[],models:[]}],
    });
    const trigger = button(page,'Settings');
    await trigger.focus();
    await page.keyboard.press('Enter');
    const settings = page.getByRole('dialog',{name:'Studio settings'});
    await expect(button(settings,'Close dialog')).toBeFocused();
    await expect(settings).toContainText('Set PROMPT_MODEL');
    await expect(settings).toContainText(configured ? 'Backend API key configured.' : 'Configure OPENAI_API_KEY');
    await expect(settings.locator('input[type=password]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    expect(writes).toEqual([]);
  });
}

test('choose Gemini for the wand independently of Nano Banana card options', async ({page}, info) => {
  const {readFileSync} = await import('node:fs');
  const catalog = JSON.parse(readFileSync('../backend/app/model_catalog.json', 'utf8')).providers.google;
  const google = {
    ...catalog, id: 'google', configured: true, operations: {},
    models: catalog.models.filter((m) => m.capabilities.text_to_image).map((m) => ({...m, catalogued: true})),
    prompt_models: catalog.models.filter((m) => m.capabilities.text_output).map((m) => ({
      id: m.id, label: m.label, image_input: true, availability_reason: null,
    })),
    prompt_model: 'gemini-3.8-flash',
  };
  const card = {
    id: 'c0', title: 'Winter portrait', prompt: 'A courier in a red cloak', provider: 'openai',
    model_override: 'old', parameters: {n: 1}, parent_id: null, workflow_id: null,
  };
  await openStudio(page, 'http://127.0.0.1:' + server.httpServer.address().port, {
    '/frontend-config': {frontend_language: 'en', developer_mode: false, prompt_assistance: true, prompt_images: true},
    '/providers': [{id:'openai', name:'OpenAI', configured:true, models:[]}, google],
    '/projects/p0': {id: 'p0', name: 'Selene', instructions: '', cards: [card], runs: [], assets: []},
  });
  async function check(dialog, name) {
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({path: info.outputPath(name + '.png'), animations: 'disabled'});
  }
  await button(page, 'Settings').click();
  const settings = page.getByRole('dialog', {name: 'Studio settings'});
  await settings.getByLabel('Provider for new cards').selectOption('google');
  await settings.getByLabel('Default Nano Banana model').selectOption('gemini-3.1-flash-image');
  await settings.getByLabel('Default Nano Banana model').focus();
  await check(settings, 'google');
  await page.keyboard.press('Escape');
  await button(page, 'Open Selene').click();
  await button(page, 'Edit Winter portrait').click();
  const editor = page.getByRole('dialog', {name: 'Card settings'});
  await editor.getByRole('combobox', {name:'Provider',exact: true}).selectOption('google');
  const model = editor.getByLabel('Nano Banana model override');
  await expect(model).toHaveValue('');
  await model.selectOption('gemini-3.1-flash-image');
  await editor.getByText('Other parameters').click();
  await editor.getByRole('combobox', {name:'Aspect ratio'}).selectOption('3:4');
  await editor.getByRole('combobox', {name:'Image size'}).selectOption('2K');
  await editor.getByRole('combobox', {name:'Image size'}).focus();
  await check(editor, 'banana');
  await model.selectOption('gemini-2.5-flash-image');
  await expect(editor.getByRole('combobox', {name:'Image size'})).toHaveCount(0);
  await expect(editor.getByRole('combobox', {name:'Aspect ratio'})).toHaveValue('auto');
  await button(editor, 'Improve prompt').click();
  const wand = page.locator('.prompt-dialog');
  await wand.getByLabel('Writing model').selectOption({label: 'Google · Gemini 3.1 Flash-Lite'});
  await expect(wand.getByLabel('Working draft', {exact:true})).toHaveValue(card.prompt);
  await check(wand, 'gemini');
  await page.keyboard.press('Escape');
  await expect(model).toHaveValue('gemini-2.5-flash-image');
});

test('repair a card after the Studio default changes to a fixed-size model', async ({page}, info) => {
  const {readFileSync} = await import('node:fs');
  const catalog = JSON.parse(readFileSync('../backend/app/model_catalog.json', 'utf8')).providers.google;
  const google = {
    ...catalog, id: 'google', configured: true, operations: {},
    models: catalog.models.filter((m) => m.capabilities.text_to_image).map((m) => ({...m, catalogued: true})),
  };
  const card = {
    id: 'c0', title: 'Winter portrait', prompt: 'A courier in a red cloak', provider: 'google',
    model_override: null, parameters: {aspect_ratio: '3:4', image_size: '1K'}, parent_id: null, workflow_id: null,
  };
  await openStudio(page, 'http://127.0.0.1:' + server.httpServer.address().port, {
    '/providers': [google],
    '/settings': {open_character_on_startup: false, google_model: 'gemini-2.5-flash-image'},
    '/projects/p0': {id: 'p0', name: 'Selene', instructions: '', cards: [card], runs: [], assets: []},
  });
  await button(page, 'Open Selene').click();
  await button(page.locator('.generation-card'), 'Generate').click();
  await expect(button(page, 'Start new series')).toBeDisabled();
  await button(page, 'Change card settings').click();
  const editor = page.getByRole('dialog', {name: 'Card settings'});
  const clear = button(editor, 'Clear incompatible settings');
  await expect(editor).toContainText('Correct or clear Image size');
  await clear.focus();
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({path: info.outputPath('repair.png'), animations: 'disabled'});
  await page.keyboard.press('Enter');
  await expect(clear).toHaveCount(0);
  const saved = page.waitForRequest('**/api/projects/p0/cards/c0');
  await button(editor, 'Save card').click();
  expect((await saved).postDataJSON().parameters).toEqual({aspect_ratio: '3:4'});
});
