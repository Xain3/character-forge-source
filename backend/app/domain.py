from copy import deepcopy
from pydantic import BaseModel, Field, ConfigDict, SecretStr, field_validator, model_validator, StrictBool, StrictInt
from typing import Literal, Any
from .image_export import ExportSettings
from .prompt_variables import values_for

# Compatibility snapshot for code that imports PRESETS. Runtime catalog reads are
# performed by builtin_presets so developer edits are visible without a restart.
import json
from pathlib import Path
try:
    with Path(__file__).with_name('builtin_presets.json').open(encoding='utf-8') as catalog_file:
        PRESETS = {item['id'][8:]: item['revisions'][-1]['preset']['prompt']
                   for item in json.load(catalog_file)['presets'] if not item.get('archived')}
except (OSError, ValueError, KeyError, TypeError, IndexError):
    PRESETS = {}  # The catalog API reports a clear error for missing or invalid files.

DEFAULT_INSTRUCTIONS = 'Preserve the identity of the referenced subject across variations. Respect non-humanoid anatomy. Follow style references without copying their subject. Produce artwork suitable for tabletop role-playing games.'
class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid')

MarkerShape = Literal['diamond', 'circle', 'star', 'triangle', 'heart', 'square', 'cross', 'moon']
MarkerColor = Literal['violet', 'teal', 'gold', 'blue', 'rose', 'green']

class CharacterMarkerIn(Strict):
    shape: MarkerShape
    color: MarkerColor

class PromptReference(Strict):
    field: Literal['description', 'personality', 'instructions', 'card']
    text: str = Field(min_length=1, max_length=20000)


class ModelChoice(Strict):
    provider: str = Field(min_length=1, max_length=120)
    model: str = Field(min_length=1, max_length=256)


class PromptSuggestionIn(Strict):
    target: ModelChoice | None = None
    prompt: str = Field(max_length=20000)
    instructions: str = Field(default='', max_length=2000)
    kind: Literal['image', 'edit', 'shared', 'description', 'personality']
    operation: Literal['edit', 'add', 'replace', 'generate'] | None = None
    references: list[PromptReference] = Field(default_factory=list, max_length=8)
    image: str | None = Field(default=None, max_length=3_000_000, repr=False)

    @model_validator(mode='after')
    def check_operation(self):
        if self.operation in ('add', 'edit') and not self.prompt.strip():
            raise ValueError('This operation requires a draft.')
        if self.operation in ('generate', 'replace') and self.prompt.strip():
            raise ValueError('New prompts must omit the previous draft.')
        return self

class PromptSuggestionOut(Strict):
    prompt: str = Field(min_length=1, max_length=20000)

class FolderNameIn(Strict):
    name: str = Field(min_length=1, max_length=120)

    @field_validator('name', mode='before')
    @classmethod
    def normalize_name(cls, value):
        if isinstance(value, str): value = value.strip()
        return value

class FolderMembershipIn(Strict):
    folder_ids: list[str]
    expected_folder_ids: list[str] | None = None

class FolderDeleteIn(Strict):
    expected_members: list[str]
    expected_shared: list[str]
    delete_item_ids: list[str]
    retain_item_ids: list[str]

class GalleryFolderDeleteReviewIn(FolderDeleteIn):
    folder_id: str = Field(min_length=1)
    expected_version: str | None = None

    @field_validator('expected_members', 'expected_shared', 'delete_item_ids', 'retain_item_ids')
    @classmethod
    def unique_folder_ids(cls, values):
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError('Folder review contains duplicate or empty IDs.')
        return values

class GalleryDeletePreviewIn(Strict):
    asset_ids: list[str] = Field(default_factory=list)
    folder_review: GalleryFolderDeleteReviewIn | None = None

    @field_validator('asset_ids')
    @classmethod
    def unique_assets(cls, values):
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError('Select distinct, non-empty image IDs.')
        return values

class GalleryDeleteApplyIn(GalleryDeletePreviewIn):
    expected_versions: dict[str, str]
    choices: dict[str, dict[str, Literal['preserve', 'remove']]] = Field(default_factory=dict)
    confirmed: StrictBool

