export type CharacterNames = {name: string; display_name?: string | null};

export function namePayload(names: CharacterNames, previous?: CharacterNames): CharacterNames {
  const display = names.display_name?.trim().replace(/\s+/g, ' ') || null;
  return {
    name: names.name.trim(),
    ...(display !== (previous?.display_name ?? null) ? {display_name: display} : {}),
  };
}

export function characterName(character: CharacterNames) {
  return character.display_name?.trim() || character.name;
}

const searchKey = (value: string) =>
  value.trim().replace(/\s+/g, ' ').normalize().toLocaleLowerCase();

export function matchesCharacterName(character: CharacterNames, query: string) {
  const key = searchKey(query);
  return (
    searchKey(character.name).includes(key) || searchKey(characterName(character)).includes(key)
  );
}

export function isAmbiguousCharacterName(
  id: string,
  label: string,
  characters: (CharacterNames & {id: string})[],
  truncated = false,
) {
  const key = searchKey(label);
  return characters.some(
    (other) =>
      other.id !== id &&
      [other.name, characterName(other)].some((value) =>
        truncated ? searchKey(value).startsWith(key) : searchKey(value) === key,
      ),
  );
}

export function compactCharacterName(
  character: CharacterNames & {id: string},
  characters: (CharacterNames & {id: string})[],
) {
  const label = characterName(character);
  return label !== character.name && isAmbiguousCharacterName(character.id, label, characters)
    ? character.name
    : label;
}
