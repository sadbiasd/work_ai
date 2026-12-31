/* VoxTimeline 纯前端 v1：界面与交互 */
(function () {
  "use strict";

  const Core = window.VTCore;
  const Store = window.VTStore;
  const $ = (id) => document.getElementById(id);

  const state = {
    project: null,
    projectId: localStorage.getItem("voxtimeline.pid") || "",
    track: "source",
    cues: [],
    issues: [],
    selected: -1,
    duration: 0,
    waveform: [],
    silences: [],
    speech: [],
    busy: false,
    settings: { export_bom: true, theme: "light" },
    videoBlob: null,
    videoUrl: null,
    videoStored: false,
    audioSamples: null,
    audioSamplesId: null,
    tl: { dragging: null },
    saveTimer: null,
    modalResolve: { prompt: null, confirm: null },
  };

  // ------------------------------------------------------------ 基础 UI
  function toast(msg, type = "info", ms = 4200) {
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    $("toastStack").appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity .3s";
      setTimeout(() => el.remove(), 320);
    }, ms);
  }

  function setStatus(text, kind = "idle") {
    // 错误不再在顶部显示任何红色提示：详情只在对应卡片的结果框内展示
    if (kind === "error") return;
    $("statusChip").dataset.state = kind;
    $("statusText").textContent = text;
  }

  function showProgress(title, msg) {
    $("progressBackdrop").hidden = false;
    $("progressTitle").textContent = title;
    $("progressMsg").textContent = msg || "";
    setProgress(null);
  }

  function setProgress(frac, msg) {
    const fill = $("progressFill");
    if (frac === null || frac === undefined || Number.isNaN(frac)) {
      fill.style.animation = "pulse 1.1s infinite";
      fill.style.width = "100%";
      fill.style.background = "repeating-linear-gradient(90deg,var(--accent) 0 22px,transparent 22px 44px)";
      $("progressPct").textContent = "处理中";
    } else {
      const p = Math.max(0, Math.min(1, frac));
      fill.style.animation = "none";
      fill.style.background = "linear-gradient(90deg,var(--accent),var(--accent-2))";
      fill.style.width = `${(p * 100).toFixed(1)}%`;
      $("progressPct").textContent = `${Math.round(p * 100)}%`;
    }
    if (msg) $("progressMsg").textContent = msg;
  }

  function hideProgress() { $("progressBackdrop").hidden = true; }

  function fmtShort(sec) {
    sec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
  }

  function fmtTime(sec) { return Core.formatTime(sec, ",", true); }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function trackLabel() { return state.track === "translation" ? "译文轨" : "原文轨"; }

  // ------------------------------------------------------------ 主题 / 弹窗
  function applyTheme(theme) {
    state.settings.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = state.settings.theme;
    const btn = $("btnTheme");
    if (btn) btn.textContent = state.settings.theme === "dark" ? "☀ 浅色" : "🌙 深色";
  }

  function readSettings() {
    try {
      const raw = localStorage.getItem("voxtimeline.settings");
      if (raw) {
        const s = JSON.parse(raw);
        if (s && typeof s.export_bom === "boolean") state.settings.export_bom = s.export_bom;
        if (s && (s.theme === "dark" || s.theme === "light")) state.settings.theme = s.theme;
      }
    } catch (_) { /* ignore */ }
    applyTheme(state.settings.theme);
  }

  function saveSettingsLocal() {
    try { localStorage.setItem("voxtimeline.settings", JSON.stringify(state.settings)); } catch (_) { /* ignore */ }
  }

  function askText(title, label, defaultValue = "") {
    return new Promise((resolve) => {
      $("promptTitle").textContent = title;
      $("promptLabel").textContent = label;
      $("promptInput").value = defaultValue;
      state.modalResolve.prompt = resolve;
      $("modalPrompt").hidden = false;
      setTimeout(() => { $("promptInput").focus(); $("promptInput").select(); }, 30);
    });
  }

  function askConfirm(title, message, okText = "确定") {
    return new Promise((resolve) => {
      $("confirmTitle").textContent = title;
      $("confirmMessage").textContent = message;
      $("confirmOk").textContent = okText;
      state.modalResolve.confirm = resolve;
      $("modalConfirm").hidden = false;
    });
  }

  function resolvePrompt(value) {
    const fn = state.modalResolve.prompt;
    state.modalResolve.prompt = null;
    $("modalPrompt").hidden = true;
    if (fn) fn(value);
  }

  function resolveConfirm(value) {
    const fn = state.modalResolve.confirm;
    state.modalResolve.confirm = null;
    $("modalConfirm").hidden = true;
    if (fn) fn(value);
  }

  // ------------------------------------------------------------ 项目

  function newProjectObject(name) {
    const now = Date.now() / 1000;
    return {
      id: Store.uid(),
      name: (name || "未命名项目").trim().slice(0, 80) || "未命名项目",
      created_at: now,
      updated_at: now,
      video: null,
      source_cues: [],
      translation_cues: [],
      source_meta: { filename: "", kind: "", has_times: false, count: 0 },
      translation_meta: { filename: "", kind: "", has_times: false, count: 0 },
      analysis: { silences: null, speech_segments: null, waveform: null, timeline_method: "" },
      align_report: null,
    };
  }

  async function createProject(name) {
    const p = newProjectObject(name);
    await Store.saveProject(p);
    return p;
  }

  // ------------------------------------------------------------ 内置示例项目
  function buildDemoData() {
    const dur = 36;
    const speech = [[1.2, 5.0], [5.6, 10.4], [11.0, 16.8], [17.5, 23.0], [23.6, 29.5], [30.2, 34.8]];
    const silences = [];
    let cursor = 0;
    for (const [a, b] of speech) {
      if (a > cursor) silences.push({ start: Core.round3(cursor), end: Core.round3(a) });
      cursor = b;
    }
    if (cursor < dur) silences.push({ start: Core.round3(cursor), end: dur });
    const rand = (i) => { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); };
    const peaks = [];
    const buckets = 800;
    for (let i = 0; i < buckets; i++) {
      const t = (i / buckets) * dur;
      const inSpeech = speech.some(([a, b]) => t >= a && t <= b);
      peaks.push(inSpeech
        ? Math.round((0.45 + rand(i) * 0.5) * 1000) / 1000
        : Math.round((0.02 + rand(i) * 0.06) * 1000) / 1000);
    }
    const srcTexts = [
      "欢迎使用 VoxTimeline 字幕自动打轴工作台。",
      "上传视频后，浏览器会在本地完成音频与静音分析。",
      "导入原文与译文文稿，即可自动估算时间轴并逐句映射。",
      "也可以点击「生成粗略文稿」，用浏览器端语音识别直接生成字幕。",
      "校对完成后，一键导出 SRT 或 VTT 字幕文件。",
      "视频全程不上传云端，所有处理都在你的浏览器内完成。",
    ];
    const enTexts = [
      "Welcome to VoxTimeline, the subtitle timing workbench.",
      "Upload a video and the browser analyzes audio and silence locally.",
      "Import source and translation texts to estimate the timeline automatically.",
      "Or draft subtitles directly with in-browser speech recognition.",
      "After proofreading, export subtitles as SRT or VTT in one click.",
      "Your video never leaves the browser - all processing is local.",
    ];
    const source_cues = speech.map(([a, b], i) => Core.makeCue({
      start: a, end: b, text: srcTexts[i], source: "manual", confidence: 1,
      needs_review: false, note: "内置演示数据",
    }));
    const translation_cues = speech.map(([a, b], i) => Core.makeCue({
      start: a, end: b, text: enTexts[i], source: "translated", confidence: 0.95,
      needs_review: false, note: "由原文时间映射（示例）",
    }));
    const align_report = {
      groups: speech.map((_, i) => ({ source_indexes: [i], target_indexes: [i], confidence: 0.95, status: "matched" })),
      ratio: 0.92, same_lang: false, cost: 1.24,
      source_count: 6, target_count: 6, has_times: true,
      matched: 6, orphan: 0, untranslated_blocks: 0,
    };
    return {
      source_cues,
      translation_cues,
      analysis: {
        silences,
        speech_segments: speech.map(([a, b]) => [a, b]),
        waveform: { peaks, buckets, duration: dur },
        timeline_method: "demo",
      },
      align_report,
      duration: dur,
    };
  }

  async function loadDemoProject() {
    try {
      const list = await Store.listProjects();
      const existing = list.find((p) => p.demo);
      let p;
      if (existing) {
        p = await loadProject(existing.id);
        toast("已切换到示例项目（内置演示数据）", "success");
      } else {
        p = newProjectObject("示例项目 · 内置演示");
        p.demo = true;
        const demo = buildDemoData();
        p.source_cues = demo.source_cues;
        p.translation_cues = demo.translation_cues;
        p.analysis = demo.analysis;
        p.source_meta = { filename: "示例文稿（内置）.txt", kind: "txt", has_times: true, count: demo.source_cues.length };
        p.translation_meta = { filename: "示例译文（内置）.txt", kind: "txt", has_times: true, count: demo.translation_cues.length };
        p.align_report = demo.align_report;
        await Store.saveProject(p);
        await loadProject(p.id);
        toast("已加载示例项目：字幕、波形与时间轴为内置演示数据；上传自己的视频可体验完整流程", "success", 7500);
      }
      await refreshProjects(state.projectId);
    } catch (e) {
      toast(`加载示例失败：${e.message || e}`, "error", 6000);
    }
  }

  async function loadProject(pid) {
    const p = await Store.getProject(pid);
    if (!p) throw new Error("项目不存在");
    if (state.project && state.project.id === pid) {
      // 同一项目重新载入时保留当前内存对象
    }
    await detachVideo();
    state.project = p;
    state.projectId = pid;
    localStorage.setItem("voxtimeline.pid", pid);
    state.selected = -1;
    state.track = "source";
    document.querySelectorAll("#trackTabs .tab").forEach((t) => t.classList.toggle("active", t.dataset.track === "source"));
    const alignHint = $("alignHint");
    if (alignHint) alignHint.textContent = "译文轨为空时先导入译文稿";
    await attachVideo(p);
    applyProject(p);
    return p;
  }

  async function detachVideo() {
    const player = $("player");
    if (state.videoUrl) {
      try { URL.revokeObjectURL(state.videoUrl); } catch (_) { /* ignore */ }
      state.videoUrl = null;
    }
    state.videoBlob = null;
    state.videoStored = false;
    state.audioSamples = null;
    state.audioSamplesId = null;
    player.removeAttribute("src");
    player.dataset.vid = "";
    try { player.load(); } catch (_) { /* ignore */ }
  }

  async function attachVideo(p) {
    if (!p || !p.video) return;
    const player = $("player");
    let rec = null;
    try { rec = await Store.getVideo(p.id); } catch (_) { rec = null; }
    if (rec && rec.blob) {
      state.videoBlob = rec.blob;
      state.videoStored = true;
      state.videoUrl = URL.createObjectURL(rec.blob);
      player.src = state.videoUrl;
      player.dataset.vid = `${p.id}:${p.video.uploaded_at || 0}`;
      player.load();
    } else {
      state.videoStored = false;
      player.removeAttribute("src");
      player.dataset.vid = "";
      player.load();
    }
  }

  async function ensureProject() {
    if (state.projectId) {
      try { return await loadProject(state.projectId); } catch (_) { state.projectId = ""; }
    }
    const list = await Store.listProjects();
    if (list.length) return loadProject(list[0].id);
    const p = await createProject("我的字幕项目");
    return loadProject(p.id);
  }

  async function refreshProjects(selectId) {
    const list = await Store.listProjects();
    const sel = $("projectSelect");
    sel.innerHTML = "";
    if (!list.length) {
      sel.innerHTML = '<option value="">（暂无项目）</option>';
    }
    list.forEach((p) => {
      const o = document.createElement("option");
      o.value = p.id;
      const dur = p.video && p.video.duration ? ` · ${fmtShort(p.video.duration)}` : "";
      o.textContent = `${p.name} · ${(p.source_cues || []).length} 条${dur}`;
      sel.appendChild(o);
    });
    if (selectId) sel.value = selectId;
  }

  async function persistProject() {
    if (!state.project) return;
    try {
      await Store.saveProject(state.project);
    } catch (e) {
      toast(`保存项目失败：${e.message || e}`, "error", 6000);
    }
  }

  function statsOf(p) {
    const src = p.source_cues || [], tr = p.translation_cues || [];
    return {
      source_count: src.length,
      translation_count: tr.length,
      review_count: src.filter((c) => c.needs_review).length,
      translation_review_count: tr.filter((c) => c.needs_review).length,
    };
  }

  function timelineLabel(m) {
    return {
      demo: "示例数据（内置演示）",
      asr: "AI 语音识别 · 浏览器端（待校对）",
      estimate: "估算时间轴（待校对）",
      imported_subtitle: "导入字幕自带",
      one_to_one: "估算 · 静音一对一",
      proportional: "估算 · 比例分配",
    }[m] || "尚未生成";
  }

  function applyProject(project) {
    state.project = project;
    state.duration = (project.video && project.video.duration) || 0;
    state.cues = state.track === "translation" ? project.translation_cues : project.source_cues;
    state.issues = Core.validateCues(state.cues || [], state.duration);
    const analysis = project.analysis || {};
    state.waveform = (analysis.waveform && analysis.waveform.peaks) || [];
    state.silences = analysis.silences || [];
    state.speech = analysis.speech_segments || [];
    renderProjectMeta();
    renderVideoArea();
    renderCueList();
    renderIssues();
    drawTimeline();
    renderAlignReport();
    updateTimeUI(currentTime());
  }

  function renderProjectMeta() {
    const p = state.project;
    if (!p) { $("projectMeta").textContent = "尚未创建项目"; return; }
    const v = p.video;
    const st = statsOf(p);
    const rows = [
      ["项目名称", p.name],
      ["项目 ID", p.id],
      ["视频", v ? v.filename : "未上传"],
      ["时长", v ? `${Number(v.duration || 0).toFixed(2)} 秒` : "—"],
      ["分辨率", v && v.width ? `${v.width}×${v.height}` : "—"],
      ["视频存储", v ? (v.stored ? "已保存到本浏览器" : "仅本次会话（未持久化）") : "—"],
      ["原文轨", `${st.source_count} 条 / 待校对 ${st.review_count}`],
      ["译文轨", `${st.translation_count} 条 / 待校对 ${st.translation_review_count}`],
      ["时间轴方式", timelineLabel((p.analysis || {}).timeline_method)],
    ];
    $("projectMeta").innerHTML = `<div class="meta-grid">${rows.map(([k, val]) => `<span>${k}</span><span><b>${esc(val)}</b></span>`).join("")}</div>`;
  }

  // ------------------------------------------------------------ 视频
  function renderVideoArea() {
    const p = state.project;
    const v = p && p.video;
    const player = $("player");
    if (!v) {
      $("videoEmpty").hidden = false;
      $("videoEmpty").textContent = "上传视频后在此预览";
      $("videoInfo").textContent = "未加载";
      $("videoFileLine").hidden = true;
      return;
    }
    $("videoInfo").textContent = `${v.filename} · ${fmtShort(v.duration || 0)}`;
    $("videoFileLine").hidden = false;
    $("videoFileLine").innerHTML = `<span><b>${esc(v.filename)}</b></span><span class="file-line-meta">${((v.size || 0) / 1048576).toFixed(2)} MB · ${v.width || "?"}×${v.height || "?"} · ${Number(v.duration || 0).toFixed(1)}s <button class="icon-btn danger" data-video-act="delete" title="删除当前视频">删除视频</button></span>`;
    if (state.videoUrl) {
      $("videoEmpty").hidden = true;
    } else {
      $("videoEmpty").hidden = false;
      $("videoEmpty").textContent = "视频文件未保留，请重新选择视频（字幕数据仍在）";
    }
  }

  function currentTime() { return $("player").currentTime || 0; }

  function seekTo(t) {
    const player = $("player");
    const d = player.duration || state.duration || 0;
    const target = Math.max(0, Math.min(Number(t) || 0, d || 1e9));
    try { player.currentTime = target; } catch (_) { /* ignore */ }
    updateTimeUI(target);
    drawTimeline();
  }

  function updateTimeUI(t) {
    const d = $("player").duration || state.duration || 0;
    $("timecode").textContent = `${fmtShort(t)} / ${fmtShort(d)}`;
    $("tlTimecode").textContent = fmtShort(t);
  }

  function activeCueAt(t) {
    const p = state.project;
    if (!p) return null;
    const pick = (list) => {
      let hit = null;
      for (const c of list || []) {
        if (t >= c.start - 0.02 && t <= c.end + 0.02) {
          if (!hit || c.end > hit.end) hit = c;
        }
      }
      return hit;
    };
    return pick(p.source_cues) || pick(p.translation_cues);
  }

  function syncOverlay(t) {
    const ov = $("subtitleOverlay");
    if (!$("overlayToggle").checked) { ov.hidden = true; return; }
    const c = activeCueAt(t);
    if (c && (c.text || "").trim()) { ov.textContent = c.text; ov.hidden = false; }
    else ov.hidden = true;
  }

  function highlightActiveCue(t) {
    const list = state.cues || [];
    let idx = -1;
    for (let i = 0; i < list.length; i++) {
      if (t >= list[i].start && t <= list[i].end) { idx = i; break; }
    }
    document.querySelectorAll(".cue").forEach((el) => {
      el.classList.toggle("active", Number(el.dataset.i) === idx);
    });
    if (idx >= 0 && $("followToggle").checked) {
      const el = document.querySelector(`.cue[data-i="${idx}"]`);
      if (el) {
        const box = $("cueList");
        const top = el.offsetTop - box.offsetTop;
        if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 80) {
          box.scrollTo({ top: top - 60, behavior: "smooth" });
        }
      }
    }
    return idx;
  }

  // ------------------------------------------------------------ 字幕列表
  function cueIssueMap() {
    const map = {};
    (state.issues || []).forEach((it) => { (map[it.index] = map[it.index] || []).push(it); });
    return map;
  }

  function renderCueList() {
    const box = $("cueList");
    const list = state.cues || [];
    $("cueCount").textContent = `${list.length} 条`;
    if (!list.length) {
      box.innerHTML = `<div class="empty-hint">${state.track === "source"
        ? "原文轨为空。先上传视频，再导入 TXT/SRT/VTT 文稿，或点「生成粗略文稿」用浏览器识别语音；TXT 导入后可点「生成估算时间轴」。"
        : "译文轨为空。导入译文稿后点击「按原文时间轴匹配译文」。"}</div>`;
      return;
    }
    const imap = cueIssueMap();
    const html = list.map((c, i) => {
      const issues = imap[i] || [];
      const hasErr = issues.some((x) => x.level === "error");
      const src = c.source || "manual";
      const srcBadge = { estimate: "估算", asr: "识别", subtitle: "导入", manual: "手动", translated: "译文映射", unmatched: "未匹配", pending: "待打轴" }[src] || src;
      const cls = ["cue", i === state.selected ? "active" : "", c.needs_review ? "review" : "", hasErr ? "err" : ""].filter(Boolean).join(" ");
      const tips = (c.note ? c.note : "") + (issues.length ? ` ⚠ ${issues.map((x) => x.message).join("；")}` : "");
      return `<div class="${cls}" data-i="${i}">
        <div class="cue-idx">${i + 1}</div>
        <div class="cue-times">
          <input type="text" class="t-start" data-i="${i}" value="${fmtTime(c.start)}" title="开始时间（可编辑 00:00:01,000 或秒数）" aria-label="第${i + 1}条开始时间"/>
          <input type="text" class="t-end" data-i="${i}" value="${fmtTime(c.end)}" title="结束时间" aria-label="第${i + 1}条结束时间"/>
        </div>
        <textarea class="cue-text" data-i="${i}" rows="1" title="${esc(tips)}">${esc(c.text)}</textarea>
        <div class="cue-side">
          <div class="cue-tags">
            <span class="badge ${src === "estimate" ? "est" : src === "asr" ? "asr" : src === "manual" ? "manual" : src === "pending" ? "review" : ""}">${esc(srcBadge)}</span>
            ${c.needs_review ? '<span class="badge review">待校对</span>' : '<span class="badge ok">已确认</span>'}
            ${c.confidence !== undefined && c.confidence < 0.99 ? `<span class="badge conf">${Math.round((c.confidence || 0) * 100)}%</span>` : ""}
          </div>
          <div class="cue-actions">
            <button class="icon-btn" data-act="play" data-i="${i}" title="从该字幕开始播放">▶</button>
            <button class="icon-btn danger" data-act="del" data-i="${i}" title="删除该字幕">删除</button>
          </div>
        </div>
      </div>`;
    }).join("");
    box.innerHTML = html;
    autoGrowAll();
  }

  function autoGrowAll() {
    document.querySelectorAll(".cue-text").forEach((ta) => {
      ta.style.height = "auto";
      ta.style.height = Math.min(160, ta.scrollHeight + 2) + "px";
    });
  }

  function renderIssues() {
    const bar = $("issuesBar");
    const list = state.issues || [];
    if (!list.length) { bar.hidden = true; bar.innerHTML = ""; return; }
    const errs = list.filter((x) => x.level === "error").length;
    const shown = list.slice(0, 4).map((x) => `第 ${x.index + 1} 条：${esc(x.message)}`).join("<br/>");
    bar.hidden = false;
    bar.innerHTML = `<b>检测到 ${list.length} 处时间轴问题</b>（${errs} 个错误）<br/>${shown}${list.length > 4 ? `<br/>……还有 ${list.length - 4} 处` : ""}`;
  }

  function refreshCuesFromProject() {
    if (!state.project) return;
    state.cues = state.track === "translation" ? state.project.translation_cues : state.project.source_cues;
    state.issues = Core.validateCues(state.cues || [], state.duration);
    renderProjectMeta();
    renderCueList();
    renderIssues();
    drawTimeline();
  }

  function scheduleTextSave(index, value) {
    const c = state.cues[index];
    if (!c) return;
    c.text = value;
    c.source = "manual";
    c.needs_review = false;
    state.issues = Core.validateCues(state.cues, state.duration);
    renderIssues();
    drawTimeline();
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(async () => {
      await persistProject();
    }, 450);
  }

  function patchTime(index, field, value) {
    const c = state.cues[index];
    if (!c) return false;
    const t = Core.parseTime(value);
    if (t === null) {
      toast(`时间码格式无效：「${value}」。请使用 00:00:01,000 或秒数（如 12.5）`, "error");
      renderCueList();
      return false;
    }
    const old = c[field];
    c[field] = t;
    if (c.end < c.start) {
      c[field] = old;
      toast("结束时间不能早于开始时间", "error");
      renderCueList();
      return false;
    }
    c.source = "manual";
    c.needs_review = false;
    state.issues = Core.validateCues(state.cues, state.duration);
    renderCueList();
    renderProjectMeta();
    renderIssues();
    drawTimeline();
    persistProject();
    return true;
  }

  // ------------------------------------------------------------ 时间轴
  const TL_ROW_TOP = 64, TL_ROW_H = 20;

  function drawTimeline() {
    const cv = $("tlCanvas");
    const wrap = $("tlWrap");
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(320, wrap.clientWidth), H = 120;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.width = W + "px";
    cv.style.height = H + "px";
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const dark = document.documentElement.dataset.theme === "dark";
    const P = dark ? {
      bg: "#101827", grid: "rgba(255,255,255,.06)", axis: "#7d8ca8",
      silence: "rgba(148,163,184,.10)", wave: "#6f8df5", speech: "rgba(124,147,255,.35)",
      label: "#8b97ab", text: "rgba(232,237,247,.92)",
      estFill: "rgba(245,158,11,.32)", estStroke: "#f5b04c",
      priFill: "rgba(124,147,255,.28)", priStroke: "#7c93ff",
      trFill: "rgba(167,139,250,.26)", trStroke: "#a78bfa",
      pendFill: "rgba(148,163,184,.20)", pendStroke: "#94a3b8",
      selFill: "#f5b04c", selStroke: "#fde68a", selText: "#231a05", playhead: "#7c93ff",
    } : {
      bg: "#f8fafd", grid: "rgba(30,41,59,.07)", axis: "#94a3b8",
      silence: "rgba(100,116,139,.09)", wave: "#6b8afd", speech: "rgba(79,110,247,.28)",
      label: "#8b97ab", text: "rgba(27,36,54,.9)",
      estFill: "rgba(245,158,11,.22)", estStroke: "#d97706",
      priFill: "rgba(79,110,247,.20)", priStroke: "#4f6ef7",
      trFill: "rgba(124,92,255,.18)", trStroke: "#7c5cff",
      pendFill: "rgba(148,163,184,.18)", pendStroke: "#94a3b8",
      selFill: "#4f6ef7", selStroke: "#7c5cff", selText: "#ffffff", playhead: "#4f6ef7",
    };

    const dur = state.duration || ($("player").duration || 0) || 1;
    const X = (t) => (Math.max(0, Math.min(dur, t)) / dur) * W;
    const T = (x) => (x / W) * dur;

    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, W, H);
    const stepCandidates = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const maxTicks = Math.max(2, Math.floor(W / 92));
    const step = stepCandidates.find((s) => dur / s <= maxTicks) || 600;
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = P.axis;
    ctx.font = "10px ui-monospace,Consolas,monospace";
    for (let t = 0; t <= dur + 1e-6; t += step) {
      const x = Math.round(X(t)) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      ctx.fillText(fmtShort(t), x + 3, 11);
    }

    const topH = 48;
    ctx.fillStyle = P.silence;
    (state.silences || []).forEach((s) => {
      const x0 = X(s.start), x1 = X(s.end);
      ctx.fillRect(x0, 0, Math.max(1, x1 - x0), topH);
    });

    const peaks = state.waveform || [];
    if (peaks.length) {
      const n = peaks.length;
      const bw = W / n;
      const cy = topH / 2, maxH = topH / 2 - 2;
      ctx.fillStyle = P.wave;
      for (let i = 0; i < n; i++) {
        const h = Math.max(1, peaks[i] * maxH);
        ctx.fillRect(i * bw, cy - h, Math.max(1, bw * 0.85), h * 2);
      }
    } else {
      ctx.fillStyle = P.axis;
      ctx.font = "11px sans-serif";
      ctx.fillText("尚无可视化波形（上传视频并点「分析音频 & 静音」后生成）", 10, topH / 2 + 4);
    }

    ctx.fillStyle = P.speech;
    (state.speech || []).forEach(([a, b]) => { ctx.fillRect(X(a), topH, Math.max(1, X(b) - X(a)), 2); });

    const list = state.cues || [];
    const rowH = TL_ROW_H, rowTop = TL_ROW_TOP;
    ctx.fillStyle = P.label;
    ctx.font = "10px sans-serif";
    ctx.fillText(`${trackLabel()}字幕 ${list.length} 条`, 6, H - 4);
    list.forEach((c, i) => {
      if (!(c.end > c.start)) return;
      const x0 = X(c.start), x1 = X(c.end);
      const w = Math.max(2, x1 - x0);
      const selected = i === state.selected;
      const cols = {
        estimate: [P.estFill, P.estStroke],
        manual: [P.priFill, P.priStroke],
        subtitle: [P.priFill, P.priStroke],
        translated: [P.trFill, P.trStroke],
        pending: [P.pendFill, P.pendStroke],
      }[c.source] || [P.priFill, P.priStroke];
      ctx.fillStyle = selected ? P.selFill : cols[0];
      ctx.fillRect(x0, rowTop, w, rowH);
      ctx.strokeStyle = selected ? P.selStroke : (c.needs_review ? P.estStroke : cols[1]);
      ctx.lineWidth = selected ? 1.6 : 1;
      ctx.strokeRect(x0 + 0.5, rowTop + 0.5, Math.max(1, w - 1), rowH - 1);
      if (w > 34) {
        ctx.save();
        ctx.beginPath(); ctx.rect(x0 + 3, rowTop, w - 6, rowH); ctx.clip();
        ctx.fillStyle = selected ? P.selText : P.text;
        ctx.font = "10px sans-serif";
        ctx.fillText(String(c.text || "").replace(/\s+/g, " ").slice(0, 60), x0 + 4, rowTop + 13);
        ctx.restore();
      }
      if (c.needs_review) {
        ctx.fillStyle = P.estStroke;
        ctx.beginPath(); ctx.arc(x0 + w - 4, rowTop + 4, 2.2, 0, Math.PI * 2); ctx.fill();
      }
    });

    const t = currentTime();
    const px = X(t);
    ctx.strokeStyle = P.playhead;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H); ctx.stroke();
    ctx.fillStyle = P.playhead;
    ctx.beginPath(); ctx.moveTo(px - 5, 0); ctx.lineTo(px + 5, 0); ctx.lineTo(px, 8); ctx.closePath(); ctx.fill();
  }

  function tlMetrics() {
    const rect = $("tlCanvas").getBoundingClientRect();
    return { rect, W: rect.width, dur: state.duration || $("player").duration || 1 };
  }

  function eventToTime(e) {
    const { rect, W, dur } = tlMetrics();
    const x = Math.max(0, Math.min(W, e.clientX - rect.left));
    return { t: (x / W) * dur, x };
  }

  function initTimelineEvents() {
    const cv = $("tlCanvas");
    cv.addEventListener("mousedown", (e) => {
      const { t, x } = eventToTime(e);
      const { W, dur } = tlMetrics();
      const list = state.cues || [];
      const rowTop = TL_ROW_TOP, rowH = TL_ROW_H;
      const y = e.clientY - cv.getBoundingClientRect().top;
      if (y >= rowTop - 2 && y <= rowTop + rowH + 2) {
        for (let i = 0; i < list.length; i++) {
          const x0 = (list[i].start / dur) * W, x1 = (list[i].end / dur) * W;
          if (x >= x0 - 4 && x <= x1 + 4) {
            const edge = Math.abs(x - x0) <= 6 ? "start" : Math.abs(x - x1) <= 6 ? "end" : "move";
            state.selected = i;
            renderCueList();
            state.tl.dragging = { i, edge, grabT: t, origStart: list[i].start, origEnd: list[i].end };
            drawTimeline();
            return;
          }
        }
        state.selected = -1;
        renderCueList();
        drawTimeline();
      }
      seekTo(t);
    });

    window.addEventListener("mousemove", (e) => {
      const drag = state.tl.dragging;
      if (!drag) return;
      const { t } = eventToTime(e);
      const c = state.cues[drag.i];
      if (!c) return;
      const snap = (v) => Math.round(v * 20) / 20;
      const minDur = 0.1;
      if (drag.edge === "start") c.start = Math.max(0, Math.min(snap(t), c.end - minDur));
      else if (drag.edge === "end") c.end = Math.min(state.duration || c.end, Math.max(snap(t), c.start + minDur));
      else {
        const dt = t - drag.grabT;
        const len = drag.origEnd - drag.origStart;
        c.start = Math.max(0, snap(drag.origStart + dt));
        c.end = Math.min(state.duration || (c.start + len), c.start + len);
      }
      c.source = "manual";
      c.needs_review = false;
      drawTimeline();
      const row = document.querySelector(`.cue[data-i="${drag.i}"]`);
      if (row) {
        row.classList.add("active");
        const sIn = row.querySelector(".t-start"), eIn = row.querySelector(".t-end");
        if (sIn) sIn.value = fmtTime(c.start);
        if (eIn) eIn.value = fmtTime(c.end);
      }
    });

    window.addEventListener("mouseup", async () => {
      const drag = state.tl.dragging;
      if (!drag) return;
      state.tl.dragging = null;
      const c = state.cues[drag.i];
      if (!c) return;
      state.issues = Core.validateCues(state.cues, state.duration);
      renderProjectMeta();
      renderIssues();
      renderCueList();
      drawTimeline();
      await persistProject();
    });

    cv.addEventListener("mousemove", (e) => {
      if (state.tl.dragging) { cv.style.cursor = "ew-resize"; return; }
      const { W, dur } = tlMetrics();
      const y = e.clientY - cv.getBoundingClientRect().top;
      const x = e.clientX - cv.getBoundingClientRect().left;
      let cur = "pointer";
      if (y >= TL_ROW_TOP - 2 && y <= TL_ROW_TOP + TL_ROW_H + 2) {
        for (const c of state.cues || []) {
          const x0 = (c.start / dur) * W, x1 = (c.end / dur) * W;
          if (Math.abs(x - x0) <= 6 || Math.abs(x - x1) <= 6) { cur = "ew-resize"; break; }
          if (x >= x0 && x <= x1) { cur = "grab"; break; }
        }
      }
      cv.style.cursor = cur;
    });
  }

  // ------------------------------------------------------------ 对齐报告
  function renderAlignReport() {
    const rep = state.project && state.project.align_report;
    const box = $("alignReport");
    if (!rep) { box.hidden = true; return; }
    box.hidden = false;
    const rows = [
      `原文 ${rep.source_count} 条 / 译文 ${rep.target_count} 条`,
      `匹配组 ${rep.matched} 个${rep.orphan ? `，未匹配译文 ${rep.orphan} 条` : ""}${rep.untranslated_blocks ? `，未翻译原文段 ${rep.untranslated_blocks} 处` : ""}`,
      `语言关系：${rep.same_lang ? "同语言（含文本相似度）" : "跨语言（按长度比 + 句段顺序 + 锚点）"} · 长度比 ${rep.ratio}`,
      rep.has_times ? "时间来源：原文时间轴按时段映射" : "原文尚无时间轴：仅完成句段匹配，时间需先对原文打轴",
    ];
    box.innerHTML = rows.map((r) => `<div>· ${esc(r)}</div>`).join("");
  }

  // ------------------------------------------------------------ 结果框 / 任务包装
  function setOpResult(id, kind, text) {
    const el = $(id);
    if (!el) return;
    el.hidden = false;
    el.className = "op-result" + (kind ? " " + kind : "");
    el.textContent = text;
    el.scrollTop = 0;
    // 结果显示在标题与按钮之间：折叠卡片描述文字，卡片高度不变，不挤压其他区域
    const card = el.closest(".op-card");
    if (card) {
      card.classList.add("has-result");
      if (!card.dataset.desc) {
        const desc = card.querySelector(":scope > p");
        if (desc) {
          card.dataset.desc = desc.textContent.trim();
          card.title = card.dataset.desc;
        }
      }
    }
  }

  function clearOpResult(id) {
    const el = $(id);
    if (!el) return;
    el.hidden = true;
    el.textContent = "";
    const card = el.closest(".op-card");
    if (card) card.classList.remove("has-result");
  }

  async function withBusy(title, msg, fn, errorTarget) {
    if (state.busy) { toast("当前有任务在执行中，请稍候", "warn"); return; }
    state.busy = true;
    showProgress(title, msg);
    setStatus(msg || title, "busy");
    try {
      await fn();
    } catch (e) {
      const m = e.message || String(e);
      if (errorTarget) setOpResult(errorTarget, "error", "✕ " + m);
      else toast(m, "error", 6500);
    } finally {
      state.busy = false;
      hideProgress();
    }
  }

  // ------------------------------------------------------------ 视频上传
  async function uploadVideo(file) {
    if (!file) return;
    if (!/\.(mp4|mov|m4v|webm|mkv|avi|ogv)$/i.test(file.name) && !/^video\//.test(file.type || "")) {
      setOpResult("opResultUpload", "error", "✕ 请选择视频文件（推荐 MP4）");
      return;
    }
    if (!state.project) await ensureProject();
    await withBusy("载入视频", "正在读取视频信息…", async () => {
      setProgress(null, "浏览器解析视频元数据…");
      const url = URL.createObjectURL(file);
      let meta;
      try {
        meta = await new Promise((resolve, reject) => {
          const v = document.createElement("video");
          v.preload = "metadata";
          v.onloadedmetadata = () => resolve({
            duration: Number.isFinite(v.duration) ? v.duration : 0,
            width: v.videoWidth || 0,
            height: v.videoHeight || 0,
          });
          v.onerror = () => reject(new Error("浏览器无法解析该视频，请使用 MP4（H.264/AAC）"));
          v.src = url;
        });
      } catch (e) {
        URL.revokeObjectURL(url);
        throw e;
      }
      if (!meta.duration) {
        URL.revokeObjectURL(url);
        throw new Error("无法读取视频时长，文件可能损坏");
      }
      const p = state.project;
      const oldUrl = state.videoUrl;
      if (oldUrl) { try { URL.revokeObjectURL(oldUrl); } catch (_) { /* ignore */ } }
      state.videoUrl = url;
      state.videoBlob = file;
      const now = Date.now() / 1000;
      let stored = false;
      try {
        await Store.saveVideo(p.id, file, { filename: file.name });
        stored = true;
        setProgress(0.9, "视频已保存到本浏览器 IndexedDB");
      } catch (e) {
        stored = false;
        toast("视频文件较大，未能写入浏览器存储；刷新后需重新选择视频（字幕仍会保存）", "warn", 6500);
      }
      state.videoStored = stored;
      p.video = {
        filename: file.name,
        size: file.size,
        type: file.type || "",
        duration: Core.round3(meta.duration),
        width: meta.width,
        height: meta.height,
        has_audio: true,
        stored,
        uploaded_at: now,
      };
      p.analysis = { silences: null, speech_segments: null, waveform: null, timeline_method: (p.analysis || {}).timeline_method || "" };
      await persistProject();
      applyProject(p);
      await refreshProjects(p.id);
      $("player").src = url;
      $("player").dataset.vid = `${p.id}:${now}`;
      $("player").load();
      setProgress(1, "完成");
      clearOpResult("opResultUpload");
      toast(`已载入 ${file.name}（${meta.duration.toFixed(1)}s）`, "success");
      setStatus("视频已就绪（纯前端）", "idle");
    }, "opResultUpload");
  }

  async function deleteVideo() {
    const p = state.project;
    if (!p || !p.video) { toast("当前项目没有视频", "warn"); return; }
    const ok = await askConfirm("删除视频", "将从当前项目移除视频文件、波形与静音分析结果；已导入的字幕会保留。确定删除吗？", "删除视频");
    if (!ok) return;
    try { await Store.deleteVideo(p.id); } catch (_) { /* ignore */ }
    await detachVideo();
    p.video = null;
    p.analysis = { silences: null, speech_segments: null, waveform: null, timeline_method: (p.analysis && p.analysis.timeline_method) || "" };
    await persistProject();
    applyProject(p);
    await refreshProjects(p.id);
    toast("已删除视频（字幕数据保留）", "success");
  }

  async function deleteProject() {
    const p = state.project;
    if (!p) { toast("没有可删除的项目", "warn"); return; }
    const ok = await askConfirm("删除项目", `确定删除项目「${p.name}」吗？\n项目中的视频、字幕和设置都会从当前浏览器移除，且无法恢复。`, "删除项目");
    if (!ok) return;
    try { await Store.deleteProject(p.id); } catch (e) { toast(`删除项目失败：${e.message || e}`, "error"); return; }
    await detachVideo();
    state.project = null;
    state.projectId = "";
    localStorage.removeItem("voxtimeline.pid");
    try {
      await ensureProject();
      await refreshProjects(state.projectId);
      toast("项目已删除", "success");
    } catch (e) { toast(`删除后初始化失败：${e.message || e}`, "error"); }
  }

  // ------------------------------------------------------------ 音频分析
  async function analyzeAudioInternal(silent = false) {
    const p = state.project;
    if (!p || !p.video) throw new Error("请先上传视频");
    let blob = state.videoBlob;
    if (!blob) {
      const rec = await Store.getVideo(p.id).catch(() => null);
      blob = rec && rec.blob;
    }
    if (!blob) throw new Error("视频文件未保留，请重新选择视频后再分析音频");
    setProgress(null, "浏览器正在解码音频（较长视频需要一些时间）…");
    await new Promise((r) => setTimeout(r, 30));
    const arrayBuffer = await blob.arrayBuffer();
    let res;
    try {
      res = await Core.analyzeAudioBuffer(arrayBuffer, p.video.duration);
    } catch (e) {
      throw new Error("浏览器无法解码该视频音轨。请使用 MP4（H.264/AAC）、WAV 或 MP3；AI 语音识别请使用本地完整版。" + (e && e.message ? `（${e.message}）` : ""));
    }
    state.audioSamples = res.samples || null;
    state.audioSamplesId = p.id;
    p.analysis = {
      silences: res.silences,
      speech_segments: res.speech_segments,
      waveform: res.waveform,
      timeline_method: (p.analysis || {}).timeline_method || "",
    };
    p.video.has_audio = true;
    if (!p.video.duration && res.duration) p.video.duration = res.duration;
    await persistProject();
    applyProject(p);
    if (!silent) {
      toast(`音频分析完成：${res.duration.toFixed(1)} 秒，静音 ${res.silences.length} 段，语音 ${res.speech_segments.length} 段`, "success");
      setStatus("音频与静音分析完成", "idle");
    }
    return res;
  }

  async function extractAudio() {
    if (!state.project || !state.project.video) { setOpResult("opResultExtract", "warn", "⚠ 请先上传视频，再分析音频"); return; }
    await withBusy("分析音频", "浏览器正在解析音频并计算波形/静音…", async () => {
      const res = await analyzeAudioInternal(true);
      setOpResult("opResultExtract", "ok",
        `✓ 分析完成：音频 ${Number(res.duration).toFixed(1)} 秒 · 静音 ${res.silences.length} 段 · 语音 ${res.speech_segments.length} 段（波形 ${res.waveform.buckets} 桶，已显示在时间轴）`);
      setStatus("音频与静音分析完成", "idle");
    }, "opResultExtract");
  }

  async function ensureAudioSamples() {
    const p = state.project;
    if (!p || !p.video) throw new Error("请先上传视频");
    if (state.audioSamples && state.audioSamplesId === p.id) return state.audioSamples;
    let blob = state.videoBlob;
    if (!blob) {
      const rec = await Store.getVideo(p.id).catch(() => null);
      blob = rec && rec.blob;
    }
    if (!blob) throw new Error("视频文件未保留，请重新选择视频后再识别");
    setProgress(null, "正在解析音频样本…");
    await new Promise((r) => setTimeout(r, 20));
    const arrayBuffer = await blob.arrayBuffer();
    let buf;
    try { buf = await Core.decodeAudioFile(arrayBuffer); }
    catch (e) { throw new Error("浏览器无法解码该视频音轨，请换用 MP4（H.264/AAC）、WAV 或 MP3。" + (e && e.message ? `（${e.message}）` : "")); }
    const samples = await Core.toMono16k(buf, 16000);
    state.audioSamples = samples;
    state.audioSamplesId = p.id;
    return samples;
  }

  function rmsDbOf(samples, step = 4) {
    let sum = 0, n = 0;
    for (let i = 0; i < samples.length; i += step) { const v = samples[i]; sum += v * v; n++; }
    return Math.round(20 * Math.log10(Math.sqrt(sum / Math.max(1, n)) + 1e-9) * 10) / 10;
  }

  async function transcribe() {
    if (!state.project || !state.project.video) { setOpResult("opResultAsr", "warn", "⚠ 请先上传视频，再生成粗略文稿"); return; }
    if (state.track !== "source") { setOpResult("opResultAsr", "warn", "⚠ 识别结果会写入原文轨，请先切换到原文轨"); return; }
    if (state.cues.length) {
      const ok = await askConfirm("替换原文轨？", `当前原文轨已有 ${state.cues.length} 条字幕。浏览器端语音识别会替换这些字幕，建议先导出备份。继续吗？`, "开始识别并替换");
      if (!ok) return;
    }
    await withBusy("AI 语音识别", "准备浏览器端 Whisper 识别…", async () => {
      const t0 = Date.now();
      const p = state.project;
      let samples = await ensureAudioSamples();
      const model = $("asrModel").value || "Xenova/whisper-tiny";
      const language = $("asrLang").value || "zh";

      // 音量预检 + 自动增益归一化：低音量音频先放大到可靠电平，再送识别
      const origRms = rmsDbOf(samples);
      let gainDb = 0;
      if (origRms < -30 && origRms > -65) {
        gainDb = Math.min(28, -20 - origRms);
        const g = Math.pow(10, gainDb / 20);
        const norm = new Float32Array(samples.length);
        for (let i = 0; i < samples.length; i++) norm[i] = Math.max(-1, Math.min(1, samples[i] * g));
        samples = norm;
        setOpResult("opResultAsr", "warn",
          `ℹ 音量偏低（RMS ${origRms} dB），已自动增益 +${gainDb.toFixed(1)} dB 后识别（归一化后 RMS ${rmsDbOf(samples)} dB）`);
      }

      setProgress(null, "正在加载语音识别模型（首次需下载约 40–80MB，请保持网络连接）…");
      const result = await window.VTAsr.transcribe(samples, {
        model,
        language,
        onStatus: (msg) => { setProgress(null, msg); $("progressMsg").textContent = msg; },
      });
      setProgress(null, "正在整理识别结果…");
      const dur = state.duration || (samples.length / 16000) || 0;
      const HALLUCINATION_RE = /^(thank you (for (watching|subscribing)|so much)|please subscribe|like and subscribe|bye[- ]?bye|see you (next|in the next) (video|time)|amara\.?org|subtitles? by\b)[\s!.,。！]*$/i;
      const isNonSpeech = (txt) => {
        const s = String(txt || "").trim();
        if (!s) return true;
        if (/^[\[(][^[\](){}]{1,40}[\])]$/.test(s)) return true;  // 独立的 [xxx] / (xxx) 标记
        if (/^[♪♫\s.。·，,]+$/.test(s)) return true;                  // 纯音符/标点
        if (HALLUCINATION_RE.test(s)) return true;                       // Whisper 常见幻觉短语
        if (!/[A-Za-z0-9\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(s)) return true;
        return false;
      };
      const chunks = (result.chunks || []).filter((c) => c && !isNonSpeech(c.text));
      let cues = chunks.map((c) => {
        const ts = c.timestamp || [0, dur];
        let a = Number(ts[0] || 0);
        let b = ts[1] == null ? null : Number(ts[1]);
        if (b === null || !Number.isFinite(b) || b <= a) b = Math.max(a + 0.5, Math.min(dur || a + 2, a + 2));
        if (dur && a > dur) a = Math.max(0, dur - 0.5);
        if (dur) b = Math.min(dur, b);
        return Core.makeCue({
          start: Core.round3(a), end: Core.round3(Math.max(a + 0.2, b)),
          text: String(c.text || "").trim(), source: "asr", confidence: 0.6,
          needs_review: true, note: "浏览器端 Whisper 识别（粗略文稿，请校对）",
        });
      });
      if (!cues.length && result.text && !isNonSpeech(result.text)) {
        cues = [Core.makeCue({ start: 0, end: Core.round3(Math.max(0.5, dur || 1)), text: result.text.trim(), source: "asr", confidence: 0.5, needs_review: true, note: "浏览器端 Whisper 识别（粗略文稿，请校对）" })];
      }
      cues.sort((x, y) => (x.start - y.start) || (x.end - y.end));
      // 幻觉循环去重：相邻重复文本只保留一条
      cues = cues.filter((c, i) => i === 0 || c.text !== cues[i - 1].text);
      for (let i = 1; i < cues.length; i++) {
        if (cues[i].start < cues[i - 1].end - 0.02) cues[i].start = Core.round3(cues[i - 1].end);
        if (cues[i].end <= cues[i].start) cues[i].end = Core.round3(Math.min(dur || (cues[i].start + 0.5), cues[i].start + 0.5));
      }
      if (!cues.length) {
        const raw = String(result.text || "").trim();
        const rawShow = raw ? raw.slice(0, 160) + (raw.length > 160 ? "…" : "") : "（空）";
        const volPart = `音频 RMS ${origRms} dB${gainDb ? "，已自动增益 +" + gainDb.toFixed(1) + " dB" : ""}`;
        const cause = origRms < -30
          ? "最可能原因：音量过低，模型听不清。建议先放大视频音量（或用剪辑工具提升音量）后重试"
          : `模型听到了内容但无法转成可靠文字。可能原因：背景噪声大/语速快/非清晰人声，或语言不匹配`;
        throw new Error(`未识别到有效语音文本（${volPart}；模型原始输出：「${rawShow}」）。${cause}；也可切换 base 模型或手动指定语言后重试`);
      }
      p.source_cues = cues;
      p.source_meta = { filename: "语音识别结果", kind: "asr", has_times: true, count: cues.length, imported_at: Date.now() / 1000 };
      p.analysis = p.analysis || {};
      p.analysis.timeline_method = "asr";
      await persistProject();
      applyProject(p);
      setProgress(1, "完成");
      const elapsed = Math.round((Date.now() - t0) / 1000);
      setOpResult("opResultAsr", "ok",
        `✓ 识别完成，共 ${cues.length} 段（模型 ${model.split("/").pop()}，${language === "auto" ? "自动语言" : language}，用时 ${elapsed} 秒${origRms < -30 ? "；原音频 RMS " + origRms + " dB 已自动增益 +" + gainDb.toFixed(1) + " dB" : ""}）。` +
        `结果已写入原文轨，为粗略文稿，请逐条校对文本与时间轴后再导出。`);
      setStatus("语音识别完成（待校对）", "warn");
    }, "opResultAsr");
  }

  // ------------------------------------------------------------ 文稿导入
  async function importTextFile(file) {
    if (!file) return;
    if (!state.project) await ensureProject();
    await withBusy("导入文稿", `正在解析 ${file.name}…`, async () => {
      setProgress(null, "读取并识别文件编码…");
      const raw = new Uint8Array(await file.arrayBuffer());
      const decoded = Core.decodeBytes(raw);
      const parsed = Core.parseTextFile(decoded.text, file.name, 60);
      if (!parsed.cues.length) {
        setProgress(1, "完成");
        setOpResult("opResultImport", "error", `✕ 未能从 ${file.name} 中解析出任何句子：文件可能是空的，或只有空白/标点。请检查文件内容`);
        setStatus("导入失败", "error");
        return;
      }
      await applyImportedCues(parsed.cues, parsed.kind, "replace", file.name, decoded.encoding);
      setProgress(1, "完成");
      const n = parsed.cues.length;
      setOpResult("opResultImport", "ok",
        `✓ 已导入 ${n} 条到${trackLabel()}（${parsed.kind.toUpperCase()}，编码 ${decoded.encoding}）` +
        (parsed.kind !== "txt" ? "；已保留时间码" : "；无时间码，可在「辅助自动打轴」生成时间轴"));
      setStatus("文稿已导入", "idle");
    }, "opResultImport");
  }

  async function applyImportedCues(cues, kind, mode, filename, encoding) {
    const p = state.project;
    const key = `${state.track}_cues`;
    const metaKey = `${state.track}_meta`;
    let merged = cues.map((c) => Core.makeCue(c));
    if (mode === "append") merged = (p[key] || []).concat(merged);
    p[key] = merged;
    const hasTimes = merged.some((c) => c.end > c.start && c.start >= 0) && kind !== "txt";
    p[metaKey] = {
      filename: filename || "",
      kind,
      encoding: encoding || "utf-8",
      has_times: hasTimes,
      count: merged.length,
      imported_at: Date.now() / 1000,
    };
    if (state.track === "source" && kind !== "txt") {
      p.analysis = p.analysis || {};
      p.analysis.timeline_method = "imported_subtitle";
    }
    await persistProject();
    applyProject(p);
  }

  async function importPastedText() {
    const text = $("pasteArea").value;
    const mode = $("pasteMode").value;
    const maxLen = Math.max(20, Math.min(160, Number($("pasteMaxLen").value) || 60));
    if (!text.trim()) { toast("请先粘贴文本内容", "warn"); return; }
    if (!state.project) await ensureProject();
    await withBusy("导入文本", "正在解析并分句…", async () => {
      const parsed = Core.parseTextFile(text, "粘贴文本.txt", maxLen);
      if (!parsed.cues.length) {
        setProgress(1, "完成");
        setOpResult("opResultImport", "error", "✕ 未能从粘贴内容中解析出任何句子：请检查内容是否只有空白或标点");
        setStatus("导入失败", "error");
        return;
      }
      await applyImportedCues(parsed.cues, parsed.kind, mode, "粘贴文本.txt", "utf-8");
      $("modalPaste").hidden = true;
      $("pasteArea").value = "";
      setProgress(1, "完成");
      setOpResult("opResultImport", "ok", `✓ 已导入 ${parsed.cues.length} 条到${trackLabel()}（${parsed.kind.toUpperCase()}）`);
      setStatus("文本已导入", "idle");
    }, "opResultImport");
  }

  // ------------------------------------------------------------ 估算打轴
  async function estimateTimeline() {
    if (!state.project || !state.project.video) { setOpResult("opResultEstimate", "warn", "⚠ 请先上传视频，再生成估算时间轴"); return; }
    if (state.track !== "source") { setOpResult("opResultEstimate", "warn", "⚠ 辅助打轴作用于原文轨，请先切换到原文轨"); return; }
    if (!state.cues.length) { setOpResult("opResultEstimate", "warn", "⚠ 原文轨为空：请先导入 TXT / SRT / VTT 文稿"); return; }
    await withBusy("生成估算时间轴", "按静音区间与文本长度估算…", async () => {
      const p = state.project;
      const analysis = p.analysis || {};
      if (!analysis.silences || !Array.isArray(analysis.silences)) {
        setProgress(null, "尚未分析音频，先尝试分析静音区间…");
        try {
          await analyzeAudioInternal(true);
        } catch (e) {
          analysis.silences = [];
          analysis.speech_segments = null;
          analysis.waveform = analysis.waveform || null;
          toast("未能解码音频，将按文本长度比例估算（不使用静音区间）", "warn", 6000);
        }
      }
      const silences = (p.analysis && p.analysis.silences) || [];
      const result = Core.estimateTimeline(state.cues, state.duration, silences);
      p.source_cues = result.cues;
      p.source_meta = { ...(p.source_meta || {}), count: result.cues.length, has_times: true };
      p.analysis = p.analysis || {};
      p.analysis.timeline_method = result.method;
      await persistProject();
      applyProject(p);
      setProgress(1, "完成");
      const m = { one_to_one: "静音分段一对一估算", proportional: "按文本长度比例估算" }[result.method] || result.method;
      const first = result.cues[0], last = result.cues[result.cues.length - 1];
      setOpResult("opResultEstimate", "warn",
        `✓ 已生成 ${result.cues.length} 条估算时间轴（${m}，范围 ${fmtShort(first.start)}–${fmtShort(last.end)}）。` +
        `结果已标记「估算 / 待校对」，请逐条校对后再导出。`);
      setStatus("已生成估算时间轴（待校对）", "warn");
    }, "opResultEstimate");
  }

  // ------------------------------------------------------------ 译文匹配
  async function alignTranslation() {
    if (!state.project) await ensureProject();
    const p = state.project;
    if (!p.source_cues || !p.source_cues.length) { toast("原文轨为空：请先导入原文并生成时间轴", "warn"); return; }
    const targetTexts = (p.translation_cues || []).map((c) => c.text).filter((t) => String(t || "").trim());
    if (!targetTexts.length) { toast("译文轨为空：请先导入译文稿（TXT / SRT / VTT）", "warn"); return; }
    await withBusy("匹配译文", "按句段顺序与长度比例匹配原文时间…", async () => {
      setProgress(null, "动态规划匹配句段…");
      const hasTimes = p.source_cues.some((c) => c.end > c.start && c.start >= 0);
      const res = Core.alignTranslation(p.source_cues, targetTexts, hasTimes);
      p.translation_cues = res.cues;
      p.translation_meta = {
        ...(p.translation_meta || {}),
        count: res.cues.length,
        has_times: !!(hasTimes && res.cues.some((c) => c.end > c.start && c.start >= 0)),
      };
      const matched = res.groups.filter((g) => g.status === "matched" || g.status === "check").length;
      const orphan = res.groups.filter((g) => g.status === "orphan").reduce((s, g) => s + g.target_indexes.length, 0);
      p.align_report = {
        groups: res.groups,
        ratio: res.ratio,
        same_lang: res.same_lang,
        cost: res.cost,
        source_count: res.source_count,
        target_count: res.target_count,
        has_times: res.has_times,
        matched,
        orphan,
        untranslated_blocks: res.untranslated_source_blocks,
      };
      await persistProject();
      applyProject(p);
      setProgress(1, "完成");
      const review = res.cues.filter((c) => c.needs_review).length;
      const msg = hasTimes ? "原文已有时间轴，已按时段映射生成译文字幕时间轴" : "原文尚无时间轴：仅完成句段匹配，译文时间需待原文打轴后重新匹配";
      setOpResult("opResultAlign", "ok",
        `✓ ${msg}。共 ${matched} 组，${review} 条待校对。` + (res.same_lang ? "" : "跨语言匹配按长度比+句段顺序+锚点进行，请重点校对。"));
      setStatus("译文匹配完成", "idle");
    }, "opResultAlign");
  }

  // ------------------------------------------------------------ 字幕操作
  async function addCue() {
    if (!state.project) await ensureProject();
    const t = Core.round3(currentTime());
    const c = Core.makeCue({ start: t, end: Core.round3(t + 2), text: "新字幕", source: "manual", confidence: 1, needs_review: false });
    state.cues.push(c);
    state.cues.sort((a, b) => (a.start - b.start) || (a.end - b.end));
    await persistProject();
    refreshCuesFromProject();
    const idx = state.cues.indexOf(c);
    const ta = document.querySelector(`.cue-text[data-i="${idx >= 0 ? idx : state.cues.length - 1}"]`);
    if (ta) { ta.focus(); ta.select(); }
    toast(`已在 ${fmtShort(t)} 新增字幕`, "success");
  }

  async function deleteCue(index) {
    if (!state.cues[index]) return;
    state.cues.splice(index, 1);
    state.selected = -1;
    await persistProject();
    refreshCuesFromProject();
    toast("已删除该条字幕");
  }

  async function sortCues() {
    state.cues.sort((a, b) => (a.start - b.start) || (a.end - b.end));
    await persistProject();
    refreshCuesFromProject();
    toast("已按开始时间排序");
  }

  async function acceptAll() {
    if (!state.cues.length) { toast("当前轨没有字幕", "warn"); return; }
    state.cues.forEach((c) => { c.needs_review = false; });
    await persistProject();
    refreshCuesFromProject();
    toast("已全部标记为已校对", "success");
  }

  async function clearTrack() {
    if (!state.cues.length) { toast("当前轨为空", "warn"); return; }
    const ok = await askConfirm("清空字幕轨", `确定清空${trackLabel()}的全部字幕？此操作无法撤销。`, "清空");
    if (!ok) return;
    const p = state.project;
    p[`${state.track}_cues`] = [];
    p[`${state.track}_meta`] = { filename: "", kind: "", has_times: false, count: 0 };
    if (state.track === "source" && p.analysis) p.analysis.timeline_method = "";
    await persistProject();
    applyProject(p);
    toast(`已清空${trackLabel()}`, "success");
  }

  async function exportSubtitle(fmt) {
    if (!state.cues.length) { toast(`${trackLabel()}为空，无可导出字幕`, "warn"); return; }
    const errs = state.issues.filter((x) => x.level === "error");
    if (errs.length) {
      const go = await askConfirm("存在时间轴错误", `当前有 ${errs.length} 个时间轴错误（例如结束时间不晚于开始时间）。仍要导出吗？\n建议先修正：第 ${errs[0].index + 1} 条——${errs[0].message}`, "仍然导出");
      if (!go) return;
    }
    let body;
    if (fmt === "srt") body = Core.toSRT(state.cues);
    else if (fmt === "vtt") body = Core.toVTT(state.cues);
    else body = Core.toPlain(state.cues);
    let bytes;
    if (fmt === "srt" && state.settings.export_bom) {
      bytes = new Uint8Array([0xef, 0xbb, 0xbf].concat(Array.from(new TextEncoder().encode(body))));
    } else {
      bytes = new TextEncoder().encode(body);
    }
    const blob = new Blob([bytes], { type: fmt === "srt" ? "application/x-subrip;charset=utf-8" : fmt === "vtt" ? "text/vtt;charset=utf-8" : "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const base = String(state.project.name || "subtitle").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40);
    a.href = url;
    a.download = `${base}_${state.track === "translation" ? "translation" : "source"}.${fmt}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(`已导出 ${fmt.toUpperCase()}（${state.cues.length} 条）`, "success");
  }

  // ------------------------------------------------------------ 设置 / 项目 JSON
  function openSettings() {
    $("setBom").checked = state.settings.export_bom !== false;
    $("aboutBox").textContent =
      "VoxTimeline 纯前端 v2\n" +
      "· 所有处理在当前浏览器内完成，视频不上传服务器\n" +
      "· 项目与字幕保存在浏览器 IndexedDB；换浏览器/清缓存会丢失，可用项目 JSON 备份\n" +
      "· 支持现代桌面 Chrome / Edge；建议使用 MP4（H.264/AAC）\n" +
      "· AI 语音识别在浏览器内运行 Whisper（模型来自 hf-mirror，首次需联网下载约 40–80MB）\n" +
      "· 估算打轴与译文匹配沿用原 Python 完整版算法；识别结果为粗略文稿，请人工校对";
    $("modalSettings").hidden = false;
  }

  async function saveSettings() {
    state.settings.export_bom = $("setBom").checked;
    saveSettingsLocal();
    $("modalSettings").hidden = true;
    toast("设置已保存", "success");
  }

  function exportProjectJson() {
    if (!state.project) { toast("没有可导出的项目", "warn"); return; }
    const copy = JSON.parse(JSON.stringify(state.project));
    if (copy.video) { copy.video = { ...copy.video, stored: false }; }
    copy.exported_at = Date.now() / 1000;
    const blob = new Blob([JSON.stringify(copy, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${String(state.project.name || "project").replace(/[\\/:*?"<>|\s]+/g, "_")}_project.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast("已导出项目数据 JSON（不含视频文件）", "success");
  }

  async function importProjectJson(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const obj = JSON.parse(text);
      if (!obj || typeof obj !== "object" || !Array.isArray(obj.source_cues)) throw new Error("不是有效的项目 JSON");
      const p = newProjectObject(`${obj.name || "导入项目"}（导入）`);
      p.source_cues = obj.source_cues || [];
      p.translation_cues = obj.translation_cues || [];
      p.source_meta = obj.source_meta || { filename: "", kind: "", has_times: false, count: p.source_cues.length };
      p.translation_meta = obj.translation_meta || { filename: "", kind: "", has_times: false, count: p.translation_cues.length };
      p.analysis = obj.analysis || { silences: null, speech_segments: null, waveform: null, timeline_method: "" };
      p.align_report = obj.align_report || null;
      p.video = obj.video ? { ...obj.video, stored: false } : null;
      await Store.saveProject(p);
      await loadProject(p.id);
      await refreshProjects(p.id);
      $("modalSettings").hidden = true;
      toast("已导入项目数据（视频需重新选择）", "success");
    } catch (e) {
      toast(`导入失败：${e.message || e}`, "error", 6000);
    }
  }

  // ------------------------------------------------------------ 事件绑定
  function bind() {
    $("projectSelect").addEventListener("change", async (e) => {
      if (!e.target.value) return;
      try {
        await loadProject(e.target.value);
        await refreshProjects(e.target.value);
        toast(`已切换项目：${state.project.name}`);
      } catch (err) { toast(err.message, "error"); }
    });

    $("btnNewProject").addEventListener("click", async () => {
      const name = await askText("新建项目", "项目名称", `项目 ${new Date().toLocaleString("zh-CN", { hour12: false })}`);
      if (name === null) return;
      try {
        const p = await createProject(String(name).trim() || "未命名项目");
        state.projectId = p.id;
        state.track = "source";
        state.selected = -1;
        await loadProject(p.id);
        await refreshProjects(p.id);
        toast("已创建新项目", "success");
      } catch (err) { toast(err.message, "error"); }
    });

    const dz = $("dropzone");
    dz.addEventListener("click", () => $("videoInput").click());
    dz.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("videoInput").click(); }
    });
    $("videoInput").addEventListener("change", (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (f) uploadVideo(f);
    });
    ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => {
      e.preventDefault(); e.stopPropagation(); dz.classList.add("dragover");
    }));
    ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => {
      e.preventDefault(); e.stopPropagation(); dz.classList.remove("dragover");
    }));
    dz.addEventListener("drop", (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) uploadVideo(f);
    });

    const player = $("player");
    player.addEventListener("timeupdate", () => {
      const t = player.currentTime || 0;
      updateTimeUI(t);
      syncOverlay(t);
      highlightActiveCue(t);
      drawTimeline();
    });
    player.addEventListener("loadedmetadata", () => {
      const d = Number.isFinite(player.duration) ? player.duration : 0;
      if (d && Math.abs(d - state.duration) > 0.5) {
        state.duration = d;
        drawTimeline();
      }
      updateTimeUI(0);
    });
    player.addEventListener("error", () => {
      if (player.dataset.vid) {
        toast("视频加载失败：编码可能不受浏览器支持。建议使用 MP4（H.264/AAC）格式。", "warn", 7000);
      }
    });
    player.addEventListener("play", () => { $("btnPlayToggle").textContent = "⏸ 暂停"; });
    player.addEventListener("pause", () => { $("btnPlayToggle").textContent = "▶ 播放"; });
    $("btnPlayToggle").addEventListener("click", () => {
      if (!state.project || !state.project.video) { toast("请先上传视频", "warn"); return; }
      if (!state.videoUrl) { toast("视频文件未保留，请重新选择视频", "warn"); return; }
      if (player.paused) player.play().catch(() => toast("浏览器阻止了播放，请点击视频区域后重试", "warn"));
      else player.pause();
    });
    $("overlayToggle").addEventListener("change", () => {
      if (!$("overlayToggle").checked) $("subtitleOverlay").hidden = true;
    });

    document.querySelectorAll("#trackTabs .tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll("#trackTabs .tab").forEach((x) => x.classList.remove("active"));
        tab.classList.add("active");
        state.track = tab.dataset.track;
        state.selected = -1;
        if (state.project) {
          state.cues = state.track === "translation" ? state.project.translation_cues : state.project.source_cues;
          state.issues = Core.validateCues(state.cues || [], state.duration);
        }
        renderCueList();
        renderIssues();
        renderProjectMeta();
        drawTimeline();
        $("alignHint").textContent = state.track === "translation" ? "当前在译文轨：可在此校对译文时间与文本" : "译文轨为空时先导入译文稿";
      });
    });

    $("btnExtract").addEventListener("click", extractAudio);
    $("btnTranscribe").addEventListener("click", transcribe);
    $("btnDeleteProject").addEventListener("click", deleteProject);
    $("btnLoadDemo").addEventListener("click", loadDemoProject);
    $("videoFileLine").addEventListener("click", (e) => {
      if (e.target.closest("[data-video-act='delete']")) deleteVideo();
    });
    $("btnTheme").addEventListener("click", () => {
      applyTheme(state.settings.theme === "dark" ? "light" : "dark");
      saveSettingsLocal();
      drawTimeline();
    });
    $("promptConfirm").addEventListener("click", () => resolvePrompt($("promptInput").value.trim()));
    $("promptInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); resolvePrompt($("promptInput").value.trim()); }
      if (e.key === "Escape") { e.preventDefault(); resolvePrompt(null); }
    });
    $("confirmOk").addEventListener("click", () => resolveConfirm(true));
    $("btnPickText").addEventListener("click", () => $("textInput").click());
    $("textInput").addEventListener("change", (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (f) importTextFile(f);
    });
    $("btnPasteText").addEventListener("click", () => {
      $("pasteTrackLabel").textContent = trackLabel();
      $("modalPaste").hidden = false;
      $("pasteArea").focus();
    });
    $("btnPasteImport").addEventListener("click", importPastedText);
    $("btnClearText").addEventListener("click", clearTrack);
    $("btnEstimate").addEventListener("click", estimateTimeline);
    $("btnAlign").addEventListener("click", alignTranslation);
    $("btnAddCue").addEventListener("click", addCue);
    $("btnSort").addEventListener("click", sortCues);
    $("btnAcceptAll").addEventListener("click", acceptAll);
    $("btnExportSrt").addEventListener("click", () => exportSubtitle("srt"));
    $("btnExportVtt").addEventListener("click", () => exportSubtitle("vtt"));

    const list = $("cueList");
    list.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]");
      if (act) {
        const i = Number(act.dataset.i);
        if (act.dataset.act === "del") {
          askConfirm("删除字幕", `确定删除第 ${i + 1} 条字幕？`, "删除").then((ok) => { if (ok) deleteCue(i); });
        }
        if (act.dataset.act === "play") {
          state.selected = i;
          seekTo(state.cues[i].start + 0.01);
          $("player").play().catch(() => {});
        }
        return;
      }
      const row = e.target.closest(".cue");
      if (row && !e.target.matches("input,textarea,button")) {
        state.selected = Number(row.dataset.i);
        renderCueList();
        drawTimeline();
      }
    });
    list.addEventListener("focusin", (e) => {
      const row = e.target.closest(".cue");
      if (row) state.selected = Number(row.dataset.i);
    });
    list.addEventListener("input", (e) => {
      const ta = e.target.closest(".cue-text");
      if (ta) {
        ta.style.height = "auto";
        ta.style.height = Math.min(160, ta.scrollHeight + 2) + "px";
        scheduleTextSave(Number(ta.dataset.i), ta.value);
      }
    });
    list.addEventListener("change", (e) => {
      const inp = e.target.closest(".cue-times input");
      if (!inp) return;
      const i = Number(inp.dataset.i);
      const field = inp.classList.contains("t-start") ? "start" : "end";
      patchTime(i, field, inp.value);
    });
    list.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.matches(".cue-times input")) {
        e.preventDefault();
        e.target.blur();
      }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.matches(".cue-text")) {
        e.preventDefault();
        e.target.blur();
      }
    });

    $("btnSettings").addEventListener("click", openSettings);
    $("btnSaveSettings").addEventListener("click", saveSettings);
    $("btnExportProject").addEventListener("click", exportProjectJson);
    $("btnImportProject").addEventListener("click", () => $("projectImportInput").click());
    $("projectImportInput").addEventListener("change", (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (f) importProjectJson(f);
    });
    function closeModalById(id) {
      if (id === "modalPrompt") { resolvePrompt(null); return; }
      if (id === "modalConfirm") { resolveConfirm(false); return; }
      const el = $(id);
      if (el) el.hidden = true;
    }
    document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => closeModalById(b.dataset.close)));
    document.querySelectorAll(".modal-backdrop").forEach((m) => m.addEventListener("click", (e) => {
      if (e.target === m) closeModalById(m.id);
    }));
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("modalPrompt").hidden) resolvePrompt(null);
        if (!$("modalConfirm").hidden) resolveConfirm(false);
        document.querySelectorAll(".modal-backdrop").forEach((m) => { if (m.id !== "modalPrompt" && m.id !== "modalConfirm") m.hidden = true; });
      }
      if (e.key === " " && e.target === document.body) { e.preventDefault(); $("btnPlayToggle").click(); }
    });
    window.addEventListener("resize", () => drawTimeline());
    window.addEventListener("beforeunload", () => {
      if (state.saveTimer) clearTimeout(state.saveTimer);
    });
  }

  // ------------------------------------------------------------ 启动
  async function boot() {
    bind();
    initTimelineEvents();
    readSettings();
    try {
      await Store.openDB();
      await ensureProject();
      await refreshProjects(state.projectId);
      setStatus("纯前端工作台就绪", "idle");
    } catch (e) {
      toast(`初始化失败：${e.message || e}`, "error", 9000);
      setStatus("初始化失败", "error");
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
