# TODO

## Tone recipes and "describe the tone you want"

Planned for this app and the Nextone editor (`../nextone-editor`, which has the same TODO); keep the recipe
format and the AI part shared in design so both apps work the same way.

**Recipe** = a partial patch: only the settings that make the tone (amp type and variation, gain, bass,
middle, treble, presence, BLOOM, the BOOSTER / MOD / FX / DELAY / REVERB blocks with their colours and main
settings), plus notes for the player (guitar, pickup position, picking). Applying one changes only the current
sound, as normal unsaved edits: visible in Compare, reversible with A/B, kept only with WRITE. It never touches
volume, system settings or a stored patch.

Steps, in order:

1. **Recipe format and apply.** Small readable JSON files using the setting names Compare shows. Apply through
   `applyValues`. "Save as recipe" from the current sound.
2. **Recipe library with search.** A few hundred "in the style of" artist/song recipes, drafted with AI during
   development and the important ones tuned by ear on the amp. A search box ("knopfler sultans") finds the
   closest. Free, offline, no account. Our own content only: no BOSS presets; label them "in the style of"
   so nothing suggests an artist's endorsement.
3. **Optional "Ask AI" for anything the library lacks.** *Tabled in the Nextone editor (2026-12-04) until the
   apps gain traction; its `TODO.md` step 3 has the design worked out (prompt from the parameter table, answer
   format, validation, cost estimates).* Send the text plus a compact description of the
   tone settings (names, ranges, labels from the parameter table); the model must answer in a fixed recipe
   format (structured output); validate every value before applying. Off by default. Ways to run it:
   - the user's own API key (pay per use, no subscription; a Claude Pro/ChatGPT plan doesn't include API
     access). Estimated 2-5 cents a request on a top model (not measured); try a smaller model for cost.
     In Electron, call it from the main process and keep the key in `safeStorage`.
   - a local model (Ollama etc.): free and private, but a large download and weaker knowledge of rigs.
   - a hosted proxy with our key: seamless for users, but we pay and must run and protect it. Avoid unless
     funded.

### Lessons from the Nextone editor (built there first, 2026-12-03/04)

Steps 1 and 2 are done in `../nextone-editor`: `src/lib/recipe.ts` (format, parsing, `settingsToApply`,
`settingsWithTweaks`), `src/ui/recipes.ts` (RECIPES dialog, the user's recipe book, search), `AmpStore.applyRecipe` /
`undoRecipe` / `recipeTweaks` in `src/ui/store.ts`, 157 recipes in `src/recipes/`. Borrow the design; what it taught:

- **Check every option list on the real amp before writing recipes.** The Nextone's parameter table lists 21 boost
  types but the amp has only 11: it silently drops writes of the other 10 and keeps the old type (no error, the
  value just doesn't change). A probe that wrote each value to the current sound and read it back found it in a
  minute (backup first, current sound only). The table is shared across BOSS models, so the Katana's booster, MOD,
  FX, delay and reverb type lists may hold types this amp doesn't have. Hide those in menus and refuse them in
  recipes.
- **Find knobs that set other settings.** The Nextone's front-panel BOOST knob also picks the boost type and gain;
  writing the knob and a type made them override each other ("did not take"). Recipes write the detailed settings
  (type, gain, level) and leave such knobs out (`settingsToApply`). Check the Katana's panel knobs (and BLOOM, the
  colour buttons) the same way.
- **Teach `FakeAmp` each quirk once found** (e.g. it drops unsupported types like the amp), so tests catch it.
- **A partly applied recipe must stay undoable** and the "did not take" message must say wanted vs got per setting:
  that message is how the user found both problems above.
- **Readable files:** settings keyed by patch path, values as the editor shows them ("SPRING", "+3 dB"); refuse
  out-of-range text instead of clamping it ("+30 dB" is an error, not +20). Names say "in the style of"; notes say
  guitar, pickup and playing. Tags plus search that ignores case and punctuation ("acdc" finds AC/DC), name and tag
  matches first.
- **Save my tweaks:** after applying a recipe, changes since then are the player's tweaks; save them as the user's
  own copy of a built-in (or update their own recipe). Count only the recipe's channel, never volume, and save a
  touched EQ section whole. This is how built-ins get tuned: the user tunes, exports, and the file replaces the
  built-in.
- **Never save volume** in recipes (applying one shouldn't change loudness).
- **Effects the amp lacks can sometimes be built:** on the Nextone a chorus is the SDE-3000 delay at ~12 ms, no
  feedback, deep modulation (the user's trick). Look for similar ones on the Katana.
- The user found the drafted recipes close to the artists as they were, so built-ins aren't marked "draft"; tuned
  ones end "Tuned by ear on the amp."

