#!/usr/bin/env python3
"""Stricter side-profile re-generation for fall (3f) and win (4f) sheets. usage: build_redo.py OUT.json"""
import json, sys
CHAR = ("the same young male explorer character in every frame: messy brown hair, warm tan skin, "
        "a long flowing RED scarf trailing behind him, teal-cyan futuristic gear with a shoulder pad and teal "
        "bracers on both forearms, brown cargo trousers, brown leather boots, and a small compact teal backpack on his back")
STYLE = ("crisp 16-bit retro pixel-art game sprite, hard pixel edges, no anti-aliasing, black pixel outlines, "
         "limited palette: red #D8352A, teal #2BB3A6, dark brown #3A2A1E, amber #F2A93B")
PROFILE = ("STRICT SIDE PROFILE in every frame: the character faces RIGHT, his face and nose point right, "
           "we see his face profile, his back is never shown to the viewer, no front view, no back view, "
           "classic side-scroller platformer sprite")
LAYOUT = ("a sprite sheet of {n} frames in one horizontal row, read left to right, all frames the same size, "
          "evenly spaced with equal gaps, the same ground line in every frame, character centred in its cell, "
          "no ground, no shadow, no text, no labels, no grid lines, no border, flat solid pure magenta #FF00FF background")
A = ("FALLING, three frames: frame 1 falling after a jump, legs apart and arms out, scarf whipping upward; "
     "frame 2 descending, legs starting to extend downward, arms reaching down; "
     "frame 3 nearly landing, legs extended straight down toward the ground, arms slightly raised")
W = ("VICTORY, four frames: frame 1 standing with one fist raised high; frame 2 fist pumping in front of his chest, "
     "grinning; frame 3 both arms raised over his head, scarf flying back; frame 4 proud pose, one arm raised with a fist, chin up")
def p(anim, n): return f"{CHAR}. {STYLE}. {PROFILE}. {LAYOUT.format(n=n)}. {anim}."
jobs = []
for s in (21, 22, 23, 24):
    jobs.append({"name": "fall3_profile", "seed": s, "size": "2048x512", "prompt": p(A, 3)})
for s in (21, 22, 23, 24):
    jobs.append({"name": "win4_profile", "seed": s, "size": "2048x512", "prompt": p(W, 4)})
json.dump(jobs, open(sys.argv[1], "w"), indent=1)
print(len(jobs))
