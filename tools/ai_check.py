"""CI check of the on-device AI with the real model: runs the app's engine (embed_check example)
on a few wallpapers and checks the vectors are sound and that similar ones land closer together
than different ones. Prints which backend ran (the CI machine has no NPU, so it reports why).

Usage: python ai_check.py <embed_check.exe> <resources dir> <scratch dir>
"""
import json
import math
import os
import subprocess
import sys

TEXTS = [
    # 0 and 1: quiet nature; 2: a car; 3: a cyberpunk city.
    "General wallpaper. mountains, lake, forest, landscape, reflection",
    "General wallpaper. nature, snowy peak, trees, valley, river",
    "General wallpaper. Porsche 911, sports car, race track, red cars",
    "Anime wallpaper. cyberpunk, neon, city, night, robot",
]


def cos(a, b):
    return sum(x * y for x, y in zip(a, b))


def main(exe, res, scratch):
    os.makedirs(scratch, exist_ok=True)
    texts_path = os.path.join(scratch, "texts.json")
    with open(texts_path, "w", encoding="utf-8") as f:
        json.dump(TEXTS, f)
    run = subprocess.run([exe, res, scratch, texts_path], capture_output=True, text=True, timeout=600)
    print(run.stderr.strip())
    if run.returncode != 0:
        sys.exit(f"embed_check failed ({run.returncode})")
    out = json.loads(run.stdout)
    print("backend:", out["backend"], "|", out["detail"])
    vecs = [out["out"][str(i)]["full"] for i in range(len(TEXTS))]
    for i, v in enumerate(vecs):
        norm = math.sqrt(sum(x * x for x in v))
        if len(v) != 384 or abs(norm - 1) > 1e-3 or any(math.isnan(x) for x in v):
            sys.exit(f"vector {i}: bad shape or norm (len {len(v)}, norm {norm})")
    sims = {(i, j): cos(vecs[i], vecs[j]) for i in range(len(vecs)) for j in range(i + 1, len(vecs))}
    for (i, j), s in sims.items():
        print(f"similarity {i}-{j}: {s:.3f}")
    if not (sims[(0, 1)] > sims[(0, 2)] and sims[(0, 1)] > sims[(0, 3)] and sims[(0, 1)] > sims[(1, 2)]):
        sys.exit("::error::the two nature wallpapers should be the closest pair: " + str(sims))
    print("available:", out["available"])
    if out["available"]["error"]:
        sys.exit("::error::ONNX Runtime didn't start for the hardware list: " + out["available"]["error"])
    for sw in out["switched"]:
        same = cos(sw["vector"], vecs[0])
        print(f"picked {sw['picked']}: {sw['backend']} | {sw['detail']} | same vector as before: {same:.5f}")
        if sw["backend"] == "off" or same < 0.995:
            sys.exit(f"::error::after switching to {sw['picked']} the model didn't run the same ({sw['detail']}, {same:.5f})")
    if out["switched"][-1]["backend"] != "cpu":
        sys.exit("::error::picking the processor didn't run on the processor: " + out["switched"][-1]["detail"])
    summary = ", ".join(f"{i}-{j} {s:.3f}" for (i, j), s in sims.items())
    print(f"::notice::AI check passed ({out['backend']}: {out['detail']}). Similarities: {summary}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
