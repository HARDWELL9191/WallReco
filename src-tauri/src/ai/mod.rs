//! On-device AI that looks at wallpapers (from JellyReco's engine, with a picture model).
//!
//! Model: TinyCLIP ViT-8M/16 (Microsoft, MIT), its picture half: a preview in, 512 numbers out. Its
//! word half ran once, on the categories (src/core/category-vectors.json), so pictures and
//! categories can be compared without shipping it. On real wallpapers it did as well as CLIP
//! models ten times its size.
//! Hardware, best first (each step only when its plugin ships with the build and finds hardware):
//!  1. NPU: Snapdragon (Qualcomm's QNN plugin, Windows on Arm) or Intel Core Ultra (Intel's OpenVINO
//!     plugin, Windows x64 and Linux; loaded on Intel processors only). The whole model on the NPU
//!     first, then the NPU with the CPU covering any layer it can't run.
//!  2. GPU: ONNX Runtime's WebGPU plugin on any DirectX 12 (Windows) or Vulkan (Linux) GPU from
//!     AMD, Nvidia, Intel or Qualcomm, a discrete card first; software renderers are skipped.
//!  3. CPU.
//! Every wallpaper is embedded once and kept in a small binary file, so the model only runs for ones it
//! hasn't seen.

pub mod picture;
mod store;

use ort::memory::DeviceType;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;
use picture::{Picture, SIDE};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};
use store::VectorStore;

/// Saved vectors; the name changes with the model, so a new model starts fresh.
const STORE_FILE: &str = "pictures-tinyclip-v2.bin";

/// Qualcomm's QNN execution provider (the onnxruntime-qnn plugin).
const QNN_EP: &str = "QNNExecutionProvider";
/// Intel's OpenVINO execution provider (the onnxruntime-ep-openvino plugin).
const OPENVINO_EP: &str = "OpenVINOExecutionProvider";

#[derive(Clone, Serialize)]
pub struct Status {
    /// "npu", "npu+cpu", "gpu", "cpu" or "off".
    pub backend: String,
    pub detail: String,
}

/// Which hardware runs the model (Settings › For You › AI hardware). Automatic: NPU, then GPU, then CPU.
#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Hardware {
    Auto,
    Npu,
    Gpu,
    Cpu,
}

/// What this PC has for the model, for the AI hardware menu (only what's really there is offered).
#[derive(Clone, Serialize)]
pub struct Available {
    /// "Intel NPU" or "Snapdragon NPU".
    pub npu: Option<String>,
    /// The graphics card it would use, e.g. "AMD Radeon".
    pub gpu: Option<String>,
    /// ONNX Runtime couldn't start at all.
    pub error: Option<String>,
}

enum NpuKind {
    /// Snapdragon: Qualcomm's QNN plugin, with its HTP backend library.
    Qnn { backend: PathBuf },
    /// Intel Core Ultra: Intel's OpenVINO plugin.
    OpenVino,
}

/// ONNX Runtime with its plugins registered, and the hardware they found. Made once: ONNX Runtime
/// (through ort) allows a single environment per process, so a change of hardware reuses it.
struct Runtime {
    env: ort::environment::Environment,
    npu: Option<(NpuKind, &'static str)>,
    gpu: Option<String>,
    /// Why an NPU or GPU wasn't found (shown when the CPU ends up running the model).
    notes: Vec<String>,
    /// An Intel NPU that's in this PC but can't be used, and why.
    npu_problem: Option<String>,
}

pub struct Paths {
    /// Folder with ONNX Runtime and its plugins (QNN, OpenVINO in openvino/, WebGPU), and
    /// model.onnx.
    pub resources: PathBuf,
    /// Where the vector file and the NPU's compiled graph / cache are kept.
    pub data: PathBuf,
}

struct Loaded {
    session: Session,
    input: String,
    output: String,
    // Keeps the ONNX Runtime environment alive as long as the session.
    _env: ort::environment::Environment,
}

pub struct Engine {
    paths: Paths,
    runtime: OnceLock<Result<Runtime, String>>,
    hardware: Mutex<Hardware>,
    model: Mutex<Option<Result<Loaded, String>>>,
    status: Mutex<Status>,
    /// How often a running model stopped working.
    lost: std::sync::atomic::AtomicU32,
    /// Read the first time it's needed (in the tray, never).
    store: OnceLock<Mutex<VectorStore>>,
}

impl Engine {
    pub fn new(paths: Paths) -> Self {
        // Absolute folders: ONNX Runtime reads a relative plugin path from its own folder.
        let absolute = |p: PathBuf| std::path::absolute(&p).unwrap_or(p);
        let paths = Paths { resources: absolute(paths.resources), data: absolute(paths.data) };
        let ready = paths.resources.join("model.onnx").exists();
        Self {
            status: Mutex::new(Status {
                backend: if ready { "cpu".into() } else { "off".into() },
                detail: if ready { "Ready (starts the first time it's needed)".into() } else { "Model files missing".into() },
            }),
            paths,
            runtime: OnceLock::new(),
            hardware: Mutex::new(Hardware::Auto),
            model: Mutex::new(None),
            lost: Default::default(),
            store: OnceLock::new(),
        }
    }

