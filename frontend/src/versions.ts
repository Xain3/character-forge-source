type VersionAsset = {role: string; run_id?: string};
type VersionRun = {id: string; card_id: string; series_id?: string | null};

export function generationVersions(assets: VersionAsset[], runs: VersionRun[]) {
  const cardsByRun = new Map(
    runs.map((run) => [run.id, run.card_id + ':' + (run.series_id || 'original')]),
  );
  const counts = new Map<string, number>(),
    versions = new Map<string, number>();
  for (const asset of assets) {
    if (
      !['output', 'archived', 'deleted'].includes(asset.role) ||
      !asset.run_id ||
      versions.has(asset.run_id)
    )
      continue;
    const cardId = cardsByRun.get(asset.run_id);
    if (!cardId) continue;
    const version = (counts.get(cardId) || 0) + 1;
    counts.set(cardId, version);
    versions.set(asset.run_id, version);
  }
  return versions;
}

export function generationSeries(runs: VersionRun[]) {
  const seriesByCard = new Map<string, Map<string, number>>(),
    result = new Map<string, number>();
  for (const run of runs) {
    let series = seriesByCard.get(run.card_id);
    if (!series) {
      series = new Map();
      seriesByCard.set(run.card_id, series);
    }
    const key = run.series_id || 'original';
    if (!series.has(key)) series.set(key, series.size + 1);
    result.set(run.id, series.get(key)!);
  }
  return result;
}

export function cardShowsLivePreview(
  card: {main_image_id?: string},
  run?: {preview?: string; outputs?: string[]; status?: string},
) {
  return !!(
    !card.main_image_id &&
    run?.preview &&
    !run.outputs?.length &&
    ['running', 'queued'].includes(run.status || '')
  );
}

export function cardMainImage(
  card: {id: string; main_image_id?: string; cleared_output_ids?: string[]},
  runs: (VersionRun & {outputs: string[]; source_asset_id?: string})[],
  assets: (VersionAsset & {id: string})[] = [],
) {
  const recent = runs
    .filter((run) => run.card_id === card.id)
    .slice()
    .reverse();
  const available = new Set(recent.flatMap((run) => run.outputs));
  if (card.main_image_id && available.has(card.main_image_id)) return card.main_image_id;
  if (
    recent[0]?.source_asset_id &&
    !recent[0].outputs.length &&
    available.has(recent[0].source_asset_id) &&
    !card.cleared_output_ids?.includes(recent[0].source_asset_id)
  )
    return recent[0].source_asset_id;
  const active = recent.filter((run) => (run.series_id || null) === (recent[0]?.series_id || null));
  const activeOutputs = new Set(active.flatMap((run) => run.outputs));
  const latest = assets
    .slice()
    .reverse()
    .find(
      (asset) =>
        asset.role === 'output' &&
        activeOutputs.has(asset.id) &&
        !card.cleared_output_ids?.includes(asset.id),
    );
  if (latest)
    return active
      .find((run) => run.id === latest.run_id)
      ?.outputs.find((id) => !card.cleared_output_ids?.includes(id));
  return active.flatMap((run) => run.outputs).find((id) => !card.cleared_output_ids?.includes(id));
}