class BulkCharacterTrashPreviewIn(Strict):
    project_ids: list[str] = Field(min_length=1)
    folder_review: GalleryFolderDeleteReviewIn | None = None

    @field_validator('project_ids')
    @classmethod
    def unique_projects(cls, values):
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError('Select distinct, non-empty character IDs.')
        return values

class BulkCharacterTrashApplyIn(BulkCharacterTrashPreviewIn):
    expected_version: str = Field(min_length=1)
    detach_ids: list[str]
    confirmed: StrictBool
    snapshot_failure_token: str | None = None

    @field_validator('detach_ids')
    @classmethod
    def unique_detach_ids(cls, values):
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError('Choose distinct boundary characters.')
        return values

class RestoreSourceChainIn(Strict):
    expected_version: str = Field(min_length=1)
    folder_ids: list[str] = Field(default_factory=list)
    confirmed: StrictBool


class RestoreCurrentSourceIn(RestoreSourceChainIn):
    accept_current_source: StrictBool


class RestoreSnapshotIn(RestoreSourceChainIn):
    tag_choices: dict[str, str] = Field(default_factory=dict)


class CharacterCoverIn(Strict):
    asset_id: str | None

class DeveloperSamplesToggleIn(Strict):
    action: Literal['seed', 'remove']
    expected_version: str

class PrimitivePresetIn(Strict):
    title: str = Field(min_length=1, max_length=120)
    prompt: str = Field(min_length=1, max_length=20000)
    provider: str | None = None
    model_override: str | None = Field(default=None, max_length=120)
    workflow_id: str | None = Field(default=None, max_length=120)
    parameters: dict | None = None
    tags: list[str] | None = Field(default=None, max_length=50)
    export_options: ExportSettings | None = None

    @field_validator('provider')
    @classmethod
    def valid_preset_provider(cls, value):
        if value is None:
            return None
        from .model_resolution import is_image_provider
        if not is_image_provider(value):
            raise ValueError(f'Unknown image provider {value!r}.')
        return value

    @field_validator('title', 'prompt')
    @classmethod
    def nonblank_preset_text(cls, value):
        if not value.strip(): raise ValueError('Preset title and prompt cannot be blank.')
        return value

    @field_validator('tags')
    @classmethod
    def normalize_preset_tags(cls, values):
        if values is None: return None
        result, seen = [], set()
        for value in values:
            value = value.strip()
            if not value or len(value) > 40: raise ValueError('Tags must contain 1 to 40 characters.')
            if value.casefold() not in seen:
                result.append(value); seen.add(value.casefold())
        return result

    @model_validator(mode='after')
    def valid_workflow_provider(self):
        from .model_resolution import uses_workflows
        if self.workflow_id and self.provider and not uses_workflows(self.provider):
            raise ValueError('An imported workflow requires the ComfyUI provider.')
        if self.workflow_id and self.provider is None:
            self.provider = 'comfyui'
        return self

class PresetResetProposal(Strict):
    setting: str = Field(min_length=1, max_length=160)
    reason: str = Field(min_length=1, max_length=500)
    action: Literal['inherit', 'replace']
    value: Any = None

    @model_validator(mode='after')
    def valid_reset(self):
        allowed = {'field:title', 'field:prompt', 'field:provider', 'field:model_override', 'field:workflow_id', 'field:tags', 'field:export_options'}
        if self.setting not in allowed and not (self.setting.startswith('parameter:') and self.setting[10:].strip()):
            raise ValueError('Choose a supported preset setting to reset.')
        if not self.reason.strip(): raise ValueError('Explain why the reset is needed.')
        if self.action == 'inherit':
            if self.setting in {'field:title', 'field:prompt'} or self.value is not None:
                raise ValueError('This setting cannot inherit that reset value.')
        else:
            if 'value' not in self.model_fields_set: raise ValueError('A replacement value is required.')
            if self.setting == 'field:provider':
                from .model_resolution import is_image_provider
                if not isinstance(self.value, str) or not is_image_provider(self.value):
                    raise ValueError('Choose a valid replacement provider.')
            if self.setting in {'field:title', 'field:prompt'} and (not isinstance(self.value, str) or not self.value.strip() or len(self.value) > (120 if self.setting == 'field:title' else 20000)):
                raise ValueError('Enter valid replacement text.')
            if self.setting in {'field:model_override', 'field:workflow_id'} and self.value is not None and (not isinstance(self.value, str) or len(self.value) > 120):
                raise ValueError('Enter a valid replacement identifier.')
            if self.setting == 'field:model_override' and isinstance(self.value, str):
                self.value = self.value.strip() or None
            if self.setting == 'field:tags':
                if self.value is None: raise ValueError('Use inherit to clear tags.')
                self.value = PrimitivePresetIn.model_validate({'title': 'Validation', 'prompt': 'Validation', 'tags': self.value}).tags
            if self.setting == 'field:export_options':
                if self.value is None: raise ValueError('Use inherit to clear export options.')
                self.value = ExportSettings.model_validate(self.value).model_dump()
        return self

