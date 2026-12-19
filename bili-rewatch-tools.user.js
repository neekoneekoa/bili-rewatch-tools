// ==UserScript==
// @name         B站二刷助手 · 播放与导出
// @namespace    https://github.com/neekoneekoa/bili-rewatch-tools
// @version      2.0.0
// @description  二刷循环、片头片尾、快进快捷键、精细倍速、已有字幕识别、封面和弹幕导出
// @author       neekoneekoa; original: Aju-Alkaid
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/list/*
// @match        https://www.bilibili.com/bangumi/play/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        unsafeWindow
// @connect      api.bilibili.com
// @connect      comment.bilibili.com
// @connect      hdslb.com
// @connect      bilivideo.com
// @connect      bilivideo.cn
// @run-at       document-end
// @license      MIT
// ==/UserScript==

/* Derived from https://github.com/Aju-Alkaid/BilibiliEnhancedTools
 * Copyright (c) 2026 Aju-Alkaid. MIT License; see LICENSE.
 * Modified for neekoneekoa: playback state, separate skip controls, exports and captions.
 */
(function () {
  'use strict';
  const RATES = [0.1, 0.2, 0.5, 1, 1.25, 1.5, 2, 3, 5, 10, 16];
  const DEFAULTS = Object.freeze({ rewatch: false, intro: 0, outro: 0, jump: 90,
    jumpKey: 'KeyJ', subtitleKey: 'KeyC', restart: true, subtitles: false, rate: 1 });
  function normalize(value = {}) {
    const result = { ...DEFAULTS };
    for (const k of ['rewatch', 'restart', 'subtitles']) if (typeof value[k] === 'boolean') result[k] = value[k];
    for (const k of ['intro', 'outro', 'jump']) if (Number.isFinite(Number(value[k]))) result[k] = Math.max(0, Math.min(7200, Number(value[k])));
    for (const k of ['jumpKey', 'subtitleKey']) if (/^(Key[A-Z]|Digit\d|F[1-9]\d?)$/.test(value[k] || '')) result[k] = value[k];
    if (RATES.includes(Number(value.rate))) result.rate = Number(value.rate);
    if (result.jumpKey === result.subtitleKey) result.subtitleKey = result.jumpKey === 'KeyC' ? 'KeyV' : 'KeyC';
    return result;
  }
  function introTarget(duration, intro) { return Number.isFinite(duration) && intro < duration - 1 ? intro : 0; }
  function tailReached(time, duration, config) {
    return config.outro > 0 && Number.isFinite(duration) && duration > config.intro + config.outro + 1 && time >= duration - config.outro;
  }
  function srtTime(seconds) {
    const ms = Math.max(0, Math.round(Number(seconds) * 1000));
    return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
  }
  function toSrt(body) { return body.map((x, i) => `${i + 1}\n${srtTime(x.from)} --> ${srtTime(x.to)}\n${String(x.content).replace(/\r/g, '')}\n`).join('\n'); }
  // Pure helpers are exported only for local Node tests; not exposed on the website.
  if (typeof module !== 'undefined' && module.exports && typeof document === 'undefined') {
    module.exports = { RATES, DEFAULTS, normalize, introTarget, tailReached, srtTime, toSrt }; return;
  }
  const page = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
  const STORE = 'neeko-bili-tools-v2';
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { /* use defaults */ }
  let config = normalize(saved.global);
  let profiles = saved.profiles && typeof saved.profiles === 'object' ? saved.profiles : {};
  let scope = ''; let identity = ''; let generation = 0;
  let video = null; let controller = null; let originalLoop = false; let startUntil = 0;
  let startClock = 0; let startPosition = 0;
  let initialized = false; let tailHandled = false; let recording = '';
  let tracks = []; let cues = []; let subtitleIndex = -1; let subtitleRequest = 0;
  let captionHost; let captionText; let toastTimer; let busy = false;

  const host = document.createElement('div'); host.id = 'neeko-bili-tools';
  const ui = host.attachShadow({ mode: 'open' });
  ui.innerHTML = `<style>
    :host{position:fixed;right:20px;top:88px;z-index:2147483646;font:14px/1.6 system-ui,sans-serif;color:#e8eef7;text-align:left;letter-spacing:normal}
    *{box-sizing:border-box}button,input,select{font:inherit}button{cursor:pointer}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #6ed9e7;outline-offset:2px}
    #gear{display:block;margin-left:auto;border:1px solid #38526a;border-radius:20px;background:#142b40;color:#effaff;padding:9px 16px;box-shadow:0 6px 24px #0005}
    #panel{margin-top:10px;width:min(380px,calc(100vw - 32px));max-height:calc(100vh - 160px);overflow:auto;background:#111e2df5;border:1px solid #34465c;border-radius:16px;padding:20px;box-shadow:0 12px 40px #0006}
    [hidden]{display:none!important}h2{font-size:19px;margin:0 0 4px}h3{font-size:14px;color:#84dce5;margin:18px 0 8px}p{margin:4px 0 10px}.muted{color:#a7b7cc;font-size:12px}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:9px 0}
    input[type=number]{width:90px}input,select{border:1px solid #42546c;border-radius:7px;background:#1a2c40;color:#fff;padding:5px 8px}input[type=checkbox]{accent-color:#6ed9e7;width:17px;height:17px}button{border:1px solid #42546c;background:#21374e;color:#edf6ff;border-radius:8px;padding:6px 10px}button:hover{background:#304d66}button[aria-pressed=true]{background:#246774;border-color:#76d6df}.grid{display:flex;gap:6px;flex-wrap:wrap}.grid button{min-width:45px}#status{white-space:pre-wrap;overflow-wrap:anywhere;color:#f4d492;margin-top:12px;font-size:12px}a{color:#85dce7}.divider{border-top:1px solid #314156;margin-top:16px;padding-top:12px}#media-list a{display:block;overflow-wrap:anywhere;margin:8px 0}#media-list button{margin:3px}#toast{position:fixed;right:22px;bottom:40px;max-width:380px;background:#122d42;color:white;padding:10px 16px;border:1px solid #547184;border-radius:10px;white-space:pre-wrap}
  </style>
  <button id="gear" aria-expanded="false">⚙ 二刷助手</button>
  <section id="panel" hidden aria-label="B站二刷助手设置">
    <h2>B站二刷助手</h2><p class="muted">播放节奏，由你决定 · v2.0.0</p>
    <label class="row">开启二刷模式<input type="checkbox" data-key="rewatch"></label>
    <p class="muted">默认关闭。开启后循环当前视频；到结尾或片尾阈值，回到设定的片头之后。请同时关闭 B站播放器的自动连播。</p>
    <label class="row">每次打开从头播放<input type="checkbox" data-key="restart"></label>
    <label class="row">片头跳过（秒）<input type="number" min="0" max="7200" step="1" data-key="intro"></label>
    <label class="row">片尾自动跳过（秒）<input type="number" min="0" max="7200" step="1" data-key="outro"></label>
    <p class="muted">片尾按“距结束还剩多少秒”设置。非二刷时跳到结束，是否下一集由 B站连播设置决定。0 表示关闭。时长冲突时不自动跳片尾。</p>
    <h3>快捷键快进</h3>
    <label class="row">每次快进（秒）<input type="number" min="0" max="7200" data-key="jump"></label>
    <div class="row"><span>快进快捷键</span><button id="record-jump"></button></div>
    <button id="jump-now">立即快进</button>
    <h3>播放速度</h3><div id="rates" class="grid"></div><p id="rate-status" class="muted"></p>
    <h3>字幕</h3>
    <label class="row">自动开启已有字幕<input type="checkbox" data-key="subtitles"></label>
    <div class="row"><span>字幕快捷键</span><button id="record-subtitle"></button></div>
    <div class="grid"><button id="detect-subtitles">识别已有字幕</button><button id="export-subtitles">导出 SRT</button></div>
    <label class="row">字幕轨道<select id="subtitle-track"><option value="">尚未检测</option></select></label>
    <p class="muted">支持视频提供的人工／AI 字幕，不包含本地语音转文字。切换语言会开启字幕。</p>
    <h3>当前视频导出</h3><div class="grid"><button id="download-video">下载视频</button><button id="export-danmaku">提取弹幕 XML</button><button id="export-cover">提取封面</button></div>
    <div id="media-list"></div><p class="muted">仅导出当前页面直接提供的资源。分轨需分别保存；不处理 DRM、付费限制或加密资源。弹幕 XML 不保证包含历史全量。</p>
    <div class="divider"><label class="row">为当前番剧／视频单独记忆<input id="per-video" type="checkbox"></label><p id="scope-name" class="muted"></p><p class="muted">设置即时保存。输入文字时不触发快捷键；录制时按 Esc 取消。原版脚本请先停用，避免冲突。</p></div>
    <div id="status" role="status" aria-live="polite">准备就绪</div>
  </section><div id="toast" role="status" hidden></div>`;
  document.body.append(host);
  const $ = (s) => ui.querySelector(s);
  function status(text) { $('#status').textContent = text; }
  function notify(text) { status(text); $('#toast').textContent = text; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4000); }
  function persist() {
    if (scope && profiles[scope]) profiles[scope] = { ...config };
    else saved.global = { ...config };
    try { localStorage.setItem(STORE, JSON.stringify({ global: saved.global || DEFAULTS, profiles })); }
    catch { notify('设置未能保存：浏览器存储不可用。'); }
  }
  function render() {
    for (const el of ui.querySelectorAll('[data-key]')) {
      const val = config[el.dataset.key]; if (el.type === 'checkbox') el.checked = val; else el.value = val;
    }
    $('#record-jump').textContent = recording === 'jumpKey' ? '请按新按键…' : config.jumpKey.replace('Key', '');
    $('#record-subtitle').textContent = recording === 'subtitleKey' ? '请按新按键…' : config.subtitleKey.replace('Key', '');
    $('#per-video').checked = Boolean(scope && profiles[scope]);
    $('#scope-name').textContent = scope ? `当前记忆范围：${scope}` : '等待视频信息…';
    for (const b of ui.querySelectorAll('[data-rate]')) b.setAttribute('aria-pressed', String(Number(b.dataset.rate) === config.rate));
  }
  function applyRate() {
    if (!video) return;
    try {
      video.playbackRate = config.rate; video.defaultPlaybackRate = config.rate;
      $('#rate-status').textContent = `实际速度：${video.playbackRate}×${config.rate < 0.25 || config.rate > 4 ? '（部分浏览器在此速度下不输出声音）' : ''}`;
    } catch { notify(`当前浏览器不支持 ${config.rate}×，请选其他速度。`); }
  }
  function syncLoop() { if (video) video.loop = config.rewatch ? true : originalLoop; }
  $('#gear').onclick = () => { const p = $('#panel'); p.hidden = !p.hidden; $('#gear').setAttribute('aria-expanded', String(!p.hidden)); if (!p.hidden) render(); };
  for (const rate of RATES) {
    const b = document.createElement('button'); b.textContent = `${rate}×`; b.dataset.rate = rate;
    b.onclick = () => { config.rate = rate; persist(); applyRate(); render(); }; $('#rates').append(b);
  }
  for (const input of ui.querySelectorAll('[data-key]')) input.onchange = () => {
    config = normalize({ ...config, [input.dataset.key]: input.type === 'checkbox' ? input.checked : input.value });
    persist(); syncLoop(); render(); if (input.dataset.key === 'subtitles') { if (config.subtitles) run(detectSubtitles); else clearCaption(); }
  };
  $('#per-video').onchange = (e) => {
    if (!scope) { e.target.checked = false; return notify('当前视频信息还没加载完成。'); }
    if (e.target.checked) profiles[scope] = { ...config };
    else { delete profiles[scope]; config = normalize(saved.global); }
    persist(); syncLoop(); applyRate(); render();
  };
  $('#record-jump').onclick = () => { recording = 'jumpKey'; render(); };
  $('#record-subtitle').onclick = () => { recording = 'subtitleKey'; render(); };
  function seek(seconds) { if (!video || !Number.isFinite(video.duration)) return; video.currentTime = Math.max(0, Math.min(video.duration, seconds)); }
  function jump() { if (video) { startUntil = 0; seek(video.currentTime + config.jump); notify(`已快进 ${config.jump} 秒`); } }
  $('#jump-now').onclick = jump;
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (recording) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.code !== 'Escape') {
        if (!/^(Key[A-Z]|Digit\d|F[1-9]\d?)$/.test(e.code)) return notify('请用字母、数字或 F 功能键。');
        const other = recording === 'jumpKey' ? 'subtitleKey' : 'jumpKey';
        if (e.code === config[other]) return notify('该快捷键已用于另一个功能，请换一个。');
        config[recording] = e.code; persist();
      }
      recording = ''; render(); return;
    }
    const target = e.composedPath()[0];
    if (target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]')) return;
    if (e.code === 'Escape') { $('#panel').hidden = true; $('#gear').setAttribute('aria-expanded', 'false'); return; }
    if (!video) return;
    if (e.code.startsWith('Arrow') || e.code === 'Space') startUntil = 0;
    if (e.code === config.jumpKey || e.code === config.subtitleKey) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.code === config.jumpKey) jump();
      else { config.subtitles = !config.subtitles; persist(); render(); if (config.subtitles) run(detectSubtitles); else clearCaption(); }
    }
  }, true);

  function metadata() {
    const initial = page.__INITIAL_STATE__ || {};
    const vd = initial.videoData || initial.videoInfo || {};
    const ep = initial.epInfo || initial.ep || {};
    const p = Math.max(1, Number(new URL(location.href).searchParams.get('p')) || 1);
    const part = vd.pages?.find((x) => Number(x.page) === p);
    const pathBvid = location.pathname.match(/\/video\/(BV[\w]+)/)?.[1];
    const data = { bvid: pathBvid || vd.bvid || ep.bvid, aid: vd.aid || ep.aid,
      cid: page.cid || part?.cid || ep.cid || vd.cid,
      title: vd.title || initial.mediaInfo?.title || document.title.replace(/[_-]哔哩哔哩.*$/, ''),
      cover: vd.pic || initial.mediaInfo?.cover || ep.cover,
      season: initial.mediaInfo?.season_id || initial.mediaInfo?.seasonId || initial.seasonInfo?.season_id };
    return data;
  }
  async function getMetadata() {
    const data = metadata();
    if (data.bvid && (!data.cid || !data.cover)) {
      const r = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(data.bvid)}`, { credentials: 'include' });
      const j = await r.json(); if (j.code === 0) {
        const p = Math.max(1, Number(new URL(location.href).searchParams.get('p')) || 1);
        data.cid = j.data.pages?.find((x) => x.page === p)?.cid || j.data.cid;
        data.aid = j.data.aid; data.title = j.data.title; data.cover = j.data.pic;
      }
    }
    return data;
  }
  function clearCaption() { cues = []; if (captionText) captionText.textContent = ''; }
  function ensureCaption() {
    const parent = document.querySelector('.bpx-player-video-area') || video?.parentElement;
    if (!parent || captionHost?.parentElement === parent) return;
    captionHost?.remove(); captionHost = document.createElement('div'); captionHost.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:30;';
    const root = captionHost.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>div{position:absolute;bottom:12%;left:5%;right:5%;text-align:center;white-space:pre-line;font:bold clamp(16px,2vw,28px)/1.5 sans-serif;color:white;text-shadow:0 1px 3px black,1px 0 3px black,-1px 0 3px black;pointer-events:none}span{background:#0007;box-decoration-break:clone;padding:2px 6px}</style><div><span></span></div>';
    captionText = root.querySelector('span'); parent.append(captionHost);
  }
  function updateCaption() {
    if (!config.subtitles || !video || !cues.length) return;
    ensureCaption(); const t = video.currentTime;
    // Binary search avoids scanning a full episode's subtitles on every timeupdate.
    let lo = 0; let hi = cues.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cues[m].from <= t) lo = m + 1; else hi = m; }
    const cue = cues[lo - 1]; if (captionText) captionText.textContent = cue && t < cue.to ? cue.content : '';
  }
  function request(url, responseType = 'text') {
    const u = new URL(url, location.href);
    const allowed = ['api.bilibili.com', 'comment.bilibili.com', 'hdslb.com', 'bilivideo.com', 'bilivideo.cn'];
    if (u.protocol !== 'https:' || !allowed.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`))) return Promise.reject(new Error('资源地址不在允许的 B站资源域名内。'));
    return new Promise((resolve, reject) => GM_xmlhttpRequest({ method: 'GET', url: u.href, responseType, timeout: 30000,
      onload: (r) => r.status >= 200 && r.status < 300 ? resolve(r) : reject(new Error(`资源请求失败：HTTP ${r.status}`)),
      onerror: () => reject(new Error('资源请求失败，请检查网络或扩展站点权限。')), ontimeout: () => reject(new Error('资源请求超时，请重试。')) }));
  }
  async function detectSubtitles() {
    const token = ++subtitleRequest; const gen = generation; const data = await getMetadata();
    if (!data.cid || (!data.bvid && !data.aid)) throw new Error('暂时无法识别当前视频编号，请播放视频后重试。');
    const params = new URLSearchParams({ cid: data.cid, ...(data.bvid ? { bvid: data.bvid } : { aid: data.aid }) });
    const r = await fetch(`https://api.bilibili.com/x/player/v2?${params}`, { credentials: 'include' }); const j = await r.json();
    if (token !== subtitleRequest || gen !== generation) return;
    if (j.code !== 0) throw new Error(`字幕信息获取失败：${j.message || j.code}`);
    tracks = (j.data?.subtitle?.subtitles || []).filter((x) => x.subtitle_url);
    const select = $('#subtitle-track'); select.replaceChildren();
    if (!tracks.length) { clearCaption(); const option = new Option('没有可用字幕', ''); select.append(option); return status('未找到已有字幕轨道。此功能不会对无字幕视频进行语音识别。'); }
    for (let i = 0; i < tracks.length; i++) select.append(new Option(tracks[i].lan_doc || tracks[i].lan || `轨道 ${i + 1}`, String(i)));
    subtitleIndex = Math.max(0, tracks.findIndex((x) => /zh-CN|zh-Hans|ai-zh/.test(x.lan)));
    select.value = String(subtitleIndex); await loadTrack(subtitleIndex, token, gen);
    status(`识别到 ${tracks.length} 条已有字幕，当前：${tracks[subtitleIndex]?.lan_doc || '默认轨道'}。${config.subtitles ? '已开启显示。' : '开启“自动开启已有字幕”即可显示。'}`);
  }
  async function loadTrack(index, token = ++subtitleRequest, gen = generation) {
    const track = tracks[index]; if (!track) throw new Error('请先识别字幕。');
    const r = await request(new URL(track.subtitle_url, 'https://www.bilibili.com').href); const j = JSON.parse(r.responseText);
    if (token !== subtitleRequest || gen !== generation) return;
    cues = (j.body || []).filter((x) => Number.isFinite(x.from) && Number.isFinite(x.to) && x.to > x.from).sort((a, b) => a.from - b.from);
    subtitleIndex = index; updateCaption();
  }
  $('#subtitle-track').onchange = () => run(async () => { config.subtitles = true; persist(); render(); clearCaption(); await loadTrack(Number($('#subtitle-track').value)); });
  $('#detect-subtitles').onclick = () => run(detectSubtitles);

  function safeName(s) { return String(s || 'bilibili').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 100); }
  function saveBlob(blob, filename) { const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = safeName(filename); a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
  function download(url, filename) {
    const u = new URL(url, location.href); if (u.protocol !== 'https:') throw new Error('仅支持 HTTPS 直链；blob 流不能直接保存。');
    if (!['hdslb.com', 'bilivideo.com', 'bilivideo.cn'].some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`))) throw new Error('资源不在允许的 B站媒体域名内。');
    return new Promise((resolve, reject) => GM_download({ url: u.href, name: safeName(filename), saveAs: true,
      onload: resolve, onerror: () => reject(new Error('下载未完成。可以使用面板中的直链另存为；部分资源需要 Referer 或不允许跨域下载。')), ontimeout: () => reject(new Error('下载超时。')) }));
  }
  async function run(fn) { if (busy) return notify('上一个操作还在进行，请稍等。'); busy = true; try { status('处理中…'); await fn(); } catch (e) { notify(e.message || String(e)); } finally { busy = false; } }
  $('#export-subtitles').onclick = () => run(async () => { if (!cues.length) await detectSubtitles(); if (!cues.length) throw new Error('当前没有可导出的字幕。'); saveBlob(new Blob([toSrt(cues)], { type: 'text/plain;charset=utf-8' }), `${metadata().title}.srt`); status('SRT 字幕已导出。'); });
  $('#export-danmaku').onclick = () => run(async () => {
    const data = await getMetadata(); if (!data.cid) throw new Error('没有获取到当前分集 CID。');
    const r = await request(`https://comment.bilibili.com/${encodeURIComponent(data.cid)}.xml`);
    const xml = new DOMParser().parseFromString(r.responseText, 'application/xml');
    if (xml.querySelector('parsererror') || !xml.querySelector('i')) throw new Error('接口未返回有效弹幕 XML，可能暂时不支持该视频。');
    saveBlob(new Blob([r.responseText], { type: 'application/xml;charset=utf-8' }), `${data.title}-${data.cid}-弹幕.xml`); status('弹幕 XML 已导出（接口当前返回范围）。');
  });
  $('#export-cover').onclick = () => run(async () => {
    const data = await getMetadata();
    const url = data.cover || document.querySelector('meta[property="og:image"]')?.content;
    if (!url) throw new Error('没有找到当前视频封面。');
    const u = new URL(url, location.href); u.protocol = 'https:'; const ext = u.pathname.match(/\.(png|jpe?g|webp)/i)?.[1] || 'jpg';
    const r = await request(u.href, 'blob'); saveBlob(r.response, `${data.title}-封面.${ext}`); status('封面已导出。');
  });
  function mediaCandidates() {
    const info = page.__playinfo__?.data || page.__playinfo__?.result || {};
    const state = page.__INITIAL_STATE__ || {};
    const ep = state.epInfo || {};
    // Do not guess or request other qualities, access tokens, entitlement APIs or protected media.
    const candidates = [];
    for (const [i, x] of (info.durl || []).entries()) if (x.url) candidates.push({ label: `视频分段 ${i + 1}`, url: x.url, ext: 'flv' });
    for (const [kind, ext] of [['video', 'mp4'], ['audio', 'm4a']]) {
      const list = info.dash?.[kind] || []; const item = list[0];
      if (item?.baseUrl || item?.base_url) candidates.push({ label: kind === 'video' ? '画面轨（无声音）' : '声音轨', url: item.baseUrl || item.base_url, ext });
    }
    if (!candidates.length && video?.currentSrc?.startsWith('https:')) candidates.push({ label: '当前媒体直链', url: video.currentSrc, ext: 'mp4' });
    return { candidates, protected: Boolean(video?.mediaKeys || info.is_drm || info.drm_tech_type || ep.is_drm) };
  }
  $('#download-video').onclick = () => run(async () => {
    const result = mediaCandidates(); const list = $('#media-list'); list.replaceChildren();
    if (result.protected) throw new Error('当前为受保护媒体，无法在此导出。');
    if (!result.candidates.length) throw new Error('当前播放器使用 blob／分段流，页面未提供可直接导出的地址。此版本不拼接流或获取受限资源。');
    const title = metadata().title;
    for (const item of result.candidates) {
      const u = new URL(item.url, location.href); if (u.protocol !== 'https:') continue;
      const row = document.createElement('div'); const b = document.createElement('button'); b.textContent = `保存${item.label}`;
      b.onclick = () => run(async () => { await download(u.href, `${title}-${item.label}.${item.ext}`); status(`${item.label}下载完成。`); });
      const a = document.createElement('a'); a.href = u.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = `${item.label}：打开直链`;
      row.append(b, a); list.append(row);
    }
    status('已列出页面直接提供的资源。分离的画面轨和声音轨需分别保存，再用本地工具合并。直链可能过期。');
  });

  function restartPlayback() { tailHandled = false; seek(introTarget(video.duration, config.intro)); const promise = video.play(); promise?.catch(() => notify('浏览器阻止了自动播放，请点击播放继续二刷。')); }
  function applyStart() {
    if (!video || !Number.isFinite(video.duration) || video.duration <= 1) return;
    const target = introTarget(video.duration, config.intro);
    if (!initialized) {
      initialized = true; startClock = performance.now(); startUntil = startClock + 6000;
      startPosition = config.restart ? target : Math.max(target, video.currentTime);
      if (config.restart || video.currentTime < target) seek(startPosition);
      applyRate(); syncLoop(); return;
    }
    // Allow normal playback to advance; only reject implausible startup restoration jumps.
    if (performance.now() < startUntil && config.restart) {
      const maximum = startPosition + (performance.now() - startClock) / 1000 * config.rate + 3;
      if (video.currentTime > maximum) seek(startPosition);
    }
  }
  function onTime() {
    if (!video) return; applyStart(); updateCaption();
    if (tailHandled && video.currentTime < video.duration - config.outro - 1) tailHandled = false;
    if (!tailHandled && !video.paused && tailReached(video.currentTime, video.duration, config)) {
      tailHandled = true; startUntil = 0;
      if (config.rewatch) restartPlayback(); else seek(video.duration);
    }
    if (config.rewatch && video.currentTime < config.intro && initialized && startUntil === 0 && video.currentTime < 0.5) seek(introTarget(video.duration, config.intro));
  }
  function resetPlayback() { initialized = false; startUntil = 0; tailHandled = false; }
  function bind(next) {
    if (next === video) return;
    if (video) video.loop = originalLoop;
    controller?.abort(); controller = new AbortController(); video = next; resetPlayback();
    if (!video) return;
    originalLoop = video.loop; syncLoop();
    const options = { signal: controller.signal };
    for (const name of ['loadedmetadata', 'canplay', 'playing']) video.addEventListener(name, applyStart, options);
    video.addEventListener('loadstart', resetPlayback, options);
    video.addEventListener('timeupdate', onTime, options);
    video.addEventListener('seeked', updateCaption, options);
    video.addEventListener('ended', (e) => { if (config.rewatch) { e.stopImmediatePropagation(); startUntil = 0; restartPlayback(); } }, { ...options, capture: true });
    // A user interaction cancels the startup reset window so manual seeking stays possible.
    video.closest('.bpx-player-container')?.addEventListener('pointerdown', () => { startUntil = 0; }, options);
    applyStart();
  }
  let refreshing = false;
  async function refresh() {
    if (refreshing) return; refreshing = true;
    try {
      bind(document.querySelector('.bpx-player-video-wrap video') || document.querySelector('video'));
      const data = metadata(); const id = `${location.pathname}${location.search}|${data.cid || ''}`;
      if (id !== identity) {
        identity = id; generation++; ++subtitleRequest; clearCaption(); tracks = []; subtitleIndex = -1;
        $('#subtitle-track').replaceChildren(new Option('尚未检测', '')); $('#media-list').replaceChildren();
        scope = data.season ? `番剧 ${data.season}` : data.bvid ? `视频 ${data.bvid}` : location.pathname;
        config = normalize(profiles[scope] || saved.global); resetPlayback(); syncLoop(); applyRate(); render(); applyStart();
        if (config.subtitles) await detectSubtitles();
      }
      if (video && config.rewatch && !video.loop) video.loop = true;
    } catch (e) { status(e.message); } finally { refreshing = false; }
  }
  document.addEventListener('fullscreenchange', () => { (document.fullscreenElement || document.body).append(host); });
  // Only metadata/route checks; no repeated full-page mutation scans.
  setInterval(refresh, 1000); render(); refresh();
})();
