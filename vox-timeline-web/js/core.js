/* VoxTimeline 纯前端核心：文本、字幕、打轴、译文匹配、音频分析 */
(function (global) {
  "use strict";

  const CJK = "\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u3040-\\u30ff\\uac00-\\ud7af";
  const WORD_RE = /[A-Za-z0-9]+(?:'[A-Za-z]+)?/g;
  const PUNCT_RE = /[\s\W_]+/gu;
  const NUM_OR_LATIN = /[0-9]+|[A-Za-z]{2,}/g;

  // ---------------------------------------------------------------- 基础工具
  function round3(x) { return Math.round(Number(x || 0) * 1000) / 1000; }

  function hasCJK(text) {
    return new RegExp("[" + CJK + "]").test(text || "");
  }

  function normalizeText(text) {
    let s = String(text == null ? "" : text);
    s = s.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\u3000/g, " ").replace(/\ufeff/g, "");
    s = s.replace(/[ \t]+/g, " ");
    s = s.replace(new RegExp("(?<=[" + CJK + "]) +(?=[" + CJK + "])", "g"), "");
    return s.trim();
  }

  function estimateWeight(text) {
    const s = normalizeText(text);
    if (!s) return 0;
    const cjk = (s.match(new RegExp("[" + CJK + "]", "g")) || []).length;
    const words = (s.match(WORD_RE) || []).length;
    const punct = (s.match(/[，。！？；：、,.!?;:]/g) || []).length;
    return cjk + words * 1.9 + punct * 0.9 + 0.5;
  }

  // ---------------------------------------------------------------- 分句
  const SENT_END = "。！？!?；;…‼⁇⁈⁉";
  const SENT_END_ASCII = ".!?;";
  const CLOSERS = "”’\"')）】」』》〉]";
  const ABBREV = new Set([
    "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "e.g", "i.e",
    "no", "fig", "al", "inc", "ltd", "co", "mt", "jan", "feb", "mar", "apr", "jun",
    "jul", "aug", "sep", "sept", "oct", "nov", "dec", "p.m", "a.m",
  ]);

  function splitLong(piece, maxLen, sep = "，,、") {
    if (piece.length <= maxLen) return [piece];
    const re = new RegExp("(?<=[" + sep.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "])");
    const parts = piece.split(re);
    const out = [];
    let buf = "";
    for (const p of parts) {
      if (!p.trim()) continue;
      if (buf && buf.length + p.length > maxLen) {
        out.push(buf);
        buf = p;
      } else {
        buf += p;
      }
    }
    if (buf) out.push(buf);
    const final = [];
    for (const seg of out) {
      if (seg.length <= maxLen * 1.6) final.push(seg);
      else {
        for (let i = 0; i < seg.length; i += maxLen) final.push(seg.slice(i, i + maxLen));
      }
    }
    return final.length ? final : [piece];
  }

  function splitSentences(text, maxLen = 60) {
    text = normalizeText(text);
    if (!text) return [];
    const chunks = [];
    for (const rawLine of text.split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      let buf = "";
      let i = 0;
      const n = line.length;
      while (i < n) {
        const ch = line[i];
        buf += ch;
        let isEnd = SENT_END.includes(ch);
        if (ch === ".") {
          const prevWord = buf.match(/([A-Za-z.]+)\.$/);
          const nxt = i + 1 < n ? line[i + 1] : "";
          if (prevWord && ABBREV.has(prevWord[1].toLowerCase().replace(/\.+$/, ""))) isEnd = false;
          else if (nxt && (/[0-9]/.test(nxt) || /[A-Za-z]/.test(nxt))) isEnd = false;
          else isEnd = true;
        } else if ("!?;".includes(ch)) {
          isEnd = true;
        }
        if (isEnd) {
          while (i + 1 < n && (SENT_END.includes(line[i + 1]) || ".\"'".includes(line[i + 1]) || CLOSERS.includes(line[i + 1]))) {
            i++;
            buf += line[i];
          }
          if (i + 1 < n && SENT_END_ASCII.includes(ch)) {
            const nxt = line[i + 1];
            if (/[a-z,)]/.test(nxt)) {
              i++;
              continue;
            }
          }
          const t = buf.trim();
          if (t) chunks.push(t);
          buf = "";
        }
        i++;
      }
      const t = buf.trim();
      if (t) chunks.push(t);
    }
    const result = [];
    for (const c of chunks) {
      const t = c.trim();
      if (!t) continue;
      if (t.length > maxLen) {
        for (const s of splitLong(t, maxLen)) {
          const v = s.trim();
          if (v) result.push(v);
        }
      } else {
        result.push(t);
      }
    }
    return result;
  }

  // ---------------------------------------------------------------- 分词/相似度
  function tokenize(text) {
    const s = String(text || "").toLowerCase().trim();
    if (!s) return [];
    const tokens = [];
    for (const w of s.match(WORD_RE) || []) tokens.push(w.toLowerCase());
    return tokens;
  }

  function charNgrams(text, n = 2) {
    const s = String(text || "").toLowerCase().replace(PUNCT_RE, "");
    if (s.length < n) return new Set(s ? [s] : []);
    const out = new Set();
    for (let i = 0; i <= s.length - n; i++) out.add(s.slice(i, i + n));
    return out;
  }

  function setIntersection(a, b) {
    let n = 0;
    for (const x of a) if (b.has(x)) n++;
    return n;
  }

  function textSimilarity(a, b) {
    if (!String(a || "").trim() || !String(b || "").trim()) return 0;
    const ta = new Set(tokenize(a));
    const tb = new Set(tokenize(b));
    const uni = new Set([...ta, ...tb]);
    const jac = uni.size ? setIntersection(ta, tb) / uni.size : 0;
    const ga = charNgrams(a);
    const gb = charNgrams(b);
    const denom = ga.size + gb.size;
    const dice = denom ? (2 * setIntersection(ga, gb)) / denom : 0;
    return Math.round((0.55 * jac + 0.45 * dice) * 10000) / 10000;
  }

  // ---------------------------------------------------------------- 编码识别
  function plausibility(text) {
    if (!text) return -1;
    let good = 0, bad = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const o = text.charCodeAt(i);
      if (ch === "\r" || ch === "\n" || ch === "\t" || ch === " " || (o >= 0x20 && o < 0x7f)) good++;
      else if ((o >= 0x4e00 && o <= 0x9fff) || (o >= 0x3000 && o <= 0x303f) || (o >= 0xff00 && o <= 0xffef) ||
               (o >= 0x3040 && o <= 0x30ff) || (o >= 0xac00 && o <= 0xd7af)) good++;
      else if (o === 0xfffd || o < 0x20 || (o >= 0xe000 && o <= 0xf8ff)) bad += 3;
      else if (o >= 0x2e80 && o <= 0x9fff) good += 0.5;
      else good += 0.1;
    }
    return (good - bad) / Math.max(1, text.length);
  }

  function tryDecode(bytes, enc, fatal = false) {
    try {
      return new TextDecoder(enc, { fatal }).decode(bytes);
    } catch (_) {
      return null;
    }
  }

  function decodeBytes(input) {
    const raw = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
      return { text: new TextDecoder("utf-8").decode(raw.subarray(3)), encoding: "utf-8-sig" };
    }
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
      const t = tryDecode(raw, "utf-16le");
      if (t !== null) return { text: t, encoding: "utf-16" };
    }
    if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
      const t = tryDecode(raw, "utf-16be");
      if (t !== null) return { text: t, encoding: "utf-16" };
    }
    const utf8 = tryDecode(raw, "utf-8", true);
    if (utf8 !== null && !utf8.includes("\u0000")) return { text: utf8, encoding: "utf-8" };

    const candidates = [];
    if (utf8 !== null) candidates.push([utf8, "utf-8"]);

    // 无 BOM 的 UTF-16 启发式
    if (raw.length >= 4) {
      const sample = raw.subarray(0, Math.min(8192, raw.length));
      let zEven = 0, zOdd = 0, evenN = 0, oddN = 0;
      for (let i = 0; i < sample.length; i++) {
        if (i % 2 === 0) { evenN++; if (sample[i] === 0) zEven++; }
        else { oddN++; if (sample[i] === 0) zOdd++; }
      }
      const pe = zEven / Math.max(1, evenN), po = zOdd / Math.max(1, oddN);
      const hints = [];
      if (po > 0.3 && pe < 0.05) hints.push("utf-16le");
      else if (pe > 0.3 && po < 0.05) hints.push("utf-16be");
      else hints.push("utf-16le", "utf-16be");
      for (const h of hints) {
        const t = tryDecode(raw, h);
        if (t !== null) candidates.push([t, h]);
      }
    }
    for (const enc of ["gb18030", "big5"]) {
      const t = tryDecode(raw, enc);
      if (t !== null) candidates.push([t, enc]);
    }
    if (candidates.length) {
      let best = candidates[0];
      let bestScore = plausibility(best[0]);
      for (let i = 1; i < candidates.length; i++) {
        const sc = plausibility(candidates[i][0]);
        if (sc > bestScore) { best = candidates[i]; bestScore = sc; }
      }
      return { text: best[0], encoding: best[1] };
    }
    return { text: new TextDecoder("utf-8").decode(raw), encoding: "utf-8(replace)" };
  }

  // ---------------------------------------------------------------- 时间码与字幕
  const TIME_FULL = /(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/;
  const ARROW = /\s*(?:-->|->|→|－>|=>)\s*/;

  function parseTime(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === "number") {
      const v = value;
      return Number.isFinite(v) && v >= 0 ? round3(v) : null;
    }
    let s = String(value).trim().replace(/，/g, ",").replace(/。/g, ".");
    if (!s) return null;
    if (/^\d+(?:\.\d+)?s?$/i.test(s)) {
      const v = parseFloat(s.replace(/s$/i, ""));
      return Number.isFinite(v) && v >= 0 ? round3(v) : null;
    }
    const neg = s.startsWith("-");
    const body = neg ? s.slice(1) : s;
    let m = body.match(new RegExp("^" + TIME_FULL.source + "$"));
    if (!m) m = body.match(TIME_FULL);
    if (!m) return null;
    const h = parseInt(m[1] || "0", 10);
    const mi = parseInt(m[2], 10);
    const sec = parseInt(m[3], 10);
    const ms = parseFloat("0." + (m[4] || "0"));
    const total = h * 3600 + mi * 60 + sec + ms;
    if (neg) return null;
    return round3(total);
  }

  function pad(n, len = 2) { return String(n).padStart(len, "0"); }

  function formatTime(seconds, sep = ",", hours = true) {
    seconds = Math.max(0, Number(seconds || 0));
    const msTotal = Math.round(seconds * 1000);
    let h = Math.floor(msTotal / 3600000);
    let rem = msTotal % 3600000;
    const m = Math.floor(rem / 60000);
    rem %= 60000;
    const s = Math.floor(rem / 1000);
    const ms = rem % 1000;
    if (hours) return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms, 3)}`;
    return `${pad(m)}:${pad(s)}${sep}${pad(ms, 3)}`;
  }

  function makeCue(o = {}) {
    const c = {
      start: round3(o.start || 0),
      end: round3(o.end || 0),
      text: String(o.text == null ? "" : o.text),
      source: String(o.source || "manual"),
      confidence: Number(o.confidence == null ? 1 : o.confidence),
      needs_review: !!o.needs_review,
      note: String(o.note || ""),
    };
    if (o.score !== undefined && o.score !== null) c.score = round3(o.score);
    return c;
  }

  function cueToDict(c) {
    const d = {
      start: round3(c.start),
      end: round3(c.end),
      text: c.text,
      source: c.source,
      confidence: round3(c.confidence),
      needs_review: !!c.needs_review,
      note: c.note || "",
    };
    if (c.score !== undefined && c.score !== null) d.score = round3(c.score);
    return d;
  }

  function cleanCueText(lines) {
    const out = [];
    for (let ln of lines) {
      ln = ln.replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "").trim();
      if (ln) out.push(ln);
    }
    return out.join("\n").trim();
  }

  function looksLikeSubtitle(text) {
    return /\d{1,2}:\d{2}[:.]\d{2}.*(?:-->|->)/.test(text);
  }

  function parseSubtitle(text) {
    text = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\ufeff/g, "");
    const cues = [];
    const blocks = text.split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split("\n").filter((ln) => ln.trim() !== "");
      if (!lines.length) continue;
      let idx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (ARROW.test(lines[i]) && TIME_FULL.test(lines[i])) { idx = i; break; }
      }
      if (idx < 0) continue;
      const head = lines[idx];
      const m = head.match(TIME_FULL);
      if (!m) continue;
      const start = parseTime(m[0]);
      const rest = head.slice(m.index + m[0].length);
      const m2 = rest.match(TIME_FULL);
      if (start === null || !m2) continue;
      const end = parseTime(m2[0]);
      if (end === null) continue;
      const body = cleanCueText(lines.slice(idx + 1));
      if (!body) continue;
      cues.push(makeCue({ start, end, text: body, source: "subtitle", confidence: 1.0 }));
    }
    cues.sort((a, b) => (a.start - b.start) || (a.end - b.end));
    return cues;
  }

  function parsePlainText(text, maxLen = 60) {
    return splitSentences(text, maxLen).map((s) => makeCue({
      start: 0, end: 0, text: s, source: "pending", confidence: 0, needs_review: true,
    }));
  }

  function parseTextFile(text, filename = "", maxLen = 60) {
    const ext = filename.includes(".") ? filename.split(".").pop().toLowerCase() : "";
    let cues;
    if (ext === "srt" || ext === "vtt" || looksLikeSubtitle(text)) {
      cues = parseSubtitle(text);
      if (cues.length) {
        for (const c of cues) {
          if (c.end <= c.start) { c.end = round3(c.start + 1.0); c.needs_review = true; }
        }
        return { cues, kind: text.trimStart().toUpperCase().startsWith("WEBVTT") ? "vtt" : "srt" };
      }
    }
    return { cues: parsePlainText(text, maxLen), kind: "txt" };
  }

  function exportable(cues) {
    const items = [];
    for (const c of cues || []) {
      const txt = String(c.text || "").trim();
      if (!txt) continue;
      const s = Math.max(0, Number(c.start || 0));
      const e = Math.max(s + 0.05, Number(c.end || 0));
      items.push(makeCue({ start: s, end: e, text: txt, source: c.source }));
    }
    items.sort((a, b) => (a.start - b.start) || (a.end - b.end));
    return items;
  }

  function toSRT(cues) {
    const items = exportable(cues);
    return items.map((c, i) => `${i + 1}\n${formatTime(c.start, ",")} --> ${formatTime(c.end, ",")}\n${c.text}\n`).join("\n");
  }

  function toVTT(cues) {
    const items = exportable(cues);
    const blocks = ["WEBVTT\n"];
    items.forEach((c, i) => blocks.push(`${i + 1}\n${formatTime(c.start, ".")} --> ${formatTime(c.end, ".")}\n${c.text}\n`));
    return blocks.join("\n");
  }

  function toPlain(cues) {
    return exportable(cues).map((c) => c.text).join("\n");
  }

  function validateCues(cues, duration) {
    const problems = [];
    const items = (cues || []).map((c, i) => [i, c]).sort((a, b) => ((a[1].start || 0) - (b[1].start || 0)) || ((a[1].end || 0) - (b[1].end || 0)));
    let prevEnd = null;
    for (const [i, c] of items) {
      if (c.start === null || c.end === null || c.start === undefined || c.end === undefined || c.start < 0 || c.end < 0) {
        problems.push({ index: i, level: "error", code: "invalid_time", message: "时间码为空或为负数" });
        continue;
      }
      if (c.end <= c.start) problems.push({ index: i, level: "error", code: "end_before_start", message: "结束时间不晚于开始时间" });
      if (duration && c.end > duration + 0.5) problems.push({ index: i, level: "warning", code: "beyond_duration", message: `结束时间超出视频时长（${duration.toFixed(2)}s）` });
      if (prevEnd !== null && c.start < prevEnd - 0.02) problems.push({ index: i, level: "warning", code: "overlap", message: `与上一条字幕重叠 ${(prevEnd - c.start).toFixed(2)}s` });
      if (!String(c.text || "").trim()) problems.push({ index: i, level: "warning", code: "empty_text", message: "字幕文本为空" });
      if (prevEnd === null || c.end > prevEnd) prevEnd = c.end;
    }
    return problems;
  }

  // ---------------------------------------------------------------- 静音/语音区间
  const MIN_CUE_DUR = 0.4;
  const MAX_CUE_DUR = 12.0;
  const GAP_BETWEEN = 0.06;

  function mergeIntervals(iv, gap = 0) {
    if (!iv.length) return [];
    const arr = iv.filter(([a, b]) => b > a).map(([a, b]) => [Math.max(0, a), Math.max(0, b)]).sort((a, b) => a[0] - b[0]);
    if (!arr.length) return [];
    const out = [arr[0]];
    for (let i = 1; i < arr.length; i++) {
      const [a, b] = arr[i];
      const last = out[out.length - 1];
      if (a <= last[1] + gap) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
    }
    return out;
  }

  function speechIntervals(duration, silences, minSpeech = 0.25) {
    duration = Number(duration || 0);
    if (duration <= 0) return [];
    const sil = mergeIntervals((silences || []).map((s) => [s.start, s.end]), 0.05);
    let speech = [];
    let cursor = 0;
    for (const [a, b] of sil) {
      if (a > cursor) speech.push([cursor, Math.min(a, duration)]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < duration) speech.push([cursor, duration]);
    speech = speech.filter(([a, b]) => b - a >= minSpeech);
    if (!speech.length) speech = [[0, duration]];
    return speech;
  }

  function speechTimeAtFraction(speech, frac) {
    const total = speech.reduce((s, [a, b]) => s + (b - a), 0);
    if (total <= 0) return 0;
    const target = Math.max(0, Math.min(1, frac)) * total;
    let acc = 0;
    for (const [a, b] of speech) {
      const seg = b - a;
      if (acc + seg >= target) return a + (target - acc);
      acc += seg;
    }
    return speech[speech.length - 1][1];
  }

  function nearestSilenceEdge(t, silences, tol) {
    let best = t, dist = tol;
    for (const s of silences || []) {
      for (const edge of [s.start, s.end]) {
        const d = Math.abs(edge - t);
        if (d < dist) { best = edge; dist = d; }
      }
    }
    return best;
  }

  function estimateTimeline(cues, duration, silences) {
    duration = Number(duration || 0);
    const items = (cues || []).filter((c) => String(c.text || "").trim());
    if (!items.length) return { cues: [], method: "empty", note: "没有可对齐的文本", duration };
    if (duration <= 0) throw new Error("视频时长无效，无法估算时间轴");
    silences = Array.isArray(silences) ? silences : [];
    const speech = speechIntervals(duration, silences);
    const weights = items.map((c) => Math.max(0.5, estimateWeight(c.text)));
    const totalW = weights.reduce((a, b) => a + b, 0);
    const info = { method: "", speech_segments: speech.length, silences: silences.length };
    const out = [];
    if (speech.length === items.length && items.length > 0) {
      info.method = "one_to_one";
      items.forEach((c, i) => {
        const [a, b] = speech[i];
        out.push(makeCue({ start: round3(a), end: round3(b), text: c.text, source: "estimate", confidence: 0.35, needs_review: true, note: "静音分段一对一估算" }));
      });
    } else {
      info.method = "proportional";
      let cum = 0;
      const bounds = [0];
      for (const w of weights) { cum += w; bounds.push(cum / totalW); }
      items.forEach((c, idx) => {
        let t0 = speechTimeAtFraction(speech, bounds[idx]);
        let t1 = speechTimeAtFraction(speech, bounds[idx + 1]);
        t0 = nearestSilenceEdge(t0, silences, 0.20);
        t1 = nearestSilenceEdge(t1, silences, 0.20);
        out.push(makeCue({ start: round3(t0), end: round3(t1), text: c.text, source: "estimate", confidence: 0.30, needs_review: true, note: "按文本长度+静音区间估算" }));
      });
    }
    let cursor = 0;
    for (const c of out) {
      c.start = Math.max(cursor, Math.min(c.start, duration));
      c.end = Math.min(Math.max(c.end, c.start + MIN_CUE_DUR), duration);
      if (c.end - c.start > MAX_CUE_DUR && out.length === 1) c.end = Math.min(duration, c.start + MAX_CUE_DUR);
      cursor = c.end + GAP_BETWEEN;
    }
    if (out.length) out[out.length - 1].end = Math.min(duration, Math.max(out[out.length - 1].end, speech[speech.length - 1][1]));
    for (let i = 1; i < out.length; i++) {
      if (out[i].start < out[i - 1].end) out[i].start = round3(out[i - 1].end + GAP_BETWEEN);
      if (out[i].end <= out[i].start) out[i].end = round3(Math.min(duration, out[i].start + MIN_CUE_DUR));
    }
    for (const c of out) { c.start = round3(c.start); c.end = round3(c.end); }
    info.duration = round3(duration);
    return { cues: out, ...info };
  }

  // ---------------------------------------------------------------- 原文/译文匹配
  function anchors(text) {
    const out = new Set();
    for (const t of String(text || "").match(NUM_OR_LATIN) || []) out.add(t.toLowerCase());
    return out;
  }

  function anchorBonus(a, b) {
    const aa = anchors(a), ab = anchors(b);
    if (!aa.size || !ab.size) return 0;
    const inter = setIntersection(aa, ab);
    if (!inter) return 0;
    return Math.min(0.6, 0.35 * inter);
  }

  function blockCost(aTexts, bTexts, ratio, sameLang) {
    const wa = aTexts.reduce((s, t) => s + Math.max(0.5, estimateWeight(t)), 0);
    const wb = bTexts.reduce((s, t) => s + Math.max(0.5, estimateWeight(t)), 0);
    const expected = Math.max(1e-6, wa * ratio);
    const lenCost = Math.abs(Math.log(Math.max(1e-6, wb) / expected));
    const di = aTexts.length, dj = bTexts.length;
    let struct;
    if (di === 1 && dj === 1) struct = 0;
    else if ((di === 1 && dj === 2) || (di === 2 && dj === 1) || (di === 1 && dj === 3) || (di === 3 && dj === 1)) struct = 0.22;
    else struct = 0.30 + 0.10 * (Math.max(di, dj) - 2);
    const bonus = anchorBonus(aTexts.join(" "), bTexts.join(" "));
    if (sameLang) {
      const sim = textSimilarity(aTexts.join(" "), bTexts.join(" "));
      return (1.0 - sim) * 1.2 + 0.15 * struct - 0.4 * bonus;
    }
    return lenCost * 0.9 + struct - bonus;
  }

  function distributeTimes(targets, t0, t1) {
    if (!targets.length) return [];
    if (targets.length === 1) return [[t0, t1]];
    const ws = targets.map((t) => Math.max(0.5, estimateWeight(t)));
    const total = ws.reduce((a, b) => a + b, 0);
    const out = [];
    let cur = t0;
    const span = Math.max(0, t1 - t0);
    for (let i = 0; i < ws.length; i++) {
      if (i === ws.length - 1) out.push([cur, t1]);
      else {
        const nxt = round3(cur + span * ws[i] / total);
        out.push([cur, nxt]);
        cur = nxt;
      }
    }
    return out;
  }

  function alignTranslation(source, targetTexts, sourceHasTimes = true) {
    const A = (source || []).filter((c) => String(c.text || "").trim());
    const B = (targetTexts || []).map((t) => normalizeText(t)).filter((t) => t);
    if (!A.length || !B.length) throw new Error("原文与译文均不能为空");
    const a0 = A[0].text, b0 = B[0];
    const anA = anchors(a0), anB = anchors(b0);
    let sameLang = textSimilarity(a0, b0) > 0.25 ||
      (anA.size && anB.size && setIntersection(anA, anB) > 0 && Math.abs(a0.length - b0.length) < 8);
    const waTot = A.reduce((s, c) => s + Math.max(0.5, estimateWeight(c.text)), 0);
    const wbTot = B.reduce((s, t) => s + Math.max(0.5, estimateWeight(t)), 0);
    let ratio = waTot ? wbTot / waTot : 1;
    ratio = Math.max(0.15, Math.min(6.0, ratio));
    const n = A.length, m = B.length;
    const INF = Infinity;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(INF));
    const back = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null));
    dp[0][0] = 0;
    const textsA = (i, d) => A.slice(i, Math.min(n, i + d)).map((c) => c.text);
    const textsB = (j, d) => B.slice(j, Math.min(m, j + d));
    const MAX_GROUP = 3, GAP_COST = 0.85;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= m; j++) {
        const cur = dp[i][j];
        if (cur === INF) continue;
        for (let di = 0; di <= MAX_GROUP; di++) {
          if (i + di > n) break;
          for (let dj = 0; dj <= MAX_GROUP; dj++) {
            if (j + dj > m) break;
            if (di === 0 && dj === 0) continue;
            let cost;
            if (di === 0 || dj === 0) {
              cost = di === 0 ? GAP_COST + 0.35 * (dj - 1) : GAP_COST + 0.35 * (di - 1);
            } else {
              cost = blockCost(textsA(i, di), textsB(j, dj), ratio, sameLang);
            }
            const nc = cur + cost;
            if (nc < dp[i + di][j + dj]) {
              dp[i + di][j + dj] = nc;
              back[i + di][j + dj] = [i, j, di, dj];
            }
          }
        }
      }
    }
    const blocks = [];
    let ci = n, cj = m, guard = 0;
    while ((ci !== 0 || cj !== 0) && guard < n + m + 20) {
      guard++;
      const p = back[ci][cj];
      if (!p) break;
      blocks.push(p);
      ci = p[0]; cj = p[1];
    }
    blocks.reverse();
    const totalCost = dp[n][m];
    const resultCues = [];
    const groups = [];
    let unmatchedSource = 0;
    for (const [i, j, di, dj] of blocks) {
      const src = A.slice(i, i + di);
      const tgt = B.slice(j, j + dj);
      if (di === 0) {
        for (const t of tgt) {
          resultCues.push(makeCue({ start: 0, end: 0, text: t, source: "unmatched", confidence: 0, needs_review: true, note: "未找到对应原文，时间待人工填写" }));
        }
        groups.push({ source_indexes: [], target_indexes: Array.from({ length: dj }, (_, k) => j + k), confidence: 0, status: "orphan" });
        continue;
      }
      if (dj === 0) {
        unmatchedSource++;
        groups.push({ source_indexes: Array.from({ length: di }, (_, k) => i + k), target_indexes: [], confidence: 0, status: "untranslated" });
        continue;
      }
      const cost = blockCost(src.map((c) => c.text), tgt, ratio, sameLang);
      let conf = Math.max(0.05, Math.min(0.95, 1.0 / (1.0 + Math.max(0, cost))));
      if (Math.max(di, dj) > 1) conf *= 0.85;
      const needsReview = conf < 0.55 || Math.max(di, dj) > 1;
      if (sourceHasTimes) {
        let t0 = Number(src[0].start);
        let t1 = Number(src[src.length - 1].end);
        if (t1 <= t0) t1 = t0 + 1.0;
        const spans = distributeTimes(tgt, t0, t1);
        tgt.forEach((t, k) => {
          const [a, b] = spans[k];
          resultCues.push(makeCue({
            start: round3(a), end: round3(b), text: t, source: "translated",
            confidence: round3(conf), needs_review: needsReview,
            note: "由原文时间映射" + (Math.max(di, dj) > 1 ? "（多句合并）" : ""),
          }));
        });
      } else {
        for (const t of tgt) {
          resultCues.push(makeCue({
            start: 0, end: 0, text: t, source: "translated", confidence: round3(conf),
            needs_review: true, note: "原文尚无时间轴，仅完成句段匹配，时间需先对原文打轴",
          }));
        }
      }
      groups.push({
        source_indexes: Array.from({ length: di }, (_, k) => i + k),
        target_indexes: Array.from({ length: dj }, (_, k) => j + k),
        confidence: round3(conf), status: needsReview ? "check" : "matched",
      });
    }
    resultCues.sort((a, b) => (a.start - b.start) || (a.end - b.end));
    return {
      cues: resultCues, groups, ratio: round3(ratio), same_lang: !!sameLang,
      cost: totalCost === INF ? null : round3(totalCost), untranslated_source_blocks: unmatchedSource,
      source_count: n, target_count: m, has_times: !!sourceHasTimes,
    };
  }

  // ---------------------------------------------------------------- 音频分析
  async function decodeAudioFile(arrayBuffer) {
    const Ctx = global.AudioContext || global.webkitAudioContext;
    const Offline = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    let ctx;
    if (Offline) {
      try { ctx = new Offline(1, 1, 44100); } catch (_) { ctx = null; }
    }
    if (!ctx) {
      if (!Ctx) throw new Error("当前浏览器不支持 Web Audio API");
      ctx = new Ctx();
    }
    const buf = await new Promise((resolve, reject) => {
      let settled = false;
      const ok = (b) => { if (!settled) { settled = true; resolve(b); } };
      const fail = (e) => { if (!settled) { settled = true; reject(e || new Error("音频解码失败")); } };
      try {
        const p = ctx.decodeAudioData(arrayBuffer.slice(0), ok, fail);
        if (p && typeof p.then === "function") p.then(ok).catch(fail);
      } catch (e) { fail(e); }
    });
    return buf;
  }

  async function toMono16k(audioBuffer, targetRate = 16000) {
    const length = Math.max(1, Math.ceil(audioBuffer.duration * targetRate));
    const Offline = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (Offline) {
      try {
        const offline = new Offline(1, length, targetRate);
        const src = offline.createBufferSource();
        src.buffer = audioBuffer;
        src.connect(offline.destination);
        src.start(0);
        const rendered = await offline.startRendering();
        return rendered.getChannelData(0);
      } catch (_) { /* fall through */ }
    }
    const ch = audioBuffer.numberOfChannels;
    const n = audioBuffer.length;
    const out = new Float32Array(n);
    for (let c = 0; c < ch; c++) {
      const data = audioBuffer.getChannelData(c);
      for (let i = 0; i < n; i++) out[i] += data[i] / ch;
    }
    if (audioBuffer.sampleRate === targetRate) return out;
    const ratio = audioBuffer.sampleRate / targetRate;
    const outLen = Math.max(1, Math.floor(n / ratio));
    const res = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) res[i] = out[Math.min(n - 1, Math.round(i * ratio))] || 0;
    return res;
  }

  function detectSilences(samples, sampleRate, noiseDb = -35, minDur = 0.35) {
    const frame = Math.max(1, Math.round(sampleRate * 0.02));
    const threshold = Math.pow(10, noiseDb / 20);
    const silences = [];
    let curStart = null;
    let lastSilentEnd = null;
    const frames = Math.floor(samples.length / frame);
    for (let f = 0; f < frames; f++) {
      let sum = 0;
      const off = f * frame;
      for (let i = 0; i < frame; i++) {
        const v = samples[off + i];
        sum += v * v;
      }
      const rms = Math.sqrt(sum / frame);
      const t0 = off / sampleRate;
      const t1 = (off + frame) / sampleRate;
      if (rms < threshold) {
        if (curStart === null) curStart = t0;
        lastSilentEnd = t1;
      } else if (curStart !== null) {
        if (lastSilentEnd - curStart >= minDur) silences.push({ start: round3(curStart), end: round3(lastSilentEnd) });
        curStart = null;
        lastSilentEnd = null;
      }
    }
    if (curStart !== null && lastSilentEnd !== null && lastSilentEnd - curStart >= minDur) {
      silences.push({ start: round3(curStart), end: round3(lastSilentEnd) });
    }
    return silences;
  }

  function waveformPeaks(samples, buckets = 1600) {
    buckets = Math.max(50, Math.min(4000, Math.floor(buckets)));
    const n = Math.min(buckets, Math.max(1, samples.length));
    const peaks = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      const a0 = Math.floor((b * samples.length) / n);
      const a1 = Math.max(a0 + 1, Math.floor(((b + 1) * samples.length) / n));
      let mx = 0;
      for (let i = a0; i < a1 && i < samples.length; i++) {
        const v = Math.abs(samples[i]);
        if (v > mx) mx = v;
      }
      peaks[b] = mx;
    }
    let max = 0;
    for (let i = 0; i < n; i++) if (peaks[i] > max) max = peaks[i];
    if (max > 0) for (let i = 0; i < n; i++) peaks[i] = Math.round((peaks[i] / max) * 1000) / 1000;
    return { peaks: Array.from(peaks), buckets: n };
  }

  async function analyzeAudioBuffer(arrayBuffer, duration) {
    const audioBuffer = await decodeAudioFile(arrayBuffer);
    const samples = await toMono16k(audioBuffer, 16000);
    const dur = Number(duration) || audioBuffer.duration || samples.length / 16000;
    const silences = detectSilences(samples, 16000, -35, 0.35);
    const speech = speechIntervals(dur, silences).map(([a, b]) => [round3(a), round3(b)]);
    const wave = waveformPeaks(samples, 1600);
    return {
      duration: round3(dur),
      silences,
      speech_segments: speech,
      waveform: { peaks: wave.peaks, buckets: wave.buckets, duration: round3(dur) },
      samples,
    };
  }

  global.VTCore = {
    round3, hasCJK, normalizeText, estimateWeight, splitSentences,
    tokenize, charNgrams, textSimilarity, decodeBytes,
    parseTime, formatTime, makeCue, cueToDict, parseSubtitle, parsePlainText, parseTextFile,
    toSRT, toVTT, toPlain, validateCues,
    speechIntervals, estimateTimeline, alignTranslation,
    decodeAudioFile, toMono16k, detectSilences, waveformPeaks, analyzeAudioBuffer,
  };
})(window);