    fn store(&self) -> &Mutex<VectorStore> {
        self.store.get_or_init(|| Mutex::new(VectorStore::open(self.paths.data.join(STORE_FILE))))
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    /// The NPU and GPU this PC has for the model (starts ONNX Runtime the first time).
    pub fn available(&self) -> Available {
        match self.runtime() {
            Ok(rt) => Available { npu: rt.npu.as_ref().map(|(_, name)| name.to_string()), gpu: rt.gpu.clone(), error: None },
            Err(e) => Available { npu: None, gpu: None, error: Some(e) },
        }
    }

    /// Picks the hardware. A change drops the running model; the next use starts it on the new one.
    pub fn set_hardware(&self, hardware: Hardware) {
        {
            let mut current = self.hardware.lock().unwrap();
            if *current == hardware {
                return;
            }
            *current = hardware;
        }
        let mut guard = self.model.lock().unwrap_or_else(|p| p.into_inner());
        if guard.take().is_some() {
            *self.status.lock().unwrap() = Status { backend: "cpu".into(), detail: "Ready (starts the first time it's needed)".into() };
        }
    }

    /// Starts the model now (Settings shows which hardware it ended up on).
    pub fn start(&self) -> Status {
        // Only the side effect: the guard is released before reading the status.
        let started = self.loaded();
        drop(started);
        self.status()
    }

    /// The running model, started on the chosen hardware if it isn't yet.
    fn loaded(&self) -> Result<MutexGuard<'_, Option<Result<Loaded, String>>>, String> {
        // Another call is starting the model or embedding: wait a while, but never forever (the
        // app falls back to ranking without the AI and asks again later).
        let started = std::time::Instant::now();
        let mut guard = loop {
            match self.model.try_lock() {
                Ok(g) => break g,
                Err(std::sync::TryLockError::Poisoned(p)) => break p.into_inner(),
                Err(std::sync::TryLockError::WouldBlock) => {
                    if started.elapsed() > std::time::Duration::from_secs(30) {
                        return Err("The on-device AI is busy (still starting). Try again in a moment.".into());
                    }
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
            }
        };
        if guard.is_none() {
            let hardware = *self.hardware.lock().unwrap();
            let first = if hardware == Hardware::Gpu { "Starting…" } else { "Starting (the first start prepares the model for the NPU)…" };
            *self.status.lock().unwrap() = Status { backend: "cpu".into(), detail: first.into() };
            let loaded = self.load(hardware);
            let status = match &loaded {
                Ok((_, s)) => s.clone(),
                Err(e) => Status { backend: "off".into(), detail: format!("Couldn't start: {e}") },
            };
            *self.status.lock().unwrap() = status;
            *guard = Some(loaded.map(|(l, _)| l));
        }
        Ok(guard)
    }

    /// Wallpapers seen before: 512 numbers of what's in them, then how black, how white and how bright they are.
    pub fn known(&self, ids: &[i64]) -> HashMap<i64, Vec<f32>> {
        let store = self.store().lock().unwrap();
        ids.iter().filter_map(|id| store.get(*id).map(|v| (*id, v.to_vec()))).collect()
    }

    /// Looks at new ones and remembers them.
    pub fn see(&self, pictures: Vec<(i64, Picture)>) -> Result<HashMap<i64, Vec<f32>>, String> {
        if pictures.is_empty() {
            return Ok(HashMap::new());
        }
        let mut guard = self.loaded()?;
        if let Err(e) = guard.as_ref().unwrap() {
            return Err(e.clone());
        }
        let mut fresh = Vec::new();
        for (id, p) in pictures {
            let shade = [p.black, p.white, p.light];
            let Some(Ok(loaded)) = guard.as_mut() else { break };
            let mut v = match embed(loaded, p.pixels) {
                Ok(v) => v,
                Err(e) => {
                    // The hardware went away under it (a graphics driver restarting): start fresh next
                    // time, but not forever.
                    if self.lost.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < 3 {
                        *guard = None;
                    }
                    return Err(e);
                }
            };
            v.extend(shade);
            fresh.push((id, v));
        }
        self.store().lock().unwrap().append(&fresh);
        Ok(fresh.into_iter().collect())
    }

    fn runtime(&self) -> Result<&Runtime, String> {
        self.runtime.get_or_init(|| self.detect()).as_ref().map_err(|e| e.clone())
    }

    /// Starts ONNX Runtime, registers the plugins that ship with this build and sees what they find.
    fn detect(&self) -> Result<Runtime, String> {
        let dir = &self.paths.resources;
        trace("loading ONNX Runtime");
        let dylib = dir.join(if cfg!(windows) { "onnxruntime.dll" } else { "libonnxruntime.so" });
        let env = ort::init_from(&dylib)
            .map_err(|e| format!("ONNX Runtime not found ({e})"))?
            .with_name("WallReco")
            .build()
            .map_err(|e| e.to_string())?;
        trace("ONNX Runtime loaded");
        let mut notes = Vec::new();
        let mut npu = None;

        // Snapdragon NPU: Qualcomm's QNN execution provider, a plugin next to onnxruntime.dll.
        let qnn_plugin = dir.join("onnxruntime_providers_qnn.dll");
        let qnn_backend = dir.join("QnnHtp.dll");
        if cfg!(windows) && qnn_plugin.exists() && qnn_backend.exists() {
            match env.register_ep_library(QNN_EP, &qnn_plugin) {
                Ok(()) if env.devices().any(|d| is_qnn_npu(&d)) => npu = Some((NpuKind::Qnn { backend: qnn_backend }, "Snapdragon NPU")),
                Ok(()) => notes.push("no Snapdragon NPU found".to_string()),
                Err(e) => notes.push(format!("QNN plugin: {}", short_reason(&e.to_string()))),
            }
        }
        // Intel Core Ultra NPU: Intel's OpenVINO plugin (in its own folder with the OpenVINO runtime).
        // Only Intel processors have this NPU, so elsewhere the large runtime isn't even loaded.
        let openvino_plugin = ["onnxruntime_providers_openvino_plugin.dll", "libonnxruntime_providers_openvino_plugin.so"]
            .iter()
            .map(|n| dir.join("openvino").join(n))
            .find(|p| p.exists());
        trace(&format!("intel cpu: {}, OpenVINO plugin present: {}", intel_cpu(), openvino_plugin.is_some()));
        let mut npu_problem = None;
        if let Some(plugin) = openvino_plugin.filter(|_| npu.is_none() && intel_cpu()) {
            #[cfg(target_os = "linux")]
            own_runtime(&dir.join("openvino"));
            match env.register_ep_library("openvino", &plugin) {
                Ok(()) if env.devices().any(|d| is_openvino_npu(&d)) => npu = Some((NpuKind::OpenVino, "Intel NPU")),
                Ok(()) => notes.push(NO_INTEL_NPU.to_string()),
                Err(e) => notes.push(format!("OpenVINO plugin: {}", short_reason(&e.to_string()))),
            }
            #[cfg(target_os = "linux")]
            {
                trace(&format!("Intel's libraries: {}", intel_libraries()));
                if npu.is_none() {
                    npu_problem = unused_npu(std::path::Path::new("/"));
                }
            }
        }
        // Any GPU (AMD, Nvidia, Intel, Qualcomm) through ONNX Runtime's WebGPU plugin: DirectX 12 on
        // Windows, Vulkan on Linux.
        let webgpu_plugin = ["onnxruntime_providers_webgpu.dll", "libonnxruntime_providers_webgpu.so", "onnxruntime_providers_webgpu.so"]
            .iter()
            .map(|n| dir.join(n))
            .find(|p| p.exists());
        let mut gpu = None;
        if let Some(plugin) = webgpu_plugin {
            match env.register_ep_library("webgpu", &plugin) {
                Ok(()) => match best_gpu(&env).and_then(|i| env.devices().filter(|d| is_gpu(d)).nth(i)) {
                    Some(d) => gpu = Some(gpu_name(&d)),
                    None => notes.push("GPU: no GPU found".to_string()),
                },
                Err(e) => notes.push(format!("GPU: plugin: {}", short_reason(&e.to_string()))),
            }
        }
        trace(&format!("found NPU: {:?}, GPU: {gpu:?}", npu.as_ref().map(|(_, n)| *n)));
        Ok(Runtime { env, npu, gpu, notes, npu_problem })
    }

    /// Starts the model on the chosen hardware. If that can't run it, the next best does (NPU, GPU,
    /// CPU), and the status says why.
    fn load(&self, hardware: Hardware) -> Result<(Loaded, Status), String> {
        let rt = self.runtime()?;
        let env = &rt.env;
        let dir = &self.paths.resources;
        let model = dir.join("model.onnx");
        let order: &[Hardware] = match hardware {
            Hardware::Auto | Hardware::Npu => &[Hardware::Npu, Hardware::Gpu, Hardware::Cpu],
            Hardware::Gpu => &[Hardware::Gpu, Hardware::Npu, Hardware::Cpu],
            Hardware::Cpu => &[Hardware::Cpu],
        };
        // Why the picked hardware (or, on Automatic, a better one) didn't run the model.
        let mut failed: Vec<String> = Vec::new();
        let with_notes = |detail: String, failed: &[String]| if failed.is_empty() { detail } else { format!("{detail} ({})", failed.join("; ")) };
        for step in order {
            match step {
                Hardware::Npu => {
                    let Some((kind, name)) = &rt.npu else {
                        // This PC has one: say what keeps it from being used, on Automatic too.
                        if let Some(p) = &rt.npu_problem { failed.push(p.clone()); }
                        else if hardware == Hardware::Npu { failed.push("no NPU found".into()); }
                        continue;
                    };
                    // Whole model on the NPU first; then the NPU with the CPU covering any layer it can't run.
                    for (backend, npu_only) in [("npu", true), ("npu+cpu", false)] {
                        trace(&format!("{name} session ({backend})"));
                        let session = match kind {
                            NpuKind::Qnn { backend: htp } => self.npu_session(env, &model, htp, npu_only),
                            NpuKind::OpenVino => self.openvino_npu_session(env, &model, npu_only),
                        };
                        match session {
                            Ok(session) => {
                                let api = if matches!(kind, NpuKind::Qnn { .. }) { "QNN" } else { "OpenVINO" };
                                let detail = if npu_only { format!("{name} ({api})") } else { format!("{name} with CPU help ({api})") };
                                return Ok((finish(session, env.clone())?, Status { backend: backend.into(), detail: with_notes(detail, &failed) }));
                            }
                            Err(e) => failed.push(format!("{backend}: {}", short_reason(&e))),
                        }
                    }
                }
                Hardware::Gpu => {
                    if rt.gpu.is_none() {
                        if hardware == Hardware::Gpu { failed.push("no GPU found".into()); }
                        continue;
                    }
                    trace("WebGPU session");
                    match self.gpu_session(env, &model) {
                        Ok((session, name)) => {
                            let api = if cfg!(windows) { "WebGPU over DirectX 12" } else { "WebGPU over Vulkan" };
                            return Ok((finish(session, env.clone())?, Status { backend: "gpu".into(), detail: with_notes(format!("GPU: {name} ({api})"), &failed) }));
                        }
                        Err(e) => failed.push(format!("GPU: {}", short_reason(&e))),
                    }
                }
                Hardware::Cpu | Hardware::Auto => {
                    trace(&format!("CPU session (notes so far: {failed:?})"));
                    // Named, or ONNX Runtime picks among everything registered, an NPU that just failed included.
                    let none: Vec<(String, String)> = Vec::new();
                    let session = base_builder(env)?
                        .with_devices(env.devices().filter(is_cpu).take(1), Some(&none))
                        .map_err(|e| e.to_string())?
                        .commit_from_file(&model)
                        .map_err(|e| e.to_string())?;
                    trace("CPU session ready");
                    // On Automatic, say why nothing faster was used.
                    let mut why = failed.clone();
                    if hardware == Hardware::Auto && rt.npu.is_none() && rt.gpu.is_none() {
                        why.extend(rt.notes.iter().cloned());
                    }
                    return Ok((finish(session, env.clone())?, Status { backend: "cpu".into(), detail: with_notes("CPU".into(), &why) }));
                }
            }
        }
        Err("no hardware could run the model".into())
    }

    /// A session on the GPU through the WebGPU plugin. The plugin takes one GPU at a time, so with
    /// several (e.g. a Radeon or GeForce card plus the processor's own graphics) it gets the best one:
    /// a discrete card first. Software renderers (Windows' WARP, Mesa's llvmpipe) don't count: the
    /// CPU path is faster than a GPU emulated on the CPU.
    fn gpu_session(&self, env: &ort::environment::Environment, model: &Path) -> Result<(Session, String), String> {
        let best = best_gpu(env).ok_or("no GPU found")?;
        let chosen = || env.devices().filter(|d| is_gpu(d)).nth(best);
        let name = chosen().map(|d| gpu_name(&d)).unwrap_or_else(|| "GPU".into());
        let options: Vec<(String, String)> = Vec::new();
        let session = base_builder(env)?
            .with_config_entry("session.disable_cpu_ep_fallback", "0")
            .map_err(|e| e.to_string())?
            .with_devices(chosen().into_iter(), Some(&options))
            .map_err(|e| e.to_string())?
            .commit_from_file(model)
            .map_err(|e| e.to_string())?;
        Ok((session, name))
    }

    /// The Intel NPU through OpenVINO. OpenVINO compiles the model for the NPU the first time and
    /// keeps the result in its cache folder, so later starts are quick.
    fn openvino_npu_session(&self, env: &ort::environment::Environment, model: &Path, npu_only: bool) -> Result<Session, String> {
        let is_npu = is_openvino_npu;
        if !env.devices().any(|d| is_npu(&d)) {
            return Err(NO_INTEL_NPU.into());
        }
        let cache = self.paths.data.join("openvino-cache");
        let attempt = |use_cache: bool| -> Result<Session, String> {
            let mut options: Vec<(String, String)> = Vec::new();
            if use_cache && std::fs::create_dir_all(&cache).is_ok() {
                options.push((format!("{OPENVINO_EP}.cache_dir"), cache.display().to_string()));
            }
            let mut b = base_builder(env)?;
            if npu_only {
                b = b.with_config_entry("session.disable_cpu_ep_fallback", "1").map_err(|e| e.to_string())?;
            }
            b.with_devices(env.devices().filter(|d| is_npu(d)), Some(&options))
                .map_err(|e| e.to_string())?
                .commit_from_file(model)
                .map_err(|e| e.to_string())
        };
        // The cache isn't essential: run without it rather than lose the NPU.
        attempt(true).or_else(|first| {
            let _ = std::fs::remove_dir_all(&cache);
            attempt(false).map_err(|e| format!("{e} (first try: {first})"))
        })
    }

    fn npu_session(&self, env: &ort::environment::Environment, model: &Path, backend: &Path, npu_only: bool) -> Result<Session, String> {
        let is_npu = is_qnn_npu;
        if !env.devices().any(|d| is_npu(&d)) {
            return Err("no Snapdragon NPU found".into());
        }
        let options = vec![
            (format!("{QNN_EP}.backend_path"), backend.display().to_string()),
            // Balanced: fast enough for one synopsis at a time, easier on the battery than burst.
            (format!("{QNN_EP}.htp_performance_mode"), "balanced".to_string()),
        ];
        // The NPU compiles the model the first time (a few seconds); the compiled graph is saved
        // and reused on later launches.
        let ctx = self.paths.data.join(if npu_only { "tinyclip-qnn-ctx.onnx" } else { "tinyclip-qnn-mixed-ctx.onnx" });
        let builder = |save_ctx: bool| -> Result<ort::session::builder::SessionBuilder, String> {
            let mut b = base_builder(env)?;
            if npu_only {
                b = b.with_config_entry("session.disable_cpu_ep_fallback", "1").map_err(|e| e.to_string())?;
            }
            if save_ctx {
                b = b
                    .with_config_entry("ep.context_enable", "1")
                    .and_then(|b| b.with_config_entry("ep.context_file_path", ctx.display().to_string()))
                    .and_then(|b| b.with_config_entry("ep.context_embed_mode", "1"))
                    .map_err(|e| e.to_string())?;
            }
            b.with_devices(env.devices().filter(|d| is_npu(d)), Some(&options)).map_err(|e| e.to_string())
        };
        if ctx.exists() {
            match builder(false)?.commit_from_file(&ctx) {
                Ok(s) => return Ok(s),
                Err(_) => {
                    let _ = std::fs::remove_file(&ctx); // stale (driver update): compile again
                }
            }
        }
        match builder(true)?.commit_from_file(model) {
            Ok(s) => Ok(s),
            // Saving the compiled graph isn't essential: run without it rather than lose the NPU.
            Err(first) => {
                let _ = std::fs::remove_file(&ctx);
                builder(false)?.commit_from_file(model).map_err(|e| format!("{e} (first try: {first})"))
            }
        }
    }
}

fn is_cpu(d: &ort::device::Device<'_>) -> bool {
    d.ep().is_ok_and(|ep| ep == "CPUExecutionProvider")
}

fn is_qnn_npu(d: &ort::device::Device<'_>) -> bool {
    d.ep().is_ok_and(|ep| ep == QNN_EP) && d.hardware_device().ty() == DeviceType::NPU
}

fn is_openvino_npu(d: &ort::device::Device<'_>) -> bool {
    d.ep().is_ok_and(|ep| ep == OPENVINO_EP)
        && (d.hardware_device().ty() == DeviceType::NPU || ep_metadata(d, c"ov_device").is_some_and(|v| v.starts_with("NPU")))
}

/// A real GPU through the WebGPU plugin; software renderers (Windows' WARP, Mesa's llvmpipe) don't
/// count: the CPU path is faster than a GPU emulated on the CPU.
fn is_gpu(d: &ort::device::Device<'_>) -> bool {
    d.ep().is_ok_and(|ep| ep.to_ascii_lowercase().contains("webgpu"))
        && d.hardware_device().ty() == DeviceType::GPU
        && !SOFTWARE_GPU_VENDORS.contains(&gpu_facts(d).0)
}

/// Index (among is_gpu devices) of the best GPU: a discrete card first.
fn best_gpu(env: &ort::environment::Environment) -> Option<usize> {
    env.devices().filter(|d| is_gpu(d)).enumerate().min_by_key(|(i, d)| (gpu_rank(d), *i)).map(|(i, _)| i)
}

fn base_builder(env: &ort::environment::Environment) -> Result<ort::session::builder::SessionBuilder, String> {
    Session::builder(env)
        .map_err(|e| e.to_string())?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        // Snapdragon: 2 threads (the NPU does the work). Elsewhere: up to 4 of the CPU's cores.
        .and_then(|b| b.with_intra_threads(if cfg!(all(windows, target_arch = "aarch64")) { 2 } else { std::thread::available_parallelism().map(|n| n.get().clamp(1, 4)).unwrap_or(2) }))
        .map_err(|e| e.to_string())
}

fn finish(session: Session, env: ort::environment::Environment) -> Result<Loaded, String> {
    let input = session.inputs().first().map(|i| i.name().to_string()).ok_or("model has no input")?;
    let output = session.outputs().first().map(|o| o.name().to_string()).ok_or("model has no output")?;
    Ok(Loaded { session, input, output, _env: env })
}

/// What the model sees, scaled to unit length.
fn embed(l: &mut Loaded, pixels: Vec<f32>) -> Result<Vec<f32>, String> {
    let tensor = Tensor::from_array(([1i64, 3, SIDE as i64, SIDE as i64], pixels)).map_err(|e| e.to_string())?;
    let outputs = l.session.run(vec![(l.input.clone(), ort::session::SessionInputValue::from(tensor))]).map_err(|e| e.to_string())?;
    let (_, data) = outputs[l.output.as_str()].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    let norm = data.iter().map(|x| x * x).sum::<f32>().sqrt();
    if !(norm > 0.0 && norm.is_finite()) {
        return Err("the model gave no answer".into());
    }
    Ok(data.iter().map(|x| x / norm).collect())
}

const NO_INTEL_NPU: &str = "no Intel NPU found";

/// PCI vendor ids.
const AMD: u32 = 0x1002;
const NVIDIA: u32 = 0x10de;
const INTEL: u32 = 0x8086;
const QUALCOMM: u32 = 0x5143;
/// Software GPUs: Microsoft's WARP (Windows) and Mesa's llvmpipe / lavapipe (Vulkan's id for Mesa).
const SOFTWARE_GPU_VENDORS: [u32; 2] = [0x1414, 0x10005];

/// The GPU's PCI vendor id and whether ONNX Runtime found it to be a discrete card (if it says).
fn gpu_facts(d: &ort::device::Device<'_>) -> (u32, Option<bool>) {
    use ort::AsPointer;
    let hw = d.hardware_device();
    let api = ort::api();
    // SAFETY: read-only ONNX Runtime getters on a live device; the strings belong to the device.
    unsafe {
        let vendor = (api.HardwareDevice_VendorId)(hw.ptr());
        let kv = (api.HardwareDevice_Metadata)(hw.ptr());
        let discrete = if kv.is_null() {
            None
        } else {
            let v = (api.GetKeyValue)(kv, c"Discrete".as_ptr());
            (!v.is_null()).then(|| matches!(std::ffi::CStr::from_ptr(v).to_bytes(), b"1" | b"true" | b"True"))
        };
        (vendor, discrete)
    }
}

/// A value the execution provider attached to its device (e.g. OpenVINO's "ov_device": "NPU").
fn ep_metadata(d: &ort::device::Device<'_>, key: &std::ffi::CStr) -> Option<String> {
    use ort::AsPointer;
    let api = ort::api();
    // SAFETY: read-only ONNX Runtime getters on a live device; the strings belong to the device.
    unsafe {
        let kv = (api.EpDevice_EpMetadata)(d.ptr());
        if kv.is_null() {
            return None;
        }
        let v = (api.GetKeyValue)(kv, key.as_ptr());
        (!v.is_null()).then(|| std::ffi::CStr::from_ptr(v).to_string_lossy().into_owned())
    }
}

/// Lower is better: a discrete card, then a Radeon/GeForce, then other GPUs, integrated graphics last.
fn gpu_rank(d: &ort::device::Device<'_>) -> u8 {
    match gpu_facts(d) {
        (_, Some(true)) => 0,
        (AMD | NVIDIA, None) => 1,
        (_, None) => 2,
        (_, Some(false)) => 3,
    }
}

fn gpu_name(d: &ort::device::Device<'_>) -> String {
    let (vendor, _) = gpu_facts(d);
    match vendor {
        AMD => "AMD Radeon".into(),
        NVIDIA => "Nvidia GeForce".into(),
        INTEL => "Intel".into(),
        QUALCOMM => "Qualcomm Adreno".into(),
        _ => d.hardware_device().vendor().unwrap_or("GPU").to_string(),
    }
}

/// WALLRECO_AI_TRACE=1: each step of picking the AI backend on stderr (finding where a machine fails).
fn trace(step: &str) {
    if std::env::var_os("WALLRECO_AI_TRACE").is_some() {
        eprintln!("[ai] {step}");
    }
}

/// Loads OpenVINO from its own folder before anything asks for it by name. The AppImage has another copy
/// among its shared libraries, which would win, and OpenVINO looks for its NPU part next to itself.
#[cfg(target_os = "linux")]
fn own_runtime(dir: &Path) {
    use libloading::os::unix::{Library, RTLD_GLOBAL, RTLD_NOW};
    let Ok(files) = std::fs::read_dir(dir) else { return };
    let names: Vec<PathBuf> = files.flatten().map(|f| f.path()).collect();
    for start in ["libtbb.so.", "libopenvino.so."] {
        for p in names.iter().filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(start))) {
            // SAFETY: Intel's own libraries, as shipped with the app; loading them only registers them.
            match unsafe { Library::open(Some(p), RTLD_NOW | RTLD_GLOBAL) } {
                Ok(l) => std::mem::forget(l),
                Err(e) => trace(&format!("{}: {e}", p.display())),
            }
        }
    }
}

