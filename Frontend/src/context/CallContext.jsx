import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CallClient } from '../lib/CallClient.js';
import { getConnectedUser, getToken } from '../lib/session.js';
import { apiRequest } from '../lib/api.js';

const CallContext = createContext(null);
export function useCall() {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error('useCall must be used inside <CallProvider>');
  return ctx;
}

const END_REASONS = {
  rejected: 'Call declined', busy: 'The user is busy on another call',
  unavailable: 'The user is offline', 'no-answer': 'No answer',
  'connection-lost': 'Connection lost', failed: 'Could not establish the connection',
  'hang-up': 'Call ended', 'signaling-closed': 'Disconnected from the call server',
};
function mediaErrorText(err) {
  if (err?.name === 'NotAllowedError') return 'Camera or microphone permission was denied';
  if (err?.name === 'NotFoundError') return 'No camera or microphone was found';
  if (err?.name === 'NotReadableError') return 'Your camera or microphone is in use by another app';
  return err?.message || 'Something went wrong with the call';
}
function signalingUrl() {
  const base = import.meta.env.VITE_API_BASE_URL;
  const url = base ? new URL(base, window.location.href) : window.location;
  return `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}/ws/signaling`;
}
function iceServers() {
  try {
    const configured = import.meta.env.VITE_ICE_SERVERS;
    return configured ? JSON.parse(configured) : undefined;
  } catch {
    console.error('VITE_ICE_SERVERS must be valid JSON; using default STUN only.');
    return undefined;
  }
}
function startRingtone(audioContextRef, ringtoneRef) {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = audioContextRef.current || new AudioContextClass();
    audioContextRef.current = context;
    context.resume().catch(() => {});
    stopRingtone(ringtoneRef);
    const playTone = () => {
      if (context.state !== 'running') return;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.45);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.5);
    };
    playTone();
    ringtoneRef.current = window.setInterval(playTone, 1100);
  } catch (err) {
    console.debug('Ringtone unavailable:', err);
  }
}
function stopRingtone(ringtoneRef) {
  if (ringtoneRef.current) window.clearInterval(ringtoneRef.current);
  ringtoneRef.current = null;
}

export function CallProvider({ children }) {
  const clientRef = useRef(null);
  const audioContextRef = useRef(null);
  const ringtoneRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [signalingState, setSignalingState] = useState('connecting');
  const [callState, setCallState] = useState('idle');
  const [peer, setPeer] = useState(null);
  const [callType, setCallType] = useState('video');
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [notice, setNotice] = useState('');
  const [connectionQuality, setConnectionQuality] = useState('connected');
  const [soundEnabled, setSoundEnabled] = useState(false);

  useEffect(() => {
    const token = getToken();
    if (!token) return undefined;
    let active = true;
    let client = null;
    async function initialize() {
      let servers;
      try {
        const response = await apiRequest('/api/v1/ice-servers');
        servers = response?.iceServers;
      } catch (error) {
        console.warn('Could not load TURN configuration; falling back to STUN:', error);
        servers = iceServers();
      }
      if (!active) return;
      client = new CallClient({
        wsUrl: signalingUrl(), token, userEmail: getConnectedUser()?.email, iceServers: servers,
        onStateChange: (state) => {
          if (!active) return;
          setCallState(state); setPeer(client.peer); setCallType(client.callType);
        },
        onIncomingCall: () => startRingtone(audioContextRef, ringtoneRef),
        onSignalingState: (state) => {
          if (!active) return;
          setSignalingState(state); setConnected(state === 'connected');
        },
        onConnectionQuality: (state) => active && setConnectionQuality(state),
        onLocalStream: (stream) => active && setLocalStream(stream),
        onRemoteStream: (stream) => active && setRemoteStream(stream),
        onCallEnded: (reason) => {
          if (!active) return;
          stopRingtone(ringtoneRef);
          setLocalStream(null); setRemoteStream(null); setMuted(false); setCameraOff(false);
          setConnectionQuality('connected');
          setNotice(END_REASONS[reason] ?? 'Call ended');
        },
        onError: (err) => active && setNotice(mediaErrorText(err)),
      });
      clientRef.current = client;
      client.connect().then(() => active && setConnected(true))
        .catch(() => active && setNotice('Could not connect to the call server'));
    }
    initialize().catch((error) => active && setNotice(mediaErrorText(error)));
    return () => {
      active = false;
      stopRingtone(ringtoneRef);
      client?.disconnect();
      clientRef.current = null;
      setConnected(false);
      audioContextRef.current?.close().catch(() => {});
      audioContextRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (callState !== 'ringing') stopRingtone(ringtoneRef);
  }, [callState]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  const startCall = useCallback(async (email, type = 'video') => {
    setNotice('');
    if (!connected || !clientRef.current) {
      setNotice('Not connected to the call server'); return;
    }
    try { await clientRef.current.startCall(email, type); }
    catch (err) { setNotice(mediaErrorText(err)); }
  }, [connected]);

  const enableSoundAlerts = useCallback(async () => {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('This browser does not support audio alerts.');
      audioContextRef.current = audioContextRef.current || new AudioContextClass();
      await audioContextRef.current.resume();
      setSoundEnabled(true);
    } catch (err) {
      setNotice(err.message || 'Could not enable sound alerts.');
    }
  }, []);

  const value = {
    connected, soundEnabled, enableSoundAlerts, signalingState, connectionQuality, callState, peer, callType,
    localStream, remoteStream, muted, cameraOff, notice,
    dismissNotice: () => setNotice(''), startCall,
    acceptCall: () => { stopRingtone(ringtoneRef); return clientRef.current?.acceptCall(); },
    rejectCall: () => { stopRingtone(ringtoneRef); return clientRef.current?.rejectCall(); },
    hangUp: () => clientRef.current?.hangUp(),
    toggleMute: () => setMuted(clientRef.current?.toggleMute() ?? false),
    toggleCamera: () => setCameraOff(clientRef.current?.toggleCamera() ?? false),
  };
  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
}
