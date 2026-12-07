const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' }
];

export class VoiceChatManager {
  constructor({ onStateChange, onError } = {}) {
    this.onStateChange = onStateChange;
    this.onError = onError;

    this.roomKey = null;
    this.sendSignalFn = null;

    this.micEnabled = false;
    this.micBusy = false;
    this.localSpeaking = false;
    this.localStream = null;

    this.peers = new Map(); // peerId -> { pc, name, seat, audioEl, stream, activeMic, speaking, pendingIce, analyser, source }
    this.audioCtx = null;
    this.localAnalyser = null;
    this.localSource = null;
    this.meterTimer = null;
  }

  isSupported() {
    return Boolean(
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      typeof RTCPeerConnection === 'function'
    );
  }

  setRoomContext(roomKey, sendSignalFn) {
    if (this.roomKey === roomKey) {
      this.sendSignalFn = sendSignalFn;
      return;
    }
    this.reset({ notifyPeers: Boolean(this.micEnabled && this.sendSignalFn) });
    this.roomKey = roomKey || null;
    this.sendSignalFn = sendSignalFn || null;
    this._emitState();
  }

  getState() {
    const activePeers = [];
    for (const [peerId, entry] of this.peers.entries()) {
      if (entry.activeMic || entry.speaking) {
        activePeers.push({
          peerId,
          name: entry.name || 'Pemain',
          seat: entry.seat,
          speaking: Boolean(entry.speaking)
        });
      }
    }
    return {
      roomKey: this.roomKey,
      micEnabled: this.micEnabled,
      micBusy: this.micBusy,
      localSpeaking: this.localSpeaking,
      activePeers
    };
  }

  _emitState() {
    this.onStateChange?.(this.getState());
  }

  _send(kind, { toPeer = null, data = null } = {}) {
    if (!this.sendSignalFn || !this.roomKey) return;
    try {
      const p = this.sendSignalFn({ kind, toPeer, data });
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // Ignore transient signaling errors
    }
  }

