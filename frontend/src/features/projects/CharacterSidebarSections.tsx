import {useRef, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber} from '../../i18n/i18n';
import {file} from '../../shared/api';
import {GitBranch, Info, Plus, RefreshCw, X} from '../../shared/icons';
import {SidebarSection, useSidebarSections} from '../../workspace/SidebarSection';
import {referenceKeys} from '../../workspace/workspaceCatalog';
import {ProfileSummary} from './CharacterProfile';
import type {Asset, Project, ProjectField, StudioSettings} from '../../workspace/workspaceTypes';
import {referenceRoles, type ReferenceRole} from '../assets/referenceCapacity';

export function CharacterSidebarSections({
  children,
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
}: {
  children: ReactNode;
  project: Pick<Project, ProjectField>;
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

  const sourceTrigger = useRef<HTMLButtonElement>(null);
  const sourceImage = sharedReferences.find((asset) => asset.role === 'source');
  const sourceBlocked = !sourceImage && uploadNeedsRemoval('source');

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

  function uploadInput(role: ReferenceRole) {
    return (
      <input
        aria-label={t(referenceKeys[role].action)}
        disabled={busy && role === 'source'}
        type="file"
        accept="image/*"
        onChange={(event) => {
          const next = event.target.files?.[0];
          if (next) {
            // The source upload input disappears when its thumbnail arrives.
            if (role === 'source' && document.activeElement === event.currentTarget)
              sourceTrigger.current?.focus();
            void act(() => upload(role, next));
          }
          event.target.value = '';
        }}
      />
    );
  }

  function referenceGroup(role: ReferenceRole) {
    const images = sharedReferences.filter((asset) => asset.role === role);
    const limit = settings.reference_limits?.[role] ?? (role === 'composition' ? 1 : null);
    const unsupported = role === 'composition' && !supportsSharedComposition;
    const canAdd =
      !unsupported &&
      !(limit === 1 && images.length > 0) &&
      (role === 'source' && !sourceImage ? !sourceBlocked : !uploadNeedsRemoval(role));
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
    const showRow = compact && canAdd;
    const add = canAdd && (
      <label key="upload" className={compact ? 'upload compact-upload' : 'upload'} title={action}>
        <Plus size={compact ? 16 : 20} aria-hidden="true" />
        {compact && (
          <>
            {role === 'source' ? action : title}
            {count}
          </>
        )}
        {uploadInput(role)}
      </label>
    );
    return (
      <section className="reference-group" key={role}>
        {!showRow && role !== 'source' && (
          <div className="ref-label">
            <div className="ref-title">
              {title}
              {referenceHelp(role)}
            </div>
            {count}
          </div>
        )}
        {unsupported ? (
          <small className="muted">{t('generationDetails.compositionProjectUnsupported')}</small>
        ) : (
          compact &&
          !canAdd && <small className="muted">{t('workspace.referenceUnavailable')}</small>
        )}
        {/* Keep the upload input mounted when the first thumbnail appears. */}
        <div className={showRow ? 'compact-reference' : 'reference-images'}>
          {images.map((asset) => {
            const replace = t(referenceKeys[role].replace, {name: asset.name});
            return (
              <div className="ref-image" key={asset.id}>
                <img src={file(asset.asset_id ?? asset.id)} alt={asset.name} />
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
            );
          })}
          {add}
          {showRow && role !== 'source' && referenceHelp(role)}
        </div>
      </section>
    );
  }

  function preview(asset: Asset, role: ReferenceRole) {
    const inherited = asset.linked?.inherited;
    const name = role === 'source' ? asset.name : t(referenceKeys[role].title) + ' · ' + asset.name;
    const label = inherited ? t('workspace.variant.referenceInherited') + ' · ' + name : name;
    return (
      <span className="reference-preview" key={asset.id} title={label}>
        <img src={file(asset.asset_id ?? asset.id)} alt={label} />
        {inherited && <GitBranch size={16} aria-hidden="true" />}
      </span>
    );
  }

  const additional = referenceRoles
    .filter((role) => role !== 'source')
    .flatMap((role) =>
      sharedReferences.filter((asset) => asset.role === role).map((asset) => preview(asset, role)),
    );
  const sections = useSidebarSections(settings.sidebar_order === 'images_first');
  const toggle = (
    <button type="button" className="sidebar-toggle-all" key="toggle" onClick={sections.toggleAll}>
      {t(sections.anyOpen ? 'workspace.collapseAllSections' : 'workspace.expandAllSections')}
    </button>
  );
  const source = (
    <SidebarSection
      key="source"
      triggerRef={sourceTrigger}
      {...sections.source}
      title={t(referenceKeys.source.title)}
      aside={referenceHelp('source')}
      collapsedAction={
        sourceImage ? (
          preview(sourceImage, 'source')
        ) : !sourceBlocked ? (
          <label className="source-quick-add" title={t(referenceKeys.source.action)}>
            <Plus size={18} aria-hidden="true" />
            {uploadInput('source')}
          </label>
        ) : null
      }
      collapsedSummary={
        sourceBlocked && <small className="muted">{t('workspace.referenceUnavailable')}</small>
      }
      contentId="character-source-image"
    >
      {referenceGroup('source')}
    </SidebarSection>
  );
  const references = (
    <SidebarSection
      key="references"
      {...sections.references}
      title={t('workspace.additionalReferences')}
      className="additional-references"
      collapsedSummary={
        additional.length > 0 && <div className="reference-previews">{additional}</div>
      }
      aside={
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
      }
      contentId="character-reference-images"
    >
      {referenceRoles.filter((role) => role !== 'source').map(referenceGroup)}
    </SidebarSection>
  );
  const instructions = (
    <SidebarSection
      {...sections.instructions}
      title={t('workspace.characterInstructions')}
      key="instructions"
      contentId="character-instructions"
      className="shared"
      collapsedSummary={<ProfileSummary project={project} includeInstructions />}
    >
      {children}
    </SidebarSection>
  );
  switch (settings.sidebar_order) {
    case 'images_first':
      return [toggle, source, references, instructions];
    case 'instructions_first':
      return [toggle, instructions, source, references];
    default:
      return [toggle, source, instructions, references];
  }
}
