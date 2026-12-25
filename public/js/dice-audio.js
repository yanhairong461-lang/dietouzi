(function () {
  /**
   * 继承并升级【大话骰（来一局）】PorcelainAudio 合成音效引擎
   * 1. 修复 Web Audio API 首次手势解锁与挂起恢复问题（每次手势及发声前均检测 resume）。
   * 2. 支持 normal（骨瓷）、ice（冰晶）、heavy_iron（重铁）、jelly（果冻）、glue（胶水）
   *    四种特殊材质的专属碰撞、落地、倒塌以及短暂侧风音效。
   */
  class PorcelainAudio {
    constructor() {
      this.ctx = null;
      this.unlocked = false;
      this.muted = localStorage.getItem('tth_muted') === '1';
      this.lastClinkAt = 0;
      this.pairCooldowns = new Map();
      this.voiceDuck = 1.0;
      this.voiceFiles = {
        start: 'audio/voice/start.mp3?v=5',
        nice: 'audio/voice/nice.mp3?v=5',
        great: 'audio/voice/great.mp3?v=5',
        smooth: 'audio/voice/smooth.mp3?v=5',
        awesome: 'audio/voice/awesome.mp3?v=5',
        amazing: 'audio/voice/amazing.mp3?v=5',
        legend: 'audio/voice/legend.mp3?v=5',
        so_close: 'audio/voice/so_close.mp3?v=5',
        new_record: 'audio/voice/new_record.mp3?v=5',
        game_over: 'audio/voice/game_over.mp3?v=5'
      };
      this.voiceRawBuffers = new Map();
      this.voiceDecoded = new Map();
      this._sharedVoiceAudio = null;
      this.voicePreloadStarted = false;
      this.voiceElementsUnlocked = false;
      this._currentVoiceSource = null;
      this._currentVoiceGain = null;
      this._bgmAudio = null;
      this._bgmShouldPlay = false;
      this.isBackgrounded = false;
      this.resumeSilenceUntil = 0;
      this.lastGlobalImpactAt = 0;
      this.activeSfxCount = 0;
      this.maxConcurrentSfx = 4;
      this._resumeFailCount = 0;

      const onGesture = () => this.wakeFromUserGesture();
      ['pointerdown', 'touchstart', 'mousedown', 'click', 'keydown'].forEach((ev) => {
        window.addEventListener(ev, onGesture, { passive: true, capture: true });
      });
      document.addEventListener('WeixinJSBridgeReady', () => {
        this.wakeFromUserGesture();
        this.preloadVoices();
      }, false);

      // 前后台生命周期监听：切后台立刻暂停，回前台复位标志位并尝试唤醒
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) this.enterBackground();
        else this.enterForeground();
      });
      window.addEventListener('pagehide', () => this.enterBackground());
      window.addEventListener('blur', () => {
        if (document.hidden) this.enterBackground();
        else this.stopCurrentVoice();
      });
      window.addEventListener('pageshow', () => {
        if (!document.hidden) this.enterForeground();
      });
      window.addEventListener('focus', () => {
        if (!document.hidden) this.enterForeground();
      });

      // 提前静默拉取 MP3 字节流（不触发自动播放限制，解锁后秒播）
      if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
        this.preloadVoices();
      }
    }

    // iOS 微信核心兜底：任意点击/触摸屏幕时强制唤醒 AudioContext 与单例 BGM
    wakeFromUserGesture() {
      if (typeof document !== 'undefined' && !document.hidden) {
        this.isBackgrounded = false;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (this.ctx && (this.ctx.state === 'closed' || (this.ctx.state !== 'running' && this._resumeFailCount >= 2))) {
        try { this.ctx.close(); } catch (_) {}
        this.ctx = null;
        this.unlocked = false;
        this._resumeFailCount = 0;
        this.voiceDecoded.clear();
      }
      const ctx = this.ensureCtx();
      if (ctx && ctx.state !== 'running') {
        try {
          const p = ctx.resume();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (ctx.state === 'running') {
                this.unlocked = true;
                this._resumeFailCount = 0;
              } else {
                this._resumeFailCount++;
              }
            }).catch(() => {
              this._resumeFailCount++;
            });
          }
        } catch (_) {
          this._resumeFailCount++;
        }
        try {
          const buf = ctx.createBuffer(1, 1, 22050);
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          src.start(0);
        } catch (_) {}
      } else if (ctx && ctx.state === 'running') {
        this.unlocked = true;
        this._resumeFailCount = 0;
      }
      if (this._bgmAudio && this._bgmShouldPlay && !this.muted && !this.isBackgrounded && this._bgmAudio.paused) {
        try {
          const bp = this._bgmAudio.play();
          if (bp && typeof bp.catch === 'function') bp.catch(() => {});
        } catch (_) {}
      }
      this.preloadVoices();
      this._decodePendingVoices();
      this._unlockHtmlVoiceElements();
      if (!AudioCtx) return;
    }

    isAudioBlocked() {
      if (this.muted) return true;
      if (typeof document !== 'undefined' && document.hidden) return true;
      if (this.isBackgrounded) return true;
      if (performance.now() < this.resumeSilenceUntil) return true;
      return false;
    }

    enterBackground() {
      if (this.isBackgrounded) return;
      this.isBackgrounded = true;
      this.stopCurrentVoice();
      if (this._bgmAudio && !this._bgmAudio.paused) {
        try { this._bgmAudio.pause(); } catch (_) {}
      }
      if (this.ctx && this.ctx.state === 'running') {
        try { this.ctx.suspend(); } catch (_) {}
      }
      this.pairCooldowns.clear();
      this.activeSfxCount = 0;
    }

    enterForeground() {
      const wasBg = this.isBackgrounded;
      this.isBackgrounded = false;
      // 切回前台后开启 300ms 静默保护期，直接丢弃后台期间积压的任何音频/杂音
      if (wasBg) {
        this.resumeSilenceUntil = performance.now() + 300;
      }
      this.stopCurrentVoice();
      this.pairCooldowns.clear();
      this.activeSfxCount = 0;
      if (this.ctx && (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted')) {
        try {
          const p = this.ctx.resume();
          if (p && typeof p.then === 'function') p.catch(() => {});
        } catch (_) {}
      }
      if (this._bgmAudio && this._bgmShouldPlay && !this.muted && this._bgmAudio.paused) {
        try {
          const bp = this._bgmAudio.play();
          if (bp && typeof bp.catch === 'function') bp.catch(() => {});
        } catch (_) {}
      }
    }

    // 严格单例背景音乐管理（若启用 BGM 绝不重复 new Audio 或叠轨）
    startBgm(url, volume = 0.28) {
      if (!url || typeof window === 'undefined' || typeof window.Audio !== 'function') return;
      this._bgmShouldPlay = true;
      if (!this._bgmAudio) {
        this._bgmAudio = new window.Audio(url);
        this._bgmAudio.loop = true;
        this._bgmAudio.preload = 'auto';
      } else if (this._bgmAudio.src && !this._bgmAudio.src.endsWith(url)) {
        try { this._bgmAudio.pause(); } catch (_) {}
        this._bgmAudio.src = url;
        this._bgmAudio.currentTime = 0;
      }
      this._bgmAudio.volume = Math.max(0, Math.min(1, volume));
      if (!this.muted && !this.isBackgrounded && this._bgmAudio.paused) {
        try {
          const p = this._bgmAudio.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
    }

    stopBgm() {
      this._bgmShouldPlay = false;
      if (this._bgmAudio) {
        try {
          this._bgmAudio.pause();
          this._bgmAudio.currentTime = 0;
        } catch (_) {}
      }
    }

    ensureCtx() {
      if (this.ctx) return this.ctx;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch (_) {
        return null;
      }
      return this.ctx;
    }

    ensureReadyCtx() {
      if (this.isAudioBlocked()) return null;
      const ctx = this.ensureCtx();
      if (!ctx) return null;
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        try {
          const p = ctx.resume();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (ctx.state === 'running') this.unlocked = true;
            }).catch(() => {});
          }
        } catch (_) {}
        return null;
      } else if (ctx.state === 'running') {
        this.unlocked = true;
      }
      return ctx;
    }

    unlock() {
      this.wakeFromUserGesture();
    }

    // 使用全局复用的单个 <audio> 实例并在首次触摸时完成静音 play->pause 解锁（100% 适配 iOS 微信）
    _unlockHtmlVoiceElements() {
      if (this.voiceElementsUnlocked || typeof window === 'undefined' || typeof window.Audio !== 'function') return;
      try {
        if (!this._sharedVoiceAudio) {
          this._sharedVoiceAudio = new window.Audio(this.voiceFiles.nice);
          this._sharedVoiceAudio.preload = 'auto';
          this._sharedVoiceAudio.setAttribute('playsinline', '');
          this._sharedVoiceAudio.setAttribute('webkit-playsinline', '');
        }
        const el = this._sharedVoiceAudio;
        el.muted = true;
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            try {
              el.pause();
              el.currentTime = 0;
              el.muted = false;
              this.voiceElementsUnlocked = true;
            } catch (_) {}
          }).catch(() => {
            el.muted = false;
          });
        } else {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
          this.voiceElementsUnlocked = true;
        }
      } catch (_) {}
    }

    preloadVoices() {
      if (this.voicePreloadStarted || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
      this.voicePreloadStarted = true;
      // 优先预加载首句高频赞美（nice / great / smooth / start），确保首次落骰前已就绪
      const priority = ['nice', 'great', 'smooth', 'start'];
      const keys = [...priority, ...Object.keys(this.voiceFiles).filter((k) => !priority.includes(k))];
      keys.forEach((key) => {
        const url = this.voiceFiles[key];
        if (!url) return;
        window.fetch(url)
          .then((res) => (res.ok ? res.arrayBuffer() : null))
          .then((ab) => {
            if (!ab) return;
            this.voiceRawBuffers.set(key, ab);
            if (this.ctx) this._decodeOneVoice(key, ab);
          })
          .catch(() => {});
      });
    }

    _decodePendingVoices() {
      if (!this.ctx) return;
      this.voiceRawBuffers.forEach((ab, key) => {
        if (!this.voiceDecoded.has(key)) {
          this._decodeOneVoice(key, ab);
        }
      });
    }

    _decodeOneVoice(key, ab) {
      if (!this.ctx || !ab || this.voiceDecoded.has(key)) return;
      try {
        const copy = ab.slice(0);
        const onOk = (audioBuf) => {
          if (audioBuf) this.voiceDecoded.set(key, audioBuf);
        };
        const p = this.ctx.decodeAudioData(copy, onOk, () => {});
        if (p && typeof p.then === 'function') {
          p.then(onOk).catch(() => {});
        }
      } catch (_) {}
    }

    _resolveVoiceKey(text) {
      const s = String(text || '').toLowerCase();
      if (this.voiceFiles[s]) return s;
      if (s.includes('ready') || s.includes('start') || s.includes('stack') || s.includes('开始')) return 'start';
      if (s.includes('game over') || s.includes('good try') || s.includes('再来')) return 'game_over';
      if (s.includes('record') || s.includes('fantastic') || s.includes('破纪录')) return 'new_record';
      if (s.includes('close') || s.includes('还好') || s.includes('吓死')) return 'so_close';
      if (s.includes('legend') || s.includes('大神')) return 'legend';
      if (s.includes('amazing') || s.includes('unbelievable') || s.includes('越来越高')) return 'amazing';
      if (s.includes('awesome') || s.includes('defused') || s.includes('double') || s.includes('超棒')) return 'awesome';
      if (s.includes('smooth') || s.includes('stable') || s.includes('太稳')) return 'smooth';
      if (s.includes('great') || s.includes('厉害')) return 'great';
      return 'nice';
    }

    stopCurrentVoice() {
      if (this._currentVoiceSource) {
        const oldSrc = this._currentVoiceSource;
        const oldGain = this._currentVoiceGain;
        this._currentVoiceSource = null;
        this._currentVoiceGain = null;
        try {
          if (oldGain && this.ctx) {
            const now = this.ctx.currentTime;
            oldGain.gain.cancelScheduledValues(now);
            oldGain.gain.setValueAtTime(Math.max(0.0001, oldGain.gain.value), now);
            oldGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
            oldSrc.stop(now + 0.05);
          } else {
            oldSrc.stop();
          }
        } catch (_) {}
      }
      if (this._sharedVoiceAudio) {
        try {
          if (!this._sharedVoiceAudio.paused) this._sharedVoiceAudio.pause();
          this._sharedVoiceAudio.currentTime = 0;
        } catch (_) {}
      }
    }

    // 清脆 Web Audio 提示音（与本地英语语音搭配或作兜底）
    praiseChime(tier = 'normal') {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const seq = tier === 'milestone'
        ? [{ f: 587.33, d: 0.14, t: 0, g: 0.05 }, { f: 880, d: 0.16, t: 0.06, g: 0.05 }, { f: 1174.66, d: 0.24, t: 0.12, g: 0.045 }]
        : tier === 'close'
          ? [{ f: 440, d: 0.12, t: 0, g: 0.045 }, { f: 659.25, d: 0.2, t: 0.07, g: 0.045 }]
          : [{ f: 659.25, d: 0.11, t: 0, g: 0.04 }, { f: 987.77, d: 0.17, t: 0.055, g: 0.036 }];
      seq.forEach((n) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.f, now + n.t);
        g.gain.setValueAtTime(0.0001, now + n.t);
        g.gain.linearRampToValueAtTime(n.g * this.voiceDuck, now + n.t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + n.t);
        osc.stop(now + n.t + n.d + 0.02);
      });
    }

    // 直接按 key 播放女声（严格单通道：播新前必停旧；后台/静默保护期直接丢弃不补播）
    playVoice(key) {
      if (this.isAudioBlocked() || !key) return;
      const resolved = this._resolveVoiceKey(key);
      const url = this.voiceFiles[resolved];
      if (!url) return;

      this.stopCurrentVoice();
      const ctx = this.ensureReadyCtx();
      if (ctx) {
        this._decodePendingVoices();
        const decoded = this.voiceDecoded.get(resolved);
        if (decoded) {
          try {
            const src = ctx.createBufferSource();
            src.buffer = decoded;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.96 * this.voiceDuck, ctx.currentTime);
            src.connect(g);
            g.connect(ctx.destination);
            src.onended = () => {
              if (this._currentVoiceSource === src) {
                this._currentVoiceSource = null;
                this._currentVoiceGain = null;
              }
            };
            this._currentVoiceSource = src;
            this._currentVoiceGain = g;
            src.start(0);
            return;
          } catch (_) {}
        }
      }

      if (typeof window !== 'undefined' && typeof window.Audio === 'function') {
        try {
          if (!this._sharedVoiceAudio) {
            this._sharedVoiceAudio = new window.Audio();
            this._sharedVoiceAudio.preload = 'auto';
          }
          const audio = this._sharedVoiceAudio;
          audio.pause();
          if (!audio.src || !audio.src.endsWith(url)) {
            audio.src = url;
          }
          audio.muted = false;
          audio.volume = Math.min(1, 0.96 * this.voiceDuck);
          audio.currentTime = 0;
          const p = audio.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
    }

    // 播放本地英语语音 MP3（优先 Web Audio BufferSource 绕过微信/iOS 限制，平滑防重叠）
    speakPraise(text, opts = {}) {
      if (this.muted || !text) return;
      const tier = opts.tier || 'normal';
      if (tier === 'record') {
        this.victoryChord();
      } else {
        this.praiseChime(tier);
      }
      this.playVoice(text);
    }

    toggleMute() {
      this.muted = !this.muted;
      localStorage.setItem('tth_muted', this.muted ? '1' : '0');
      if (this.muted) {
        this.stopCurrentVoice();
      } else {
        this.unlock();
        this.revealChime();
      }
      return this.muted;
    }

    // 工具：短促噪声爆发
    _noiseBurst(ctx, now, dur, filterType, freq, Q, peakGain) {
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
      }
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = buf;
      const flt = ctx.createBiquadFilter();
      flt.type = filterType;
      flt.frequency.setValueAtTime(Math.min(14000, Math.max(80, freq)), now);
      if (Q) flt.Q.setValueAtTime(Q, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peakGain, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      nSrc.connect(flt);
      flt.connect(g);
      g.connect(ctx.destination);
      nSrc.start(now);
      nSrc.stop(now + dur + 0.015);
    }

    // 1) 普通骨瓷碰撞
    ceramicClink(intensity = 1, delay = 0, pitchMul = 1.0) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const vol = Math.min(1.4, Math.max(0.08, intensity)) * this.voiceDuck;
      const jitter = (0.91 + Math.random() * 0.18) * pitchMul;

      this._noiseBurst(ctx, now, 0.024 + Math.random() * 0.012, 'bandpass', (1850 + Math.random() * 1100) * jitter, 2.4, 0.08 * vol);

      const partials = [
        { f: 1680 * jitter, g: 0.056 * vol, d: 0.056 },
        { f: 2780 * jitter, g: 0.032 * vol, d: 0.040 },
        { f: 3920 * (0.94 + Math.random() * 0.12) * pitchMul, g: 0.015 * vol, d: 0.030 }
      ];
      partials.forEach((p) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(Math.min(12000, Math.max(180, p.f)), now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(p.g, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, now + p.d);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + p.d + 0.012);
      });
    }

    // 2) 冰块骰碰撞：高频清脆冰晶泛音
    iceClink(intensity = 1, delay = 0, pitchMul = 1.0) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const vol = Math.min(1.4, Math.max(0.08, intensity)) * this.voiceDuck;
      const jitter = (0.94 + Math.random() * 0.16) * pitchMul;

      this._noiseBurst(ctx, now, 0.028, 'highpass', 3600 * jitter, 1.5, 0.075 * vol);

      const partials = [
        { f: 3200 * jitter, g: 0.055 * vol, d: 0.095 },
        { f: 5150 * jitter, g: 0.036 * vol, d: 0.072 },
        { f: 7400 * jitter, g: 0.020 * vol, d: 0.055 }
      ];
      partials.forEach((p) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(Math.min(14000, p.f), now);
        osc.frequency.exponentialRampToValueAtTime(Math.min(14000, p.f * 1.03), now + p.d);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(p.g, now + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, now + p.d);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + p.d + 0.015);
      });
    }

    // 3) 重铁骰碰撞：厚重暗沉金属铿锵声
    ironClang(intensity = 1, delay = 0, pitchMul = 1.0) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const vol = Math.min(1.4, Math.max(0.1, intensity)) * this.voiceDuck;
      const jitter = (0.94 + Math.random() * 0.12) * pitchMul;

      this._noiseBurst(ctx, now, 0.045, 'bandpass', 620 * jitter, 1.8, 0.12 * vol);

      // 金属非谐振泛音
      const partials = [
        { type: 'triangle', f: 190 * jitter, g: 0.13 * vol, d: 0.18 },
        { type: 'triangle', f: 445 * jitter, g: 0.08 * vol, d: 0.15 },
        { type: 'sawtooth', f: 930 * jitter, g: 0.028 * vol, d: 0.11 },
        { type: 'sine', f: 1580 * jitter, g: 0.026 * vol, d: 0.09 }
      ];
      partials.forEach((p) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = p.type;
        osc.frequency.setValueAtTime(Math.max(60, p.f), now);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(p.g, now + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, now + p.d);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + p.d + 0.02);
      });
    }

    // 4) 果冻骰碰撞：Q 弹弯音 "Duang"
    jellyBoing(intensity = 1, delay = 0, pitchMul = 1.0) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const vol = Math.min(1.35, Math.max(0.1, intensity)) * this.voiceDuck;
      const p = Math.max(0.7, pitchMul);

      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220 * p, now);
      osc.frequency.exponentialRampToValueAtTime(490 * p, now + 0.045);
      osc.frequency.exponentialRampToValueAtTime(290 * p, now + 0.11);
      osc.frequency.exponentialRampToValueAtTime(370 * p, now + 0.17);
      osc.frequency.exponentialRampToValueAtTime(310 * p, now + 0.24);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.16 * vol, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.28);
    }

    // 5) 胶水骰碰撞：柔和粘滞闷响
    glueStick(intensity = 1, delay = 0, pitchMul = 1.0) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const vol = Math.min(1.2, Math.max(0.1, intensity)) * this.voiceDuck;

      this._noiseBurst(ctx, now, 0.042, 'lowpass', 420 * pitchMul, 1.0, 0.12 * vol);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(360 * pitchMul, now);
      osc.frequency.exponentialRampToValueAtTime(160 * pitchMul, now + 0.075);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.09 * vol, now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.095);
    }

    _playTimbreImpact(timbre, intensity, delay, pitchMul) {
      if (timbre === 'ice') this.iceClink(intensity, delay, pitchMul);
      else if (timbre === 'heavy_iron') this.ironClang(intensity, delay, pitchMul);
      else if (timbre === 'jelly') this.jellyBoing(intensity, delay, pitchMul);
      else if (timbre === 'glue') this.glueStick(intensity, delay, pitchMul);
      else this.ceramicClink(intensity, delay, pitchMul);
    }

    // 根据碰撞瞬间相对速度与材质音色动态合成碰撞声（90ms 节流 + 最大并发限制，杜绝鬼畜叠音）
    diceImpact(relSpeed = 1.0, options = {}) {
      if (this.isAudioBlocked() || relSpeed < 0.08) return;
      const nowMs = performance.now();
      if (nowMs - this.lastGlobalImpactAt < 88) return;
      if (this.activeSfxCount >= this.maxConcurrentSfx) return;

      const pairKey = options.pairKey || 'default';
      const last = this.pairCooldowns.get(pairKey) || 0;
      if (nowMs - last < 95) return;
      this.pairCooldowns.set(pairKey, nowMs);
      this.lastGlobalImpactAt = nowMs;
      if (this.pairCooldowns.size > 128) this.pairCooldowns.clear();

      this.activeSfxCount++;
      setTimeout(() => { this.activeSfxCount = Math.max(0, this.activeSfxCount - 1); }, 170);

      const norm = Math.max(0, Math.min(1, (relSpeed - 0.08) / 4.2));
      const curved = Math.pow(norm, 0.72);
      const gainMul = options.gainMul || 1.0;
      const timbre = options.timbre || 'normal';
      const intensity = (0.14 + curved * 1.2) * gainMul;
      const pitch = (options.pitchMul || 1.0) * (0.88 + curved * 0.36);

      this._playTimbreImpact(timbre, intensity, 0, pitch);
      if (relSpeed > 1.45 && timbre !== 'jelly') {
        this._playTimbreImpact(timbre, intensity * 0.34, 0.025 + Math.random() * 0.014, pitch * 1.04);
      }
    }

    // 深蓝天鹅绒桌面着陆低频（支持分材质尾音）
    feltThud(intensity = 1, pitchMul = 1.0, timbre = 'normal') {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const vol = Math.min(1.3, Math.max(0.14, intensity)) * this.voiceDuck;

      if (timbre === 'jelly') {
        this.jellyBoing(vol * 1.05, 0, pitchMul * 0.92);
        return;
      }

      const fStart = timbre === 'heavy_iron' ? 84 : (timbre === 'ice' ? 145 : 110);
      const fEnd = timbre === 'heavy_iron' ? 30 : (timbre === 'ice' ? 68 : 48);
      const thudDur = timbre === 'heavy_iron' ? 0.24 : 0.16;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fStart * pitchMul, now);
      osc.frequency.exponentialRampToValueAtTime(fEnd * pitchMul, now + thudDur);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime((timbre === 'heavy_iron' ? 0.32 : 0.24) * vol, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + thudDur + 0.03);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + thudDur + 0.05);

      this._noiseBurst(ctx, now, 0.095, 'lowpass', timbre === 'heavy_iron' ? 160 : 220, 0.8, 0.15 * vol);
      this._playTimbreImpact(timbre, (timbre === 'heavy_iron' ? 0.55 : 0.32) * vol, 0.022, pitchMul);
    }

    tableImpact(relSpeed = 1.0, options = {}) {
      if (this.isAudioBlocked() || relSpeed < 0.08) return;
      const nowMs = performance.now();
      if (nowMs - this.lastGlobalImpactAt < 88) return;
      if (this.activeSfxCount >= this.maxConcurrentSfx) return;

      const pairKey = options.pairKey || 'table';
      const last = this.pairCooldowns.get(pairKey) || 0;
      if (nowMs - last < 95) return;
      this.pairCooldowns.set(pairKey, nowMs);
      this.lastGlobalImpactAt = nowMs;

      this.activeSfxCount++;
      setTimeout(() => { this.activeSfxCount = Math.max(0, this.activeSfxCount - 1); }, 170);

      const norm = Math.max(0, Math.min(1, (relSpeed - 0.08) / 4.4));
      const curved = Math.pow(norm, 0.75);
      const intensity = (0.2 + curved * 1.05) * (options.gainMul || 1.0);
      const pitch = (options.pitchMul || 1.0) * (0.9 + curved * 0.24);
      this.feltThud(intensity, pitch, options.timbre || 'normal');
    }

    // 屏息稳定期的轻微凝神脉冲
    breathTick(progress = 0) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const f = 520 + Math.min(1, Math.max(0, progress)) * 340;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.032 * this.voiceDuck, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.095);
    }

    // 危楼预警：轻微木质受力「咯吱」声（intensity 0~1）
    creak(intensity = 0.5) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const k = Math.max(0.2, Math.min(1, intensity));
      const dur = 0.2 + 0.1 * k;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const f0 = 150 + Math.random() * 60;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.linearRampToValueAtTime(f0 * 0.74, now + dur * 0.5);
      osc.frequency.linearRampToValueAtTime(f0 * 0.9, now + dur);
      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.Q.value = 5;
      lp.frequency.setValueAtTime(520, now);
      lp.frequency.linearRampToValueAtTime(300, now + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.045 * k * this.voiceDuck, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(lp);
      lp.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    // 侧风彩蛋音效：明显的呼啸风声（双层扫频 + 啸叫共振，持续约 1.5s）
    windSound(durationMs = 1500) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const dur = Math.max(0.9, Math.min(2.4, (durationMs || 1500) / 1000));
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      // 层1：主呼啸气流（宽带扫频）
      const src1 = ctx.createBufferSource();
      src1.buffer = buf;
      const bp1 = ctx.createBiquadFilter();
      bp1.type = 'bandpass';
      bp1.Q.setValueAtTime(1.6, now);
      bp1.frequency.setValueAtTime(240, now);
      bp1.frequency.exponentialRampToValueAtTime(860, now + dur * 0.35);
      bp1.frequency.exponentialRampToValueAtTime(520, now + dur * 0.68);
      bp1.frequency.exponentialRampToValueAtTime(220, now + dur);

      const g1 = ctx.createGain();
      g1.gain.setValueAtTime(0.0001, now);
      g1.gain.linearRampToValueAtTime(0.22 * this.voiceDuck, now + dur * 0.24);
      g1.gain.linearRampToValueAtTime(0.16 * this.voiceDuck, now + dur * 0.65);
      g1.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src1.connect(bp1);
      bp1.connect(g1);
      g1.connect(ctx.destination);
      src1.start(now);
      src1.stop(now + dur + 0.05);

      // 层2：高Q风哨呼啸（营造“阵风掠过”的紧张听感）
      const src2 = ctx.createBufferSource();
      src2.buffer = buf;
      const bp2 = ctx.createBiquadFilter();
      bp2.type = 'bandpass';
      bp2.Q.setValueAtTime(7.5, now);
      bp2.frequency.setValueAtTime(620, now);
      bp2.frequency.exponentialRampToValueAtTime(1480, now + dur * 0.38);
      bp2.frequency.exponentialRampToValueAtTime(680, now + dur);

      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, now);
      g2.gain.linearRampToValueAtTime(0.085 * this.voiceDuck, now + dur * 0.3);
      g2.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src2.connect(bp2);
      bp2.connect(g2);
      g2.connect(ctx.destination);
      src2.start(now);
      src2.stop(now + dur + 0.05);
    }

    // 高空失重预警：由低到高的科幻嗡鸣音效（1.0s）
    zeroGWarningSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      sub.type = 'triangle';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(640, now + 0.95);
      sub.frequency.setValueAtTime(80, now);
      sub.frequency.exponentialRampToValueAtTime(320, now + 0.95);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.095 * this.voiceDuck, now + 0.35);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.0);
      osc.connect(g);
      sub.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      sub.start(now);
      osc.stop(now + 1.05);
      sub.stop(now + 1.05);
    }

    // 失重太空空灵低频环境音（3.5s）
    zeroGAmbientSound(durationMs = 3500) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const dur = Math.max(0.8, (durationMs || 3500) / 1000);
      const o1 = ctx.createOscillator();
      const o2 = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      const g = ctx.createGain();
      o1.type = 'sine';
      o2.type = 'sine';
      o1.frequency.setValueAtTime(82, now);
      o2.frequency.setValueAtTime(123.5, now);
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(1.8, now);
      lfoG.gain.setValueAtTime(0.022 * this.voiceDuck, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.068 * this.voiceDuck, now + 0.4);
      g.gain.setValueAtTime(0.062 * this.voiceDuck, now + Math.max(0.45, dur - 0.5));
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      lfo.connect(lfoG);
      lfoG.connect(g.gain);
      o1.connect(g);
      o2.connect(g);
      g.connect(ctx.destination);
      o1.start(now);
      o2.start(now);
      lfo.start(now);
      o1.stop(now + dur + 0.05);
      o2.stop(now + dur + 0.05);
      lfo.stop(now + dur + 0.05);
    }

    // 重力即将恢复提醒音（最后 0.8s）
    zeroGRecoverWarnSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      [0, 0.22].forEach((delay, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(idx === 0 ? 880 : 660, now + delay);
        g.gain.setValueAtTime(0.0001, now + delay);
        g.gain.linearRampToValueAtTime(0.07 * this.voiceDuck, now + delay + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.14);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + 0.16);
      });
    }

    // 高空渡劫：3秒低沉雷声蓄力
    thunderChargeSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const dur = 2.9;
      this._noiseBurst(ctx, now, dur, 'lowpass', 180, 1.2, 0.14 * this.voiceDuck);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(54, now);
      osc.frequency.exponentialRampToValueAtTime(92, now + dur);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(160, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.095 * this.voiceDuck, now + 0.6);
      g.gain.linearRampToValueAtTime(0.13 * this.voiceDuck, now + dur - 0.15);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(lp);
      lp.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    }

    // 高空渡劫：落雷劈下音效（absorbed=true 时为清脆金属导雷声，false 为炸雷）
    thunderStrikeSound(absorbed = false) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._noiseBurst(ctx, now, absorbed ? 0.26 : 0.52, 'bandpass', absorbed ? 1800 : 520, 1.0, (absorbed ? 0.22 : 0.30) * this.voiceDuck);
      if (absorbed) {
        this.electricZapSound();
      } else {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(135, now);
        osc.frequency.exponentialRampToValueAtTime(32, now + 0.48);
        g.gain.setValueAtTime(0.22 * this.voiceDuck, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.54);
      }
    }

    // 冲出大气层宇宙低频轰鸣音效
    spaceRumbleSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const dur = 1.65;
      const o1 = ctx.createOscillator();
      const o2 = ctx.createOscillator();
      const g = ctx.createGain();
      o1.type = 'sine';
      o2.type = 'triangle';
      o1.frequency.setValueAtTime(52, now);
      o1.frequency.exponentialRampToValueAtTime(38, now + dur);
      o2.frequency.setValueAtTime(104, now);
      o2.frequency.exponentialRampToValueAtTime(156, now + dur * 0.6);
      o2.frequency.exponentialRampToValueAtTime(78, now + dur);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.14 * this.voiceDuck, now + 0.32);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      o1.connect(g);
      o2.connect(g);
      g.connect(ctx.destination);
      o1.start(now);
      o2.start(now);
      o1.stop(now + dur + 0.05);
      o2.stop(now + dur + 0.05);
    }

    // 飞碟来袭科幻预警音效（双波段颤音）
    ufoAlertSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.linearRampToValueAtTime(760, now + 0.45);
      osc.frequency.linearRampToValueAtTime(480, now + 0.9);
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(11, now);
      lfoG.gain.setValueAtTime(55, now);
      lfo.connect(lfoG);
      lfoG.connect(osc.frequency);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.095 * this.voiceDuck, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.92);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      lfo.start(now);
      osc.stop(now + 0.96);
      lfo.stop(now + 0.96);
    }

    // 子弹时间低沉心跳音效（双搏动 lub-dub）
    heartbeatSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      [0, 0.16].forEach((delay, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(idx === 0 ? 74 : 62, now + delay);
        osc.frequency.exponentialRampToValueAtTime(34, now + delay + 0.12);
        g.gain.setValueAtTime(0.0001, now + delay);
        g.gain.linearRampToValueAtTime((idx === 0 ? 0.24 : 0.16) * this.voiceDuck, now + delay + 0.014);
        g.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.14);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + 0.16);
      });
    }

    // 超导吸合电流音效（青蓝电弧滋滋声）
    electricZapSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._noiseBurst(ctx, now, 0.14, 'bandpass', 2600, 3.2, 0.16 * this.voiceDuck);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(980, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.18);
      g.gain.setValueAtTime(0.075 * this.voiceDuck, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.20);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    }

    // 超级弹射滑稽弹簧音效（boioioing!）
    superBoingSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.16);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.42);
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(24, now);
      lfoG.gain.setValueAtTime(42, now);
      lfo.connect(lfoG);
      lfoG.connect(osc.frequency);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.14 * this.voiceDuck, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      lfo.start(now);
      osc.stop(now + 0.48);
      lfo.stop(now + 0.48);
    }

    // 完美对齐连击清脆升调提示音（combo 1~5 音高逐级攀升）
    perfectComboChime(combo = 1) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const c = Math.max(1, Math.min(5, Number(combo) || 1));
      const baseFreq = 587.33 * Math.pow(1.12246, c - 1); // 每连击升一全音
      [baseFreq, baseFreq * 1.25, baseFreq * 1.5].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const t = now + idx * 0.042;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.068 * this.voiceDuck, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.24);
      });
    }

    // 拆弹倒计时“滴滴”音效
    bombBeep(urgent = false) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(urgent ? 1560 : 1180, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime((urgent ? 0.075 : 0.05) * this.voiceDuck, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, now + (urgent ? 0.07 : 0.09));
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
    }

    // 拆弹成功欢呼音效
    bombDefuseSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      [587.33, 783.99, 1046.5, 1318.5].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const t = now + idx * 0.055;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.07 * this.voiceDuck, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    }

    // 拆弹超时爆炸冲击波音效
    bombExplodeSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._noiseBurst(ctx, now, 0.55, 'lowpass', 420, 0.9, 0.34 * this.voiceDuck);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.45);
      g.gain.setValueAtTime(0.24 * this.voiceDuck, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.52);
    }

    // 盲盒揭晓“砰”礼花音效
    mysteryRevealSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._noiseBurst(ctx, now, 0.09, 'bandpass', 1800, 1.2, 0.16 * this.voiceDuck);
      [523.25, 783.99, 1046.5].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const t = now + 0.02 + i * 0.045;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.06 * this.voiceDuck, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.2);
      });
    }

    // 沙漏流动微声
    sandTickSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      this._noiseBurst(ctx, ctx.currentTime, 0.045, 'highpass', 3600, 1.0, 0.032 * this.voiceDuck);
    }

    // 马达低沉“嗡嗡”音效（持续 2.5s）
    motorBuzzSound(durationMs = 2500) {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const dur = Math.max(0.5, (durationMs || 2500) / 1000);
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(86, now);
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(22, now);
      lfoG.gain.setValueAtTime(10, now);
      lfo.connect(lfoG);
      lfoG.connect(osc.frequency);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(260, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.065 * this.voiceDuck, now + 0.12);
      g.gain.setValueAtTime(0.058 * this.voiceDuck, now + dur - 0.2);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(lp);
      lp.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      lfo.start(now);
      osc.stop(now + dur + 0.04);
      lfo.stop(now + dur + 0.04);
    }

    // 脆弱玻璃裂纹“咔嚓”声
    glassCrackSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._noiseBurst(ctx, now, 0.08, 'highpass', 3200, 2.2, 0.16 * this.voiceDuck);
      this._noiseBurst(ctx, now + 0.03, 0.06, 'bandpass', 5400, 3.0, 0.12 * this.voiceDuck);
    }

    // 脆弱玻璃碎裂塌方声
    glassShatterSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._noiseBurst(ctx, now, 0.28, 'highpass', 2800, 1.5, 0.22 * this.voiceDuck);
      [2800, 3600, 4400, 5200, 6100].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        const t = now + idx * 0.032 + Math.random() * 0.015;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f + Math.random() * 400, t);
        g.gain.setValueAtTime(0.045 * this.voiceDuck, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.14);
      });
    }

    // 熔岩石化冷却音效：清脆“滋——”白烟蒸汽声
    lavaCoolSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const dur = 0.58;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.Q.setValueAtTime(1.4, now);
      hp.frequency.setValueAtTime(4200, now);
      hp.frequency.exponentialRampToValueAtTime(1600, now + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.14 * this.voiceDuck, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(hp);
      hp.connect(g);
      g.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.04);
    }

    // 分材质倒塌音效
    collapseSound(timbre = 'normal') {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;

      if (timbre === 'ice') {
        [0, 0.05, 0.11, 0.18, 0.26].forEach((d, idx) => {
          this.iceClink(0.95 - idx * 0.12, d, 0.9 + idx * 0.12);
        });
      } else if (timbre === 'heavy_iron') {
        this.ironClang(1.25, 0, 0.72);
        this.ironClang(0.95, 0.09, 0.60);
      } else if (timbre === 'jelly') {
        this.jellyBoing(1.15, 0, 0.95);
        this.jellyBoing(0.85, 0.14, 0.75);
      }

      [
        { f0: 290, f1: 118, d: 0.34, g: 0.095, delay: 0 },
        { f0: 220, f1: 86, d: 0.42, g: 0.085, delay: 0.07 }
      ].forEach((n) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(n.f0, now + n.delay);
        osc.frequency.exponentialRampToValueAtTime(n.f1, now + n.delay + n.d);
        g.gain.setValueAtTime(0.0001, now + n.delay);
        g.gain.linearRampToValueAtTime(n.g * this.voiceDuck, now + n.delay + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.d);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + n.delay);
        osc.stop(now + n.delay + n.d + 0.02);
      });
    }

    tick() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1480, now);
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.016);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.075, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.025);
    }

    revealChime() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      [
        { f: 520, d: 0.16, g: 0.055, delay: 0 },
        { f: 780, d: 0.22, g: 0.048, delay: 0.055 }
      ].forEach((n) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.f, now + n.delay);
        g.gain.setValueAtTime(0.0001, now + n.delay);
        g.gain.linearRampToValueAtTime(n.g, now + n.delay + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.d);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + n.delay);
        osc.stop(now + n.delay + n.d + 0.02);
      });
    }

    // 拍桌玄学救塔：沉闷清脆的「拍桌低音闷响」
    tableSlapSound() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;

      // 低频桌面共鸣闷响（138Hz -> 40Hz）
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(138, now);
      osc.frequency.exponentialRampToValueAtTime(40, now + 0.17);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.46 * this.voiceDuck, now + 0.007);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.20);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);

      // 掌心拍击清脆中频瞬态 + 低频厚重尾音
      this._noiseBurst(ctx, now, 0.062, 'bandpass', 660, 1.35, 0.34 * this.voiceDuck);
      this._noiseBurst(ctx, now + 0.004, 0.14, 'lowpass', 210, 0.85, 0.28 * this.voiceDuck);
    }

    victoryChord() {
      if (this.muted) return;
      const ctx = this.ensureReadyCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = [
        { f: 523.25, delay: 0.00, dur: 0.42, gain: 0.065 },
        { f: 659.25, delay: 0.06, dur: 0.44, gain: 0.058 },
        { f: 783.99, delay: 0.12, dur: 0.48, gain: 0.056 },
        { f: 987.77, delay: 0.18, dur: 0.54, gain: 0.044 },
        { f: 1174.66, delay: 0.24, dur: 0.62, gain: 0.036 }
      ];
      notes.forEach((n) => {
        const osc = ctx.createOscillator();
        const over = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        over.type = 'triangle';
        osc.frequency.setValueAtTime(n.f, now + n.delay);
        over.frequency.setValueAtTime(n.f * 2, now + n.delay);
        g.gain.setValueAtTime(0.0001, now + n.delay);
        g.gain.linearRampToValueAtTime(n.gain, now + n.delay + 0.016);
        g.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.dur);

        const og = ctx.createGain();
        og.gain.setValueAtTime(0.18, now + n.delay);

        osc.connect(g);
        over.connect(og);
        og.connect(g);
        g.connect(ctx.destination);

        osc.start(now + n.delay);
        over.start(now + n.delay);
        osc.stop(now + n.delay + n.dur + 0.03);
        over.stop(now + n.delay + n.dur + 0.03);
      });
    }
  }

  window.DiceAudio = new PorcelainAudio();
})();
