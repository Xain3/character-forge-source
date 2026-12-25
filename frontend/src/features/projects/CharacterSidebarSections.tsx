import type {ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber} from '../../i18n/i18n';
import {file} from '../../shared/api';
import {Info, Plus, RefreshCw, X} from '../../shared/icons';
import {SidebarSection} from '../../workspace/SidebarSection';
import {referenceKeys} from '../../workspace/workspaceCatalog';
import type {Asset, StudioSettings} from '../../workspace/workspaceTypes';
import {referenceRoles, type ReferenceRole} from '../assets/referenceCapacity';

export function CharacterSidebarSections({
  children,
  settings,
  busy,
  sharedReferences,
  supportsSharedComposition,
  uploadNeedsRemoval,
  upload,
  replaceReference,
  removeReference,
  act,
}: {
  children: ReactNode;
  settings: StudioSettings;
  busy: boolean;
  sharedReferences: Asset[];
  supportsSharedComposition: boolean | undefined;
  uploadNeedsRemoval: (role: ReferenceRole) => boolean;
  upload: (role: ReferenceRole, file: File) => Promise<unknown>;
  replaceReference: (asset: Asset, file: File) => Promise<unknown>;
  removeReference: (asset: Asset) => Promise<unknown>;
  act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const {t} = useTranslation();

  function referenceHelp(role: ReferenceRole) {
    const title = t(referenceKeys[role].title);
    const help = t(referenceKeys[role].help);
    return (
      <button
        type="button"
        className="ref-info"
        aria-label={t('workspace.referenceHelp', {title, help})}
        title={help}
      >
        <Info size={14} />
      </button>
    );
  }

  function referenceGroup(role: ReferenceRole) {
    const images = sharedReferences.filter((asset) => asset.role === role);
    const limit = settings.reference_limits?.[role] ?? (role === 'composition' ? 1 : null);
    const unsupported = role === 'composition' && !supportsSharedComposition;
    const canAdd = !unsupported && !(limit === 1 && images.length > 0) && !uploadNeedsRemoval(role);
    const replace = t(
      role === 'composition' ? 'workspace.replaceComposition' : 'workspace.replaceAsset',
    );
    const title = t(referenceKeys[role].title);
    const action = t(referenceKeys[role].action);
    const count = limit != null && limit > 1 && (
      <span className="ref-count">
        {t('workspace.referenceLimit', {
          number: formatNumber(images.length),
          limit: formatNumber(limit),
        })}
      </span>
    );
    const compact = images.length === 0;
    const add = canAdd && (
      <label className={compact ? 'upload compact-upload' : 'upload'} title={action}>
        <Plus size={compact ? 16 : 20} aria-hidden="true" />
        {compact && (
          <>
            {role === 'source' ? action : title}
            {count}
          </>
        )}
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
    );
    return (
      <section className="reference-group" key={role}>
        {compact && canAdd ? (
          <div className="compact-reference">
            {add}
            {role !== 'source' && referenceHelp(role)}
          </div>
        ) : (
          <>
            {role !== 'source' && (
              <div className="ref-label">
                <div className="ref-title">
                  {title}
                  {referenceHelp(role)}
                </div>
                {count}
              </div>
            )}
            {unsupported ? (
              <small className="muted">
                {t('generationDetails.compositionProjectUnsupported')}
              </small>
            ) : (
              compact && <small className="muted">{t('workspace.referenceUnavailable')}</small>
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
              {add}
            </div>
          </>
        )}
      </section>
    );
  }

  const source = (
    <SidebarSection
      key="source"
      storageKey="source"
      title={t(referenceKeys.source.title)}
      aside={referenceHelp('source')}
      contentId="character-source-image"
    >
      {referenceGroup('source')}
    </SidebarSection>
  );
  const additionalCount = sharedReferences.filter((asset) => asset.role !== 'source').length;
  const references = (
    <SidebarSection
      key="references"
      storageKey="references"
      title={t('workspace.additionalReferences')}
      aside={
        additionalCount > 0 && <span className="ref-count">{formatNumber(additionalCount)}</span>
      }
      contentId="character-reference-images"
    >
      {referenceRoles.filter((role) => role !== 'source').map(referenceGroup)}
      <div className="reference-total">
        {t('workspace.totalReferences')}
        <span>
          {t('workspace.referenceLimit', {
            number: formatNumber(sharedReferences.length),
            limit:
              settings.total_reference_limit == null
                ? '∞'
                : formatNumber(settings.total_reference_limit),
          })}
        </span>
      </div>
    </SidebarSection>
  );
  const instructions = (
    <SidebarSection
      storageKey="instructions"
      title={t('workspace.characterInstructions')}
      key="instructions"
      contentId="character-instructions"
      className="shared"
    >
      {children}
    </SidebarSection>
  );
  switch (settings.sidebar_order) {
    case 'images_first':
      return [source, references, instructions];
    case 'instructions_first':
      return [instructions, source, references];
    default:
      return [source, instructions, references];
  }
}