  _ensureAudioContext() {
    const Ctx = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!Ctx) return null;
    if (!this.audioCtx) {
      try {
        this.audioCtx = new Ctx();
      } catch {
        return null;
      }
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  _startMeteringLoop() {
    if (this.meterTimer) return;
    const buf = new Uint8Array(64);
    this.meterTimer = setInterval(() => {
      let changed = false;

      if (this.localAnalyser && this.micEnabled) {
        this.localAnalyser.getByteTimeDomainData(buf);
        const speaking = this._computeSpeaking(buf);
        if (speaking !== this.localSpeaking) {
          this.localSpeaking = speaking;
          changed = true;
        }
      } else if (this.localSpeaking) {
        this.localSpeaking = false;
        changed = true;
      }

      for (const entry of this.peers.values()) {
        if (entry.analyser && entry.activeMic) {
          entry.analyser.getByteTimeDomainData(buf);
          const speaking = this._computeSpeaking(buf);
          if (speaking !== entry.speaking) {
            entry.speaking = speaking;
            changed = true;
          }
        } else if (entry.speaking) {
          entry.speaking = false;
          changed = true;
        }
      }

      if (changed) this._emitState();

      if (!this.micEnabled && this.peers.size === 0) {
        this._stopMeteringLoop();
      }
    }, 180);
  }

  _stopMeteringLoop() {
    if (this.meterTimer) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
  }

  _computeSpeaking(buf) {
    let sumSq = 0;
    for (let i = 0; i < buf.length; i += 1) {
      const norm = (buf[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / buf.length);
    return rms > 0.032;
  }

  async toggleMic() {
    if (this.micBusy) return;
    if (this.micEnabled) {
      this.disableMic();
    } else {
      await this.enableMic();
    }
  }

  async enableMic() {
    if (!this.roomKey || !this.sendSignalFn) {
      this.onError?.('Fitur On-Mic hanya tersedia saat berada di dalam room online.');
      return false;
    }
    if (!this.isSupported()) {
      this.onError?.('Fitur On-Mic membutuhkan browser modern pada koneksi HTTPS atau localhost.');
      return false;
    }
    if (this.micEnabled || this.micBusy) return this.micEnabled;

    this.micBusy = true;
    this._emitState();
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
      this.micEnabled = true;

      const ctx = this._ensureAudioContext();
      if (ctx) {
        try {
          this.localSource = ctx.createMediaStreamSource(stream);
          this.localAnalyser = ctx.createAnalyser();
          this.localAnalyser.fftSize = 128;
          this.localSource.connect(this.localAnalyser);
        } catch {
          this.localSource = null;
          this.localAnalyser = null;
        }
      }
      this._startMeteringLoop();

      // Attach local audio track to existing peers (if already listening to them) & renegotiate
      const audioTrack = stream.getAudioTracks()[0];
      for (const [peerId, entry] of this.peers.entries()) {
        if (!entry.pc || !audioTrack) continue;
        try {
          const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'audio' || s.track === null);
          if (sender) {
            await sender.replaceTrack(audioTrack);
          } else {
            entry.pc.addTrack(audioTrack, stream);
          }
          const offer = await entry.pc.createOffer();
          await entry.pc.setLocalDescription(offer);
          this._send('offer', { toPeer: peerId, data: { sdp: entry.pc.localDescription } });
        } catch {
          // Will re-establish cleanly via join handshake
        }
      }

      this._send('join');
      this._emitState();
      return true;
    } catch (err) {
      this.micEnabled = false;
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.onError?.('Izin mikrofon ditolak. Aktifkan izin mic di pengaturan browser Anda.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.onError?.('Mikrofon tidak ditemukan di perangkat ini.');
      } else {
        this.onError?.('Gagal mengaktifkan mikrofon. Pastikan perangkat audio tersedia.');
      }
      this._emitState();
      return false;
    } finally {
      this.micBusy = false;
      this._emitState();
    }
  }

  disableMic({ notifyPeers = true } = {}) {
    const wasEnabled = this.micEnabled;
    this.micEnabled = false;
    this.localSpeaking = false;

    if (this.localSource) {
      try {
        this.localSource.disconnect();
      } catch {}
      this.localSource = null;
    }
    this.localAnalyser = null;

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      this.localStream = null;
    }

    // Stop sending audio on existing connections; keep listening if remote peer still has mic ON
    for (const [peerId, entry] of [...this.peers.entries()]) {
      if (entry.pc) {
        for (const sender of entry.pc.getSenders()) {
          if (sender.track) {
            sender.replaceTrack(null).catch(() => {});
          }
        }
      }
      if (!entry.activeMic) {
        this._cleanupPeer(peerId);
      }
    }

    if (wasEnabled && notifyPeers) {
      this._send('leave');
    }
    this._emitState();
  }

  _getOrCreatePeer(peerId, { name = 'Pemain', seat = -1 } = {}) {
    let entry = this.peers.get(peerId);
    if (entry && entry.pc && entry.pc.connectionState !== 'closed' && entry.pc.connectionState !== 'failed') {
      if (name) entry.name = name;
      if (typeof seat === 'number' && seat >= 0) entry.seat = seat;
      return entry;
    }
    if (entry) {
      this._cleanupPeer(peerId);
    }

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    entry = {
      pc,
      name,
      seat,
      audioEl: null,
      stream: null,
      activeMic: false,
      speaking: false,
      pendingIce: [],
      analyser: null,
      source: null
    };
    this.peers.set(peerId, entry);

    if (this.micEnabled && this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this._send('ice', { toPeer: peerId, data: { candidate: ev.candidate } });
      }
    };