class PrimitivePresetRevisionIn(PrimitivePresetIn):
    base_revision: int = Field(ge=1, strict=True)
    revision_name: str | None = Field(default=None, max_length=120)
    name: str | None = Field(default=None, max_length=120)
    reset_proposals: list[PresetResetProposal] = Field(default_factory=list, max_length=50)
    catalog_hash: str | None = None
    confirmed: StrictBool = False

    @field_validator('reset_proposals')
    @classmethod
    def unique_reset_settings(cls, values):
        if len({item.setting for item in values}) != len(values): raise ValueError('A revision can propose only one reset per setting.')
        return values

class PresetUpdateIn(Strict):
    revision_name: str | None = Field(default=None, max_length=120)
    base_version: str = Field(min_length=1)
    preset_version: str = Field(min_length=1)
    target_revision: int = Field(ge=1, strict=True)
    selected: list[str] = Field(max_length=1000)
    confirm_resets: StrictBool = False

class BuiltinPresetMutationIn(Strict):
    catalog_hash: str = Field(min_length=1)
    confirmed: StrictBool
    source_revision: int | None = Field(default=None, ge=1, strict=True)

class PresetCleanupIn(Strict):
    base_version: str = Field(min_length=1)
    confirmed: StrictBool

class PresetArchiveIn(Strict):
    base_version: str | None = None
    catalog_hash: str | None = None
    confirmed: StrictBool = False
ProjectField = Literal['description', 'personality', 'instructions']

class ProjectText(Strict):
    description: str = ''
    personality: str = ''
    instructions: str = ''

class ProjectIdentityIn(Strict):
    name: str = Field(min_length=1, max_length=120)
    display_name: str | None = Field(default=None, max_length=30)

    @field_validator('display_name', mode='before')
    @classmethod
    def normalize_display_name(cls, value):
        if isinstance(value, str):
            return ' '.join(value.split()) or None
        return value

class ProjectIn(ProjectIdentityIn, ProjectText):
    pass
class ProjectCreateIn(ProjectIn):
    prompt_values: dict[str, str] = Field(default_factory=dict, exclude=True)
    template_id: str | None = Field(default=None, min_length=1, pattern=r'\S', exclude=True)
class ProjectNameIn(ProjectIdentityIn):
    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value: raise ValueError('Project name cannot be blank.')
        return value
class DuplicateProjectIn(ProjectNameIn):
    include_references: StrictBool
class IndependentVariantIn(ProjectNameIn):
    copy_generated: StrictBool = False
    copy_finished: StrictBool = False
class ProjectInstructionsIn(ProjectText):
    @model_validator(mode='after')
    def require_change(self):
        if not self.model_fields_set:
            raise ValueError('Provide at least one character field.')
        return self
class LinkedDetachIn(Strict):
    expected_version: str = Field(min_length=1)

class InstructionPatchIn(Strict):
    name: str = Field(min_length=1, max_length=120, pattern=r'\S')
    instructions: str

class InstructionPatchEditIn(InstructionPatchIn):
    expected_revision: int = Field(strict=True, ge=1)

