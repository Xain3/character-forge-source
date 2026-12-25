export type CharacterNames = {name: string; display_name?: string | null};

export function namePayload(names: CharacterNames, previous?: CharacterNames): CharacterNames {
  const display = cleanName(names.display_name) || null;
  return {
    name: names.name.trim(),
    ...(display !== (previous?.display_name ?? null) ? {display_name: display} : {}),
  };
}

export function characterName(character: CharacterNames) {
  return character.display_name?.trim() || character.name;
}

export const cleanName = (value?: string | null) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

const searchKey = (value: string) =>
  cleanName(value)
    .normalize()
    .toLocaleLowerCase()
    .replace(/\u03c2/g, '\u03c3');

type Characters = readonly (CharacterNames & {id: string})[];

// React replaces the list on edits. Share one index per snapshot across all controls.
const ownersByList = new WeakMap<Characters, Map<string, string | null>>();

function nameOwners(characters: Characters) {
  const cached = ownersByList.get(characters);
  if (cached) return cached;
  const owners = new Map<string, string | null>();
  for (const {id, name, display_name} of characters) {
    for (const value of [name, display_name]) {
      if (!value) continue;
      const key = searchKey(value);
      const owner = owners.get(key);
      owners.set(key, owner === undefined || owner === id ? id : null);
    }
  }
  ownersByList.set(characters, owners);
  return owners;
}

export function matchesCharacterName(character: CharacterNames, query: string) {
  const key = searchKey(query);
  return (
    searchKey(character.name).includes(key) || searchKey(characterName(character)).includes(key)
  );
}

export function isAmbiguousCharacterName(
  id: string,
  label: string,
  characters: Characters,
  truncated = false,
) {
  const key = searchKey(label);
  const owners = nameOwners(characters);
  if (!truncated) {
    const owner = owners.get(key);
    return owner !== undefined && owner !== id;
  }
  for (const [name, owner] of owners) {
    if (owner !== id && name.startsWith(key)) return true;
  }
  return false;
}

export function compactCharacterName(
  character: CharacterNames & {id: string},
  characters: Characters,
) {
  const label = characterName(character);
  return label !== character.name && isAmbiguousCharacterName(character.id, label, characters)
    ? character.name
    : label;
}