/// Tells Intel's loader where the packed NPU driver is: it only looks in the system's folders. First thing
/// at the start, while there's one thread (the environment isn't safe to change later).
#[cfg(target_os = "linux")]
pub fn npu_driver() {
    const DRIVER: &str = "ZE_ENABLE_ALT_DRIVERS";
    let Some(driver) = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.parent()?.join("lib/WallReco/ai/openvino/libze_intel_npu.so.1"))) else { return };
    if intel_cpu() && driver.is_file() && std::env::var_os(DRIVER).is_none() {
        std::env::set_var(DRIVER, driver);
    }
}

/// For the trace: which of Intel's libraries are loaded, and from where.
#[cfg(target_os = "linux")]
fn intel_libraries() -> String {
    let maps = std::fs::read_to_string("/proc/self/maps").unwrap_or_default();
    let mut all: Vec<&str> = maps.lines().filter_map(|l| l.split_whitespace().last()).filter(|p| p.contains("libopenvino") || p.contains("libze_")).collect();
    all.dedup();
    all.join(" ")
}

/// Why the Intel NPU that Linux knows of can't be used. None: there isn't one. (`root` is / but in tests.)
#[cfg(target_os = "linux")]
fn unused_npu(root: &Path) -> Option<String> {
    let name = std::fs::read_dir(root.join("sys/class/accel")).ok()?.flatten().find(|d| {
        std::fs::read_to_string(d.path().join("device/vendor")).is_ok_and(|v| v.trim() == "0x8086")
    })?;
    let device = root.join("dev/accel").join(name.file_name());
    Some(match std::fs::OpenOptions::new().read(true).write(true).open(&device) {
        Ok(_) => "Intel NPU: its driver didn't start".into(),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => format!("Intel NPU: no permission for /dev/accel/{}", name.file_name().to_string_lossy()),
        Err(e) => format!("Intel NPU: {}", short_reason(&e.to_string())),
    })
}

