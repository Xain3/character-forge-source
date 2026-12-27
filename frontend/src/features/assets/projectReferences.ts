import type {Asset, Project} from '../../workspace/workspaceTypes';
import {isReferenceRole} from './referenceCapacity';

type ReferenceData = Pick<Project, 'assets' | 'reference_links' | 'reference_order'>;

// Numbered workflow slots follow the resolver's order, including inherited references.
export function projectReferences({assets, reference_links = [], reference_order}: ReferenceData) {
  const refs = [...assets.filter((asset) => isReferenceRole(asset.role)), ...reference_links];
  if (!reference_order) return refs;
  const order = new Map(reference_order.map((id, index) => [id, index]));
  return refs.sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size));
}

export function referenceImage(project: ReferenceData, id: string): Asset | undefined {
  const original = project.assets.find((asset) => asset.id === id);
  if (original) return original;
  // Inherited images may only be present via a visible link, outside this gallery.
  const link = project.reference_links?.find((item) => item.asset_id === id);
  if (link) return {id, name: link.name, path: link.path, role: link.role};
}
