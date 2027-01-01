import i18n from '../../i18n/i18n';
import {incompatibleParameters} from '../../shared/modelParameters';
import {imageDefault, isCustomProvider, providerLabel} from '../../shared/modelChoices';
import type {
  Asset,
  Card,
  Project,
  ProviderInfo,
  StudioSettings,
} from '../../workspace/workspaceTypes';

// Mirror submit(): a reused parent supplies its selected output and ends that branch.
export function cardsToGenerate(
  project: Pick<Project, 'cards' | 'runs' | 'assets'>,
  ids: string[],
  pipeline: boolean,
  missingOnly: boolean,
) {
  const existing = new Set<string>();
  if (missingOnly) {
    const assets = new Set(project.assets.map((a) => a.id));
    for (const run of project.runs) {
      if (run.outputs.some((id) => assets.has(id))) existing.add(run.card_id);
    }
  }
  const selected = new Set(ids.filter((id) => !existing.has(id)));
  if (pipeline) {
    const parents = new Map(project.cards.map((c) => [c.id, c.parent_id]));
    for (const id of selected) {
      const parent = parents.get(id);
      if (parent && !existing.has(parent)) selected.add(parent);
    }
  }
  return project.cards.filter((card) => selected.has(card.id));
}

export function cardTarget(
  card: Card,
  settings: Partial<StudioSettings>,
  providers: ProviderInfo[],
  references: Asset[],
  pipeline = false,
) {
  const provider = providers.find((p) => p.id === card.provider);
  const workflow = card.provider === 'comfyui';
  const override = workflow ? card.workflow_id : card.model_override;
  const roles = references.map((ref) => ref.role);
  if (pipeline && card.parent_id && !roles.includes('source')) roles.push('source');
  const id =
    override ||
    (workflow ? settings.comfyui_workflow : imageDefault(provider, settings, roles.length > 0));
  const model = (workflow ? provider?.workflows : provider?.models)?.find((m) => m.id === id);
  const capabilities = model?.capabilities;
  // A removed custom provider only leaves its generated id, which isn't worth showing.
  const removed = !provider && isCustomProvider(card.provider);
  const name = [
    removed
      ? i18n.t('providerSetup.cards.removed')
      : provider
        ? providerLabel(provider)
        : card.provider,
    model?.alias || model?.label || id,
  ]
    .filter(Boolean)
    .join(' · ');
  function conflict() {
    if (!provider && providers.some((p) => p.operations)) return 'workspace.modelSelection.replace';
    if (!provider?.operations) return;
    if (!provider.configured) return 'workspace.modelSelection.configure';
    if (!id || (workflow && !model)) return 'workspace.modelSelection.replace';
    if (card.provider === 'google' && (!model?.catalogued || (!override && model.active === false)))
      return 'workspace.modelSelection.replace';
    if (
      incompatibleParameters(
        card.provider,
        model?.parameters ?? provider.custom_model_parameters,
        card.parameters ?? {},
      ).length
    )
      return 'workspace.modelSelection.parameters';
    if (workflow) {
      let count = 0;
      const supplied = roles.map((role) => (role === 'character' ? 'character' + ++count : role));
      const mapped = capabilities?.reference_roles;
      if (
        !Array.isArray(mapped) ||
        supplied.length !== mapped.length ||
        mapped.some((r) => !supplied.includes(r))
      )
        return 'workspace.modelSelection.mappings';
    }
    if (roles.length) {
      const max = capabilities?.max_reference_images;
      if (
        !(capabilities?.image_editing ?? !capabilities?.text_output) ||
        (typeof max === 'number' && max < roles.length)
      )
        return 'workspace.modelSelection.incompatible';
    } else if (!(capabilities?.text_to_image ?? !capabilities?.text_output))
      return 'workspace.modelSelection.noGeneration';
  }
  return {
    id,
    name,
    schema: model?.parameters,
    override,
    conflict: conflict(),
    hidden: model?.active === false,
    retiring: model?.status === 'retiring',
  };
}