/// Whether this is an Intel processor (the only ones with an Intel NPU).
fn intel_cpu() -> bool {
    #[cfg(target_arch = "x86_64")]
    {
        #[allow(unused_unsafe)]
        // SAFETY: CPUID leaf 0 exists on every x86_64 processor.
        let r = unsafe { core::arch::x86_64::__cpuid(0) };
        let mut vendor = [0u8; 12];
        vendor[..4].copy_from_slice(&r.ebx.to_le_bytes());
        vendor[4..8].copy_from_slice(&r.edx.to_le_bytes());
        vendor[8..].copy_from_slice(&r.ecx.to_le_bytes());
        &vendor == b"GenuineIntel"
    }
    #[cfg(not(target_arch = "x86_64"))]
    {
        false
    }
}

/// A short reason for the settings page (ONNX Runtime's errors include source paths and C++ signatures).
fn short_reason(e: &str) -> String {
    // OpenVINO starts with every source file it went through.
    let own: String = e.lines().filter(|l| !l.trim_start().starts_with("Exception from ")).collect::<Vec<_>>().join("\n");
    let e = if own.trim().is_empty() { e } else { own.trim() };
    let pieces: Vec<&str> = e.split(". ").flat_map(|p| p.split(" : ")).map(|p| p.trim().trim_matches(|c| c == '(' || c == ')' || c == '.').trim()).collect();
    let readable = pieces.iter().rev().find(|p| !p.is_empty() && !p.contains("::") && !p.starts_with('/') && !p.starts_with('[') && p.chars().any(|c| c == ' ')).copied().unwrap_or(e);
    let mut t: String = readable.chars().take(160).collect();
    if readable.chars().count() > 160 { t.push('…'); }
    t
}

