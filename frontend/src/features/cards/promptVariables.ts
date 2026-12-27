// Mirror backend/app/prompt_variables.py. Only parse the author's source, never inserted text.
const token = /\\?<(\p{L}[\p{L}\p{N}_ -]*)>/gu;
export type PromptValues = Record<string, string>;

export function variableLabels(cards: {prompt?: string | null}[]) {
  const names = new Set<string>();
  for (const card of cards) {
    if (!card.prompt) continue;
    for (const [raw, label] of card.prompt.matchAll(token)) {
      if (!raw.startsWith('\\')) names.add(label.trimEnd());
    }
  }
  return [...names];
}

export function previewPrompt({
  prompt,
  prompt_values: values = {},
}: {
  prompt?: string | null;
  prompt_values?: PromptValues;
}) {
  if (!prompt) return '';
  return prompt.replace(token, (raw, label: string) => {
    if (raw.startsWith('\\')) return raw.slice(1);
    const key = label.trimEnd();
    return Object.hasOwn(values, key) && values[key].trim() ? values[key] : raw;
  });
}
