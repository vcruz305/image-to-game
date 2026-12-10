#!/usr/bin/env python3
"""Builds RZ-7 text-to-image sprite-sheet job lists. usage: build_jobs.py BG OUT.json [SEEDS...]
BG = magenta | grey"""
import json, sys

bg = sys.argv[1]
out = sys.argv[2]
seeds = [int(s) for s in sys.argv[3:]] or [11, 12, 13]

CHAR = ("the same young male explorer character in every frame: messy brown hair, warm tan skin, "
        "a long flowing RED scarf trailing behind him, teal-cyan futuristic gear with a shoulder pad and teal "
        "bracers on both forearms, brown cargo trousers, brown leather boots, and a small compact teal backpack "
        "on his back seen from the side")
STYLE = ("crisp 16-bit retro pixel-art game sprite, hard pixel edges, no anti-aliasing, black pixel outlines, "
         "limited palette: red #D8352A, teal #2BB3A6, dark brown #3A2A1E, amber #F2A93B")
SHEET = ("SIDE VIEW, the character faces RIGHT, full body from head to boots, the face in profile clearly visible, "
         "not from behind, not three-quarter view")
LAYOUT = ("sprite sheet, all frames the same size, evenly spaced with equal gaps, the feet on the same ground line "
          "in every frame, character centred in its cell, no ground, no shadow, no text, no labels, no grid lines, no border")
BG_TXT = ("flat solid pure magenta #FF00FF background" if bg == "magenta" else
          "flat solid mid grey #808080 background")


def prompt(frames_desc, count, rows=1):
    layout = (f"a sprite sheet of {count} frames arranged in {rows} row{'s' if rows > 1 else ''}, read left to right"
              + (" then the next row" if rows > 1 else "") + ", " + LAYOUT)
    return f"{CHAR}. {STYLE}. {SHEET}. {layout}. {frames_desc}. {BG_TXT}."


ANIMS = {
    "run8": (prompt(
        "RUN CYCLE, eight frames of a continuous run to the right: "
        "frame 1 right leg forward with heel striking the ground, left arm forward; "
        "frame 2 body lowered, right leg under body, left leg swinging through; "
        "frame 3 right leg passing straight down, left knee lifting forward; "
        "frame 4 push-off, right leg extended back with toes pushing off, airborne, left knee high forward; "
        "frame 5 left leg forward with heel striking the ground, right arm forward; "
        "frame 6 body lowered, left leg under body, right leg swinging through; "
        "frame 7 left leg passing straight down, right knee lifting forward; "
        "frame 8 push-off, left leg extended back with toes pushing off, airborne, right knee high forward; "
        "arms swing opposite to the legs, the scarf streams back behind him with a wave in each frame", 8, 2), 2),
    "run8r": (prompt(
        "RUN CYCLE, eight frames of a continuous run to the right, the same poses as a looping run: "
        "contact, down, passing, push-off, then the mirrored contact, down, passing, push-off; "
        "arms swing opposite to the legs, the scarf streams back behind him", 8, 1), 2),
    "idle4": (prompt(
        "IDLE BREATHING, four frames of standing still, feet fixed: frame 1 neutral stance, "
        "frame 2 chest slightly up, frame 3 chest at its highest, frame 4 back to neutral; "
        "tiny motion only, the scarf gently sways", 4, 1), 2),
    "jump4": (prompt(
        "JUMP, four frames: frame 1 crouched anticipation, knees bent, arms swung back; "
        "frame 2 takeoff, leaping up, both legs pushing off, arms swinging up; "
        "frame 3 rising in the air, knees tucked, arms raised, scarf flying back; "
        "frame 4 apex of the jump, legs tucked, arms out for balance", 4, 1), 2),
    "fall3": (prompt(
        "FALLING, three frames: frame 1 falling after a jump, legs apart and arms out, scarf whipping upward; "
        "frame 2 descending, legs starting to extend downward, arms reaching down; "
        "frame 3 nearly landing, legs extended straight down toward the ground, arms slightly raised", 3, 1), 2),
    "land3": (prompt(
        "LANDING, three frames: frame 1 touchdown, knees bent deeply, one hand touching the ground for balance; "
        "frame 2 deepest crouch, body low, scarf settling forward; "
        "frame 3 standing back up, knees straightening, arms coming down", 3, 1), 2),
    "hurt3": (prompt(
        "HURT / RECOIL, three frames: frame 1 hit, head snapped back, torso leaning backward, arms flung out, "
        "eyes squeezed shut; frame 2 staggering, body tilted back, one knee bent, arms wide; "
        "frame 3 recovering upright, one hand on the chest, grimacing", 3, 1), 2),
    "win4": (prompt(
        "VICTORY, four frames: frame 1 standing confidently, one fist raised high; "
        "frame 2 both fists pumped in the air, grinning; frame 3 both arms thrown up in celebration, "
        "scarf flying up behind him; frame 4 proud victory pose, one arm raised with a fist, chin up", 4, 1), 2),
}

jobs = []
for name, (p, n) in ANIMS.items():
    if name == "run8":
        size = "2048x1024"
    else:
        size = "2048x512"
    for s in (seeds if name == "run8" else seeds[:2]):
        jobs.append({"name": f"{name}_{bg}", "seed": s, "size": size, "prompt": p})
json.dump(jobs, open(out, "w"), indent=1)
print(len(jobs), "jobs")
for j in jobs:
    print(j["name"], j["seed"], j["size"], len(j["prompt"]))
