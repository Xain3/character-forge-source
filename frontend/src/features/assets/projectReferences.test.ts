import {expect, it} from 'vitest';
import {projectReferences, referenceImage} from './projectReferences';
import {effectiveReferences} from './referenceCapacity';

const upload = {id: 'upload', name: 'Shared', role: 'character', path: 'shared.png'};
const link = {
  id: 'link',
  asset_id: 'original',
  role: 'character',
  name: 'Inherited',
  path: 'image.png',
  card_id: 'target',
};
const project = {assets: [upload], reference_links: [link], reference_order: ['link', 'upload']};

it('uses the original image ID when only an inherited assignment is visible', () => {
  expect(referenceImage(project, 'original')).toEqual({
    id: 'original',
    role: 'character',
    name: 'Inherited',
    path: 'image.png',
  });
  expect(referenceImage(project, 'missing')).toBeUndefined();
  expect(referenceImage(project, 'upload')).toBe(upload);
});

it('keeps generation slot order across scopes and honors single-slot overrides', () => {
  const references = projectReferences(project);
  expect(references).toEqual([link, upload]);
  expect(effectiveReferences(references, 'target', () => 3)).toEqual([link, upload]);
  expect(effectiveReferences(references, 'target', () => 1)).toEqual([link]);
  expect(effectiveReferences(references, 'other', () => 3)).toEqual([upload]);
  expect(projectReferences({assets: [upload]})).toEqual([upload]);
});
