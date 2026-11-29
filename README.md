<img src="public/logo.svg" alt="list 'em" width="280" />

# listem

"List 'em": a minimalist typing game. Pick a place, and name everything on the map before you
run out of memory: states of India and the USA, counties of Ireland, prefectures of Japan,
countries of Europe.

- Three modes: easy (outlined map), medium (silhouette only), hard (no map).
- Answers are accepted as you type, with typo tolerance on Enter.
- No accounts, no tracking, no dependencies at runtime.

## Why?

_Thanksgiving day, 2026._

YouTube recommended me [this](https://www.youtube.com/watch?v=ZFXGxlqd9B0). I was
curious to know if I could do it after 7ish years in the US (missed about 7&nbsp;:/). Tried India (missed 1&nbsp;:/
can you guess which one?).

As a [Jet Lag: The Game](https://www.youtube.com/@jetlagthegame) fan, it could be pretty handy if I could name ALL the countries in Europe and ALL the prefectures of Japan. I also like maps.

Anyways, I could not find a link without ads quick enough, so I made this for myself.

## How to play

Start typing. The timer starts on your first keystroke and stops when you have named
everything or give up.

| Key | Action |
|---|---|
| Enter | Submit an answer that needs typo help |
| Esc | Clear the input |
| Esc ×3 | Give up |
| Tab | Restart |

## Map data

| Map | Source | Licence |
|---|---|---|
| India | [DataMeet community maps](https://github.com/datameet/maps) | CC BY 4.0 |
| USA | US Census, via [us-atlas](https://github.com/topojson/us-atlas) | Public domain |
| Ireland | [Tailte Éireann](https://data-osi.opendata.arcgis.com/) county boundaries | CC BY 4.0 |
| Japan | [Natural Earth](https://www.naturalearthdata.com/) admin-1 | Public domain |
| Europe | [Natural Earth](https://www.naturalearthdata.com/) admin-0, via [world-atlas](https://github.com/topojson/world-atlas) | Public domain |

The India map follows the Survey of India depiction of boundaries. The Europe map shows
internationally recognised borders (Crimea as part of Ukraine; Cyprus whole) and Kosovo as its own country.

## Trying out Matt Pocock's skills

I'm trying out [Matt Pocock's skills](https://github.com/mattpocock/skills) for Claude Code
(the `mattpocock-skills` plugin) on this repo. Seems like a simple place to test it out

## Credits

Design inspired by [monkeytype](https://monkeytype.com). The dark palette is its "serika
dark" and the light palette its "lilac mist".

## Licence

The code is under the [MIT License](LICENSE). The map data keeps its own licences (see
[Map data](#map-data)).
