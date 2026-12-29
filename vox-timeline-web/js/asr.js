/* VoxTimeline 浏览器端语音识别：transformers.js + Whisper（按需加载，模型来自 hf-mirror） */
(function (global) {
  "use strict";

  const LIB_URL = "https://esm.sh/@huggingface/transformers@3.7.5";
  const MIRROR = "https://hf-mirror.com";
  const ORT_WASM = "https://unpkg.com/onnxruntime-web@1.22.0-dev.20250409-89f8206ba4/dist/";

  let libPromise = null;
  const pipeCache = new Map();
  const pipeLoading = new Map();

  async function loadLib() {
    if (!libPromise) {
      libPromise = import(/* webpackIgnore: true */ LIB_URL).catch((e) => {
        libPromise = null;
        throw new Error("无法加载浏览器端识别引擎（需要联网访问 esm.sh）。" + (e && e.message ? ` ${e.message}` : ""));
      });
    }
    return libPromise;
  }

  function mapProgress(p, onStatus) {
    if (!p || !p.file || !onStatus) return;
    const pct = Math.max(0, Math.min(100, Math.round(Number(p.progress || 0))));
    const name = String(p.file).split("/").pop();
    if (p.status === "progress") onStatus(`正在下载模型：${name} ${pct}%`, null);
    else if (p.status === "done") onStatus(`模型文件已就绪：${name}`, null);
    else if (p.status === "initiate") onStatus(`准备下载模型：${name}`, null);
  }

  async function getPipeline(model, onStatus) {
    if (pipeCache.has(model)) return pipeCache.get(model);
    if (pipeLoading.has(model)) return pipeLoading.get(model);
    const task = (async () => {
      const mod = await loadLib();
      const { pipeline, env } = mod;
      env.allowLocalModels = false;
      env.remoteHost = MIRROR;
      env.remotePathTemplate = "{model}/resolve/{revision}/";
      if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
        env.backends.onnx.wasm.wasmPaths = ORT_WASM;
        env.backends.onnx.wasm.numThreads = 1;
      }
      onStatus && onStatus("正在加载 Whisper 模型（首次约 40–80MB，请保持网络连接）…", null);
      try {
        const pipe = await pipeline("automatic-speech-recognition", model, {
          dtype: "q8",
          device: "wasm",
          progress_callback: (p) => mapProgress(p, onStatus),
        });
        pipeCache.set(model, pipe);
        return pipe;
      } catch (e) {
        pipeLoading.delete(model);
        throw new Error("浏览器端语音识别模型加载失败：请检查网络是否能访问 hf-mirror.com / unpkg.com，或稍后重试。" + (e && e.message ? `（${e.message}）` : ""));
      }
    })();
    pipeLoading.set(model, task);
    return task;
  }

  async function transcribe(samples, opts = {}) {
    const model = opts.model || "Xenova/whisper-tiny";
    const onStatus = opts.onStatus || (() => {});
    const pipe = await getPipeline(model, onStatus);
    onStatus("语音识别进行中（粗略文稿，请校对时间与文本）…", null);
    const options = {
      task: "transcribe",
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
    };
    if (opts.language && opts.language !== "auto") options.language = opts.language;
    let out;
    try {
      out = await pipe(samples, options);
    } catch (e) {
      throw new Error("浏览器端语音识别失败：" + (e && e.message ? e.message : e));
    }
    const chunks = Array.isArray(out && out.chunks) ? out.chunks : [];
    return { text: (out && out.text) || "", chunks };
  }

  global.VTAsr = { transcribe };
})(window);
