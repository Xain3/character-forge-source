"""Plain-text card variables. Keep the token grammar in sync with promptVariables.ts."""
import re

_TOKEN = re.compile(r'\\?<(\w[\w -]*)>')


def _label(match):
    # Python's \w also matches nondecimal numbers. Require a Unicode letter first.
    return match[1].rstrip() if match[1][0].isalpha() else None


def labels(prompt):
    return dict.fromkeys(name for m in _TOKEN.finditer(prompt)
                         if not m[0].startswith('\\') and (name := _label(m)))


def template_labels(cards):
    names = list(dict.fromkeys(name for card in cards for name in labels(card.get('prompt', ''))))
    return {'variable_labels': names} if names else {}


def values_for(prompt, values):
    return {name: values[name] for name in labels(prompt) if values.get(name, '').strip()}


def render(card):
    values = card.get('prompt_values', {})

    def substitute(match):
        name = _label(match)
        if name is None:
            return match[0]
        if match[0].startswith('\\'):
            return match[0][1:]
        return values.get(name, match[0])

    return _TOKEN.sub(substitute, card['prompt'])
