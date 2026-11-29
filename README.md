<img src="public/logo.svg" alt="list 'em" width="280" />

# listem

"List 'em": a minimalist typing game. Pick a place, and name every state before you run out
of memory. India and the USA to start.

- Three modes: easy (outlined map), medium (silhouette only), hard (no map).
- Answers are accepted as you type, with typo tolerance on Enter.
- No accounts, no tracking, no dependencies at runtime.

## How to play

Start typing. The timer starts on your first keystroke and stops when you have named
everything or give up.

| Key | Action |
|---|---|
| Enter | Submit an answer that needs typo help |
| Esc | Clear the input |
| Esc ×3 | Give up |
| Tab | Restart |

## Run locally

Requires Node 20 or newer.

```sh
npm install
npm run dev
```

## Map data

| Map | Source | Licence |
|---|---|---|
| India | [DataMeet community maps](https://github.com/datameet/maps) | CC BY 4.0 |
| USA | US Census, via [us-atlas](https://github.com/topojson/us-atlas) | Public domain |

The India map follows the Survey of India depiction of boundaries.

## Credits

Design inspired by [monkeytype](https://monkeytype.com). The dark palette is its "serika
dark" and the light palette its "lilac mist".
