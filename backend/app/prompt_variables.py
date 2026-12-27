"""Plain-text card variables. Keep the token grammar in sync with promptVariables.ts."""
import re

_TOKEN = re.compile(r'\\?<([^\W\d_][\w -]*)>')


def labels(prompt):
    return dict.fromkeys(m[1].rstrip() for m in _TOKEN.finditer(prompt) if not m[0].startswith('\\'))


def template_labels(cards):
    names = list(dict.fromkeys(name for card in cards for name in labels(card.get('prompt', ''))))
    return {'variable_labels': names} if names else {}


def values_for(prompt, values):
    return {name: values[name] for name in labels(prompt) if values.get(name, '').strip()}


def render(card):
    values = card.get('prompt_values', {})

    def substitute(match):
        if match[0].startswith('\\'):
            return match[0][1:]
        return values.get(match[1].rstrip(), match[0])

    return _TOKEN.sub(substitute, card['prompt'])
