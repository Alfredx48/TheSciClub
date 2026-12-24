"""Adds translations to a language of the wiki: python3 scripts/wiki-words-add.py pl/ui < lines

Each line is `English => translation`. Several forms for a number are split by ` | `, in the order
the language has them (wiki/languages/README.md).
"""
import json
import os
import re
import sys

FORMS = {
    'pl': ['one', 'few', 'many'],
    'ru': ['one', 'few', 'many'],
}
name = sys.argv[1]
path = f'wiki/languages/{name}.json'
words = json.load(open(path)) if os.path.exists(path) else {}
for line in sys.stdin:
    line = line.rstrip('\n')
    if not line.strip() or line.startswith('#'):
        continue
    if ' => ' not in line:
        sys.exit(f'No " => " in: {line}')
    english, to = line.split(' => ', 1)
    if sorted(re.findall(r'<\d>', english)) != sorted(re.findall(r'<\d>', to.split(' | ')[0])):
        sys.exit(f'Other elements than in the English: {line}')
    forms = [form.strip() for form in to.split(' | ')]
    words[english.strip()] = (
        forms[0]
        if len(forms) == 1
        else dict(zip(FORMS.get(name.split('/')[0], ['one', 'other']), forms))
    )
json.dump(words, open(path, 'w'), ensure_ascii=False, indent=2)
open(path, 'a').write('\n')
print(len(words), 'in', path)
