export type Rule = {op: 'tag' | 'untagged' | 'and' | 'or' | 'not'; tag: string; children: Rule[]};

export const rule = (op: Rule['op'] = 'tag'): Rule => ({
  op,
  tag: '',
  children: ['and', 'or', 'not'].includes(op) ? [rule()] : [],
});
export function hasRule(r: Rule): boolean {
  if (r.op === 'tag') return !!r.tag;
  if (r.op === 'untagged') return true;
  return r.children.some(hasRule);
}
function evaluateRule(r: Rule, ids: string[]): boolean | undefined {
  if (r.op === 'tag') return r.tag ? ids.includes(r.tag) : undefined;
  if (r.op === 'untagged') return !ids.length;
  if (r.op === 'not') {
    const child = r.children[0] && evaluateRule(r.children[0], ids);
    return child === undefined ? undefined : !child;
  }
  const children = r.children
    .map((child) => evaluateRule(child, ids))
    .filter((value) => value !== undefined);
  if (!children.length) return undefined;
  return r.op === 'and' ? children.every(Boolean) : children.some(Boolean);
}
export function matches(r: Rule, ids: string[]): boolean {
  return evaluateRule(r, ids) ?? true;
}
