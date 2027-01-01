import type {TFunction} from 'i18next';
import {useTranslation} from 'react-i18next';
import type {ModelInfo} from '../../workspace/workspaceTypes';
import {
  catalogKey,
  parameterDescriptionKeys,
  parameterEnumLabel,
  parameterLabel,
} from '../../workspace/workspaceCatalog';
import {RelativeCost} from '../../shared/ImageRequest';
import {SettingHelp} from './SettingHelp';

function parameterDescription(t: TFunction, value: string) {
  const key = catalogKey(parameterDescriptionKeys, value);
  return key ? t(key) : value;
}

export function ImageParameters({
  schema = {},
  parameters,
  friendlySize,
  knownModel,
  updateCardParameter,
}: {
  schema?: ModelInfo['parameters'];
  parameters: Record<string, unknown>;
  friendlySize?: boolean;
  knownModel: boolean;
  updateCardParameter: (name: string, value: unknown) => void;
}) {
  const {t} = useTranslation();
  return (
    <>
      {schema.n && schema.quality && (
        <RelativeCost provider="openai" parameters={parameters} schema={schema} explain />
      )}
      <div className="parameter-fields">
        {Object.entries(schema)
          .filter(
            ([parameter, definition]) =>
              (parameter !== 'size' || !friendlySize) &&
              (!definition.requires ||
                definition.requires.values.includes(parameters[definition.requires.parameter])),
          )
          .map(([parameter, definition]) => {
            const label = parameterLabel(t, parameter, definition.type);
            const value = parameters[parameter] ?? definition.default ?? '';
            const change = (next: unknown) => updateCardParameter(parameter, next);
            return (
              <div className="parameter-field" key={parameter}>
                <span className="parameter-label">
                  {label}
                  {definition.description && (
                    <SettingHelp
                      label={t('workspace.parameterInformation', {parameter: label})}
                      text={parameterDescription(t, definition.description)}
                    />
                  )}
                </span>
                {definition.type === 'enum' && Array.isArray(definition.values) ? (
                  <select
                    aria-label={label}
                    value={String(value)}
                    onChange={(e) =>
                      change(
                        definition.values?.find((option) => String(option) === e.target.value) ??
                          e.target.value,
                      )
                    }
                  >
                    {!definition.values.some((option) => String(option) === String(value)) &&
                      value !== '' && (
                        <option value={String(value)}>
                          {t('workspace.customValue', {value: String(value)})}
                        </option>
                      )}
                    {definition.values.map((option) => (
                      <option key={String(option)} value={String(option)}>
                        {parameterEnumLabel(t, parameter, option)}
                      </option>
                    ))}
                  </select>
                ) : definition.type === 'boolean' ? (
                  <input
                    aria-label={label}
                    type="checkbox"
                    checked={value === true}
                    onChange={(e) => change(e.target.checked)}
                  />
                ) : (
                  <input
                    aria-label={label}
                    type={
                      definition.type === 'integer' || definition.type === 'number'
                        ? 'number'
                        : 'text'
                    }
                    step={
                      definition.type === 'integer'
                        ? 1
                        : definition.type === 'number'
                          ? 'any'
                          : undefined
                    }
                    min={definition.minimum}
                    max={definition.maximum}
                    value={String(value)}
                    onChange={(e) => {
                      if (e.target.value === '') change(undefined);
                      else if (definition.type === 'integer')
                        change(Number.parseInt(e.target.value, 10));
                      else if (definition.type === 'number') change(Number(e.target.value));
                      else change(e.target.value);
                    }}
                  />
                )}
              </div>
            );
          })}
        {!Object.keys(schema).length && (
          <p className="muted">
            {t(knownModel ? 'workspace.noParameterMetadata' : 'workspace.noModelParameterMetadata')}
          </p>
        )}
      </div>
    </>
  );
}
