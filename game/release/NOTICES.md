# Third-party notices: Relic Zero

Status: DRAFT. Not legal advice. The game code is MIT (see `LICENSE`). The terms for the artwork are in `ASSETS-LICENSE.md`.

## 1. Ming-Image inference code (MIT)

- Upstream: https://github.com/inclusionAI/Ming-Image
- License: MIT. The text below is copied verbatim from the license file supplied with this project (Ming-Image-LICENSE.txt).

```
MIT License

Copyright (c) 2026 inclusionAI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. Model weights: NOT included

This package contains no model weights, checkpoints or model files. The artwork was produced by running these models locally; only the resulting images and JSON are shipped.

- inclusionAI/Ming-Image-0.2-Design (scene generation): https://huggingface.co/inclusionAI/Ming-Image-0.2-Design. Model card front matter: `license: mit`.
- inclusionAI/Ming-Image-0.2-Design-Layer (RGBA layer decomposition): https://huggingface.co/inclusionAI/Ming-Image-0.2-Design-Layer. Model card front matter: `license: mit`.
- Inference code repository: https://github.com/inclusionAI/Ming-Image

The model cards are MIT. That covers the model and code. The terms for the images the models generated are in `ASSETS-LICENSE.md`.

## 3. Game code and assets

- The game uses no third-party code libraries, fonts, sounds or stock art.
- All audio is synthesized at runtime with the Web Audio API (oscillators, noise buffers, envelopes). There are no sample files.
- All UI is CSS and canvas. No remote fonts and no CDN.
- The artwork (sprites, backgrounds and layers under `assets/`) derives from outputs generated locally with the Ming-Image models above. Hidden regions were inferred by the model, not recovered ground truth.
