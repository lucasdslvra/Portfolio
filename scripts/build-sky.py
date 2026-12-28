#!/usr/bin/env python3
"""
Ciel HDRI du hot lap : python3 scripts/build-sky.py ciel.hdr

Source : « Kloofendal 48d Partly Cloudy (Pure Sky) », Poly Haven, CC0, en 4096 x 2048
(https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky).
Garde la moitié haute et la range en WebP avec une courbe logarithmique, que lib/scene/sky.ts inverse :
la grande dynamique tient dans une image de quelques centaines de Ko, lisible par tous les navigateurs.
Demande ffmpeg, numpy et Pillow.
"""
import subprocess
import sys

import numpy as np
from PIL import Image

# Mêmes valeurs que dans lib/scene/sky.ts.
RANGE = 24.0
CURVE = 40.0

W, H = 4096, 2048
raw = subprocess.run(
    ['ffmpeg', '-v', 'error', '-i', sys.argv[1], '-f', 'rawvideo', '-pix_fmt', 'gbrpf32le', '-'],
    stdout=subprocess.PIPE, check=True,
).stdout
g, b, r = np.frombuffer(raw, '<f4').reshape(3, H, W)
light = r + g + b
y, x = np.unravel_index(light.argmax(), light.shape)
print(f'soleil : azimut {x / W:.4f} tour, hauteur {90 - y / H * 180:.1f} degrés')
rgb = np.stack([r, g, b], -1)
print('horizon :', rgb[H // 2 - 60 : H // 2 - 4].mean((0, 1)).round(3), ' zénith :', rgb[:200].mean((0, 1)).round(3))
top = np.clip(rgb[: H // 2], 0, RANGE)
for name, k in (('ciel', 1), ('ciel-lite', 2)):
    small = top.reshape(H // 2 // k, k, W // k, k, 3).mean((1, 3))
    code = np.log1p(small * CURVE) / np.log1p(RANGE * CURVE)
    Image.fromarray((code * 255 + 0.5).astype(np.uint8)).save(f'public/3d/{name}.webp', quality=92, method=6)
