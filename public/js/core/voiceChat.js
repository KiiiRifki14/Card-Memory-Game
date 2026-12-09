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
    this.selfTag = '';
    this.roomEpoch = 0;
    this.discoveryTimer = null;

    this.micEnabled = false;
    this.peerAudioEnabled = true;
    this.micBusy = false;
    this.localSpeaking = false;
    this.localStream = null;
    this.turnServers = [];
    this.iceExpiresAt = 0;
    this.iceRequest = null;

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

  setRoomContext(roomKey, sendSignalFn, selfTag = '') {
    if (this.roomKey === roomKey) {
      this.sendSignalFn = sendSignalFn;
      if (!this.selfTag && selfTag) {
        this.selfTag = selfTag;
        this._scheduleDiscovery();
      }
      return;
    }
    this.reset({ notifyPeers: Boolean(this.micEnabled && this.sendSignalFn) });
    this.roomKey = roomKey || null;
    this.sendSignalFn = sendSignalFn || null;
    this.selfTag = selfTag;
    if (selfTag) this._scheduleDiscovery();
    this._emitState();
  }

  _scheduleDiscovery() {
    clearTimeout(this.discoveryTimer);
    this.discoveryTimer = setTimeout(() => this._send('discover'), 350);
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
      peerAudioEnabled: this.peerAudioEnabled,
      playbackBlocked: this.peerAudioEnabled && [...this.peers.values()].some((entry) => entry.playbackBlocked),
      localSpeaking: this.localSpeaking,
      activePeers
    };
  }

  _emitState() {
    this.onStateChange?.(this.getState());
  }

  async _send(kind, { toPeer = null, data = null } = {}) {
    if (!this.sendSignalFn || !this.roomKey) return false;
    try {
      return Boolean((await this.sendSignalFn({ kind, toPeer, data }))?.ok);
    } catch {
      return false;
    }
  }

  async _playPeerAudio(entry) {
    try {
      await entry.audioEl.play();
      entry.playbackBlocked = false;
    } catch (error) {
      entry.playbackBlocked = error?.name === 'NotAllowedError';
    }
    this._emitState();
  }

  resumePlayback() {
    if (!this.peerAudioEnabled) return;
    this._ensureAudioContext();
    for (const entry of this.peers.values()) {
      if (entry.playbackBlocked && entry.audioEl) this._playPeerAudio(entry);
    }
  }

  setPeerAudioEnabled(enabled) {
    this.peerAudioEnabled = Boolean(enabled);
    for (const entry of this.peers.values()) {
      if (!entry.audioEl) continue;
      entry.audioEl.muted = !this.peerAudioEnabled;
    }
    this.resumePlayback();
    this._emitState();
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

    const epoch = this.roomEpoch;
    this.micBusy = true;
    this.resumePlayback();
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
      if (epoch !== this.roomEpoch) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }
      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack?.readyState !== 'live') {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('Tidak ada track mikrofon aktif.');
      }
      this.localStream = stream;
      this.micEnabled = true;
      audioTrack.addEventListener('ended', () => {
        if (this.localStream !== stream) return;
        this.disableMic();
        this.onError?.('Mikrofon terputus. Sambungkan kembali perangkat audio, lalu nyalakan mic.');
      }, { once: true });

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

      for (const entry of this.peers.values()) {
        if (entry.audioTransceiver) entry.audioTransceiver.sender.replaceTrack(audioTrack).catch(() => {});
      }

      const announced = await this._send('join');
      if (epoch !== this.roomEpoch) return false;
      if (!announced) {
        this.disableMic({ notifyPeers: false });
        this.onError?.('Mic belum tersambung ke room. Coba lagi setelah koneksi pulih.');
        return false;
      }
      this._emitState();
      return true;
    } catch (err) {
      if (epoch !== this.roomEpoch) return false;
      this.disableMic({ notifyPeers: false });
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
      if (epoch === this.roomEpoch) {
        this.micBusy = false;
        this._emitState();
      }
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
    for (const entry of this.peers.values()) {
      const sender = entry.audioTransceiver?.sender;
      if (sender?.track) sender.replaceTrack(null).catch(() => {});
    }

    if (wasEnabled && notifyPeers) {
      this._send('leave');
    }
    this._emitState();
  }

  async _loadTurnServers() {
    if (Date.now() < this.iceExpiresAt) return;
    if (!this.iceRequest) {
      this.iceRequest = fetch('/api/voice/ice', { cache: 'no-store', signal: AbortSignal.timeout(2500) })
        .then((response) => response.ok ? response.json() : null)
        .then((config) => {
          this.turnServers = Array.isArray(config?.iceServers) ? config.iceServers : [];
          this.iceExpiresAt = Date.now() + (config ? Math.max(30, config.expiresIn - 60) : 30) * 1000;
        })
        .catch(() => {
          this.turnServers = [];
          this.iceExpiresAt = Date.now() + 30_000;
        })
        .finally(() => { this.iceRequest = null; });
    }
    await this.iceRequest;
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

    const pc = new RTCPeerConnection({ iceServers: [...ICE_SERVERS, ...this.turnServers] });
    entry = {
      pc,
      name,
      seat,
      audioEl: null,
      stream: null,
      activeMic: false,
      speaking: false,
      pendingIce: [],
      playbackBlocked: false,
      audioTransceiver: null,
      ignoreOffer: false,
      signals: Promise.resolve(),
      analyser: null,
      source: null
    };
    this.peers.set(peerId, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this._send('ice', { toPeer: peerId, data: { candidate: ev.candidate } });
      }
    };

    pc.ontrack = (ev) => {
      const remoteStream = ev.streams?.[0] || new MediaStream([ev.track]);
      entry.stream = remoteStream;

      if (!entry.audioEl && typeof document !== 'undefined') {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        audio.muted = !this.peerAudioEnabled;
        audio.style.display = 'none';
        document.body.appendChild(audio);
        entry.audioEl = audio;
      }
      if (entry.audioEl) {
        entry.audioEl.srcObject = remoteStream;
        this._playPeerAudio(entry);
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
      if (this.peers.get(peerId) !== entry) return;
      if (pc.connectionState === 'failed') {
        this.onError?.('Suara antarpemain tidak tersambung. Coba nyalakan ulang mic atau gunakan jaringan lain.');
      }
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
    if (!payload?.fromPeer || !this.roomKey || typeof RTCPeerConnection !== 'function') return;
    const { kind, fromPeer, fromName, fromSeat, data } = payload;
    if (fromPeer === this.selfTag) return;
    if (kind === 'discover') {
      if (this.micEnabled) await this._send('join', { toPeer: fromPeer });
      return;
    }

    const epoch = this.roomEpoch;
    if (kind !== 'leave') {
      await this._loadTurnServers();
      if (epoch !== this.roomEpoch) return;
    }
    const peer = kind === 'leave'
      ? this.peers.get(fromPeer)
      : this._getOrCreatePeer(fromPeer, { name: fromName, seat: fromSeat });
    if (!peer) return;
    peer.signals = peer.signals.then(async () => {
      if (epoch !== this.roomEpoch || this.peers.get(fromPeer) !== peer) return;
      const { pc } = peer;
      const track = this.localStream?.getAudioTracks()[0] || null;

      if (kind === 'join') {
        peer.activeMic = true;
        this._emitState();
        if (!pc.remoteDescription) {
          await this._send('hello', { toPeer: fromPeer, data: { micEnabled: this.micEnabled } });
        }
      } else if (kind === 'hello') {
        if (!track || pc.signalingState !== 'stable' || pc.remoteDescription) return;
        if (data?.micEnabled && this.selfTag && this.selfTag > fromPeer) return;
        peer.audioTransceiver ||= pc.addTransceiver('audio', { direction: 'sendrecv' });
        await peer.audioTransceiver.sender.replaceTrack(track);
        await pc.setLocalDescription(await pc.createOffer());
        await this._send('offer', { toPeer: fromPeer, data: { sdp: pc.localDescription } });
      } else if ((kind === 'offer' || kind === 'answer') && data?.sdp) {
        const incomingOffer = kind === 'offer';
        const collision = incomingOffer && pc.signalingState !== 'stable';
        peer.ignoreOffer = collision && this.selfTag && this.selfTag < fromPeer;
        if (peer.ignoreOffer || (!incomingOffer && pc.signalingState !== 'have-local-offer')) return;
        if (collision) peer.pendingIce = [];
        await pc.setRemoteDescription(data.sdp);
        for (const candidate of peer.pendingIce.splice(0)) {
          await pc.addIceCandidate(candidate).catch(() => {});
        }
        if (incomingOffer) {
          peer.activeMic = true;
          peer.audioTransceiver = pc.getTransceivers().find(({ receiver }) => receiver.track.kind === 'audio');
          if (peer.audioTransceiver) {
            peer.audioTransceiver.direction = 'sendrecv';
            await peer.audioTransceiver.sender.replaceTrack(track);
          }
          await pc.setLocalDescription(await pc.createAnswer());
          await this._send('answer', { toPeer: fromPeer, data: { sdp: pc.localDescription } });
        }
        this._emitState();
      } else if (kind === 'ice' && data?.candidate && !peer.ignoreOffer) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(data.candidate).catch(() => {});
        } else if (peer.pendingIce.length < 40) {
          peer.pendingIce.push(data.candidate);
        }
      } else if (kind === 'leave') {
        peer.activeMic = false;
        peer.speaking = false;
        peer.playbackBlocked = false;
        this._emitState();
      }
    }).catch(() => {
      if (epoch !== this.roomEpoch || this.peers.get(fromPeer) !== peer) return;
      this._cleanupPeer(fromPeer);
      this._emitState();
    });
    return peer.signals;
  }

  reset({ notifyPeers = false } = {}) {
    this.roomEpoch += 1;
    clearTimeout(this.discoveryTimer);
    this.micBusy = false;
    this.disableMic({ notifyPeers });
    for (const peerId of [...this.peers.keys()]) {
      this._cleanupPeer(peerId);
    }
    this._stopMeteringLoop();
    this.roomKey = null;
    this.sendSignalFn = null;
    this.selfTag = '';
    this._emitState();
  }
}
