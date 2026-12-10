#!/usr/bin/env python3
"""HF-2 prep: measure footage events, match the freeze rectangle, bake prepared PNGs.

Run with /usr/bin/python3 (PIL + numpy only). Writes SPEC_MEASURED.json and assets/*.png.
Method notes are stored in the JSON under "method".
"""
import json, os, subprocess, sys, time
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))  # repo root
P = os.path.join(ROOT, 'video')
A = P + '/assets'
SCR = os.path.join(ROOT, 'video', '.work')  # scratch, git-ignored
FR = SCR + '/f'
FOOT = A + '/gameplay.mp4'
os.makedirs(FR, exist_ok=True)
os.makedirs(SCR, exist_ok=True)


def frame_path(i):  # i = 0-based footage frame
    return f'{FR}/g_{i + 1:04d}.png'


def ensure_frames():
    if len(os.listdir(FR)) < 916:
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', FOOT, '-vf', 'fps=30',
                        '-q:v', '2', f'{FR}/g_%04d.png'], check=True)


def gray(i):
    return Image.open(frame_path(i)).convert('L')


def ncc_fft(T, I):
    """Normalised cross-correlation map of template T over image I (both float32 2-D)."""
    th, tw = T.shape
    H, W = I.shape
    T = T - T.mean()
    Tn = np.sqrt((T ** 2).sum()) + 1e-6
    S = (H + th, W + tw)
    FI = np.fft.rfft2(I, S)
    FT = np.fft.rfft2(T[::-1, ::-1], S)
    num = np.fft.irfft2(FI * FT, S)[th - 1:H, tw - 1:W]

    def lsum(X):
        c = np.cumsum(np.cumsum(np.pad(X, ((1, 0), (1, 0))), 0), 1)
        return c[th:, tw:] - c[:-th, tw:] - c[th:, :-tw] + c[:-th, :-tw]

    s1 = lsum(I)
    s2 = lsum(I * I)
    var = np.maximum(s2 - s1 * s1 / (th * tw), 1e-6)
    return num / (np.sqrt(var) * Tn)


def measure_T0():
    """First footage frame with the title panel gone: the largest luminance jump in the title window."""
    prev = np.asarray(gray(0), dtype=np.float32)
    best = (0, 0.0)
    for i in range(1, 80):  # title panel removal: frames 40-70 (black fade-in is 0-33, panel over game 34-48)
        cur = np.asarray(gray(i), dtype=np.float32)
        d = float(np.abs(cur - prev).mean())
        if 40 <= i <= 70 and d > best[1]:
            best = (i, d)
        prev = cur
    return best[0], best[1]


def strip_image():
    im1 = Image.open(ROOT + '/examples/relic-zero/relic-zero-original.png').convert('RGB')
    im2 = Image.open(ROOT + '/examples/relic-zero/sections/section2/source.png').convert('RGB')
    im3 = Image.open(ROOT + '/examples/relic-zero/sections/section3/source.png').convert('RGB')
    s = Image.new('RGB', (7680, 1440))
    s.paste(im1, (0, 0))
    s.paste(im2.resize((2560, 1440)), (2560, 0))
    s.paste(im3.resize((2560, 1440)), (5120, 0))
    return s


