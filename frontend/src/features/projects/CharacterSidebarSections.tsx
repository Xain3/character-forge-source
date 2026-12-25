import {useTranslation} from 'react-i18next';
import {formatNumber} from '../../i18n/i18n';
import {file} from '../../shared/api';
import {Info, Plus, RefreshCw, X} from '../../shared/icons';
import {SidebarSection} from '../../workspace/SidebarSection';
import {referenceKeys} from '../../workspace/workspaceCatalog';
import type {Asset, Project, StudioSettings} from '../../workspace/workspaceTypes';
import {referenceRoles, type ReferenceRole} from '../assets/referenceCapacity';

export function CharacterSidebarSections({
  project,
  settings,
  busy,
  sharedReferences,
  supportsSharedComposition,
  uploadNeedsRemoval,
  upload,
  replaceReference,
  removeReference,
  act,
  updateInstructionDraft,
  saveInstructions,
  setProject,
}: {
  project: Project;
  settings: StudioSettings;
  busy: boolean;
  sharedReferences: Asset[];
  supportsSharedComposition: boolean | undefined;
  uploadNeedsRemoval: (role: ReferenceRole) => boolean;
  upload: (role: ReferenceRole, file: File) => Promise<unknown>;
  replaceReference: (asset: Asset, file: File) => Promise<unknown>;
  removeReference: (asset: Asset) => Promise<unknown>;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  updateInstructionDraft: (id: string, instructions: string) => void;
  saveInstructions: (project: Project) => Promise<void> | undefined;
  setProject: (project: Project) => void;
}) {
  const {t} = useTranslation();

  return (
    <>
      <SidebarSection
        storageKey="references"
        title={t('workspace.referenceImages')}
        aside={
          <span>
            {t('workspace.referenceLimit', {
              count: sharedReferences.length,
              number: formatNumber(sharedReferences.length),
              limit:
                settings.total_reference_limit == null
                  ? '∞'
                  : formatNumber(settings.total_reference_limit),
            })}
          </span>
        }
        triggerClassName="side-head refs-heading sidebar-section-trigger"
        contentId="character-reference-images"
      >
        {referenceRoles.map((role) => {
          const images = sharedReferences.filter((asset) => asset.role === role);
          const limit = settings.reference_limits?.[role] ?? (role === 'composition' ? 1 : null);
          const unsupported = role === 'composition' && !supportsSharedComposition;
          const replace = t(
            role === 'composition' ? 'workspace.replaceComposition' : 'workspace.replaceAsset',
          );
          const title = t(referenceKeys[role].title);
          const help = t(referenceKeys[role].help);
          const action = t(referenceKeys[role].action);
          const singletonReplacement = limit === 1 && images.length > 0;
          return (
            <section className="reference-group" key={role}>
              <div className="ref-label">
                <div className="ref-title">
                  {title}
                  <button
                    type="button"
                    className="ref-info"
                    aria-label={t('workspace.referenceHelp', {title, help})}
                    title={help}
                  >
                    <Info size={14} />
                  </button>
                </div>
                <span>
                  {limit != null && limit > 1
                    ? t('workspace.upToReferences', {
                        count: limit,
                        number: formatNumber(limit),
                      })
                    : t('workspace.optional')}
                </span>
              </div>
              {unsupported && (
                <small className="muted">
                  {t('generationDetails.compositionProjectUnsupported')}
                </small>
              )}
              <div className="reference-images">
                {images.map((asset) => (
                  <div className="ref-image" key={asset.id}>
                    <img src={file(asset.id)} alt={asset.name} />
                    {asset.linked?.inherited && (
                      <span className="linked-reference-label">
                        {t('workspace.variant.referenceInherited')}
                      </span>
                    )}
                    <label className="ref-replace" title={replace}>
                      <RefreshCw size={13} aria-hidden="true" />
                      <input
                        type="file"
                        accept="image/*"
                        disabled={busy || unsupported}
                        aria-label={replace}
                        onChange={(event) => {
                          const next = event.target.files?.[0];
                          if (next) void act(() => replaceReference(asset, next));
                          event.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      aria-label={t('workspace.removeAsset', {name: asset.name})}
                      onClick={() => void act(() => removeReference(asset))}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
                {!unsupported && !singletonReplacement && !uploadNeedsRemoval(role) && (
                  <label className="upload" title={action}>
                    <Plus size={20} />
                    <input
                      aria-label={action}
                      type="file"
                      accept="image/*"
                      onChange={(event) => {
                        const next = event.target.files?.[0];
                        if (next) void act(() => upload(role, next));
                        event.target.value = '';
                      }}
                    />
                  </label>
                )}
              </div>
            </section>
          );
        })}
      </SidebarSection>
      <SidebarSection
        storageKey="instructions"
        title={t('workspace.characterInstructions')}
        triggerClassName="ref-label sidebar-section-trigger"
        contentId="character-instructions"
        className="shared"
      >
        <textarea
          aria-label={t('workspace.characterInstructions')}
          value={project.instructions}
          onChange={(event) => {
            updateInstructionDraft(project.id, event.target.value);
            setProject({...project, instructions: event.target.value});
          }}
          onBlur={() => saveInstructions(project)}
          placeholder={t('workspace.appearancePlaceholder')}
        />
        <p>{t('workspace.sharedInstructionsHelp')}</p>
      </SidebarSection>
    </>
  );
}
