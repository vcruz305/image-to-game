---
title: "Ship it: build, package, publish and cut the launch film"
order: 9
summary: "Building the release, packaging it with checksums and a smoke test, publishing the static site to GitHub Pages, the licence question, and writing the launch film from a spec before rendering it."
figures:
  - ../site/media/09-launch-poster.jpg
---

# Ship it: build, package, publish and cut the launch film

A game is finished when someone else can open it, play it and check what it is made of. This chapter turns the working project into four things: a release build, a package with checksums, a static site that plays the game, and a short film that explains it. Each one is checked before the next.

Nothing in this chapter publishes anything by itself. Every upload, push and post is a separate decision.

## 1. Build the release

The build copies the game's assets, checks each one against its recorded hash, and writes two folders. `game/dist/` is the release: no test adapter and no debug overlay. `game/dist-test/` adds a read-only test hook for the browser tests.

```bash
python3 game/build.py
```

The build writes a `BUILD.json` with `build`, `build_hash`, `total_bytes`, `file_count` and `files`. Record the `build_hash` in your release notes. Our release build had 55 files and 25,151,855 bytes, and the test build had 55 files and 25,151,853 bytes. The largest file is the 5.2 MB original picture, `assets/scene1/source/relic-zero-original.png`.

Run the unit tests and the headless route before you package anything:

```bash
node --test game/tests/unit/
node game/tests/sim_probe.mjs
node game/tests/sim_probe.mjs --classic
```

The sim probe should report a win (`"mode":"won"`). If it does not, a level or a physics change broke the reference route, and the package would ship a level nobody can finish.

## 2. Package with checksums

The packager writes the release archive, a checksum file and a smoke test. The smoke test extracts nothing into your repo: it unpacks the zip into a temporary folder and serves it over a local HTTP server.

```bash
python3 -m tools package game --dist game/dist --out dist-release
python3 -m tools package checksums --files dist-release/image-to-game-playable.zip \
  --out dist-release/SHA256SUMS.txt --base dist-release
python3 -m tools package smoke --zip dist-release/image-to-game-playable.zip
cd dist-release && sha256sum -c SHA256SUMS.txt
```

`package game` writes `image-to-game-playable.zip`, whose top folder is `image-to-game/`. `package source --root . --include LIST --out DIR` writes the source archive from a list of paths; it is a separate step. Our run of the game package wrote 60 files, 25,168,038 bytes uncompressed.

The smoke test checks that each file in the zip fetches with HTTP 200 and matches its bytes, and that each reference in the pages resolves with HTTP 200. Our run reported `files_in_zip: 60`, `files_fetched_200_identical: 60`, `references_checked_unique: 54`, `references_http_200: 54`, `dynamic_fetch_or_import_unchecked: 3` and `failures: []`. The three dynamic references are not checked.

The packager also printed one warning: `test adapter string in release build` at `src/main.js:129`. The adapter itself is behind `if (TEST_BUILD)`, and the release build sets `TEST_BUILD = false`, so it does not run. The string `__RELIC_ZERO_TEST__` is still in the release JavaScript. That is an open item; it is not fixed in this repository.

Serve the extracted folder on loopback only, and open it in Chrome:

```bash
mkdir -p dist-release/run && cd dist-release/run && unzip -q ../image-to-game-playable.zip
cd image-to-game
python3 -m http.server 8731 --bind 127.0.0.1
```

Play it from the first screen to the win panel. A check that only reads the files is not enough: the first real playthrough is where a missing asset path shows up.

## 3. Publish the site

The site is a static folder. It has a home page with the film and the pipeline strip, one page per chapter, and the playable game under `play/`. Every URL in it is relative, so the same folder works behind a local server and at a GitHub Pages address like `/<repo>/`. The game uses ES modules, so serve it over HTTP; do not open it from `file://`.

The site generator reads the Markdown chapters and writes `docs/`. It reads the game from `GAME_DIST`, or from `game/dist` when the variable is unset:

```bash
cd site && npm install && cd ..
python3 game/build.py
node site/build.mjs
node site/check_links.mjs
```

`npm install` in `site/` installs the three build packages (`marked`, `yaml` and the Fontsource fonts). `check_links.mjs` checks the internal links and images in `docs/`.

Before you publish, check three things:

- **No broken links.** `check_links.mjs` must report no missing targets.
- **Text that matches the files.** Each number in a chapter should match a report or a log line. Recheck the numbers when a build changes.
- **Size budgets.** Keep the film at or below 12 MB, and each image at or below 400 KB. The published film is 7.1 MB, 1280 x 720, 30 fps, 43.4 s.

To serve it from GitHub Pages, push the `docs/` folder to a branch and set Pages to publish from that folder. Do this only after the licence decision below.

## 4. Settle the licence first

The code is MIT (`LICENSE`). The artwork terms are in `ASSETS-LICENSE.md`, which says the generated artwork is under the same MIT terms. The model cards state their licence in their own files. Confirm the artwork licence file in your own repository before you publish, and treat that file, not any draft note, as the decision.

Do not publish a game that uses someone else's art without checking its licence first. The asset notes state that no third-party artwork is included, and they list the model checkpoints and the inference code as the external inputs. Confirm that list against your own build before you publish.

## 5. Cut the launch film, spec first

The launch film is a short piece that shows the one picture, the layers, the three images and the game. Write its spec before you build anything. A spec makes the film checkable, and it stops you padding a shot to fill a slot.

![Poster frame from the launch cut, with the headline](../site/media/09-launch-poster.jpg)

Our spec is a single document, `video/SPEC.md`, with the look, the objects, the motion and the shot list. Its main settings:

- **Output:** 1920 x 1080, 30 fps. The copy published on the site is 1280 x 720 at 30 fps and 43.4 s.
- **Sound:** silent by decision. The spec says so, so nobody adds music late.
- **Every shot** names its source picture or game frame. No empty background.
- **Banned:** glow, gradients, glass cards, and any claim that the image model wrote the game code.

The shot list has 8 shots (S1 to S8), each with its start and end in film time and frames at 30 fps.

The film is built with HyperFrames, pinned to v0.10.30 in `video/package.json`. Run its scripts from `video/`:

```bash
cd video
npm run check     # lint, runtime validation and layout inspection
npm run render    # renders the composition to MP4
```

Check every shot against the spec before you render the whole film. Snapshot the frames the spec names, look at them, and write each problem as a P0, P1 or P2 line in `video/REVIEW.md`. Fix every P0 before you render again.

> **What can go wrong.** Three things went wrong in our release process, and each one came from skipping a check.
>
> - **A package checker that resolved paths the wrong way.** The packager's reference check did not resolve level-relative asset paths against the game's asset folder. The check now passes on the extracted copy. Run the smoke test on an extracted copy in a fresh folder, never on the build folder.
> - **A release warning that is easy to miss.** The packager's test-adapter warning is printed, not an error, so the package is still written. Read the packager's output every time, and treat any warning as an item for the release notes.
> - **Placeholder links in drafts.** If a social draft holds the placeholder `REPLACE WITH VERIFIED PUBLIC URL AFTER APPROVAL`, replace it before a post goes out, and check that the link opens.
>
> A scripted run needs a label. Keep a note that says any cut made from a scripted run uses real capture with scripted key input, edited for length, and say where it was cut.

## Before you share it

Check the package against the chapter list. Every command in these chapters should run from the repository without edits, and every number should match a file in `examples/`. If a number is not in a file, remove it or mark it as an estimate.

You have now taken one picture to a shipped game. The next step is yours: use chapters 02 to 05 on your own image, and keep the same record of settings, seeds and hashes.
