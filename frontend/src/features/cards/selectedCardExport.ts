import {InterfaceError} from '../../i18n/i18n';
import {downloadProjectExport, type ImageExportOptions} from '../assets/imageExport';
import {cardMainImage, cardShowsLivePreview} from '../generation/versions';
import type {Project} from '../../workspace/workspaceTypes';

export async function downloadSelectedCardImages(
  project: Project,
  selected: string[],
  studioExportOptions: ImageExportOptions,
) {
  const selectedSet = new Set(selected);
  const selectedCards = project.cards.filter((item) => selectedSet.has(item.id));
  if (!selectedCards.length) return;
  const cardOptions = Object.fromEntries(
    selectedCards.map((item) => [item.id, {...studioExportOptions, ...item.export_options}]),
  );
  const excludedCardIds = project.cards
    .filter((item) => !selectedSet.has(item.id))
    .map((item) => item.id);
  const runById = new Map(project.runs.map((run) => [run.id, run]));
  const assetById = new Map(project.assets.map((asset) => [asset.id, asset]));
  const skippedCards: string[] = [];
  const includedAssetIds = selectedCards.flatMap((item) => {
    const recent = project.runs
      .slice()
      .reverse()
      .find((run) => run.card_id === item.id);
    const id = cardShowsLivePreview(item, recent)
      ? undefined
      : cardMainImage(item, project.runs, project.assets);
    const asset = id ? assetById.get(id) : undefined;
    const run = asset?.run_id ? runById.get(asset.run_id) : undefined;
    if (
      id &&
      asset &&
      run &&
      run.card_id === item.id &&
      ['output', 'finished'].includes(asset.role)
    )
      return [id];
    skippedCards.push(item.title);
    return [];
  });
  if (!includedAssetIds.length) throw new InterfaceError('workspace.selectedExportNoImages');
  await downloadProjectExport(
    project.id,
    cardOptions,
    new AbortController().signal,
    excludedCardIds,
    includedAssetIds,
    false,
  );
  return skippedCards;
}
