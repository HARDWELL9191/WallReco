"""Fills src-tauri/resources/ai for one build: ONNX Runtime, the plugins for that PC's AI hardware,
and the bge-small model with fixed input shapes. Same parts and versions as JellyReco.

  win-arm64: Qualcomm QNN (Snapdragon NPU) + WebGPU (Adreno)
  win-x64:   Intel OpenVINO (Core Ultra NPU) + WebGPU (any DirectX 12 GPU: Nvidia, AMD, Intel)
  linux-x64: Intel OpenVINO (Core Ultra NPU) + WebGPU (any Vulkan GPU: Nvidia, AMD, Intel)

Usage: python tools/prepare_ai.py win-arm64|win-x64|linux-x64     (needs `pip install onnx`)
"""
import pathlib
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

ORT, QNN, OPENVINO, WEBGPU = "1.31.1", "2.7.0", "1.8.1", "0.5.0"
MODEL = "https://huggingface.co/BAAI/bge-small-en-v1.5/resolve/main"
PLATFORM = {"win-arm64": "win_arm64", "win-x64": "win_amd64", "linux-x64": "manylinux_2_28_x86_64"}
QNN_FILES = [
    "onnxruntime_providers_qnn.dll", "Qualcomm_LICENSE.pdf", "QnnHtp.dll", "QnnHtpPrepare.dll", "QnnSystem.dll", "QnnHtpNetRunExtensions.dll",
    "QnnHtpV68Stub.dll", "QnnHtpV73Stub.dll", "QnnHtpV81Stub.dll", "libQnnHtpV68Skel.so", "libQnnHtpV73Skel.so", "libQnnHtpV81Skel.so",
    "libqnnhtpv73.cat", "libqnnhtpv81.cat",
]

target = sys.argv[1]
windows = target.startswith("win")
here = pathlib.Path(__file__).resolve().parent
out = here.parent / "src-tauri" / "resources" / "ai"
out.mkdir(parents=True, exist_ok=True)
work = pathlib.Path(tempfile.mkdtemp(prefix="wallreco-ai-"))


def wheel(name, version):
    folder = work / name
    subprocess.run([sys.executable, "-m", "pip", "download", f"{name}=={version}", "--platform", PLATFORM[target], "--only-binary=:all:",
                    "--python-version", "3.12", "--no-deps", "-d", str(folder)], check=True)
    zipfile.ZipFile(next(folder.glob("*.whl"))).extractall(folder / "x")
    return folder / "x"


def copy(src, name=None, to=out):
    to.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, to / (name or src.name))


ort = wheel("onnxruntime", ORT) / "onnxruntime" / "capi"
webgpu = wheel("onnxruntime-ep-webgpu", WEBGPU)
if windows:
    copy(ort / "onnxruntime.dll")
    copy(ort / "onnxruntime_providers_shared.dll")
    copy(webgpu / "onnxruntime_ep_webgpu" / "onnxruntime_providers_webgpu.dll")
    copy(webgpu / "onnxruntime_ep_webgpu" / "dxcompiler.dll")
else:
    copy(ort / f"libonnxruntime.so.{ORT}", "libonnxruntime.so")
    copy(ort / "libonnxruntime_providers_shared.so")
    copy(webgpu / "onnxruntime_ep_webgpu" / "libonnxruntime_providers_webgpu.so")
copy(next(webgpu.glob("*.dist-info")) / "licenses" / "ThirdPartyNotices.txt", "WebGPU_ThirdPartyNotices.txt")

if target == "win-arm64":
    qnn = wheel("onnxruntime-qnn", QNN) / "onnxruntime_qnn"
    for f in QNN_FILES:
        copy(qnn / f)
else:
    # The plugin with its whole runtime, as Intel ships it, in its own folder.
    ov = wheel("onnxruntime-ep-openvino", OPENVINO) / "onnxruntime_ep_openvino"
    for f in ov.iterdir():
        if f.is_file() and f.suffix != ".py" and "openvino_plugin.so." not in f.name:
            copy(f, to=out / "openvino")
    need = ["onnxruntime_providers_openvino_plugin.dll", "openvino_intel_npu_plugin.dll"] if windows else ["libonnxruntime_providers_openvino_plugin.so", "libopenvino_intel_npu_plugin.so"]
    for f in need:
        assert (out / "openvino" / f).exists(), f"{f} missing from the OpenVINO plugin"

for src, name in (("onnx/model.onnx", "model.onnx"), ("vocab.txt", "vocab.txt")):
    urllib.request.urlretrieve(f"{MODEL}/{src}", out / name)
subprocess.run([sys.executable, str(here / "static_shapes.py"), str(out / "model.onnx"), "128"], check=True)
shutil.rmtree(work, ignore_errors=True)
for f in sorted(out.rglob("*")):
    if f.is_file():
        print(f"{f.stat().st_size:>14,}  {f.relative_to(out)}")
