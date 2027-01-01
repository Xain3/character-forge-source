import {createContext} from 'react';
import type {
  Asset,
  Card,
  ModelChoice,
  ProviderInfo,
  StudioSettings,
} from '../workspace/workspaceTypes';

export const ModelContext = createContext<{
  settings: Partial<StudioSettings>;
  providers: ProviderInfo[];
  developerMode: boolean;
  referencesForCard?: (id: string) => Asset[];
  editCard?: (card: Card) => void;
}>({settings: {}, providers: [], developerMode: false});

// User-configured providers have generated ids, which remain recognizable after removal.
export const isCustomProvider = (id?: string | null) => !!id?.startsWith('custom-');

export const providerLabel = (provider: ProviderInfo) =>
  provider.custom ? `${provider.name} (${provider.endpoint_label})` : provider.name;

export function customImageProviders(providers: ProviderInfo[], current?: string | null) {
  return providers.filter(
    (p) =>
      p.custom &&
      (p.operation_models?.image_generation || p.operation_models?.image_editing) &&
      (p.configured || p.id === current),
  );
}

export function writingChoices(providers: ProviderInfo[]) {
  return providers.flatMap((p) =>
    (p.prompt_models || []).map((model) => ({
      target: {provider: p.id, model: model.id},
      label: [p.id === 'openai' ? 'OpenAI' : providerLabel(p), model.label].join(' · '),
      images: model.image_input,
      reason: model.availability_reason,
      server: p.prompt_model === model.id,
    })),
  );
}

export const choiceKey = (target?: ModelChoice | null) =>
  target ? JSON.stringify([target.provider, target.model]) : '';
export function writingSelection(providers: ProviderInfo[], target?: ModelChoice | null) {
  const choices = writingChoices(providers);
  const selected = choices.find((c) =>
    target ? choiceKey(c.target) === choiceKey(target) : c.server,
  );
  return {choices, selected};
}

export function imageDefault(
  provider: ProviderInfo | undefined,
  settings: Partial<StudioSettings>,
  editing = false,
) {
  const selected =
    provider?.id === 'google'
      ? settings.google_model
      : provider?.id === 'openai'
        ? settings.openai_model
        : null;
  // Custom providers can assign a different model to requests with reference images.
  const edit = editing ? provider?.operation_models?.image_editing : undefined;
  return selected || edit || provider?.default_model || provider?.model;
}
