import type {SavedLink} from '../features/cards/savedCards';
import type {Marker} from '../features/projects/CharacterMarker';
import type {ImageExportOptions} from '../features/assets/imageExport';
import type {ReferenceRole} from '../features/assets/referenceCapacity';
import type {CharacterSummary} from '../features/projects/CharacterLibrary';
import type {CharacterNames} from '../features/projects/characterNames';

export type Card = SavedLink & {
  id: string;
  created?: string;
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
  cleared_output_ids?: string[];
  main_image_id?: string;
  provenance?: unknown;
  linked?: {
    origin_id: string;
    inherited: boolean;
    provenance: {
      owner: string;
      mode: string;
      fields?: Record<string, {owner: string; mode: string}>;
    };
  };
};
export type StartupPage = 'home' | 'last_opened' | 'last_edited';
export type ModelChoice = {provider: string; model: string};
export type StudioSettings = {
  new_card_provider?: string;
  comfyui_workflow?: string | null;
  prompt_target?: ModelChoice | null;
  instructions: string;
  comfyui_url: string;
  openai_model: string | null;
  google_model?: string | null;
  open_character_on_startup: boolean;
  startup_page?: StartupPage | null;
  default_export_format?: ImageExportOptions['format'];
  sidebar_order?: 'images_first' | 'instructions_first' | 'hybrid';
  template_count_placement?: 'right' | 'below';
  reference_limits?: Partial<Record<ReferenceRole, number | null>>;
  total_reference_limit?: number | null;
};
export type OperationAvailability = {
  available: boolean;
  reason: string | null;
};
export type ModelInfo = {
  id: string;
  label: string;
  alias?: string;
  catalogued: boolean;
  status?: 'current' | 'retiring' | 'deprecated';
  active?: boolean;
  availability_reason?: string | null;
  capabilities: Record<string, unknown>;
  parameters: Record<
    string,
    {
      type?: string;
      format?: string;
      pattern?: string;
      default?: unknown;
      minimum?: number;
      maximum?: number;
      values?: unknown[];
      description?: string;
      target?: string[];
      requires?: {parameter: string; values: unknown[]};
    }
  >;
};
export type ProviderInfo = {
  id: string;
  name: string;
  configured: boolean;
  available?: boolean;
  availability_reason?: string | null;
  operations?: Partial<
    Record<
      'text_output' | 'text_with_image_input' | 'image_generation' | 'image_editing',
      OperationAvailability
    >
  >;
  model?: string;
  default_model?: string | null;
  prompt_model?: string | null;
  prompt_models?: {
    id: string;
    label: string;
    image_input: boolean;
    availability_reason: string | null;
  }[];
  prompt_capabilities?: Record<string, unknown>;
  models?: ModelInfo[];
  custom_model_parameters?: ModelInfo['parameters'];
  workflows?: ModelInfo[];
  custom?: boolean;
  endpoint_label?: string;
  operation_models?: Partial<
    Record<'text_output' | 'text_with_image_input' | 'image_generation' | 'image_editing', string>
  >;
};
export type ProjectSummary = CharacterSummary;
export type Asset = {
  asset_id?: string;
  id: string;
  role: string;
  name: string;
  path: string;
  run_id?: string;
  source_id?: string;
  image_tag_ids?: string[];
  card_id?: string;
  linked?: {origin_id: string; inherited: boolean};
};
export type Run = {
  id: string;
  card_id: string;
  title: string;
  status: string;
  message: string;
  outputs: string[];
  selected: string | null;
  snapshot: unknown;
  created?: string;
  percent?: number;
  preview?: string;
  preview_version?: number;
  series_id?: string | null;
  source_asset_id?: string;
  origin?: 'upload';
  active_run_ids_at_upload?: string[];
};
export type ProjectField = 'description' | 'personality' | 'instructions';
export type Project = CharacterNames & {
  id: string;
  linked_children?: number;
  linked_dependents?: {id: string; name: string; marker?: Marker; trashed?: boolean}[];
  linked_hidden?: Record<'cards' | 'references', {id: string; name: string | null}[]>;
  description?: string;
  personality?: string;
  marker?: Marker;
  instructions: string;
  cards: Card[];
  archived_cards?: Card[];
  assets: Asset[];
  reference_order?: string[];
  reference_links?: (Asset & {asset_id: string})[];
  runs: Run[];
  cleared_run_ids?: string[];
  variant?: {parent_id: string; mode: 'independent' | 'linked'; fields?: Record<string, unknown>};
  linked_version?: string;
  linked_fields?: Record<string, {owner: string; mode: string}>;
};
export type Workflow = {
  id: string;
  name: string;
  graph: Record<string, {class_type: string; inputs: Record<string, unknown>}>;
  mappings: Record<string, string[]>;
  outputs: string[];
};
