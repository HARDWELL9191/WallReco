"""Fills src-tauri/resources/ai for one build: ONNX Runtime, the plugins for that PC's AI hardware,
and the picture half of TinyCLIP with a fixed input shape. ONNX Runtime and plugins as in JellyReco.

  win-arm64: Qualcomm QNN (Snapdragon NPU) + WebGPU (Adreno)
  win-x64:   Intel OpenVINO (Core Ultra NPU) + WebGPU (any DirectX 12 GPU: Nvidia, AMD, Intel)
  linux-x64: Intel OpenVINO (Core Ultra NPU) + WebGPU (any Vulkan GPU: Nvidia, AMD, Intel)

Usage: python tools/prepare_ai.py win-arm64|win-x64|linux-x64     (needs `pip install onnx`)
"""
import hashlib
import pathlib
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

ORT, QNN, OPENVINO, WEBGPU = "1.31.1", "2.7.0", "1.8.1", "0.5.0"
# Intel's NPU driver for Linux with its compiler, and the loader it's found through. Windows has them already;
# on Linux they're rarely installed. The driver release has to be one Intel checked with OPENVINO's runtime.
NPU_LINUX = [
    ("https://github.com/intel/linux-npu-driver/releases/download/v1.39.1/linux-npu-driver-v1.39.1.20261119-44517102376-ubuntu2404.tar.gz",
     "884a461b152281f259cd6759a8ae17a77968712b939543607360ec562d4741fc"),
    ("https://github.com/oneapi-src/level-zero/releases/download/v1.34.0/libze1_1.34.0%2Bu24.04_amd64.deb",
     "45210e4549cd965ad7b9f160eefe53cbcdba01af341bea7ac7ba0aedeeb613ba"),
]
NPU_LINUX_FILES = ["libze_loader.so.1", "libze_intel_npu.so.1", "libopenvino_intel_npu_compiler_loader.so", "libopenvino_intel_npu_compiler.so"]
MODEL = "https://huggingface.co/onnx-community/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M-ONNX/resolve/main/onnx/model.onnx"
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
    if not windows:
        npu = work / "npu"
        npu.mkdir()
        for url, sha in NPU_LINUX:
            file = npu / url.rsplit("/", 1)[1]
            urllib.request.urlretrieve(url, file)
            assert hashlib.sha256(file.read_bytes()).hexdigest() == sha, f"{file.name} isn't the file it should be"
            if file.suffix == ".gz":
                shutil.unpack_archive(file, npu, filter="data")
        for deb in npu.glob("*.deb"):
            subprocess.run(["dpkg-deb", "-x", str(deb), str(npu / "x")], check=True)
        for f in NPU_LINUX_FILES:
            copy(npu / "x/usr/lib/x86_64-linux-gnu" / f, to=out / "openvino")
            # They look for each other by name: next to themselves first.
            subprocess.run(["patchelf", "--set-rpath", "$ORIGIN", str(out / "openvino" / f)], check=True)
        (out / "openvino" / "Intel_NPU_driver_LICENSES.txt").write_text(
            "libze_intel_npu: Intel Linux NPU driver, MIT License, Copyright Intel Corporation, https://github.com/intel/linux-npu-driver\n"
            "libopenvino_intel_npu_compiler: Intel NPU compiler, Apache License 2.0, https://github.com/openvinotoolkit/npu_compiler\n"
            "libze_loader: oneAPI Level Zero loader, MIT License, Copyright Intel Corporation, https://github.com/oneapi-src/level-zero\n")

# The whole model (words and pictures) in, only the part from pixels to numbers out, for one picture at a time.
import onnx  # noqa: E402
from onnx.utils import Extractor  # noqa: E402

urllib.request.urlretrieve(MODEL, work / "whole.onnx")
part = Extractor(onnx.shape_inference.infer_shapes(onnx.load(str(work / "whole.onnx")))).extract_model(["pixel_values"], ["image_embeds"])
for value, shape in ((part.graph.input[0], (1, 3, 224, 224)), (part.graph.output[0], (1, 512))):
    for dim, n in zip(value.type.tensor_type.shape.dim, shape):
        dim.ClearField("dim_param")
        dim.dim_value = n
del part.graph.value_info[:]
part = onnx.shape_inference.infer_shapes(part)
onnx.checker.check_model(part)
onnx.save(part, str(out / "model.onnx"))
shutil.rmtree(work, ignore_errors=True)
for f in sorted(out.rglob("*")):
    if f.is_file():
        print(f"{f.stat().st_size:>14,}  {f.relative_to(out)}")
