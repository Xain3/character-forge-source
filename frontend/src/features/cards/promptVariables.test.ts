import {expect, it} from 'vitest';
import {previewPrompt, variableLabels} from './promptVariables';

it('matches Unicode labels, skips malformed tokens and substitutes only once', () => {
  const prompt = String.raw`<²> \<²> <Ⅲ> <Épée²> <武器> \<Hero> <武器> <Hero> <b/> <open`;
  expect(variableLabels([{}, {prompt}, {prompt: '<Hero>'}])).toEqual(['Épée²', '武器', 'Hero']);
  expect(previewPrompt({prompt, prompt_values: {'Épée²': '<武器>', 武器: 'bow', Hero: ' '}})).toBe(
    String.raw`<²> \<²> <Ⅲ> <武器> bow <Hero> bow <Hero> <b/> <open`,
  );
  expect(previewPrompt({})).toBe('');
});
