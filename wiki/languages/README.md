# The wiki in other languages

English is at `/`, and each other language at an address of its own, such as `/pl/org/borp`.
English pages are all written out at build time, and so are most of the others. Organizations,
makers and single pieces of equipment are too many for that, as Cloudflare holds 20,000 files: in
the other languages their addresses open one shared file, and the browser draws the page
(`apart.ts`). Nothing here may run code at Cloudflare, where that counts toward a daily limit the
wiki shares with the club's app.

**Write pages and data in English, as before.** The wiki is built with its own JSX runtime
(`jsx-runtime.ts`), which looks up each text by its English words as it is put on the page. What
has no translation, or whose English was changed, shows in English until it is translated again.
Nothing breaks, and no page names a key.

- `languages.ts` lists the languages. A new one needs a line there and a folder here, and adds
  about 1,000 files.
- `<language>/ui.json` has what the pages themselves say, and `places.json` the countries and
  states. Both come with every page. `search.json` has what people type for a sport or a country,
  and its English.
- The other files of a folder have the words of `data/`, by subject. A page's HTML carries those
  it uses (`written-pages.tsx`, `load.ts`).

In a key, `{n}` is a number, `{p}` a price, `{d}` a website, `{x}` any words, which are looked up
themselves, and `<0>` a link inside the text. A translation can move them: `{1}` is the second.
Where the form depends on a number, the translation is `{"one": …, "few": …, "many": …}`.

Days and hours, such as "Mondays, 6 to 8 pm", are written by `when.ts` in any language. It needs
only the words beside them, whose keys (and only the keys) begin with `(when)`.

Words put anywhere but in JSX, such as the name under a pin on the map, need `translate()`.

What is not translated yet:

    pnpm build:wiki
    node scripts/wiki-words.mjs pl            # everything, with a page that has it
    node scripts/wiki-words.mjs pl org,camp   # only those kinds of page
    python3 scripts/wiki-words-add.py pl/organizations < lines   # "English => Polish"

A visitor whose browser is in one of the languages is taken from an English address to theirs.
What they choose in the menu is kept on their device and comes first.
