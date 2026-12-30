# VoxTimeline 纯前端 v2

纯静态字幕打轴工作台：**上传视频 → 浏览器内分析音频/静音 → 浏览器端 Whisper 生成粗略文稿 或 导入 TXT/SRT/VTT → 估算打轴 → 译文匹配 → 字幕编辑 → 导出 SRT/VTT**。所有处理都在浏览器本地完成，视频文件不会上传到任何服务器。

## 本版特点

- 无后端、无构建步骤：原生 HTML / CSS / JavaScript
- 不需要 FFmpeg、Python 或服务器
- 支持浏览器端 AI 语音识别（transformers.js + Whisper tiny/base）
- 支持新建/删除项目、删除视频、字幕编辑、SRT/VTT 导出
- 内置「示例项目」一键加载：字幕、译文映射、波形与时间轴演示数据，方便快速展示
- 浅色主题默认，可一键切换深色主题
- 项目与字幕保存在当前浏览器 IndexedDB；支持项目 JSON 导出/导入备份
- 可直接部署到 GitHub Pages（相对路径 + `.nojekyll`）

## 浏览器端语音识别说明

- 引擎：`transformers.js@3.7.5`，按顺序尝试 esm.sh → jsdelivr，自动切换
- 模型：`Xenova/whisper-tiny`（约 43MB，快）/ `Xenova/whisper-base`（约 77MB，更准），按顺序尝试 hf-mirror.com → huggingface.co，自动切换
- WASM 运行时：onnxruntime-web，按顺序尝试 unpkg.com → jsdelivr.net，自动切换
- 加载前会先探测各源可用性；某个源失败时自动换下一个，错误信息会列出每个源的具体失败原因
- 首次识别需要联网下载模型；之后由浏览器缓存（Cache API）加速，重试可续传
- 识别结果属于**粗略文稿**，需要人工校对文本和时间轴；静音/纯音乐段会输出 `[BLANK_AUDIO]`、`[inaudible]` 等标记并自动过滤
- 若所有源均不可达（代理/防火墙拦截 hf-mirror.com、unpkg.com、esm.sh、jsdelivr.net），会给出明确失败提示；此时可改用 TXT 导入 + 估算打轴，或使用本地 Python 完整版

## 已知边界

- 推荐桌面版 Chrome / Edge；建议使用 MP4（H.264 / AAC）视频
- 浏览器无法解码的容器/音轨（部分 MKV、AVI、AC3 等）可能预览或音频分析失败
- 数据只存在当前浏览器，不跨设备同步；清除站点数据会丢失项目，请用「设置 → 导出项目数据 JSON」备份
- 大视频可能因浏览器配额无法持久化到 IndexedDB，此时刷新后需重新选择视频（字幕仍会保存）

## 本地预览

任意静态 HTTP 服务器均可，例如：

```bash
python -m http.server 8000
# 或 Node
npx serve .
```

然后打开 `http://127.0.0.1:8000`。

> 不要直接双击 `index.html` 用 `file://` 打开：部分浏览器会限制 `file://` 下的 IndexedDB / 音频解码行为，建议通过本地 HTTP 访问。

## 部署到 GitHub Pages

1. 把本目录 `vox-timeline-web/` 作为仓库根目录（或仓库里的 `docs/`、`gh-pages` 分支）推到 GitHub。
2. 仓库 **Settings → Pages**：
   - Source 选择 `Deploy from a branch`
   - Branch 选择 `main`，目录选择 `/ (root)`
3. 保存后等待一两分钟，访问 `https://<用户名>.github.io/<仓库名>/`。
4. 页面全部使用相对路径（`./css/`、`./js/`），无需修改配置。

如果使用 Vercel / Netlify：导入同一 GitHub 仓库，Build Command 留空，Output Directory 设为 `.` 即可。

## 目录结构

```
vox-timeline-web/
├── index.html
├── css/app.css
├── js/core.js      # 时间码/字幕解析/分句/打轴/译文匹配/Web Audio 分析
├── js/store.js     # IndexedDB 项目与视频 Blob 存储
├── js/asr.js       # 浏览器端 Whisper（transformers.js + hf-mirror）
├── js/app.js       # 界面与交互
├── favicon.svg
├── .nojekyll
└── README.md
```
