import {useRef, useState} from 'react';
import type {TFunction} from 'i18next';
import {defaultExportOptions} from '../assets/imageExport';
import type {PrimitivePreset, PrimitivePresetContent} from './PrimitivePresets';
import type {Card, StudioSettings} from '../../workspace/workspaceTypes';

export function useCardDraft({
  customPresets,
  presets,
  settings,
  defaultModel,
  openaiParameterDefaults,
  setModal,
  t,
}: {
  customPresets: PrimitivePreset[];
  presets: Record<string, string>;
  settings: StudioSettings;
  defaultModel: () => string;
  openaiParameterDefaults: (id: string) => Record<string, unknown>;
  setModal: (modal: string | null) => void;
  t: TFunction;
}) {
  const [card, setCard] = useState<Card | null>(null);
  const [preset, setPreset] = useState('Pose');
  const [params, setParams] = useState('{}');
  const presetDraftBaseline = useRef('');
  const duplicatePresetDraft = useRef(false);
  function presetValues(key: string) {
    const matched = key.startsWith('custom:')
      ? customPresets.find((item) => !item.builtin && item.id === key.slice(7))
      : customPresets.find((item) => item.builtin && item.id === 'builtin:' + key);
    const content: PrimitivePresetContent = matched?.preset || {
      title: key,
      prompt: presets[key] || '',
    };
    const provider =
        content.provider ||
        (content.workflow_id
          ? 'comfyui'
          : content.model_override
            ? 'openai'
            : settings.new_card_provider || 'openai'),
      model_override = content.model_override || null,
      workflow_id = content.workflow_id || null;
    const defaults =
      provider === 'openai'
        ? openaiParameterDefaults(model_override || settings.openai_model || defaultModel())
        : {};
    return {
      title: content.title,
      prompt: content.prompt,
      provider,
      model_override,
      workflow_id,
      parameters: {...defaults, ...(content.parameters || {})},
      tags: content.tags || [],
      export_options: content.export_options
        ? {...defaultExportOptions, ...content.export_options}
        : null,
      preset_source: matched
        ? {preset_id: matched.id, revision: matched.revision}
        : Object.hasOwn(presets, key)
          ? {preset_id: 'builtin:' + key, revision: 1}
          : null,
    };
  }
  function presetSnapshot(value: Card, parameters: string) {
    let parsed: unknown = parameters;
    try {
      parsed = JSON.parse(parameters);
    } catch {}
    return JSON.stringify({
      title: value.title,
      prompt: value.prompt,
      provider: value.provider,
      model_override: value.model_override || null,
      workflow_id: value.workflow_id || null,
      parameters: parsed,
      tags: value.tags || [],
      export_options: value.export_options || null,
    });
  }
  function newCard() {
    const available = preset.startsWith('custom:')
      ? customPresets.some(
          (item) => !item.builtin && !item.archived && 'custom:' + item.id === preset,
        )
      : Object.hasOwn(presets, preset);
    const firstCustom = customPresets.find((item) => !item.builtin && !item.archived);
    const key = available
      ? preset
      : Object.keys(presets)[0] || (firstCustom ? 'custom:' + firstCustom.id : '');
    const values = presetValues(key);
    const next: Card = {id: '', parent_id: null, ...values};
    const parameters = JSON.stringify(values.parameters, null, 2);
    setPreset(key);
    setCard(next);
    setParams(parameters);
    duplicatePresetDraft.current = false;
    presetDraftBaseline.current = presetSnapshot(next, parameters);
    setModal('card');
  }
  function duplicateCard(source: Card) {
    const {
      id,
      created,
      cleared_output_ids,
      main_image_id,
      provenance,
      saved_source,
      saved_status,
      edit_version,
      linked,
      ...content
    } = source;
    const next: Card = {...content, id: ''};
    const parameters = JSON.stringify(next.parameters, null, 2);
    setPreset('original:' + id);
    setCard(next);
    setParams(parameters);
    duplicatePresetDraft.current = true;
    presetDraftBaseline.current = presetSnapshot(next, parameters);
    setModal('card');
  }
  function changeStartingPreset(key: string) {
    if (!card) return;
    const values = presetValues(key);
    const next = {...card, ...values};
    const parameters = JSON.stringify(values.parameters, null, 2);
    const preview =
      values.prompt +
      '\n\n' +
      JSON.stringify(
        {
          provider: values.provider,
          model: values.model_override,
          workflow: values.workflow_id,
          parameters: values.parameters,
          tags: values.tags,
          export_options: values.export_options,
        },
        null,
        2,
      );
    if (
      (duplicatePresetDraft.current ||
        presetSnapshot(card, params) !== presetDraftBaseline.current) &&
      !window.confirm(t('workspace.replacePresetDraft', {title: values.title, prompt: preview}))
    )
      return;
    setPreset(key);
    setCard(next);
    setParams(parameters);
    duplicatePresetDraft.current = false;
    presetDraftBaseline.current = presetSnapshot(next, parameters);
  }
  function editCard(c: Card) {
    const {
      cleared_output_ids,
      main_image_id,
      provenance,
      saved_source,
      saved_status,
      edit_version,
      ...editable
    } = c;
    setCard({...editable, edit_version});
    setParams(JSON.stringify(c.parameters, null, 2));
    setModal('card');
  }
  return {
    card,
    setCard,
    preset,
    params,
    setParams,
    newCard,
    duplicateCard,
    changeStartingPreset,
    editCard,
  };
}
