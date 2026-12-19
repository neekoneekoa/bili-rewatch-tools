// ==UserScript==
// @name         B站增强工具（字幕+跳过片头片尾）
// @namespace    https://github.com/bilibili-enhanced
// @version      1.0.0
// @description  B站增强工具：自动字幕（C键切换）+ 跳过片头片尾，统一配置面板
// @author       MIMO-2.5pro、codex and Alkaid  
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/list/*
// @match        https://www.bilibili.com/bangumi/play/*
// @grant        none
// @run-at       document-end
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  /* ==================== 统一配置存储 ==================== */

  const STORAGE_PREFIX = 'BILI_ENHANCED_';

  const Storage = {
    get(key, fallback) {
      try {
        const val = localStorage.getItem(STORAGE_PREFIX + key);
        return val !== null ? JSON.parse(val) : fallback;
      } catch (e) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
      } catch (e) {
        console.warn('[B站增强] 保存配置失败:', e);
      }
    }
  };

  /* ==================== 全局配置 ==================== */

  const CONFIG = {
    // 字幕模块
    MENU_OPEN_DELAY: 200,
    AUTO_DELAY: 1500,
    ELEMENT_TIMEOUT: 8000,
    // 跳过模块
    SKIP_CHECK_INTERVAL: 2000,
    DEFAULT_INTRO: 90,
    DEFAULT_OUTRO: 68
  };

  /* ==================== 工具函数 ==================== */

  const log = (module, ...args) => console.log(`[B站增强-${module}]`, ...args);

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function waitForElement(selector, timeout = CONFIG.ELEMENT_TIMEOUT) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const timer = setInterval(() => {
        const el = document.querySelector(selector);
        if (el) {
          clearInterval(timer);
          resolve(el);
        }
        if (Date.now() - start > timeout) {
          clearInterval(timer);
          reject(new Error(`等待元素超时: ${selector}`));
        }
      }, 120);
    });
  }

  /* ==================== 字幕模块 ==================== */

  const SubtitleModule = (() => {
    const KEYS = {
      shortcut: 'SUBTITLE_SHORTCUT'
    };

    const SELECTORS = {
      subtitleBtn: '.bpx-player-ctrl-subtitle',
      menuPanel: '.bpx-player-ctrl-subtitle-box',
      langItem: '.bpx-player-ctrl-subtitle-language-item[data-lan]',
      activeLangItem: '.bpx-player-ctrl-subtitle-language-item.bpx-state-active',
      closeBtn: '.bpx-player-ctrl-subtitle-close-switch'
    };

    function getShortcut() {
      return Storage.get(KEYS.shortcut, 'KeyC');
    }

    function setShortcut(code) {
      Storage.set(KEYS.shortcut, code);
    }

    function keyCodeToDisplay(code) {
      const special = {
        Space: '空格', Enter: '回车', Escape: 'Esc',
        Tab: 'Tab', Backspace: '退格', Delete: '删除'
      };
      if (special[code]) return special[code];
      if (code.startsWith('Key')) return code.slice(3);
      if (code.startsWith('Digit')) return code.slice(5);
      if (code.startsWith('Arrow')) return code.slice(5) + '方向键';
      if (code.startsWith('F') && code.length <= 3) return code;
      return code;
    }

    function isSubtitleOn() {
      return Boolean(document.querySelector(SELECTORS.activeLangItem));
    }

    function isMenuVisible() {
      const panel = document.querySelector(SELECTORS.menuPanel);
      return panel && panel.offsetParent !== null;
    }

    async function ensureMenuOpen() {
      if (isMenuVisible()) return;
      const btn = await waitForElement(SELECTORS.subtitleBtn);
      btn.click();
      await sleep(CONFIG.MENU_OPEN_DELAY);
    }

    async function turnOnSubtitle() {
      const langItem = document.querySelector(SELECTORS.langItem);
      if (!langItem) throw new Error('未找到字幕语言');
      langItem.click();
      log('字幕', '字幕已开启');
    }

    async function turnOffSubtitle() {
      const closeBtn = await waitForElement(SELECTORS.closeBtn);
      closeBtn.click();
      log('字幕', '字幕已关闭');
    }

    async function autoOpen() {
      try {
        await waitForElement(SELECTORS.subtitleBtn);
        if (!isSubtitleOn()) {
          await ensureMenuOpen();
          await turnOnSubtitle();
        }
      } catch (err) {
        log('字幕', '视频可能没有字幕:', err.message);
      }
    }

    async function toggle() {
      try {
        await ensureMenuOpen();
        if (isSubtitleOn()) {
          await turnOffSubtitle();
        } else {
          await turnOnSubtitle();
        }
      } catch (err) {
        log('字幕', '切换失败:', err.message);
      }
    }

    function initKeyboard() {
      document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (e.code === getShortcut()) {
          toggle();
        }
      });
    }

    function initURLWatcher() {
      let lastUrl = location.href;
      let debounceTimer = null;

      const observer = new MutationObserver(() => {
        if (location.href !== lastUrl) {
          lastUrl = location.href;
          log('字幕', '检测到视频切换');
          clearTimeout(debounceTimer);
          debounceTimer = setTimeout(autoOpen, CONFIG.AUTO_DELAY);
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });
    }

    return {
      getShortcut,
      setShortcut,
      keyCodeToDisplay,
      autoOpen,
      initKeyboard,
      initURLWatcher
    };
  })();

  /* ==================== 跳过片头片尾模块 ==================== */

  const SkipModule = (() => {
    const KEYS = {
      intro: 'SKIP_INTRO_LENGTH',
      outro: 'SKIP_OUTRO_LENGTH'
    };

    let introLength = Storage.get(KEYS.intro, CONFIG.DEFAULT_INTRO);
    let outroLength = Storage.get(KEYS.outro, CONFIG.DEFAULT_OUTRO);
    let timer = 0;
    let hasListener = false;
    let enabled = Storage.get('SKIP_ENABLED', true);

    function getPlayer() {
      return (
        window.player ||
        document.querySelector('#bilibili-player video') ||
        document.querySelector('video')
      );
    }

    function getDuration() {
      const p = getPlayer();
      if (!p) return 0;
      return typeof p.getDuration === 'function' ? p.getDuration() : p.duration || 0;
    }

    function getCurrentTime() {
      const p = getPlayer();
      if (!p) return 0;
      return typeof p.getCurrentTime === 'function' ? p.getCurrentTime() : p.currentTime || 0;
    }

    function seekTo(seconds) {
      const p = getPlayer();
      if (!p) return;
      if (typeof p.seek === 'function') {
        p.seek(seconds);
      } else if ('currentTime' in p) {
        p.currentTime = seconds;
      }
    }

    function playNext() {
      const p = getPlayer();
      if (!p) return;
      if (typeof p.next === 'function') {
        p.next();
        return;
      }
      const duration = getDuration();
      if (duration > 0) {
        seekTo(duration);
      }
    }

    function addPlayerEvent(name, fn) {
      const p = getPlayer();
      if (p && typeof p.addEventListener === 'function') {
        p.addEventListener(name, fn);
      }
    }

    function handler() {
      const duration = getDuration();
      if (!duration || duration <= 0) return;

      const current = getCurrentTime();
      const endThreshold = Math.max(duration - outroLength, 0);

      if (introLength > 0 && current < introLength) {
        log('跳过', `跳过片头 -> ${introLength}s`);
        seekTo(introLength);
        return;
      }

      if (outroLength > 0 && current >= endThreshold) {
        log('跳过', '跳过片尾 -> 下一集');
        if (!hasListener) {
          hasListener = true;
          addPlayerEvent('video_media_loaded', startTimer);
        }
        playNext();
      }
    }

    function startTimer() {
      if (!enabled) return;
      if (timer) clearInterval(timer);
      timer = setInterval(handler, CONFIG.SKIP_CHECK_INTERVAL);
    }

    function isEnabled() {
      return enabled;
    }

    function setEnabled(val) {
      enabled = Boolean(val);
      Storage.set('SKIP_ENABLED', enabled);
      if (enabled) {
        startTimer();
        log('跳过', '功能已启用');
      } else {
        stopTimer();
        log('跳过', '功能已禁用');
      }
    }

    function toggleEnabled() {
      setEnabled(!enabled);
    }

    function stopTimer() {
      if (timer) {
        clearInterval(timer);
        timer = 0;
      }
    }


    function getIntroLength() {
      return introLength;
    }

    function getOutroLength() {
      return outroLength;
    }

    function setIntroLength(val) {
      introLength = Math.max(0, Math.floor(Number(val) || 0));
      Storage.set(KEYS.intro, introLength);
    }

    function setOutroLength(val) {
      outroLength = Math.max(0, Math.floor(Number(val) || 0));
      Storage.set(KEYS.outro, outroLength);
    }

    function applyChanges(newIntro, newOutro) {
      introLength = newIntro;
      outroLength = newOutro;
      Storage.set(KEYS.intro, introLength);
      Storage.set(KEYS.outro, outroLength);
      hasListener = false;
      startTimer();
      log('跳过', `已更新：片头 ${introLength}s，片尾 ${outroLength}s`);
    }

    function resetToDefaults() {
      applyChanges(CONFIG.DEFAULT_INTRO, CONFIG.DEFAULT_OUTRO);
    }

    return {
      getIntroLength,
      getOutroLength,
      setIntroLength,
      setOutroLength,
      applyChanges,
      resetToDefaults,
      startTimer,
      isEnabled,
      setEnabled,
      toggleEnabled
    };
  })();

  /* ==================== 统一配置面板 ==================== */

  function createSettingsUI() {
    // 创建样式
    const style = document.createElement('style');
    style.textContent = `
      #bili-enhanced-settings {
        position: fixed;
        top: 80px;
        right: 24px;
        z-index: 99999;
        font-family: 'Microsoft YaHei', 'PingFang SC', sans-serif;
      }

      #bili-enhanced-settings-btn {
        width: 42px;
        height: 42px;
        border-radius: 50%;
        border: none;
        background: linear-gradient(135deg, #00a1d6, #fb7299);
        color: #fff;
        font-size: 20px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 12px rgba(0,161,214,.45);
        transition: transform .2s, box-shadow .2s;
        margin-left: auto;
        position: relative;
        z-index: 1;
      }

      #bili-enhanced-settings-btn:hover {
        transform: scale(1.08);
        box-shadow: 0 4px 20px rgba(0,161,214,.6);
      }

      #bili-enhanced-settings-btn:active {
        transform: scale(.95);
      }

      #bili-enhanced-panel {
        display: none;
        position: absolute;
        top: 52px;
        right: 0;
        padding: 20px;
        border-radius: 14px;
        background: rgba(255,255,255,.92);
        color: #333;
        font-size: 13px;
        min-width: 280px;
        max-width: 320px;
        box-shadow: 0 8px 32px rgba(0,0,0,.15);
        border: 1px solid rgba(255,255,255,.5);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        z-index: 99999;
      }

      #bili-enhanced-panel.open {
        display: block;
      }

      #bili-enhanced-panel .header {
        font-size: 15px;
        font-weight: 600;
        color: #222;
        margin-bottom: 16px;
        display: flex;
        align-items: center;
        gap: 8px;
      }

      #bili-enhanced-panel .section {
        margin-bottom: 16px;
        padding-bottom: 12px;
        border-bottom: 1px solid rgba(0,0,0,.08);
      }

      #bili-enhanced-panel .section:last-child {
        border-bottom: none;
        margin-bottom: 0;
      }

      #bili-enhanced-panel .section-title {
        font-size: 13px;
        font-weight: 600;
        color: #444;
        margin-bottom: 10px;
      }

      #bili-enhanced-panel .row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 8px;
      }

      #bili-enhanced-panel .label {
        color: #666;
        font-size: 12px;
      }

      #bili-enhanced-panel .current-key {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 50px;
        height: 28px;
        padding: 0 10px;
        border-radius: 6px;
        background: linear-gradient(135deg, #00a1d6, #00b5e5);
        color: #fff;
        font-size: 14px;
        font-weight: 600;
        box-shadow: 0 2px 8px rgba(0,161,214,.3);
      }

      #bili-enhanced-panel .input-group {
        display: flex;
        align-items: center;
        gap: 6px;
      }

      #bili-enhanced-panel input[type="number"] {
        width: 80px;
        padding: 6px 8px;
        border: 1px solid #ddd;
        border-radius: 6px;
        font-size: 12px;
        text-align: center;
      }

      #bili-enhanced-panel input[type="number"]:focus {
        border-color: #00a1d6;
        outline: none;
      }

      #bili-enhanced-panel .suffix {
        font-size: 11px;
        color: #888;
      }

      #bili-enhanced-panel .btn {
        display: inline-block;
        padding: 8px 16px;
        border: none;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: transform .15s, box-shadow .15s;
      }

      #bili-enhanced-panel .btn:active {
        transform: translateY(0);
      }

      #bili-enhanced-panel .btn-primary {
        background: linear-gradient(135deg, #00a1d6, #00b5e5);
        color: #fff;
        box-shadow: 0 2px 8px rgba(0,161,214,.3);
      }

      #bili-enhanced-panel .btn-primary:hover {
        transform: translateY(-1px);
        box-shadow: 0 4px 16px rgba(0,161,214,.4);
      }

      #bili-enhanced-panel .btn-secondary {
        background: #f5f5f5;
        color: #666;
        border: 1px solid #ddd;
      }

      #bili-enhanced-panel .btn-secondary:hover {
        background: #eee;
      }

      #bili-enhanced-panel .btn-enabled {
        background: linear-gradient(135deg, #00a1d6, #00b5e5);
        color: #fff;
      }

      #bili-enhanced-panel .btn-disabled {
        background: #f5f5f5;
        color: #999;
        border: 1px solid #ddd;
      }

      #bili-enhanced-panel .btn-recording {
        background: linear-gradient(135deg, #f25d8e, #ff7eb3);
        color: #fff;
        animation: recordPulse 1s infinite;
      }

      @keyframes recordPulse {
        50% { opacity: .78; }
      }

      #bili-enhanced-panel .btn-group {
        display: flex;
        gap: 8px;
        margin-top: 8px;
      }

      #bili-enhanced-panel .status-msg {
        margin-top: 10px;
        padding: 8px 10px;
        border-radius: 6px;
        font-size: 11px;
        line-height: 1.4;
        text-align: center;
        display: none;
      }

      #bili-enhanced-panel .status-msg.show {
        display: block;
      }

      #bili-enhanced-panel .status-msg.success {
        background: rgba(0,200,83,.1);
        color: #2e7d32;
      }

      #bili-enhanced-panel .status-msg.recording {
        background: rgba(242,93,142,.1);
        color: #c62828;
      }

      #bili-enhanced-panel .hint {
        color: #999;
        font-size: 10px;
        margin-top: 8px;
        text-align: center;
      }

      #bili-enhanced-panel .hint strong {
        color: #666;
      }
    `;
    document.head.appendChild(style);

    // 创建HTML结构
    const container = document.createElement('div');
    container.id = 'bili-enhanced-settings';

    const initialKey = SubtitleModule.keyCodeToDisplay(SubtitleModule.getShortcut());

    container.innerHTML = `
      <div id="bili-enhanced-panel">
        <div class="header">
          <span>⚡</span>
          <span>B站增强设置</span>
        </div>

        <!-- 字幕设置区 -->
        <div class="section">
          <div class="section-title">📺 字幕设置</div>
          <div class="row">
            <span class="label">快捷键</span>
            <span class="current-key" id="bili-enhanced-display-key">${initialKey}</span>
          </div>
          <button class="btn btn-primary" id="bili-enhanced-record-btn" style="width:100%;margin-top:6px;">更改快捷键</button>
        </div>

        <!-- 跳过设置区 -->
        <div class="section">
          <div class="section-title">⏩ 跳过片头片尾</div>
          <div class="row">
            <span class="label">功能状态</span>
            <button class="btn" id="bili-enhanced-skip-toggle-btn" style="min-width:80px;">
              ${SkipModule.isEnabled() ? '✅ 已启用' : '❌ 已禁用'}
            </button>
          </div>
          <div class="row">
            <span class="label">片头时长</span>
            <div class="input-group">
              <input type="number" id="bili-enhanced-intro" min="0" step="1" value="${SkipModule.getIntroLength()}">
              <span class="suffix">秒</span>
            </div>
          </div>
          <div class="row">
            <span class="label">片尾时长</span>
            <div class="input-group">
              <input type="number" id="bili-enhanced-outro" min="0" step="1" value="${SkipModule.getOutroLength()}">
              <span class="suffix">秒</span>
            </div>
          </div>
          <div class="btn-group">
            <button class="btn btn-secondary" id="bili-enhanced-reset-btn">重置</button>
            <button class="btn btn-primary" id="bili-enhanced-skip-save-btn">保存并生效</button>
          </div>
        </div>

        <div class="status-msg" id="bili-enhanced-status-msg"></div>
        <div class="hint">按 <strong>Esc</strong> 可取消录制 · 设置自动保存</div>
      </div>
      <button id="bili-enhanced-settings-btn" title="B站增强设置">⚙</button>
    `;

    document.body.appendChild(container);

    // 获取元素引用
    const panel = container.querySelector('#bili-enhanced-panel');
    const gearBtn = container.querySelector('#bili-enhanced-settings-btn');
    const displayKey = container.querySelector('#bili-enhanced-display-key');
    const recordBtn = container.querySelector('#bili-enhanced-record-btn');
    const statusMsg = container.querySelector('#bili-enhanced-status-msg');
    const introInput = container.querySelector('#bili-enhanced-intro');
    const outroInput = container.querySelector('#bili-enhanced-outro');
    const resetBtn = container.querySelector('#bili-enhanced-reset-btn');
    const skipSaveBtn = container.querySelector('#bili-enhanced-skip-save-btn');
    const skipToggleBtn = container.querySelector('#bili-enhanced-skip-toggle-btn');

    function updateSkipToggleBtn() {
      if (SkipModule.isEnabled()) {
        skipToggleBtn.textContent = '✅ 已启用';
        skipToggleBtn.className = 'btn btn-enabled';
      } else {
        skipToggleBtn.textContent = '❌ 已禁用';
        skipToggleBtn.className = 'btn btn-disabled';
      }
    }

    skipToggleBtn.addEventListener('click', () => {
      SkipModule.toggleEnabled();
      updateSkipToggleBtn();
    });

    let recording = false;
    let statusTimer = null;

    /* ---- 显示/隐藏 ---- */

    function openPanel() {
      panel.classList.add('open');
      // 同步输入框值
      introInput.value = SkipModule.getIntroLength();
      outroInput.value = SkipModule.getOutroLength();
      updateSkipToggleBtn();
    }

    function closePanel() {
      panel.classList.remove('open');
      if (recording) {
        recording = false;
        updateRecordBtnState();
      }
      clearStatus();
    }

    /* ---- 状态消息 ---- */

    function showStatus(text, type) {
      clearStatus();
      statusMsg.textContent = text;
      statusMsg.className = 'status-msg show ' + (type || '');
      statusTimer = setTimeout(clearStatus, 3000);
    }

    function clearStatus() {
      statusMsg.textContent = '';
      statusMsg.className = 'status-msg';
      if (statusTimer) {
        clearTimeout(statusTimer);
        statusTimer = null;
      }
    }

    /* ---- UI更新 ---- */

    function updateDisplay() {
      displayKey.textContent = SubtitleModule.keyCodeToDisplay(SubtitleModule.getShortcut());
    }

    function updateRecordBtnState() {
      recordBtn.textContent = recording ? '录制中… 请按下新按键' : '更改快捷键';
      recordBtn.className = recording ? 'btn btn-recording' : 'btn btn-primary';
      if (recording) {
        showStatus('已进入录制模式，请按下你想要设置的新按键...\n按 Esc 可取消', 'recording');
      } else {
        clearStatus();
      }
    }

    /* ---- 事件绑定 ---- */

    // 齿轮按钮
    gearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (panel.classList.contains('open')) {
        closePanel();
      } else {
        openPanel();
      }
    });

    // 点击外部关闭
    document.addEventListener('click', (e) => {
      if (!panel.classList.contains('open')) return;
      if (container.contains(e.target)) return;
      closePanel();
    });

    // 录制按钮
    recordBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (recording) {
        recording = false;
        updateRecordBtnState();
        return;
      }
      recording = true;
      updateRecordBtnState();
    });

    // 保存跳过设置
    skipSaveBtn.addEventListener('click', () => {
      const newIntro = Math.max(0, Math.floor(Number(introInput.value) || 0));
      const newOutro = Math.max(0, Math.floor(Number(outroInput.value) || 0));
      SkipModule.applyChanges(newIntro, newOutro);
      introInput.value = newIntro;
      outroInput.value = newOutro;
      showStatus(`✅ 已保存：片头 ${newIntro}s，片尾 ${newOutro}s`, 'success');
    });

    // 重置跳过设置
    resetBtn.addEventListener('click', () => {
      SkipModule.resetToDefaults();
      introInput.value = SkipModule.getIntroLength();
      outroInput.value = SkipModule.getOutroLength();
      showStatus('已重置为默认值', 'success');
    });

    // 键盘事件
    document.addEventListener('keydown', (e) => {
      // Esc 关闭面板
      if (e.code === 'Escape' && panel.classList.contains('open') && !recording) {
        closePanel();
        return;
      }

      if (!recording) return;

      // 录制中按 Esc 取消
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        recording = false;
        updateRecordBtnState();
        showStatus('已取消设置', '');
        return;
      }

      // 录制新按键
      e.preventDefault();
      e.stopPropagation();

      const newCode = e.code;
      SubtitleModule.setShortcut(newCode);
      recording = false;
      updateDisplay();
      updateRecordBtnState();
      showStatus(`✅ 快捷键已设置为 ${SubtitleModule.keyCodeToDisplay(newCode)}（${newCode}）`, 'success');
      log('字幕', '快捷键已设置为', newCode, `(${SubtitleModule.keyCodeToDisplay(newCode)})`);
    }, true);

    updateDisplay();
    log('UI', '配置面板已创建');
  }

  /* ==================== 初始化 ==================== */

  function init() {
    log('主', '脚本加载');

    // 初始化字幕模块
    SubtitleModule.autoOpen();
    SubtitleModule.initKeyboard();
    SubtitleModule.initURLWatcher();

    // 初始化跳过模块（只有启用时才启动定时器）
    if (SkipModule.isEnabled()) {
      SkipModule.startTimer();
    }

    // 创建配置面板
    createSettingsUI();
  }

  // 延迟初始化
  setTimeout(init, 2000);

})();