class InstructionPatchPreviewIn(Strict):
    mode: Literal['live', 'copy']
    patch_ids: list[str]

    @model_validator(mode='after')
    def check_selection(self):
        if self.mode == 'copy' and not self.patch_ids:
            raise ValueError('Choose a patch to copy.')
        if any(not key.strip() for key in self.patch_ids) or len(set(self.patch_ids)) != len(self.patch_ids):
            raise ValueError('Choose distinct patches.')
        return self

class InstructionPatchApplyIn(InstructionPatchPreviewIn):
    expected_version: str = Field(min_length=1)
    confirmed: StrictBool

class ArchivedCardActionIn(Strict):
    expected_version: str | None = None
    base_version: str | None = None
    disconnect_missing_parent: StrictBool = False
class LinkedItemVisibilityIn(LinkedDetachIn):
    origin_id: str = Field(min_length=1)
    hidden: StrictBool
class LinkedFieldOperationIn(LinkedDetachIn):
    action: Literal['override', 'freeze', 'reset']
    value: Any = None
    @model_validator(mode='after')
    def validate_value_presence(self):
        if self.action == 'override' and 'value' not in self.model_fields_set:
            raise ValueError('An override requires a value.')
        if self.action != 'override' and 'value' in self.model_fields_set:
            raise ValueError('Freeze and reset do not take a value.')
        return self
class LinkedClearIn(LinkedDetachIn):
    confirmed: StrictBool
class PreserveReferenceIn(Strict):
    expected_versions: dict[str, str]
    confirmed: StrictBool
class PreserveReferenceChoiceIn(PreserveReferenceIn):
    choices: dict[str, Literal['preserve', 'remove']] | None = None
class PreserveCardChoiceIn(PreserveReferenceIn):
    choices: dict[str, Literal['preserve', 'remove', 'remove_preserving']] | None = None
class PresetSource(Strict):
    preset_id: str = Field(min_length=1, max_length=200)
    revision: int = Field(ge=1, strict=True)

class CardIn(Strict):
    prompt_values: dict[str, str] = Field(default_factory=dict)

    @model_validator(mode='after')
    def keep_prompt_values(self):
        from .model_resolution import is_custom_provider_id
        if (self.provider == 'google' or is_custom_provider_id(self.provider)) and 'parameters' not in self.model_fields_set:
            self.parameters = {}
        self.prompt_values = values_for(self.prompt, self.prompt_values)
        return self

    title: str = Field(min_length=1, max_length=120)
    prompt: str = ''
    provider: str = 'openai'
    parameters: dict = Field(default_factory=lambda: {'n': 1, 'size': 'auto', 'quality': 'auto', 'complexity': 'high', 'background': 'auto', 'output_format': 'webp', 'output_compression': 100})
    workflow_id: str | None = None
    parent_id: str | None = None
    model_override: str | None = Field(default=None, max_length=120)
    tags: list[str] = Field(default_factory=list, max_length=50)
    export_options: ExportSettings | None = None
    preset_source: PresetSource | None = None
    @field_validator('provider')
    @classmethod
    def valid_card_provider(cls, value):
        from .model_resolution import is_image_provider
        if not is_image_provider(value):
            raise ValueError(f'Unknown image provider {value!r}.')
        return value
    @field_validator('tags')
    @classmethod
    def normalize_tags(cls, values):
        result = []
        seen = set()
        for value in values:
            value = value.strip()
            if not value or len(value) > 40: raise ValueError('Tags must contain 1 to 40 characters.')
            if value.casefold() not in seen:
                result.append(value)
                seen.add(value.casefold())
        return result
    @field_validator('model_override', mode='before')
    @classmethod
    def normalize_model(cls, value):
        return value.strip() or None if isinstance(value, str) else value
class ProjectExportIn(Strict):
    card_options: dict[str, ExportSettings]
    excluded_card_ids: list[str] = Field(default_factory=list)
    included_asset_ids: list[str] | None = None
    include_unassigned: StrictBool = True
class GalleryBatchIn(Strict):
    asset_ids: list[str] = Field(min_length=1, max_length=1000)
    @field_validator('asset_ids')
    @classmethod
    def unique_assets(cls, values):
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError('Select distinct, non-empty image IDs.')
        return values

