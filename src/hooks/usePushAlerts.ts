import { useCallback, useEffect, useRef, useState } from 'react';
import type { AlarmEvent } from '../types/alarm';

export function usePushAlerts() {
  const [permission, setPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'default'
  );
  const [audioEnabled, setAudioEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sentinelle_audio_tts') !== 'false';
    } catch {
      return true;
    }
  });
  const [pushBanner, setPushBanner] = useState<AlarmEvent | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('sentinelle_audio_tts', String(audioEnabled));
    } catch {
      // ignore storage errors
    }
  }, [audioEnabled]);

  const requestPushPermission = useCallback(async () => {
    if (typeof Notification === 'undefined') return 'denied' as NotificationPermission;
    const res = await Notification.requestPermission();
    setPermission(res);
    return res;
  }, []);

  const playChimeOrSiren = useCallback(
    (severity: 'info' | 'warning' | 'critical') => {
      if (!audioEnabled || typeof window === 'undefined') return;
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!audioCtxRef.current) {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume();
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (severity === 'critical') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(880, now);
          osc.frequency.linearRampToValueAtTime(620, now + 0.18);
          osc.frequency.linearRampToValueAtTime(880, now + 0.36);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
          osc.start(now);
          osc.stop(now + 0.43);
        } else if (severity === 'warning') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(660, now);
          gain.gain.setValueAtTime(0.06, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
          osc.start(now);
          osc.stop(now + 0.26);
        } else {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(523.25, now);
          osc.frequency.setValueAtTime(659.25, now + 0.08);
          gain.gain.setValueAtTime(0.05, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
          osc.start(now);
          osc.stop(now + 0.21);
        }
      } catch {
        // Ignore audio autoplay block
      }
    },
    [audioEnabled]
  );

  const speakFr = useCallback(
    (text: string, speechLang = 'fr-FR') => {
      if (!audioEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = speechLang;
        utter.rate = 1.02;
        const voices = window.speechSynthesis.getVoices();
        const langPrefix = speechLang.split('-')[0].toLowerCase();
        const matchedVoice =
          voices.find((v) => v.lang.toLowerCase() === speechLang.toLowerCase()) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
        if (matchedVoice) utter.voice = matchedVoice;
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore speech synthesis errors
      }
    },
    [audioEnabled]
  );

  const notifyPush = useCallback(
    async (event: AlarmEvent) => {
      setPushBanner(event);
      playChimeOrSiren(event.severity);

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.getRegistration();
            if (reg) {
              await reg.showNotification(event.title, {
                body: event.detail,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
                tag: event.id,
                requireInteraction: event.severity === 'critical',
              });
              return;
            }
          }
          new Notification(event.title, {
            body: event.detail,
            icon: '/pwa-192x192.png',
          });
        } catch {
          // Notification API may be restricted in iframe preview
        }
      }
    },
    [playChimeOrSiren]
  );

  const dismissBanner = useCallback(() => setPushBanner(null), []);

  return {
    permission,
    audioEnabled,
    setAudioEnabled,
    pushBanner,
    dismissBanner,
    requestPushPermission,
    notifyPush,
    speakFr,
    playChimeOrSiren,
  };
}