    pc.ontrack = (ev) => {
      const remoteStream = ev.streams?.[0] || new MediaStream([ev.track]);
      entry.stream = remoteStream;
      entry.activeMic = true;

      if (!entry.audioEl && typeof document !== 'undefined') {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        audio.muted = false;
        audio.style.display = 'none';
        document.body.appendChild(audio);
        entry.audioEl = audio;
      }
      if (entry.audioEl) {
        entry.audioEl.srcObject = remoteStream;
        entry.audioEl.play().catch(() => {});
      }

      const ctx = this._ensureAudioContext();
      if (ctx) {
        try {
          entry.source?.disconnect?.();
          entry.source = ctx.createMediaStreamSource(remoteStream);
          entry.analyser = ctx.createAnalyser();
          entry.analyser.fftSize = 128;
          entry.source.connect(entry.analyser);
        } catch {
          entry.source = null;
          entry.analyser = null;
        }
      }
      this._startMeteringLoop();
      this._emitState();
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this._cleanupPeer(peerId);
        this._emitState();
      }
    };

    return entry;
  }

  _cleanupPeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    this.peers.delete(peerId);
    try {
      entry.source?.disconnect?.();
    } catch {}
    try {
      if (entry.audioEl) {
        entry.audioEl.srcObject = null;
        entry.audioEl.remove();
      }
    } catch {}
    try {
      entry.pc?.close?.();
    } catch {}
  }

  async handleSignal(payload) {
    if (!payload || !payload.fromPeer || !this.roomKey) return;
    if (typeof RTCPeerConnection !== 'function') return;

    const { kind, fromPeer, fromName, fromSeat, data } = payload;

    if (kind === 'join') {
      const entry = this._getOrCreatePeer(fromPeer, { name: fromName, seat: fromSeat });
      entry.activeMic = true;
      this._emitState();
      // Tell speaker we are here so speaker sends an offer (works even if our own mic is OFF!)
      this._send('hello', { toPeer: fromPeer });
      return;
    }

    if (kind === 'hello') {
      if (!this.micEnabled || !this.localStream) return;
      const entry = this._getOrCreatePeer(fromPeer, { name: fromName, seat: fromSeat });
      try {
        const offer = await entry.pc.createOffer({ offerToReceiveAudio: true });
        await entry.pc.setLocalDescription(offer);
        this._send('offer', { toPeer: fromPeer, data: { sdp: entry.pc.localDescription } });
      } catch {
        // Ignore transient offer failure
      }
      return;
    }

    if (kind === 'offer' && data?.sdp) {
      const entry = this._getOrCreatePeer(fromPeer, { name: fromName, seat: fromSeat });
      entry.activeMic = true;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        for (const cand of entry.pendingIce) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        entry.pendingIce = [];
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        this._send('answer', { toPeer: fromPeer, data: { sdp: entry.pc.localDescription } });
      } catch {
        // Ignore malformed SDP
      }
      this._emitState();
      return;
    }

    if (kind === 'answer' && data?.sdp) {
      const entry = this.peers.get(fromPeer);
      if (!entry?.pc) return;
      try {
        if (entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          for (const cand of entry.pendingIce) {
            await entry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          entry.pendingIce = [];
        }
      } catch {
        // Ignore stale answer
      }
      return;
    }

    if (kind === 'ice' && data?.candidate) {
      const entry = this.peers.get(fromPeer);
      if (!entry?.pc) return;
      if (entry.pc.remoteDescription) {
        entry.pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
      } else if (entry.pendingIce.length < 40) {
        entry.pendingIce.push(data.candidate);
      }
      return;
    }

    if (kind === 'leave') {
      const entry = this.peers.get(fromPeer);
      if (!entry) return;
      entry.activeMic = false;
      entry.speaking = false;
      if (!this.micEnabled) {
        this._cleanupPeer(fromPeer);
      }
      this._emitState();
    }
  }

  reset({ notifyPeers = false } = {}) {
    this.disableMic({ notifyPeers });
    for (const peerId of [...this.peers.keys()]) {
      this._cleanupPeer(peerId);
    }
    this._stopMeteringLoop();
    this.roomKey = null;
    this.sendSignalFn = null;
    this._emitState();
  }
}
