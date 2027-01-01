"""What the app's model sees in real wallpapers of a few categories, for tools/match_check.ts."""
import concurrent.futures as cf
import io
import json
import sys
import time
import urllib.parse
import urllib.request

import numpy as np
import onnxruntime as ort
from PIL import Image

SEARCH = {"anime": ("", "010"), "cars": ("car", "100"), "nature": ("nature", "100"), "oled": ("black background", "111"), "space": ("space", "100"), "white background": ("white background", "111"), "cats": ("cats", "100"), "food": ("food", "100"), "architecture": ("architecture", "100")}
MEAN, STD = np.array([0.48145466, 0.4578275, 0.40821073], np.float32), np.array([0.26862954, 0.26130258, 0.27577711], np.float32)
session = ort.InferenceSession(sys.argv[1])


def get(url):
    # A dropped download or "slow down" from Wallhaven isn't the app's fault: a few tries.
    for wait in (5, 20, 60, None):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "WallReco/ci"}), timeout=60).read()
        except OSError:
            if wait is None:
                raise
            time.sleep(wait)


def look(w):
    im = Image.open(io.BytesIO(get(w["thumbs"]["large"]))).convert("RGB")
    light = np.asarray(im, np.float32) @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    x = ((np.asarray(im.resize((224, 224), Image.BICUBIC), np.float32) / 255 - MEAN) / STD).transpose(2, 0, 1)[None]
    v = session.run(None, {"pixel_values": x})[0][0]
    return {"id": w["id"], "category": w["category"], "black": float((light < 20).mean()), "white": float((np.asarray(im).min(2) >= 235).mean()), "light": float(light.mean()), "v": [round(float(a), 5) for a in v / np.linalg.norm(v)]}


out = {}
for name, (q, kinds) in SEARCH.items():
    time.sleep(1.5)
    p = {"categories": kinds, "purity": "100", "atleast": "3840x2160", "ratios": "16x9", "sorting": "favorites", **({"q": q} if q else {}), **({"colors": "000000"} if name == "oled" else {})}
    with cf.ThreadPoolExecutor(6) as ex:
        out[name] = list(ex.map(look, json.loads(get("https://wallhaven.cc/api/v1/search?" + urllib.parse.urlencode(p)))["data"]))
json.dump(out, open(sys.argv[2], "w"))
