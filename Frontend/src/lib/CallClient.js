// Framework-agnostic WebRTC client with transient-disconnect and signaling recovery.
// TURN servers are injected from VITE_ICE_SERVERS; never commit TURN credentials.
const DEFAULT_ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];
const RING_TIMEOUT_MS = 30_000;
const DISCONNECT_GRACE_MS = 25_000;
const MAX_ICE_RESTARTS = 3;

export class CallClient {
  constructor(opts) {
    this.opts = opts;
    this.localEmail = (opts.userEmail || '').trim().toLowerCase();
    this.iceServers = opts.iceServers ?? DEFAULT_ICE_SERVERS;
    this.state = "idle";
    this.ws = null;
    this.pc = null;
    this.localStream = null;
    this.peer = null;
    this.callType = "video";
    this.pendingCandidates = [];
    this.ringTimer = null;
    this.disconnectTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.iceRestartAttempts = 0;
    this.recovering = false;
    this.manualDisconnect = false;
    this.connectPromise = null;
  }

  connect() {
    if (this.connectPromise) return this.connectPromise;
    this.manualDisconnect = false;
    this.connectPromise = new Promise((resolve, reject) => {
      const url = `${this.opts.wsUrl}?token=${encodeURIComponent(this.opts.token)}`;
      const ws = new WebSocket(url);
      this.ws = ws;
      let settled = false;
      ws.onopen = () => {
        this.reconnectAttempt = 0;
        settled = true;
        this.connectPromise = null;
        this.opts.onSignalingState?.("connected");
        resolve();
      };
      ws.onerror = () => {
        this.opts.onSignalingState?.("error");
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          reject(new Error("Could not connect to signaling server"));
        }
      };
      ws.onmessage = (event) => {
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }
        this.#handleMessage(msg).catch((err) => this.#fail(err));
      };
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        this.connectPromise = null;
        this.opts.onSignalingState?.("disconnected");
        if (!settled) {
          settled = true;
          reject(new Error("Signaling connection closed"));
        }
        if (!this.manualDisconnect) this.#scheduleReconnect();
        this.opts.onDisconnected?.();
      };
    });
    return this.connectPromise;
  }

  disconnect() {
    this.manualDisconnect = true;
    clearTimeout(this.reconnectTimer);
    this.#endCall("hang-up", true);
    const ws = this.ws;
    this.ws = null;
    ws?.close(1000, "User logout");
  }

  async startCall(to, callType = "video") {
    if (this.state !== "idle") throw new Error("Already in a call");
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error("Signaling server is offline");
    await this.#getMedia(callType);
    this.peer = to.trim().toLowerCase();
    this.callType = callType;
    this.#setState("calling");
    this.#send({ type: "call-request", to: this.peer, callType });
    this.ringTimer = setTimeout(() => this.#endCall("no-answer", true), RING_TIMEOUT_MS);
  }

  async acceptCall() {
    if (this.state !== "ringing") return;
    try {
      await this.#getMedia(this.callType);
      this.#createPeerConnection();
      this.#setState("connecting");
      this.#send({ type: "call-accept", to: this.peer });
    } catch (err) {
      this.#send({ type: "call-reject", to: this.peer, data: { reason: "media-error" } });
      this.#cleanup();
      this.#fail(err);
    }
  }

  rejectCall() {
    if (this.state !== "ringing") return;
    this.#send({ type: "call-reject", to: this.peer, data: { reason: "declined" } });
    this.#endCall("rejected");
  }

  hangUp() {
    if (this.state === "ringing") return this.rejectCall();
    this.#endCall("hang-up", true);
  }

  toggleMute() {
    const track = this.localStream?.getAudioTracks()[0];
    if (!track) return false;
    track.enabled = !track.enabled;
    return !track.enabled;
  }

  toggleCamera() {
    const track = this.localStream?.getVideoTracks()[0];
    if (!track) return false;
    track.enabled = !track.enabled;
    return !track.enabled;
  }

  async #handleMessage(msg) {
    const { type, from, data } = msg;
    switch (type) {
      case "call-request":
        if (this.state !== "idle") {
          this.#send({ type: "call-reject", to: from, data: { reason: "busy" } });
          return;
        }
        this.peer = from;
        this.callType = msg.callType === "audio" ? "audio" : "video";
        this.#setState("ringing");
        this.opts.onIncomingCall?.({ from, callType: this.callType });
        return;
      case "call-accept":
        if (from !== this.peer || this.state !== "calling") return;
        clearTimeout(this.ringTimer);
        this.#setState("connecting");
        this.#createPeerConnection();
        await this.#sendOffer(false);
        return;
      case "offer":
        if (from !== this.peer || !this.pc) return;
        await this.pc.setRemoteDescription(data);
        await this.#flushCandidates();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.#send({ type: "answer", to: this.peer, data: this.pc.localDescription });
        return;
      case "answer":
        if (from !== this.peer || !this.pc) return;
        await this.pc.setRemoteDescription(data);
        await this.#flushCandidates();
        return;
      case "ice-candidate":
        if (from !== this.peer) return;
        if (this.pc?.remoteDescription) await this.pc.addIceCandidate(data);
        else this.pendingCandidates.push(data);
        return;
      case "call-reject":
        if (from === this.peer) this.#endCall(data?.reason === "busy" ? "busy" : "rejected");
        return;
      case "hang-up":
        if (from === this.peer) this.#endCall("hang-up");
        return;
      case "peer-unavailable":
        if (from === this.peer) this.#endCall("unavailable");
        return;
      case "error":
        this.opts.onError?.(new Error(msg.message ?? "Signaling error"));
        return;
      default: return;
    }
  }

  #send(msg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  async #getMedia(callType) {
    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: callType === "video",
    });
    this.opts.onLocalStream?.(this.localStream);
  }

  #createPeerConnection() {
    if (this.pc) this.pc.close();
    this.pc = new RTCPeerConnection({ iceServers: this.iceServers, iceCandidatePoolSize: 2 });
    this.localStream?.getTracks().forEach((track) => this.pc.addTrack(track, this.localStream));
    this.pc.onicecandidate = (event) => {
      if (event.candidate) this.#send({ type: "ice-candidate", to: this.peer, data: event.candidate });
    };
    this.pc.ontrack = (event) => this.opts.onRemoteStream?.(event.streams[0]);
    this.pc.onconnectionstatechange = () => {
      const state = this.pc?.connectionState;
      if (state === "connected") {
        clearTimeout(this.disconnectTimer);
        this.iceRestartAttempts = 0;
        this.recovering = false;
        this.#setState("in-call");
        this.opts.onConnectionQuality?.("connected");
      } else if (state === "disconnected") {
        this.opts.onConnectionQuality?.("reconnecting");
        clearTimeout(this.disconnectTimer);
        this.disconnectTimer = setTimeout(() => {
          if (this.pc?.connectionState === "disconnected") this.#recoverConnection();
        }, DISCONNECT_GRACE_MS);
      } else if (state === "failed") {
        this.opts.onConnectionQuality?.("reconnecting");
        this.#recoverConnection();
      }
    };
    this.pc.oniceconnectionstatechange = () => {
      if (this.pc?.iceConnectionState === "failed") this.#recoverConnection();
    };
  }

  async #sendOffer(iceRestart) {
    if (!this.pc || this.ws?.readyState !== WebSocket.OPEN) return;
    const offer = await this.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
    await this.pc.setLocalDescription(offer);
    this.#send({ type: "offer", to: this.peer, data: this.pc.localDescription });
  }

  async #recoverConnection() {
    if (!this.pc || this.state === "idle" || this.recovering) return;
    // Deterministically choose one peer to initiate ICE restarts to avoid offer glare.
    if (this.localEmail && this.peer && this.localEmail.localeCompare(this.peer) < 0) return;
    if (this.iceRestartAttempts >= MAX_ICE_RESTARTS) {
      if (this.state !== "idle") this.#endCall("connection-lost", true);
      return;
    }
    if (this.ws?.readyState !== WebSocket.OPEN) {
      this.#scheduleReconnect();
      return;
    }
    this.recovering = true;
    this.iceRestartAttempts += 1;
    try {
      this.pc.restartIce();
      await this.#sendOffer(true);
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = setTimeout(() => {
        this.recovering = false;
        if (this.pc?.connectionState !== "connected") this.#recoverConnection();
      }, Math.min(10_000 * this.iceRestartAttempts, 25_000));
    } catch (err) {
      this.recovering = false;
      this.#fail(err);
      this.#recoverConnection();
    }
  }

  #scheduleReconnect() {
    if (this.manualDisconnect || this.reconnectTimer) return;
    const delay = Math.min(1000 * (2 ** this.reconnectAttempt), 15_000) + Math.floor(Math.random() * 300);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().then(() => {
        if (this.pc && this.state !== "idle") this.#recoverConnection();
      }).catch(() => this.#scheduleReconnect());
    }, delay);
  }

  async #flushCandidates() {
    const queued = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const candidate of queued) {
      try { await this.pc.addIceCandidate(candidate); } catch (err) { this.#fail(err); }
    }
  }

  #endCall(reason, notifyPeer = false) {
    if (this.state === "idle") return;
    if (notifyPeer && this.peer) this.#send({ type: "hang-up", to: this.peer });
    this.#cleanup();
    this.opts.onCallEnded?.(reason);
  }

  #cleanup() {
    clearTimeout(this.ringTimer);
    clearTimeout(this.disconnectTimer);
    this.iceRestartAttempts = 0;
    this.recovering = false;
    this.pc?.close();
    this.pc = null;
    this.localStream?.getTracks().forEach((track) => track.stop());
    this.localStream = null;
    this.peer = null;
    this.pendingCandidates = [];
    this.#setState("idle");
  }

  #setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.opts.onStateChange?.(state);
  }

  #fail(err) {
    this.opts.onError?.(err instanceof Error ? err : new Error(String(err)));
  }
}
