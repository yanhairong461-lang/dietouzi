(function () {
  /**
   * 继承并扩展【大话骰（来一局）】PorcelainAudio 合成音效引擎
   * 零外部音频依赖，Web Audio API 实时合成温润骨瓷 / 亚克力碰撞质感与天鹅绒落桌低频。
   */
  class PorcelainAudio {
    constructor() {
      this.ctx = null;
      this.unlocked = false;
      this.muted = localStorage.getItem('tth_muted') === '1';
      this.lastClinkAt = 0;
      this.pairCooldowns = new Map();
      this.voiceDuck = 1.0;

      const onFirstGesture = () => this.unlock();
      ['touchstart', 'pointerdown', 'click', 'keydown'].forEach((ev) => {
        document.addEventListener(ev, onFirstGesture, { passive: true, capture: true });
      });
      document.addEventListener('WeixinJSBridgeReady', () => this.unlock(), false);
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

    unlock() {
      const ctx = this.ensureCtx();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      if (!this.unlocked) {
        try {
          const buf = ctx.createBuffer(1, 1, 22050);
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(ctx.destination);
          src.start(0);
          this.unlocked = true;
        } catch (_) {}
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      localStorage.setItem('tth_muted', this.muted ? '1' : '0');
      if (!this.muted) {
        this.unlock();
        this.tick();
      }
      return this.muted;
    }

    // 与大话骰完全一致的骨瓷清脆磕碰基音，新增 pitchMul 以支持速度动态音调
    ceramicClink(intensity = 1, delay = 0, pitchMul = 1.0) {
      if (this.muted) return;
      const ctx = this.ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const vol = Math.min(1.4, Math.max(0.08, intensity)) * this.voiceDuck;
      const jitter = (0.91 + Math.random() * 0.18) * pitchMul;

      // 温润瓷面撞击短促噪点（无刺耳嘶声）
      const dur = 0.024 + Math.random() * 0.012;
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
      }
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = buf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime((1850 + Math.random() * 1100) * jitter, now);
      bp.Q.setValueAtTime(2.4, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.08 * vol, now + 0.003);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      nSrc.connect(bp);
      bp.connect(nGain);
      nGain.connect(ctx.destination);
      nSrc.start(now);
      nSrc.stop(now + dur + 0.01);

      // 温润骨瓷 / 亚克力三组泛音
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
        osc.stop(now + p.d + 0.01);
      });
    }

    // 新增：根据碰撞瞬间相对速度动态调节音量与音调
    diceImpact(relSpeed = 1.0, options = {}) {
      if (this.muted) return;
      if (relSpeed < 0.08) return;

      const pairKey = options.pairKey || 'default';
      const nowMs = performance.now();
      const last = this.pairCooldowns.get(pairKey) || 0;
      if (nowMs - last < 28) return;
      this.pairCooldowns.set(pairKey, nowMs);
      if (this.pairCooldowns.size > 128) {
        this.pairCooldowns.clear();
      }

      const norm = Math.max(0, Math.min(1, (relSpeed - 0.08) / 4.2));
      const curved = Math.pow(norm, 0.72);
      const gainMul = options.gainMul || 1.0;
      const basePitch = options.pitchMul || 1.0;

      const intensity = (0.12 + curved * 1.22) * gainMul;
      const pitch = basePitch * (0.86 + curved * 0.42);
      this.ceramicClink(intensity, 0, pitch);

      // 较强撞击时叠加极短促的微颤回响
      if (relSpeed > 1.35) {
        this.ceramicClink(intensity * 0.34, 0.022 + Math.random() * 0.014, pitch * 1.04);
      }
    }

    // 与大话骰一致的深蓝天鹅绒桌面着陆低频
    feltThud(intensity = 1, pitchMul = 1.0) {
      if (this.muted) return;
      const ctx = this.ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const vol = Math.min(1.25, Math.max(0.14, intensity)) * this.voiceDuck;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(110 * pitchMul, now);
      osc.frequency.exponentialRampToValueAtTime(48 * pitchMul, now + 0.145);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.24 * vol, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.175);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);

      const dur = 0.095;
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.36));
      }
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = buf;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(220, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.15 * vol, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      nSrc.connect(lp);
      lp.connect(nGain);
      nGain.connect(ctx.destination);
      nSrc.start(now);
      nSrc.stop(now + dur + 0.01);

      this.ceramicClink(0.28 * vol, 0.028, pitchMul);
    }

    tableImpact(relSpeed = 1.0, options = {}) {
      if (this.muted || relSpeed < 0.08) return;
      const pairKey = options.pairKey || 'table';
      const nowMs = performance.now();
      const last = this.pairCooldowns.get(pairKey) || 0;
      if (nowMs - last < 45) return;
      this.pairCooldowns.set(pairKey, nowMs);

      const norm = Math.max(0, Math.min(1, (relSpeed - 0.08) / 4.4));
      const curved = Math.pow(norm, 0.75);
      const intensity = (0.18 + curved * 1.05) * (options.gainMul || 1.0);
      const pitch = (options.pitchMul || 1.0) * (0.9 + curved * 0.28);
      this.feltThud(intensity, pitch);
    }

    // 屏息稳定期的轻微凝神脉冲
    breathTick(progress = 0) {
      if (this.muted) return;
      const ctx = this.ensureCtx();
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

    // 倒塌瞬间的低沉滑音警报
    collapseSound() {
      if (this.muted) return;
      const ctx = this.ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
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
      const ctx = this.ensureCtx();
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
      const ctx = this.ensureCtx();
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

    victoryChord() {
      if (this.muted) return;
      const ctx = this.ensureCtx();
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
