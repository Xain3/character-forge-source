import {useRef, type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {formatNumber} from '../../i18n/i18n';
import {file} from '../../shared/api';
import {GitBranch, Info} from '../../shared/icons';
import {AddReferenceImage, ReferenceImage} from '../../shared/ReferenceImage';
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

  function addImage(role: ReferenceRole, next: File, input: HTMLInputElement) {
    // The source upload input disappears when its thumbnail arrives.
    if (role === 'source' && document.activeElement === input) sourceTrigger.current?.focus();
    void act(() => upload(role, next));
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
      <AddReferenceImage
        key="upload"
        label={action}
        disabled={busy && role === 'source'}
        onFile={(next, input) => addImage(role, next, input)}
      >
        {compact && (
          <>
            {role === 'source' ? action : title}
            {count}
          </>
        )}
      </AddReferenceImage>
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
          {images.map((asset) => (
            <ReferenceImage
              key={asset.id}
              src={file(asset.asset_id ?? asset.id)}
              alt={asset.name}
              replaceLabel={t(referenceKeys[role].replace, {name: asset.name})}
              removeLabel={t('workspace.removeAsset', {name: asset.name})}
              disabled={busy || unsupported}
              onReplace={(next) => void act(() => replaceReference(asset, next))}
              onRemove={() => void act(() => removeReference(asset))}
            >
              {asset.linked?.inherited && (
                <span className="linked-reference-label">
                  {t('workspace.variant.referenceInherited')}
                </span>
              )}
            </ReferenceImage>
          ))}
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
          <AddReferenceImage
            quick
            label={t(referenceKeys.source.action)}
            disabled={busy}
            onFile={(next, input) => addImage('source', next, input)}
          />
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