ReferenceRole = Literal['source', 'character', 'style', 'composition']

class ReuseGalleryAssetIn(Strict):
    role: ReferenceRole
    target_card_id: str | None = None
    expected_version: str | None = None
    remove_reference_ids: list[str] = Field(default_factory=list, max_length=100)

    @field_validator('remove_reference_ids')
    @classmethod
    def unique_removal_ids(cls, values):
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError('Choose distinct references to remove.')
        return values

class GalleryExportIn(GalleryBatchIn):
    options: ExportSettings | None = None
class TemplateIn(Strict):
    name: str = Field(min_length=1, max_length=120)
    project_id: str
    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value: raise ValueError('Card set name cannot be blank.')
        return value
class SavedSource(Strict):
    saved_card_id: str = Field(min_length=1)
    revision: int = Field(ge=1, strict=True)
class CardEditIn(CardIn):
    base_version: str | None = None
    saved_revision: int | None = Field(default=None, ge=1, strict=True)
class LinkedCardCreateIn(CardIn):
    expected_version: str = Field(min_length=1)
class LinkedCardEditIn(LinkedCardCreateIn):
    base_version: str | None = None
    saved_revision: int | None = Field(default=None, ge=1, strict=True)
class CardExportOptionsIn(ExportSettings):
    base_version: str | None = None
class TemplateCardIn(CardIn):
    saved_source: SavedSource | None = None
    id: str = Field(min_length=1)
    @field_validator('id')
    @classmethod
    def valid_id(cls, value):
        if not value.strip(): raise ValueError('Card ID cannot be blank.')
        return value
class TemplateDraftIn(Strict):
    name: str = Field(min_length=1, max_length=120)
    cards: list[TemplateCardIn]
    create_saved_card_ids: list[str] = Field(default_factory=list)
    character_card_ids: list[str] = Field(default_factory=list)
    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value: raise ValueError('Card set name cannot be blank.')
        return value
class TemplateUpdateIn(TemplateDraftIn):
    base_revision: int | None = Field(default=None, ge=1, strict=True)
    revision_name: str | None = Field(default=None, max_length=120)
class SavedCardIn(Strict):
    card_id: str
    include_connection: StrictBool
    title: str | None = Field(default=None, min_length=1, max_length=120)
    @field_validator('title', mode='before')
    @classmethod
    def normalize_title(cls, value):
        return value.strip() if isinstance(value, str) else value
class SavedDraftIn(Strict):
    card: CardIn
    card_id: str | None = None
    base_card_version: str | None = None
    include_connection: StrictBool = False
    parent_title: str | None = Field(default=None, max_length=120)
    project_id: str | None = None
    expected_version: str | None = None
    saved_title: str | None = Field(default=None, min_length=1, max_length=120)
    @field_validator('saved_title', mode='before')
    @classmethod
    def normalize_saved_title(cls, value):
        return value.strip() if isinstance(value, str) else value
class SavedRevisionIn(SavedDraftIn):
    base_revision: int = Field(ge=1, strict=True)
    source_revision: int = Field(ge=1, strict=True)
    allow_stale: StrictBool = False
    revision_name: str | None = Field(default=None, max_length=120)
    name: str | None = Field(default=None, max_length=120)
class SavedRestoreIn(Strict):
    base_revision: int = Field(ge=1, strict=True)
class SavedAddIn(Strict):
    prompt_values: dict[str, str] = Field(default_factory=dict)
    revision: int | None = Field(default=None, ge=1, strict=True)
    expected_version: str | None = None
class BatchCardsIn(Strict):
    card_ids: list[str] = Field(min_length=1)
    expected_version: str | None = None
class BatchSaveCardsIn(BatchCardsIn):
    include_connection: StrictBool
class BatchSaveDecision(Strict):
    card_id: str
    action: Literal['new', 'revision', 'skip']
    base_card_version: str = Field(min_length=1)
    source: SavedSource | None = None
    latest_revision: int | None = Field(default=None, ge=1, strict=True)
    source_archived: StrictBool = False
    allow_stale: StrictBool = False
