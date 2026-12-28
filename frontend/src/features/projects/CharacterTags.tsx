import {useEffect, useRef, useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Tag as TagIcon} from '../../shared/icons';
import {api, ApiError} from '../../shared/api';
import {formatList, formatNumber} from '../../i18n/i18n';
import {trapDialogTab} from '../../shared/dialogFocus';

type Tag = {id: string; name: string; members: string[]; trashed: number};
type Catalog = {tags: Tag[]; version: string};
type Target = {id: string; name: string};
const path = '/character-tags';
const normalize = (name: string) => name.trim().toLowerCase();
const caseFold = (value: string) => value.toLocaleLowerCase('und');
const valid = (value: string) =>
  !!normalize(value) && Array.from(normalize(value)).length <= 40 && !/\p{Cc}/u.test(value);

export function useCharacterTags(full: boolean, characters: Target[]) {
  const {t} = useTranslation();
  const [data, setData] = useState<Catalog>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [selected, select] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState('all');
  const [target, open] = useState<Target | 'manage' | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const filterToggle = useRef<HTMLButtonElement>(null);
  const ids = characters
    .map((c) => c.id)
    .sort()
    .join(',');
  useEffect(() => {
    if (!full || target) return;
    let live = true;
    void api(path)
      .then((result) => {
        if (live && Array.isArray(result?.tags)) {
          setData(result);
          setFailed(false);
        }
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [full, ids, reload, target]);
  const tags = data?.tags ?? [];
  const filters = tags.filter((tag) => selected.includes(tag.id));
  function edit(item: Target | 'manage', button: HTMLElement | null) {
    trigger.current = button;
    open(item);
  }
  function close() {
    open(null);
    requestAnimationFrame(() =>
      (trigger.current?.isConnected ? trigger.current : filterToggle.current)?.focus(),
    );
  }
  return {
    ready: !!data,
    edit,
    labels: (id: string) => {
      const names = tags.filter((tag) => tag.members.includes(id)).map((tag) => tag.name);
      return names.length ? (
        <small className="muted character-tag-list">
          <TagIcon size={13} aria-hidden="true" />{' '}
          {formatList(names, {style: 'short', type: 'unit'})}
        </small>
      ) : null;
    },
    matches: (id: string) =>
      !full ||
      (mode === 'none'
        ? !tags.some((tag) => tag.members.includes(id))
        : !filters.length ||
          filters[mode === 'all' ? 'every' : 'some']((tag) => tag.members.includes(id))),
    toggle: (
      <button
        ref={filterToggle}
        className="library-tags-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <TagIcon size={16} aria-hidden="true" />
        {t('workspace.tags.toggle')}
      </button>
    ),
    controls: (
      <div className="character-tags">
        {expanded && (
          <>
            <button disabled={!data} onClick={(e) => edit('manage', e.currentTarget)}>
              {t('workspace.tags.manage')}
            </button>
            {data && (
              <>
                <select
                  aria-label={t('workspace.tags.match')}
                  value={mode}
                  onChange={(e) => {
                    setMode(e.target.value);
                    if (e.target.value === 'none') select([]);
                  }}
                >
                  <option value="all">{t('workspace.tags.all')}</option>
                  <option value="any">{t('workspace.tags.any')}</option>
                  <option value="none">{t('workspace.tags.none')}</option>
                </select>
                {tags.map((tag) => (
                  <button
                    key={tag.id}
                    aria-pressed={selected.includes(tag.id)}
                    onClick={() => {
                      if (mode === 'none') setMode('all');
                      select(
                        selected.includes(tag.id)
                          ? selected.filter((id) => id !== tag.id)
                          : [...selected, tag.id],
                      );
                    }}
                  >
                    {selected.includes(tag.id) && <span aria-hidden>✓</span>}
                    {tag.name}
                  </button>
                ))}
              </>
            )}
          </>
        )}
        {failed && (
          <span role="alert">
            {t('workspace.tags.failed')}{' '}
            <button onClick={() => setReload((n) => n + 1)}>{t('workspace.retry')}</button>
          </span>
        )}
        {(mode === 'none' || filters.length > 0) && (
          <>
            {!expanded && (
              <span>
                {mode === 'none'
                  ? t('workspace.tags.none')
                  : formatList(filters.map((tag) => tag.name))}
              </span>
            )}
            <button
              onClick={() => {
                select([]);
                setMode('all');
              }}
            >
              {t('workspace.tags.clear')}
            </button>
          </>
        )}
        {target && data && <TagDialog target={target} data={data} update={setData} close={close} />}
      </div>
    ),
  };
}

function TagDialog({
  target,
  data,
  update,
  close,
}: {
  target: Target | 'manage';
  data: Catalog;
  update: (value: Catalog) => void;
  close: () => void;
}) {
  const {t} = useTranslation();
  const dialog = useRef<HTMLElement>(null);
  const [chosen, setChosen] = useState(() =>
    data.tags
      .filter((tag) => target !== 'manage' && tag.members.includes(target.id))
      .map((tag) => tag.name),
  );
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Tag>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (pending) dialog.current?.focus();
    else
      dialog.current?.querySelector<HTMLElement>(editing ? 'form input' : 'input,button')?.focus();
  }, [editing, pending]);
  const name = normalize(input);
  const names = Array.from(new Set([...chosen, ...data.tags.map((tag) => tag.name)]));
  const counts = (tag: Tag) =>
    t('workspace.tags.counts', {
      active: formatNumber(tag.members.length - tag.trashed),
      trash: formatNumber(tag.trashed),
    });
  async function save(method: string, suffix: string, body: object) {
    setPending(true);
    setBusy(true);
    setError('');
    try {
      const result = await api(path + suffix, method, {version: data.version, ...body});
      update(result);
      if (target !== 'manage') close();
      else {
        setEditing(undefined);
        setInput('');
      }
    } catch (reason) {
      setError(
        reason instanceof ApiError ? t('workspace.tags.conflict') : t('workspace.tags.failed'),
      );
    } finally {
      setPending(false);
      setBusy(false);
    }
  }
  const title =
    target === 'manage' ? t('workspace.tags.manage') : t('workspace.tags.for', {name: target.name});
  return (
    <div className="overlay">
      <section
        ref={dialog}
        tabIndex={-1}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !pending) close();
          if (event.key === 'Tab') trapDialogTab(event.nativeEvent, dialog.current);
        }}
      >
        <h2>{title}</h2>
        {error && <p role="alert">{error}</p>}
        <fieldset disabled={pending || busy}>
          {target === 'manage' ? (
            <>
              {!data.tags.length && <p>{t('workspace.tags.empty')}</p>}
              {data.tags.map((tag) => (
                <div className="character-tags" key={tag.id}>
                  <strong>{tag.name}</strong>
                  <small>{counts(tag)}</small>
                  {editing?.id === tag.id ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        const other = data.tags.find(
                          (item) => caseFold(item.name) === caseFold(name) && item.id !== tag.id,
                        );
                        if (
                          other &&
                          !window.confirm(t('workspace.tags.merge', {from: tag.name, to: name}))
                        )
                          return;
                        void save('PATCH', '/' + tag.id, {name, merge_into: other?.id});
                      }}
                    >
                      <label>
                        {t('workspace.tags.rename')}
                        <input value={input} onChange={(e) => setInput(e.target.value)} />
                      </label>
                      <button disabled={!valid(input)}>{t('workspace.tags.save')}</button>
                      <button type="button" onClick={() => setEditing(undefined)}>
                        {t('workspace.cancel')}
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        aria-label={t('workspace.tags.renameTag', {name: tag.name})}
                        onClick={() => {
                          setEditing(tag);
                          setInput(tag.name);
                        }}
                      >
                        {t('workspace.tags.rename')}
                      </button>
                      <button
                        aria-label={t('workspace.tags.deleteTag', {name: tag.name})}
                        onClick={() => {
                          if (
                            window.confirm(
                              t('workspace.tags.confirm', {name: tag.name, counts: counts(tag)}),
                            )
                          )
                            void save('DELETE', '/' + tag.id, {});
                        }}
                      >
                        {t('workspace.tags.delete')}
                      </button>
                    </>
                  )}
                </div>
              ))}
            </>
          ) : (
            <>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (valid(input) && !chosen.includes(name)) {
                    setChosen([...chosen, name]);
                    setInput('');
                  }
                }}
              >
                <label>
                  {t('workspace.tags.search')}
                  <input value={input} onChange={(e) => setInput(e.target.value)} />
                </label>
                <button disabled={!valid(input) || chosen.includes(name)}>
                  {t('workspace.tags.add', {name})}
                </button>
              </form>
              {input && !valid(input) && <p role="alert">{t('workspace.tags.invalid')}</p>}
              {names
                .filter((item) => chosen.includes(item) || item.includes(name))
                .map((item) => (
                  <label key={item}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(item)}
                      onChange={(e) =>
                        setChosen(
                          e.target.checked ? [...chosen, item] : chosen.filter((n) => n !== item),
                        )
                      }
                    />
                    {item}
                  </label>
                ))}
            </>
          )}
          <div className="form-actions">
            <button onClick={close}>
              {t(target === 'manage' ? 'workspace.closeDialog' : 'workspace.cancel')}
            </button>
            {target !== 'manage' && (
              <button
                className="primary"

                onClick={() =>
                  void save('PUT', '/assignments', {project_id: target.id, names: chosen})
                }
              >
                {t('workspace.tags.save')}
              </button>
            )}
          </div>
        </fieldset>
      </section>
    </div>
  );
}
