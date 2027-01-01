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

export function writingChoices(providers: ProviderInfo[]) {
  return providers.flatMap((p) =>
    (p.prompt_models || []).map((model) => ({
      target: {provider: p.id, model: model.id},
      label: [p.id === 'openai' ? 'OpenAI' : p.name, model.label].join(' · '),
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
) {
  const selected =
    provider?.id === 'google'
      ? settings.google_model
      : provider?.id === 'openai'
        ? settings.openai_model
        : null;
  return selected || provider?.default_model || provider?.model;
}
