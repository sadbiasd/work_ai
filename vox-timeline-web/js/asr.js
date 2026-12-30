/* VoxTimeline 浏览器端语音识别：transformers.js + Whisper
   多源自动回退：引擎（esm.sh / jsdelivr）、模型（hf-mirror / huggingface）、运行时（unpkg / jsdelivr）
   下载过的模型文件会由浏览器 Cache API 缓存，重试不浪费流量。 */
(function (global) {
  "use strict";

  const TRANSFORMERS_VERSION = "3.7.5";
  const ORT_VERSION = "1.22.0-dev.20250409-89f8206ba4";

  const LIB_URLS = [
    { url: `https://esm.sh/@huggingface/transformers@${TRANSFORMERS_VERSION}`, label: "esm.sh" },
    { url: `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${TRANSFORMERS_VERSION}/+esm`, label: "cdn.jsdelivr.net" },
  ];
  const MODEL_HOSTS = [
    { host: "https://hf-mirror.com", label: "hf-mirror.com（国内镜像）" },
    { host: "https://huggingface.co", label: "huggingface.co（官方源）" },
  ];
  const WASM_PATHS = [
    { path: `https://unpkg.com/onnxruntime-web@${ORT_VERSION}/dist/`, label: "unpkg.com" },
    { path: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`, label: "cdn.jsdelivr.net" },
  ];

  const NETWORK_ERR_RE = /fetch|network|Failed to fetch|NetworkError|ERR_|timeout|timed out|aborted|reset/i;

  let libPromise = null;
  const pipeCache = new Map();   // key: model -> pipeline 实例
  const pipeLoading = new Map(); // key: model -> Promise（防并发重复加载）

  // -------------------------------------------------------------- 探测
  function probeOnce(url, timeoutMs = 9000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    return fetch(url, { signal: ctrl.signal, cache: "no-store", redirect: "follow" })
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        try { if (res.body && res.body.cancel) res.body.cancel(); } catch (_) { /* ignore */ }
        return true;
      })
      .catch(() => false)
      .finally(() => clearTimeout(timer));
  }

  /** 依次探测候选源，返回按可用性排序的数组（可用的在前；全部不可用时保持原顺序）。 */
  async function probeOrder(candidates, urlOf) {
    const ok = [], bad = [];
    for (const c of candidates) {
      const good = await probeOnce(urlOf(c));
      (good ? ok : bad).push(c);
    }
    return ok.concat(bad);
  }

  // -------------------------------------------------------------- 引擎加载
  function loadLib(onStatus) {
    if (libPromise) return libPromise;
    libPromise = (async () => {
      const errors = [];
      for (const cand of LIB_URLS) {
        try {
          onStatus && onStatus(`正在加载识别引擎（${cand.label}）…`);
          return await import(/* webpackIgnore: true */ cand.url);
        } catch (e) {
          errors.push(`${cand.label}: ${e && e.message ? e.message : e}`);
        }
      }
      libPromise = null;
      throw new Error(
        "无法加载浏览器端识别引擎。已尝试：" + errors.join("；") +
        "。请检查浏览器代理规则是否放行 esm.sh / cdn.jsdelivr.net，或稍后重试。"
      );
    })();
    return libPromise;
  }

  // -------------------------------------------------------------- 流水线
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
      const mod = await loadLib(onStatus);
      const { pipeline, env } = mod;
      env.allowLocalModels = false;
      env.useBrowserCache = true;
      if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
        env.backends.onnx.wasm.numThreads = 1; // github.io 无法设置 COOP/COEP，固定单线程
      }

      // 1) 探测模型源
      onStatus("正在检测可用的模型下载源…");
      const hostOrder = await probeOrder(MODEL_HOSTS, (h) => `${h.host}/${model}/resolve/main/config.json`);
      if (!hostOrder.length || !(await probeOnce(`${hostOrder[0].host}/${model}/resolve/main/config.json`))) {
        // 全部失败时仍按原顺序尝试，但提前告知
        onStatus("所有模型源探测均失败，仍将尝试直接下载（可能较慢或失败）…");
      }

      // 2) 探测推理运行时
      const wasmOrder = await probeOrder(WASM_PATHS, (w) => `${w.path}ort-wasm-simd-threaded.mjs`);

      // 3) 组合尝试创建流水线
      const attempts = [];
      for (const h of hostOrder) for (const w of wasmOrder) attempts.push([h, w]);
      const attemptErrors = [];

      for (const [h, w] of attempts) {
        try {
          env.remoteHost = h.host;
          env.remotePathTemplate = "{model}/resolve/{revision}/";
          if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
            env.backends.onnx.wasm.wasmPaths = w.path;
          }
          onStatus(`正在加载 Whisper 模型（模型源：${h.label}，运行时：${w.label}，首次约 40–80MB，请保持网络连接）…`);
          const pipe = await pipeline("automatic-speech-recognition", model, {
            dtype: "q8",
            device: "wasm",
            progress_callback: (p) => mapProgress(p, onStatus),
          });
          pipeCache.set(model, pipe);
          return pipe;
        } catch (e) {
          const msg = String((e && e.message) || e);
          attemptErrors.push(`${h.label}+${w.label}: ${msg}`);
          if (!NETWORK_ERR_RE.test(msg)) {
            // 非网络类错误（内存、参数等）：重试其他源没有意义
            pipeLoading.delete(model);
            throw new Error(`浏览器端语音识别模型加载失败（${h.label}）：${msg}`);
          }
          onStatus(`源 ${h.label} + ${w.label} 下载失败，自动切换下一个…`);
        }
      }
      pipeLoading.delete(model);
      throw new Error(
        "模型下载失败，所有可用源均未成功。尝试记录：" + attemptErrors.join("；") +
        "。建议：① 稍后点击重试（已下载部分会缓存，能续传）；② 检查代理/防火墙是否放行 hf-mirror.com、unpkg.com、jsdelivr.net；" +
        "③ 网络受限时请使用本地 Python 完整版做语音识别。"
      );
    })();

    pipeLoading.set(model, task);
    return task;
  }

  // -------------------------------------------------------------- 对外接口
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
