(function () {
  const DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.qq.com:3478' },
    { urls: 'stun:stun.miwifi.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ];
  const NAT_FALLBACK_MS = 8000;
  const MAX_CLIP_MS = 15000;
  const MAX_CLIP_BYTES = 300 * 1024;

  function pickRecorderMime() {
    if (typeof window.MediaRecorder === 'undefined') return '';
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/mp4',
      'audio/webm',
      'audio/ogg;codecs=opus'
    ];
    for (const mime of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) return mime;
      } catch (_) {}
    }
    return '';
  }

  class LaiYiJuVoice {
    constructor(opts) {
      this.getSocket = opts.getSocket;
      this.getMyToken = opts.getMyToken;
      this.getMyName = opts.getMyName;
      this.getHostToken = opts.getHostToken || (() => '');
      this.onStateChange = opts.onStateChange || (() => {});
      this.onSpeakingChange = opts.onSpeakingChange || (() => {});
      this.onToast = opts.onToast || (() => {});

      this.mode = 'idle'; // 'idle' | 'acquiring' | 'connecting' | 'active' | 'ptt'
      this.muted = false;
      this.recording = false;
      this.localStream = null;
      this.pttTempStream = null;
      this.iceServers = DEFAULT_ICE_SERVERS.slice();
      this.iceFetched = false;

      this.peers = new Map(); // peerToken -> { pc, name, stream, audioEl, analyser, natTimer, muted }
      this.remoteAudioPool = new Map(); // peerToken -> HTMLAudioElement
      this.clipQueue = [];
      this.clipPlaying = false;

      this.vadCtx = null;
      this.localAnalyser = null;
      this.vadTimer = null;
      this.localSpeaking = false;
      this.remoteSpeakingMap = new Map();

      this.recorder = null;
      this.recordChunks = [];
      this.recordStartTs = 0;
      this.recordLimitTimer = null;

      this.socketBound = null;
      this.remoteBaseAudio = document.getElementById('voice-remote-audio');

      document.addEventListener('WeixinJSBridgeReady', () => this.unlockRemoteAudio(), false);
      window.addEventListener('pagehide', () => this.leave(true));
      window.addEventListener('beforeunload', () => this.leave(true));
    }

    async fetchIceConfig() {
      if (this.iceFetched) return this.iceServers;
      this.iceFetched = true;
      try {
        const res = await fetch('/api/ice-config', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
            this.iceServers = data.iceServers;
          }
        }
      } catch (_) {}
      return this.iceServers;
    }

    unlockRemoteAudio() {
      if (this.remoteBaseAudio) {
        try {
          const p = this.remoteBaseAudio.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      }
      this.remoteAudioPool.forEach((el) => {
        try {
          const p = el.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) {}
      });
    }

    bindSocket(socket) {
      if (!socket || this.socketBound === socket) return;
      this.socketBound = socket;

      socket.on('voice-peers', (data) => {
        if (this.mode === 'idle' || this.mode === 'ptt') return;
        const peers = (data && Array.isArray(data.peers)) ? data.peers : [];
        const hostToken = (data && data.hostToken) || this.getHostToken();
        if (peers.length === 0) {
          this.setMode('active');
          return;
        }
        // Deterministic role: Host ALWAYS creates Offer, non-host waits to Answer (zero glare!)
        const amIHost = Boolean(hostToken && this.getMyToken() === hostToken);
        peers.forEach((p) => {
          if (p && p.token && p.token !== this.getMyToken()) {
            const shouldInitiate = hostToken ? amIHost : (String(this.getMyToken()) < String(p.token));
            this.connectToPeer(p.token, p.name || '', shouldInitiate);
          }
        });
      });

      socket.on('voice-join', (data) => {
        if (!data || !data.fromToken || data.fromToken === this.getMyToken()) return;
        if (this.mode === 'idle') {
          this.onToast(`${data.fromName || '好友'} 开启了语音，点「连麦」加入`);
          return;
        }
        if (this.mode === 'ptt') return;
        const hostToken = data.hostToken || this.getHostToken();
        const amIHost = Boolean(hostToken && this.getMyToken() === hostToken);
        const shouldInitiate = hostToken ? amIHost : (String(this.getMyToken()) < String(data.fromToken));
        this.connectToPeer(data.fromToken, data.fromName || '', shouldInitiate);
      });

      socket.on('voice-leave', (data) => {
        if (!data || !data.fromToken) return;
        this.closePeer(data.fromToken);
        this.remoteSpeakingMap.delete(data.fromToken);
        this.emitSpeaking();
      });

      socket.on('voice-offer', async (data) => {
        if (!data || !data.fromToken || !data.sdp || this.mode === 'idle' || this.mode === 'ptt') return;
        try {
          const entry = await this.ensurePeer(data.fromToken, data.fromName || '');
          if (!entry) return;
          await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          const answer = await entry.pc.createAnswer();
          await entry.pc.setLocalDescription(answer);
          const sock = this.getSocket();
          if (sock) {
            sock.emit('voice-answer', { targetToken: data.fromToken, sdp: entry.pc.localDescription });
          }
        } catch (_) {}
      });

      socket.on('voice-answer', async (data) => {
        if (!data || !data.fromToken || !data.sdp) return;
        const entry = this.peers.get(data.fromToken);
        if (!entry || !entry.pc) return;
        try {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        } catch (_) {}
      });

      socket.on('voice-ice', async (data) => {
        if (!data || !data.fromToken || !data.candidate) return;
        const entry = this.peers.get(data.fromToken);
        if (!entry || !entry.pc) return;
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (_) {}
      });

      socket.on('voice-mute-state', (data) => {
        if (!data || !data.fromToken) return;
        const entry = this.peers.get(data.fromToken);
        if (entry) entry.muted = !!data.muted;
      });

      socket.on('voice-clip', (data) => {
        if (!data || !data.audio || data.fromToken === this.getMyToken()) return;
        this.enqueueRemoteClip(data);
      });
    }

    setMode(nextMode) {
      this.mode = nextMode;
      if (window.DiceAudio && typeof window.DiceAudio.setVoiceActive === 'function') {
        window.DiceAudio.setVoiceActive(nextMode === 'active' || nextMode === 'connecting' || nextMode === 'ptt');
      }
      this.onStateChange({
        mode: this.mode,
        muted: this.muted,
        recording: this.recording,
        peerCount: this.peers.size
      });
    }

    // MUST be invoked synchronously inside a native click handler for iOS WeChat
    async join() {
      if (this.mode !== 'idle') return;
      if (!window.isSecureContext) {
        this.onToast('语音连麦需在 HTTPS 链接下使用');
        return;
      }
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        this.onToast('当前浏览器不支持麦克风采集');
        return;
      }

      this.unlockRemoteAudio();
      this.setMode('acquiring');

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          },
          video: false
        });
        this.localStream = stream;
        this.muted = false;
        this.setupLocalVAD(stream);
        this.setMode('connecting');
        await this.fetchIceConfig();

        const sock = this.getSocket();
        if (sock) {
          this.bindSocket(sock);
          sock.emit('voice-join', { name: this.getMyName() });
        }
        this.setMode('active');
        this.onToast('🟢 实时连麦已开启');
      } catch (err) {
        this.leave(true);
        const msg = err && err.name === 'NotAllowedError'
          ? '请在微信或系统设置中允许麦克风权限'
          : '无法打开麦克风，请重试';
        this.onToast(msg);
      }
    }

    toggleMute() {
      if (this.mode !== 'active' && this.mode !== 'connecting') return;
      this.muted = !this.muted;
      if (this.localStream) {
        this.localStream.getAudioTracks().forEach((t) => {
          t.enabled = !this.muted;
        });
      }
      if (this.muted) {
        this.localSpeaking = false;
        this.emitSpeaking();
      }
      const sock = this.getSocket();
      if (sock) sock.emit('voice-mute-state', { muted: this.muted });
      this.onStateChange({
        mode: this.mode,
        muted: this.muted,
        recording: this.recording,
        peerCount: this.peers.size
      });
    }

    async ensurePeer(peerToken, peerName) {
      if (!this.localStream) return null;
      if (this.peers.has(peerToken)) {
        const existing = this.peers.get(peerToken);
        if (peerName) existing.name = peerName;
        return existing;
      }

      const pc = new RTCPeerConnection({ iceServers: this.iceServers });
      this.localStream.getTracks().forEach((track) => pc.addTrack(track, this.localStream));

      const entry = {
        pc,
        name: peerName || '',
        stream: null,
        audioEl: null,
        analyser: null,
        natTimer: null,
        muted: false
      };
      this.peers.set(peerToken, entry);

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          const sock = this.getSocket();
          if (sock) {
            sock.emit('voice-ice', { targetToken: peerToken, candidate: ev.candidate });
          }
        }
      };

      pc.ontrack = (ev) => {
        const remoteStream = (ev.streams && ev.streams[0]) ? ev.streams[0] : new MediaStream([ev.track]);
        entry.stream = remoteStream;
        this.attachRemoteAudio(peerToken, remoteStream, entry);
      };

      const triggerFallback = () => {
        if (this.mode === 'idle' || this.mode === 'ptt') return;
        this.switchToPTTFallback();
      };

      entry.natTimer = setTimeout(() => {
        const st = pc.iceConnectionState;
        if (st !== 'connected' && st !== 'completed') {
          triggerFallback();
        }
      }, NAT_FALLBACK_MS);

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') {
          if (entry.natTimer) {
            clearTimeout(entry.natTimer);
            entry.natTimer = null;
          }
          if (this.mode === 'connecting') this.setMode('active');
        } else if (st === 'failed') {
          if (entry.natTimer) {
            clearTimeout(entry.natTimer);
            entry.natTimer = null;
          }
          triggerFallback();
        }
      };

      return entry;
    }

    async connectToPeer(peerToken, peerName, shouldInitiate) {
      const entry = await this.ensurePeer(peerToken, peerName);
      if (!entry || !shouldInitiate) return;
      try {
        const offer = await entry.pc.createOffer({ offerToReceiveAudio: true });
        await entry.pc.setLocalDescription(offer);
        const sock = this.getSocket();
        if (sock) {
          sock.emit('voice-offer', { targetToken: peerToken, sdp: entry.pc.localDescription });
        }
      } catch (_) {}
    }

    attachRemoteAudio(peerToken, stream, entry) {
      let el = this.remoteAudioPool.get(peerToken);
      if (!el) {
        el = document.createElement('audio');
        el.autoplay = true;
        el.playsInline = true;
        el.setAttribute('playsinline', '');
        el.setAttribute('webkit-playsinline', '');
        el.style.display = 'none';
        document.body.appendChild(el);
        this.remoteAudioPool.set(peerToken, el);
      }
      el.srcObject = stream;
      entry.audioEl = el;
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      this.setupRemoteVAD(peerToken, stream, entry);
    }

    closePeer(peerToken) {
      const entry = this.peers.get(peerToken);
      if (!entry) return;
      if (entry.natTimer) clearTimeout(entry.natTimer);
      try { entry.pc.close(); } catch (_) {}
      if (entry.audioEl) {
        try {
          entry.audioEl.pause();
          entry.audioEl.srcObject = null;
          entry.audioEl.remove();
        } catch (_) {}
      }
      this.remoteAudioPool.delete(peerToken);
      this.peers.delete(peerToken);
    }

    switchToPTTFallback() {
      // Tear down failed WebRTC connections cleanly while keeping mic stream ready for PTT
      Array.from(this.peers.keys()).forEach((tk) => this.closePeer(tk));
      this.remoteSpeakingMap.clear();
      this.emitSpeaking();
      this.setMode('ptt');
      this.onToast('当前网络限制直连，已切换为按住对讲');
    }

    async startPTT() {
      if (this.recording) return;
      if (!window.isSecureContext) {
        this.onToast('对讲语音需在 HTTPS 链接下使用');
        return;
      }
      if (typeof window.MediaRecorder === 'undefined') {
        this.onToast('当前浏览器不支持对讲录音');
        return;
      }
      this.unlockRemoteAudio();

      let stream = this.localStream;
      let createdTemp = false;
      if (!stream) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false
          });
          this.pttTempStream = stream;
          createdTemp = true;
        } catch (err) {
          const msg = err && err.name === 'NotAllowedError'
            ? '请允许麦克风权限后再按住说话'
            : '无法打开麦克风';
          this.onToast(msg);
          return;
        }
      }

      const mime = pickRecorderMime();
      try {
        this.recorder = mime
          ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 })
          : new MediaRecorder(stream);
      } catch (_) {
        try {
          this.recorder = new MediaRecorder(stream);
        } catch (__) {
          if (createdTemp && this.pttTempStream) {
            this.pttTempStream.getTracks().forEach((t) => { try { t.stop(); } catch (___) {} });
            this.pttTempStream = null;
          }
          this.onToast('无法启动对讲录音');
          return;
        }
      }

      this.recordChunks = [];
      this.recordStartTs = performance.now();
      this.recording = true;
      this.localSpeaking = true;
      this.emitSpeaking();
      this.onStateChange({ mode: this.mode, muted: this.muted, recording: true, peerCount: this.peers.size });

      this.recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.recordChunks.push(ev.data);
      };

      this.recorder.onstop = () => {
        const dur = Math.round(performance.now() - this.recordStartTs);
        this.recording = false;
        this.localSpeaking = false;
        this.emitSpeaking();
        if (this.pttTempStream) {
          this.pttTempStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
          this.pttTempStream = null;
        }
        this.onStateChange({ mode: this.mode, muted: this.muted, recording: false, peerCount: this.peers.size });
        if (dur < 220 || this.recordChunks.length === 0) return;

        const mimeType = (this.recorder && this.recorder.mimeType) || mime || 'audio/webm';
        const blob = new Blob(this.recordChunks, { type: mimeType });
        if (blob.size > MAX_CLIP_BYTES) {
          this.onToast('单条语音超过 300KB，请简短说话');
          return;
        }
        blob.arrayBuffer().then((buf) => {
          const sock = this.getSocket();
          if (sock) {
            sock.emit('voice-clip', {
              mimeType,
              durationMs: Math.min(dur, MAX_CLIP_MS),
              audio: buf
            });
          }
        }).catch(() => {});
      };

      this.recorder.start();
      clearTimeout(this.recordLimitTimer);
      this.recordLimitTimer = setTimeout(() => this.stopPTT(), MAX_CLIP_MS);
    }

    stopPTT() {
      clearTimeout(this.recordLimitTimer);
      this.recordLimitTimer = null;
      if (this.recorder && this.recorder.state === 'recording') {
        try { this.recorder.stop(); } catch (_) {}
      }
    }

    enqueueRemoteClip(data) {
      this.clipQueue.push(data);
      if (!this.clipPlaying) this.playNextClip();
    }

    playNextClip() {
      const next = this.clipQueue.shift();
      if (!next) {
        this.clipPlaying = false;
        return;
      }
      this.clipPlaying = true;
      try {
        const blob = new Blob([next.audio], { type: next.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        const el = this.remoteBaseAudio || document.createElement('audio');
        el.src = url;
        this.remoteSpeakingMap.set(next.fromToken, { name: next.fromName || '', speaking: true });
        this.emitSpeaking();

        const finish = () => {
          URL.revokeObjectURL(url);
          this.remoteSpeakingMap.delete(next.fromToken);
          this.emitSpeaking();
          this.playNextClip();
        };
        el.onended = finish;
        el.onerror = finish;
        const p = el.play();
        if (p && typeof p.catch === 'function') p.catch(() => finish());
      } catch (_) {
        this.playNextClip();
      }
    }

    ensureVadCtx() {
      if (this.vadCtx) return this.vadCtx;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        this.vadCtx = new AC();
        if (this.vadCtx.state === 'suspended') this.vadCtx.resume().catch(() => {});
      } catch (_) {
        return null;
      }
      return this.vadCtx;
    }

    setupLocalVAD(stream) {
      const ctx = this.ensureVadCtx();
      if (!ctx) return;
      try {
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        this.localAnalyser = analyser;
        this.startVadLoop();
      } catch (_) {}
    }

    setupRemoteVAD(peerToken, stream, entry) {
      const ctx = this.ensureVadCtx();
      if (!ctx) return;
      try {
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        entry.analyser = analyser;
        this.startVadLoop();
      } catch (_) {}
    }

    measureRms(analyser, buf) {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      return Math.sqrt(sum / buf.length);
    }

    startVadLoop() {
      if (this.vadTimer) return;
      const buf = new Uint8Array(128);
      this.vadTimer = setInterval(() => {
        let changed = false;
        if (this.localAnalyser && this.mode === 'active' && !this.muted) {
          const rms = this.measureRms(this.localAnalyser, buf);
          const sp = rms > 0.032;
          if (sp !== this.localSpeaking) {
            this.localSpeaking = sp;
            changed = true;
          }
        } else if (this.localSpeaking && this.mode !== 'ptt') {
          this.localSpeaking = false;
          changed = true;
        }

        this.peers.forEach((entry, tk) => {
          if (!entry.analyser) return;
          const rms = this.measureRms(entry.analyser, buf);
          const sp = rms > 0.028;
          const prev = this.remoteSpeakingMap.get(tk);
          if (sp) {
            if (!prev || !prev.speaking) {
              this.remoteSpeakingMap.set(tk, { name: entry.name, speaking: true });
              changed = true;
            }
          } else if (prev && prev.speaking) {
            this.remoteSpeakingMap.delete(tk);
            changed = true;
          }
        });

        if (changed) this.emitSpeaking();
      }, 90);
    }

    emitSpeaking() {
      const remoteSpeakers = [];
      this.remoteSpeakingMap.forEach((info, token) => {
        if (info.speaking) remoteSpeakers.push({ token, name: info.name });
      });
      this.onSpeakingChange({
        localSpeaking: this.localSpeaking,
        localName: this.getMyName(),
        remoteSpeakers
      });
    }

    leave(silent = false) {
      const wasActive = this.mode !== 'idle';
      this.stopPTT();
      Array.from(this.peers.keys()).forEach((tk) => this.closePeer(tk));

      if (this.localStream) {
        this.localStream.getTracks().forEach((t) => {
          try { t.stop(); } catch (_) {}
        });
        this.localStream = null;
      }

      if (this.vadTimer) {
        clearInterval(this.vadTimer);
        this.vadTimer = null;
      }
      this.localAnalyser = null;
      if (this.vadCtx) {
        try { this.vadCtx.close(); } catch (_) {}
        this.vadCtx = null;
      }

      this.localSpeaking = false;
      this.remoteSpeakingMap.clear();
      this.emitSpeaking();
      this.muted = false;
      this.recording = false;
      this.clipQueue = [];

      if (wasActive) {
        const sock = this.getSocket();
        if (sock) sock.emit('voice-leave', {});
      }
      this.setMode('idle');
      if (wasActive && !silent) this.onToast('已退出语音');
    }
  }

  window.LaiYiJuVoice = LaiYiJuVoice;
})();