class BatchSaveReviewIn(Strict):
    decisions: list[BatchSaveDecision] = Field(min_length=1)
    include_connection: StrictBool
    expected_version: str | None = None
class BatchExportOptionsIn(BatchCardsIn):
    export_options: ExportSettings | None = None
    base_versions: dict[str, str] | None = None
class TemplateApplyIn(BatchCardsIn):
    prompt_values: dict[str, str] = Field(default_factory=dict)
    revision: int = Field(ge=1, strict=True)
class TemplateSavedCardsIn(BatchCardsIn):
    revision: int = Field(ge=1, strict=True)
class BatchTemplateIn(BatchCardsIn):
    name: str = Field(min_length=1, max_length=120)
    parent_policy: Literal['include', 'disconnect', 'require_selected']
    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value: raise ValueError('Card set name cannot be blank.')
        return value
class ClearPreviewIn(Strict):
    output_ids: list[str] = Field(min_length=1)
class MainImageIn(Strict):
    asset_id: str
class SavedTagRemovalIn(Strict):
    tag: str = Field(min_length=1, max_length=40)
    expected_revisions: dict[str, StrictInt] = Field(min_length=1)

class BatchTagIn(BatchCardsIn):
    tag: str
    action: Literal['add', 'remove'] = 'add'
    @field_validator('tag')
    @classmethod
    def normalize_tag(cls, value):
        value = value.strip()
        if not value or len(value) > 40: raise ValueError('Tags must contain 1 to 40 characters.')
        return value
class HistoryVisibilityIn(Strict):
    run_ids: list[str] = Field(min_length=1)

class RunIn(Strict):
    card_ids: list[str] = Field(min_length=1)
    pipeline: bool = False
    missing_only: bool = False
class RevisionIn(Strict):
    review_version: str | None = Field(default=None, pattern='^[0-9a-f]{64}$')
    replacement: ModelChoice | None = None
    asset_id: str
    feedback: str = Field(min_length=1)
    request_only: bool = False
    @field_validator('feedback')
    @classmethod
    def normalize_feedback(cls, value):
        value = value.strip()
        if not value: raise ValueError('Enter edit instructions.')
        return value
class WorkflowIn(Strict):
    name: str = Field(min_length=1)
    graph: dict
    mappings: dict = Field(default_factory=dict)
    outputs: list[str] = Field(min_length=1)
class CustomProviderIn(Strict):
    """A user-configured endpoint. The key is write-only and never returned."""
    name: str = Field(min_length=1, max_length=80)
    connection_type: Literal['openai_compatible'] = 'openai_compatible'
    network: Literal['local', 'remote']
    base_url: str = Field(min_length=1, max_length=2000)
    auth: Literal['none', 'api_key'] = 'none'
    api_key: SecretStr | None = None
    remove_api_key: StrictBool = False
    text_model: str = Field(default='', max_length=120)
    text_image_input: StrictBool = False
    generation_model: str = Field(default='', max_length=120)
    editing_model: str = Field(default='', max_length=120)
    enabled: StrictBool = True

    @field_validator('name', 'text_model', 'generation_model', 'editing_model')
    @classmethod
    def printable_text(cls, value):
        value = value.strip()
        if not value.isprintable():
            raise ValueError('Names and model identifiers must not contain control characters.')
        return value

    @field_validator('api_key')
    @classmethod
    def usable_key(cls, value):
        if value is None:
            return None
        key = value.get_secret_value().strip()
        if not key:
            return None
        # Header values must be single-line ASCII; the message never echoes the key.
        if len(key) > 4000 or not (key.isascii() and key.isprintable()) or ' ' in key:
            raise ValueError('API keys must be printable ASCII without spaces.')
        return SecretStr(key)

    @model_validator(mode='after')
    def configured_models(self):
        if not self.name:
            raise ValueError('Enter a provider name.')
        if not (self.text_model or self.generation_model or self.editing_model):
            raise ValueError('Enter at least one text, image generation or image editing model.')
        if self.text_image_input and not self.text_model:
            raise ValueError('Image inspiration requires a text model.')
        return self

