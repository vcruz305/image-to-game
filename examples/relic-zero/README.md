# Relic Zero: the example behind this repo

Everything here is the record of one real game. The original picture was made by Ming Image 0.2 Design, split into
layers by Ming Layer, cleaned, measured, and animated. Nothing here is needed to run the game, which uses
`assets/`. Read this folder to see what each step produced and what was asked of the models.

```
relic-zero-original.png          the one image (2560x1440) that Ming Image 0.2 Design generated
concepts/                        5 concept prompts (.json = full request, *_source.txt = prompt text) + previews
scene1/prompts/                  the decomposition prompts that Ming Layer received
scene1/raw/layers/               the 5 raw Ming Layer layers (back to front), before cleanup
scene1/raw/sprites/              the 7 raw sprites that Ming Layer extracted (registered and native crops)
scene1/raw/rig/                  the rig decomposition layers (C01 run, layer_01..layer_07)
scene1/raw/runs/*.json           run records for each Ming Layer job (params, timings, input file)
scene1/REPORT.md                 the decomposition report with what worked and what did not
sections/section2|section3/      the section 2 and 3 source pictures, prompts, measured terrain.json, spec.json
sections/*.md                    section asset notes and level design notes (what changed in the level)
hero/sheets/                     the 7 chosen sprite sheets (Ming Design, magenta key colour)
hero/candidates-sheet.jpg        the candidate contact sheet the sheets were picked from
hero/gen_meta.jsonl              one line per generated hero candidate (seed, timings)
hero/frames/                     the 26 cut and normalised frames (326x344, feet at x=208, y=337)
hero/config.json                 the slicing and atlas spec: python -m tools atlas slice|pack reads it
hero/prompts/                    the scripts that wrote the hero prompts (build_jobs.py, build_redo.py)
GENERATION-hero.md               how the hero was generated (timings, memory, what was kept)
GENERATION-sections.md           how sections 2 and 3 were generated
```

Rebuild the hero atlas from the frames and check it against the shipped atlas:

```bash
python3 -m tools atlas pack --config examples/relic-zero/hero/config.json \
  --frames examples/relic-zero/hero/frames --out /tmp/atlas
```

Regenerate the frames from the sheets (about 30 seconds):

```bash
python3 -m tools atlas slice --config examples/relic-zero/hero/config.json --out /tmp/slices
```

Host names, IP addresses, user names and absolute paths were removed from the generation notes. Timings and memory
numbers were kept.
