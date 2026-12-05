export function selectionState(cardIds: string[], selected: string[]) {
  const selectedIds = new Set(selected);
  const count = cardIds.filter((id) => selectedIds.has(id)).length;
  return {
    all: cardIds.length > 0 && count === cardIds.length,
    some: count > 0 && count < cardIds.length,
  };
}

export function selectCard(selected: string[], id: string, checked: boolean) {
  return checked
    ? selected.includes(id)
      ? selected
      : [...selected, id]
    : selected.filter((item) => item !== id);
}

export function selectAllCards(cardIds: string[]) {
  return [...cardIds];
}

export function retainCards(selected: string[], cardIds: string[]) {
  const available = new Set(cardIds);
  return selected.filter((id) => available.has(id));
}