def track_all(strip, k=1.5, div=4, frames=range(49, 916)):
    S4 = np.asarray(strip.convert('L').resize((7680 // div, 1440 // div), Image.BILINEAR), dtype=np.float32)
    out = []
    for i in frames:
        G = gray(i)
        tw, th = round(1280 * k / div), round(720 * k / div)
        T = np.asarray(G.resize((tw, th), Image.BILINEAR), dtype=np.float32)[round(90 * k / div):]
        M = ncc_fft(T, S4)
        j = np.unravel_index(M.argmax(), M.shape)
        out.append([i, round(float(M.max()), 3), int(j[1] * div), int(j[0] * div - 90 * k)])
    return out


def main():
    t0 = time.time()
    ensure_frames()
    T0_frame, jump = measure_T0()
    T0 = T0_frame / 30.0
    print('T0 frame', T0_frame, 'jump', round(jump, 2), 'T0 s', round(T0, 4))

    F = 139  # footage frame at film 3.00 s (T0 + 3.0)
    strip = strip_image()
    # coarse 2-D NCC match of frame F at quarter scale, scale k=1.5 (image px per screen px)
    S2 = np.asarray(strip.convert('L').resize((3840, 720), Image.BILINEAR), dtype=np.float32)
    G = gray(F)
    GC = Image.open(frame_path(F)).convert('RGB')  # colour frame for the freeze still
    best = None
    for k in [1.48, 1.49, 1.50, 1.51, 1.52]:
        tw, th = round(1280 * k / 2), round(720 * k / 2)
        T = np.asarray(G.resize((tw, th), Image.BILINEAR), dtype=np.float32)[round(90 * k / 2):]
        M = ncc_fft(T, S2)
        j = np.unravel_index(M.argmax(), M.shape)
        cand = (float(M.max()), k, int(j[1] * 2), int(j[0] * 2 - 90 * k))
        if best is None or cand[0] > best[0]:
            best = cand
    ncc, k, x0, y0 = best
    # refine at full resolution: +-4 px, mean abs diff on the non-HUD rows (top 135 px masked)
    full_strip = np.asarray(strip.convert('L'), dtype=np.float32)
    up = np.asarray(G.resize((1920, 1080), Image.BILINEAR), dtype=np.float32)
    bestr = None
    for dy in range(-4, 5):
        for dx in range(-4, 5):
            x, y = x0 + dx, y0 + dy
            crop = full_strip[y:y + 1080, x:x + 1920]
            if crop.shape != (1080, 1920):
                continue
            mad = float(np.abs(crop[135:] - up[135:]).mean())
            if bestr is None or mad < bestr[0]:
                bestr = (mad, x, y)
    mad, x0, y0 = bestr
    print('match k', k, 'x0', x0, 'y0', y0, 'ncc', round(ncc, 3), 'mad', round(mad, 2))

    # residual as a fraction of full scale
    residual = round(mad / 255.0, 4)

    # build PNG assets
    os.makedirs(A + '/bake', exist_ok=True)
    # pull image: strip from x 0..3200 (covers the match rect right edge at x0+1920 and image1 at 2560)
    strip.crop((0, 0, 3200, 1440)).save(A + '/bake/pull.png')
    # freeze: footage frame F at 1920x1080
    GC.resize((1920, 1080), Image.LANCZOS).save(A + '/bake/freeze.png')
    Image.open(frame_path(915)).convert('RGB').resize((1920, 1080), Image.LANCZOS).save(A + '/bake/win.png')
    # sky_bg: z0 sky + z1 far mountains composited, to 1920x1080, Gaussian blur 24, brightness 1.0 (HF-3)
    z0 = Image.open(ROOT + '/assets/scene1/layers/z0_sky.png').convert('RGBA')
    z1 = Image.open(ROOT + '/assets/scene1/layers/z1_far_mountains.png').convert('RGBA')
    # base fill (no void): the flattened painting, heavily blurred, under the sky+far-mountain layers
    base = Image.open(ROOT + '/examples/relic-zero/relic-zero-original.png').convert('RGB').resize((640, 360), Image.LANCZOS)
    base = base.filter(ImageFilter.GaussianBlur(20)).resize((1920, 1080), Image.LANCZOS)
    z0s = z0.resize((1920, 1080), Image.LANCZOS); z1s = z1.resize((1920, 1080), Image.LANCZOS)
    sky = Image.alpha_composite(base.convert('RGBA'), Image.alpha_composite(z0s, z1s)).convert('RGB')
    sky = sky.filter(ImageFilter.GaussianBlur(24))
    # HF-3: no darkening here; the S3 ground dims with a flat #1A120C overlay at 35% in s3.html
    sky.save(A + '/bake/sky_bg.png')
    # S5 tiles: z2 ruins and z3 terrain at 1920 wide, doubled horizontally so scrolling stays in frame
    for name in ['z2_midground_ruins', 'z3_terrain']:
        L = Image.open(ROOT + f'/assets/scene1/layers/{name}.png').convert('RGBA')
        if name == 'z2_midground_ruins':
            # the source layer has an opaque near-black blob (~1.3% of pixels) that reads as a hole in the ground; key it out
            arr = np.asarray(L).copy()
            blob = (arr[..., :3].sum(-1) < 40) & (arr[..., 3] > 200)
            arr[blob, 3] = 0
            L = Image.fromarray(arr)
        L = L.resize((1920, 1080), Image.LANCZOS)
        T2 = Image.new('RGBA', (3840, 1080), (0, 0, 0, 0))
        T2.paste(L, (0, 0))
        T2.paste(L, (1920, 0))
        T2.save(A + f'/bake/{name}_x2.png')
    # track the camera across the strip (full run; reused by later steps)
    tr_path = SCR + '/track.json'
    if os.path.exists(tr_path):
        track = json.load(open(tr_path))
    else:
        track = track_all(strip)
        json.dump(track, open(tr_path, 'w'))
    seam1 = next(r[0] for r in track if r[2] + 960 >= 2560 and r[1] > 0.6)
    seam2 = next(r[0] for r in track if r[2] + 960 >= 5120 and r[1] > 0.6)

    events = {
        'gate_lift_s': 7.40,           # vision: gate prompt clears ~f216-f222 (low confidence)
        'seam12_s': round(seam1 / 30, 3),   # camera centre crosses the image1|image2 seam (x0+960 = 2560)
        'seam23_s': round(seam2 / 30, 3),   # camera centre crosses the image2|image3 seam (x0+960 = 5120)
        'temple_door_s': 25.30,         # vision: 'The temple door awakens' appears f760
        'win_panel_s': 28.00,           # vision: win dialog appears ~f840
        'footage_end_s': round(916 / 30, 3),
    }
    out = {
        'T0': round(T0, 4), 'T0_frame': T0_frame,
        'F_frame': F, 'F_time': round(F / 30, 4),
        'k': k, 'x0': x0, 'y0': y0, 'w': 1920, 'h': 1080,
        'residual_mad_over_255': residual, 'ncc': round(ncc, 3),
        'events': events,
        'method': {
            'T0': 'largest consecutive-frame luminance jump in frames 30-70 (title panel removal)',
            'match': 'FFT normalised cross-correlation of frame F (1/2 scale, k 1.48-1.52) on the 3-image strip '
                     '(image1|image2|image3 at 2560 px each), refined at full res +-4 px (mean abs diff, HUD masked)',
            'camera_track': 'per-frame NCC on the strip at 1/4 scale, k=1.5, 2-D argmax',
            'seams': 'first frame where camera centre (x0+960) passes the seam with NCC>0.6',
            'gate/door/win': 'sampled contact sheets, read by eye (not measured)',
        },
        'strip_assumption': 'image2 and image3 abut image1 at 2560 px pitch; NCC>0.9 from f216 on confirms it',
    }
    json.dump(out, open(P + '/SPEC_MEASURED.json', 'w'), indent=2)
    print('wrote SPEC_MEASURED.json', round(time.time() - t0, 1), 's')


if __name__ == '__main__':
    main()

# S5 base sky: z0 with the opaque near-black blob keyed out (blob is in the source layer, lower-left),
# composited over the blurred flattened painting so no hole shows
def make_s5_sky():
    z0 = Image.open(ROOT + '/assets/scene1/layers/z0_sky.png').convert('RGBA').resize((1920, 1080), Image.LANCZOS)
    arr = np.asarray(z0).copy()
    blob = (arr[..., :3].sum(-1) < 60) & (arr[..., 3] > 200)
    arr[blob, 3] = 0
    base = Image.open(ROOT + '/examples/relic-zero/relic-zero-original.png').convert('RGB').resize((640, 360), Image.LANCZOS)
    base = base.filter(ImageFilter.GaussianBlur(20)).resize((1920, 1080), Image.LANCZOS).convert('RGBA')
    Image.alpha_composite(base, Image.fromarray(arr)).convert('RGB').save(A + '/bake/sky_s5.png')
make_s5_sky()