#[cfg(test)]
mod reason_tests {
    #[cfg(target_os = "linux")]
    #[test]
    fn says_why_an_npu_is_unused() {
        let root = std::env::temp_dir().join(format!("wallreco-npu-{}", std::process::id()));
        assert_eq!(super::unused_npu(&root), None);
        std::fs::create_dir_all(root.join("sys/class/accel/accel0/device")).unwrap();
        std::fs::write(root.join("sys/class/accel/accel0/device/vendor"), "0x1022\n").unwrap();
        assert_eq!(super::unused_npu(&root), None);
        std::fs::write(root.join("sys/class/accel/accel0/device/vendor"), "0x8086\n").unwrap();
        assert!(super::unused_npu(&root).unwrap().starts_with("Intel NPU: "));
        std::fs::create_dir_all(root.join("dev/accel")).unwrap();
        std::fs::write(root.join("dev/accel/accel0"), "").unwrap();
        assert_eq!(super::unused_npu(&root).unwrap(), "Intel NPU: its driver didn't start");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn short() {
        let v = "Exception from src/inference/src/cpp/core.cpp:117:\nException from src/plugins/intel_npu/src/plugin/src/plugin.cpp:586:\nL0 zeCommandQueueCreate result: ZE_RESULT_ERROR_UNINITIALIZED, code 0x78000001 - driver is not initialized\n\n";
        assert_eq!(super::short_reason(v), "L0 zeCommandQueueCreate result: ZE_RESULT_ERROR_UNINITIALIZED, code 0x78000001 - driver is not initialized");
        let a = "/onnxruntime_src/onnxruntime/core/session/plugin_ep/ep_plugin_provider_interfaces.cc:71 virtual std::unique_ptr<onnxruntime::IExecutionProvider> onnxruntime::PluginExecutionProviderFactory::CreateProvider(const OrtSessionOptions&, const OrtLogger&) Error creating execution provider: [ONNXRuntimeError] : 2 : INVALID_ARGUMENT : WebGPU EP factory currently only supports one device at a time. )";
        assert_eq!(super::short_reason(a), "WebGPU EP factory currently only supports one device at a time");
        let b = "x.cc:130 onnxruntime::webgpu::WebGpuContext::Initialize(const onnxruntime::webgpu::WebGpuContextConfig&)::<lambda()> adapter_result.status == wgpu::RequestAdapterStatus::Success was false. Failed to get a WebGPU adapter: No supported adapters";
        assert_eq!(super::short_reason(b), "Failed to get a WebGPU adapter: No supported adapters");
    }
}
