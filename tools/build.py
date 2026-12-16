"""Rebuild docs/game.js from the files in src/ (just joins them in order)."""
import pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
parts = ['core.js', 'levels.js', 'render.js', 'net.js', 'app.js']
body = '\n'.join((ROOT / 'src' / p).read_text(encoding='utf-8') for p in parts)
out = ("/* Doodle Park: co-op physics puzzle game. Physics by planck.js (MIT).\n"
       "   Source files are concatenated by tools/build.py: core, levels, render, net, app. */\n"
       "(function () {\n'use strict';\n" + body + "\n})();\n")
(ROOT / 'docs' / 'game.js').write_text(out, encoding='utf-8')
print('wrote docs/game.js,', len(out), 'bytes')
