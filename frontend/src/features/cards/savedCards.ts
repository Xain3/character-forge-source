import type {ImageExportOptions} from '../assets/imageExport';
export type SavedSource = {saved_card_id: string; revision: number};
export type SavedStatus = {
  overridden: boolean;
  outdated: boolean;
  archived: boolean;
  missing?: boolean;
  latest_revision?: number;
};
export type SavedLink = {
  prompt_values?: Record<string, string>;
  saved_source?: SavedSource | null;
  saved_status?: SavedStatus | null;
  edit_version?: string;
};
export type SavedCopy = SavedLink & {
  id: string;
  title: string;
  prompt: string;
  provider: string;
  parameters: Record<string, unknown>;
  workflow_id: string | null;
  parent_id: string | null;
  model_override?: string | null;
  tags?: string[];
  export_options?: ImageExportOptions | null;
  preset_source?: {preset_id: string; revision: number} | null;
};
export type SavedRevision = {
  revision: number;
  name?: string | null;
  card: SavedCopy;
  created?: string;
  connection_metadata?: {parent_card: {title: string}} | null;
};
export type SavedDetail = {
  id: string;
  card: SavedCopy;
  revision: number;
  revisions: SavedRevision[];
  archived: boolean;
  connection_metadata?: {parent_card: {title: string}} | null;
};
export type LibraryApi = (path: string, method?: string, body?: unknown) => Promise<unknown>;
export function cardContent(card: SavedCopy) {
  return {
    ...(card.prompt_values ? {prompt_values: card.prompt_values} : {}),
    title: card.title,
    prompt: card.prompt || '',
    provider: card.provider,
    parameters: card.parameters || {},
    workflow_id: card.workflow_id ?? null,
    parent_id: card.parent_id ?? null,
    model_override: card.model_override ?? null,
    tags: card.tags || [],
    export_options: card.export_options ?? null,
    preset_source: card.preset_source ?? null,
  };
}
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, item]) => [key, sorted(item)]),
        )
      : value;
export const sameContent = (a: SavedCopy, b: SavedCopy) =>
  JSON.stringify(sorted({...cardContent(a), parent_id: null, prompt_values: undefined})) ===
  JSON.stringify(sorted({...cardContent(b), parent_id: null, prompt_values: undefined}));
export function copyStatus(card: SavedCopy, source?: SavedDetail): SavedStatus | undefined {
  if (!card.saved_source) return;
  if (!source) return card.saved_status || undefined;
  const original = source.revisions?.find((item) => item.revision === card.saved_source?.revision);
  return {
    overridden: !!original && !sameContent(card, original.card),
    outdated: card.saved_source.revision < (source.revision || 1),
    archived: source.archived,
    missing: !original,
  };
}
