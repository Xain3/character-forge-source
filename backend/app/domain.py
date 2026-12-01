from copy import deepcopy
from pydantic import BaseModel, Field, ConfigDict, field_validator, StrictBool
from typing import Literal
from .image_export import ExportSettings

PRESETS = {
    'Pose': 'Show the same character in a dynamic action pose. Preserve identity, anatomy, proportions, and signature details. Adapt naturally to non-humanoid anatomy.',
    'Expression': 'Create an expressive close-up of the same subject. Convey fierce determination while preserving the subject’s identity and anatomy.',
    'Equipment': 'Show the same character wearing travel gear and carrying a new weapon appropriate to their anatomy. Preserve identity and artistic style.',
    'Transformation': 'Depict an undead version of the same subject. Preserve recognizable anatomy and signature features.',
    'Portrait': 'Create a polished character portrait suitable for a tabletop role-playing game. Keep the entire face and distinctive features visible.',
    'Framed token': 'Create centered character art for a circular VTT token. Keep important features within the central circle; use a transparent background.',
    'Top-down token': 'Create a directly overhead, orthographic full-body VTT token. Show the subject’s natural anatomy and equipment. Transparent background, no ground shadow.',
    'Miniature': 'Render the subject as a beautifully painted tabletop miniature, with a readable silhouette and clear equipment. This is 2D artwork.',
}
DEFAULT_INSTRUCTIONS = 'Preserve the identity of the referenced subject across variations. Respect non-humanoid anatomy. Follow style references without copying their subject. Produce artwork suitable for tabletop role-playing games.'
class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid')

class PrimitivePresetIn(Strict):
    title: str = Field(min_length=1, max_length=120)
    prompt: str = Field(min_length=1, max_length=20000)
    provider: Literal['openai', 'comfyui'] | None = None
    model_override: str | None = Field(default=None, max_length=120)
    workflow_id: str | None = Field(default=None, max_length=120)
    parameters: dict | None = None

    @field_validator('title', 'prompt')
    @classmethod
    def nonblank_preset_text(cls, value):
        if not value.strip(): raise ValueError('Preset title and prompt cannot be blank.')
        return value

class PrimitivePresetRevisionIn(PrimitivePresetIn):
    base_revision: int = Field(ge=1, strict=True)

class PresetUpdateIn(Strict):
    base_version: str = Field(min_length=1)
    target_revision: int = Field(ge=1, strict=True)
    selected: list[str] = Field(max_length=1000)
class ProjectIn(Strict):
    name: str = Field(min_length=1, max_length=120)
    instructions: str = ''
class ProjectNameIn(Strict):
    name: str = Field(min_length=1, max_length=120)
    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value: raise ValueError('Project name cannot be blank.')
        return value
class DuplicateProjectIn(ProjectNameIn):
    include_references: StrictBool
class ProjectInstructionsIn(Strict):
    instructions: str
class PresetSource(Strict):
    preset_id: str = Field(min_length=1, max_length=200)
    revision: int = Field(ge=1, strict=True)

class CardIn(Strict):
    title: str = Field(min_length=1, max_length=120)
    prompt: str = ''
    provider: Literal['openai', 'comfyui'] = 'openai'
    parameters: dict = Field(default_factory=lambda: {'n': 1, 'size': 'auto', 'quality': 'auto', 'complexity': 'high', 'background': 'auto', 'output_format': 'webp', 'output_compression': 100})
    workflow_id: str | None = None
    parent_id: str | None = None
    model_override: str | None = Field(default=None, max_length=120)
    tags: list[str] = Field(default_factory=list, max_length=50)
    export_options: ExportSettings | None = None
    preset_source: PresetSource | None = None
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
class TemplateIn(Strict):
    name: str = Field(min_length=1, max_length=120)
    project_id: str
    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value: raise ValueError('Template name cannot be blank.')
        return value
class SavedSource(Strict):
    saved_card_id: str = Field(min_length=1)
    revision: int = Field(ge=1, strict=True)
class CardEditIn(CardIn):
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
    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value: raise ValueError('Template name cannot be blank.')
        return value
class TemplateUpdateIn(TemplateDraftIn):
    base_revision: int | None = Field(default=None, ge=1, strict=True)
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
class SavedRevisionIn(SavedDraftIn):
    base_revision: int = Field(ge=1, strict=True)
    source_revision: int = Field(ge=1, strict=True)
    allow_stale: StrictBool = False
class SavedRestoreIn(Strict):
    base_revision: int = Field(ge=1, strict=True)
class SavedAddIn(Strict):
    revision: int | None = Field(default=None, ge=1, strict=True)
class BatchCardsIn(Strict):
    card_ids: list[str] = Field(min_length=1)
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
class BatchExportOptionsIn(BatchCardsIn):
    export_options: ExportSettings | None = None
    base_versions: dict[str, str] | None = None
class TemplateSavedCardsIn(BatchCardsIn):
    revision: int = Field(ge=1, strict=True)
class BatchTemplateIn(BatchCardsIn):
    name: str = Field(min_length=1, max_length=120)
    parent_policy: Literal['include', 'disconnect', 'require_selected']
    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = value.strip()
        if not value: raise ValueError('Template name cannot be blank.')
        return value
class ClearPreviewIn(Strict):
    output_ids: list[str] = Field(min_length=1)
class MainImageIn(Strict):
    asset_id: str
class BatchTagIn(BatchCardsIn):
    tag: str
    action: Literal['add', 'remove'] = 'add'
    @field_validator('tag')
    @classmethod
    def normalize_tag(cls, value):
        value = value.strip()
        if not value or len(value) > 40: raise ValueError('Tags must contain 1 to 40 characters.')
        return value
class RunIn(Strict):
    card_ids: list[str] = Field(min_length=1)
    pipeline: bool = False
    missing_only: bool = False
class RevisionIn(Strict):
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
class SettingsIn(Strict):
    instructions: str
    comfyui_url: str = 'http://127.0.0.1:8188'
    openai_model: str | None = Field(default=None, max_length=120)
    open_character_on_startup: bool = True
    startup_page: Literal['home', 'last_opened', 'last_edited'] | None = None
    default_export_format: Literal['original', 'png', 'jpeg', 'webp'] = 'original'
    template_count_placement: Literal['right', 'below'] = 'right'
    @field_validator('openai_model', mode='before')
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

def assemble(instructions, project, card, feedback=''):
    return '\n\n'.join(x for x in [instructions, project, card, feedback] if x.strip())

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