class SettingsIn(Strict):
    prompt_target: ModelChoice | None = None
    new_card_provider: str = Field(default='openai', max_length=120)
    comfyui_workflow: str | None = Field(default=None, min_length=1, max_length=120)
    instructions: str
    comfyui_url: str = 'http://127.0.0.1:8188'
    google_model: str | None = Field(default=None, max_length=120)
    openai_model: str | None = Field(default=None, max_length=120)
    open_character_on_startup: bool = True
    startup_page: Literal['home', 'last_opened', 'last_edited'] | None = None
    default_export_format: Literal['original', 'png', 'jpeg', 'webp'] = 'original'
    sidebar_order: Literal['images_first', 'instructions_first', 'hybrid'] = 'hybrid'
    template_count_placement: Literal['right', 'below'] = 'right'
    reference_limits: dict[ReferenceRole, int | None] | None = Field(
        default=None, exclude=True
    )
    total_reference_limit: int | None = Field(default=None, ge=0, exclude=True)

    @field_validator('reference_limits')
    @classmethod
    def nonnegative_reference_limits(cls, value):
        if value is not None and any(
            limit is not None and limit < 0 for limit in value.values()
        ):
            raise ValueError('Reference limits must be non-negative.')
        return value

    @field_validator('new_card_provider')
    @classmethod
    def known_new_card_provider(cls, value):
        from .model_resolution import is_custom_provider_id
        if value not in ('openai', 'comfyui', 'google') and not is_custom_provider_id(value):
            raise ValueError('Choose a supported provider for new cards.')
        return value

    @field_validator('openai_model', 'google_model', mode='before')
    @classmethod
    def normalize_model(cls, value):
        return value.strip() or None if isinstance(value, str) else value
class ModelPreferenceIn(Strict):
    provider: str
    model_id: str
    active: StrictBool
    alias: str = Field(default='', max_length=120)
    @field_validator('alias')
    @classmethod
    def normalize_alias(cls, value):
        return value.strip()
class ModelPreferencesIn(Strict):
    models: list[ModelPreferenceIn]
class FinishIn(Strict):
    size: int = Field(default=512, ge=64, le=2048)
    zoom: float = Field(default=1, ge=1, le=5)
    x: float = Field(default=0.5, ge=0, le=1)
    y: float = Field(default=0.5, ge=0, le=1)
    circular: bool = True
    frame_color: str = '#d1a755'
    frame_width: int = Field(default=12, ge=0, le=100)
    frame_id: str | None = None
    format: Literal['png', 'webp'] = 'png'

def validate_graph(cards):
    parents = {c['id']: c.get('parent_id') for c in cards}
    if len(parents) != len(cards): raise ValueError('Card IDs must be unique.')
    for start in parents:
        seen = set()
        cur = start
        while cur:
            if cur in seen: raise ValueError('Card dependencies must not contain a cycle.')
            if cur not in parents: raise ValueError('Parent card must belong to this project.')
            seen.add(cur)
            cur = parents[cur]

def assemble(*parts: str):
    return '\n\n'.join(part for part in parts if part.strip())

def project_prompt(instructions, project, card, feedback=''):
    return assemble(instructions, project.get('description', ''), project.get('personality', ''),
                    project.get('instructions', ''), card, feedback)

def map_workflow(workflow, prompt, images, parameters):
    graph = deepcopy(workflow['graph'])
    for key, target in workflow['mappings'].items():
        node, field = target
        if node not in graph or field not in graph[node]['inputs']:
            raise ValueError(f'Invalid mapping: {key}')
        if key == 'prompt': value = prompt
        elif key.startswith('param:'):
            name = key[6:]
            if name not in parameters: continue
            value = parameters[name]
        else:
            if key not in images: raise ValueError(f'Workflow requires an image for {key}.')
            value = images[key]
        graph[node]['inputs'][field] = value
    return graph


class CharacterTagAssignment(Strict):
    version: str
    project_id: str
    names: list[str]


class CharacterTagRename(Strict):
    version: str
    name: str
    merge_into: str | None = None


class CharacterTagDelete(Strict):
    version: str
