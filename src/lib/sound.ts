// Web Audio API + HTMLAudio Fallback Sound & Notification Alarm Manager

let audioCtx: AudioContext | null = null;
let alarmInterval: number | null = null;
let lastNotificationTime = 0;
let fallbackAudioEl: HTMLAudioElement | null = null;
let fallbackAudioUrl: string | null = null;
let audioBlocked = false;

// Track active alarm callers independently so one listener stopping never silences another
const activeAlarmSources = new Map<string, { title: string; route: string }>();

function emitAlarmState() {
  if (typeof window === 'undefined') return;
  const primary = Array.from(activeAlarmSources.values()).pop();
  window.dispatchEvent(
    new CustomEvent('crave_alarm_state_changed', {
      detail: {
        active: activeAlarmSources.size > 0,
        audioBlocked,
        title: primary?.title || 'NEW CRAVE ORDER ALERT!',
        route: primary?.route || '/restaurant',
        sources: Array.from(activeAlarmSources.keys()),
      },
    })
  );
}

function getOrCreateFallbackAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  try {
    if (!fallbackAudioEl) {
      if (!fallbackAudioUrl) {
        const sampleRate = 22050;
        const durationSec = 0.95;
        const numSamples = Math.floor(sampleRate * durationSec);
        const buffer = new ArrayBuffer(44 + numSamples * 2);
        const view = new DataView(buffer);

        const writeStr = (offset: number, str: string) => {
          for (let i = 0; i < str.length; i++) {
            view.setUint8(offset + i, str.charCodeAt(i));
          }
        };

        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + numSamples * 2, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true); // PCM chunk size
        view.setUint16(20, 1, true); // PCM format
        view.setUint16(22, 1, true); // Mono
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, numSamples * 2, true);

        for (let i = 0; i < numSamples; i++) {
          const t = i / sampleRate;
          let freq = 880; // A5
          let env = 0;
          if (t < 0.25) {
            freq = 880;
            env = Math.max(0, 1 - t / 0.25);
          } else if (t < 0.55) {
            freq = 1174.66; // D6
            env = Math.max(0, 1 - (t - 0.25) / 0.3);
          } else {
            freq = 1318.51; // E6
            env = Math.max(0, 1 - (t - 0.55) / 0.4);
          }
          const sample = Math.sin(2 * Math.PI * freq * t) * 0.55 * env;
          view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
        }

        const blob = new Blob([buffer], { type: 'audio/wav' });
        fallbackAudioUrl = URL.createObjectURL(blob);
      }
      fallbackAudioEl = new Audio(fallbackAudioUrl);
      fallbackAudioEl.preload = 'auto';
    }
    return fallbackAudioEl;
  } catch {
    return null;
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextClass) {
        audioCtx = new AudioContextClass();
      }
    }
    if (audioCtx && audioCtx.state !== 'running') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch (err) {
    console.warn("Could not instantiate AudioContext:", err);
    return null;
  }
}

function scheduleRingTones(ctx: AudioContext) {
  const now = ctx.currentTime;

  // High-pitched loud repeating ring-tone sequence (A5 -> D6 -> E6)
  const osc1 = ctx.createOscillator();
  const gain1 = ctx.createGain();
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(880, now); // A5
  gain1.gain.setValueAtTime(0.5, now);
  gain1.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
  osc1.connect(gain1);
  gain1.connect(ctx.destination);
  osc1.start(now);
  osc1.stop(now + 0.25);

  const osc2 = ctx.createOscillator();
  const gain2 = ctx.createGain();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(1174.66, now + 0.25); // D6
  gain2.gain.setValueAtTime(0.55, now + 0.25);
  gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.55);
  osc2.connect(gain2);
  gain2.connect(ctx.destination);
  osc2.start(now + 0.25);
  osc2.stop(now + 0.55);

  const osc3 = ctx.createOscillator();
  const gain3 = ctx.createGain();
  osc3.type = 'sine';
  osc3.frequency.setValueAtTime(1318.51, now + 0.55); // E6
  gain3.gain.setValueAtTime(0.6, now + 0.55);
  gain3.gain.exponentialRampToValueAtTime(0.01, now + 0.95);
  osc3.connect(gain3);
  gain3.connect(ctx.destination);
  osc3.start(now + 0.55);
  osc3.stop(now + 0.95);
}

function playBeepNow() {
  try {
    const ctx = getAudioContext();
    if (ctx) {
      if (ctx.state === 'running') {
        if (audioBlocked) {
          audioBlocked = false;
          emitAlarmState();
        }
        scheduleRingTones(ctx);
        return;
      }

      // Attempt async resume (handles both 'suspended' and iOS 'interrupted' states)
      ctx.resume()
        .then(() => {
          if (ctx.state === 'running') {
            if (audioBlocked) {
              audioBlocked = false;
              emitAlarmState();
            }
            if (activeAlarmSources.size > 0) {
              scheduleRingTones(ctx);
            }
          } else {
            tryFallbackAudio();
          }
        })
        .catch(() => {
          tryFallbackAudio();
        });
      return;
    }
  } catch (err) {
    console.error("Audio synth error:", err);
  }

  tryFallbackAudio();
}

function tryFallbackAudio() {
  const el = getOrCreateFallbackAudio();
  if (!el) {
    if (!audioBlocked) {
      audioBlocked = true;
      emitAlarmState();
    }
    return;
  }
  try {
    el.currentTime = 0;
    const p = el.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (audioBlocked) {
          audioBlocked = false;
          emitAlarmState();
        }
      }).catch(() => {
        if (!audioBlocked) {
          audioBlocked = true;
          emitAlarmState();
        }
      });
    }
  } catch {
    if (!audioBlocked) {
      audioBlocked = true;
      emitAlarmState();
    }
  }
}

export function unlockOrderAlarmAudio(): Promise<boolean> {
  return new Promise((resolve) => {
    const ctx = getAudioContext();
    const el = getOrCreateFallbackAudio();

    if (el) {
      try {
        el.muted = true;
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            el.pause();
            el.currentTime = 0;
            el.muted = false;
          }).catch(() => {
            el.muted = false;
          });
        } else {
          el.muted = false;
        }
      } catch {
        el.muted = false;
      }
    }

    if (!ctx) {
      resolve(false);
      return;
    }

    const playSilentBuffer = (c: AudioContext) => {
      try {
        const buffer = c.createBuffer(1, 1, 22050);
        const source = c.createBufferSource();
        source.buffer = buffer;
        source.connect(c.destination);
        source.start(0);
      } catch {}
    };

    if (ctx.state === 'running') {
      playSilentBuffer(ctx);
      if (audioBlocked) {
        audioBlocked = false;
        emitAlarmState();
      }
      resolve(true);
      return;
    }

    ctx.resume()
      .then(() => {
        const running = ctx.state === 'running';
        if (running) {
          playSilentBuffer(ctx);
          const wasBlocked = audioBlocked;
          audioBlocked = false;
          if (wasBlocked) emitAlarmState();
          if (activeAlarmSources.size > 0) {
            playBeepNow();
          }
        }
        resolve(running);
      })
      .catch(() => resolve(false));
  });
}

if (typeof window !== 'undefined') {
  const handleUnlockGesture = () => {
    void unlockOrderAlarmAudio();
  };
  const handleVisibilityOrFocus = () => {
    if (document.visibilityState === 'visible') {
      const ctx = getAudioContext();
      if (ctx && ctx.state !== 'running') {
        ctx.resume().then(() => {
          if (ctx.state === 'running' && activeAlarmSources.size > 0) {
            audioBlocked = false;
            emitAlarmState();
            playBeepNow();
          }
        }).catch(() => {});
      } else if (activeAlarmSources.size > 0) {
        playBeepNow();
      }
    }
  };
  window.addEventListener('pointerdown', handleUnlockGesture, { passive: true });
  window.addEventListener('touchstart', handleUnlockGesture, { passive: true });
  window.addEventListener('click', handleUnlockGesture, { passive: true });
  window.addEventListener('keydown', handleUnlockGesture, { passive: true });
  document.addEventListener('visibilitychange', handleVisibilityOrFocus);
  window.addEventListener('focus', handleVisibilityOrFocus);
  window.addEventListener('nativeAppResume', handleVisibilityOrFocus);
}

export function requestNotificationPermission() {
  if (typeof window !== 'undefined' && "Notification" in window) {
    if (Notification.permission === "default") {
      try {
        Notification.requestPermission().catch(() => {});
      } catch (e) {
        // ignore
      }
    }
  }
}

function sendSystemNotification(title: string, targetRoute?: string) {
  if (typeof window !== 'undefined' && "Notification" in window) {
    if (Notification.permission === "granted") {
      try {
        const options: any = {
          body: "🚨 IMMEDIATE ATTENTION REQUIRED! Incoming Crave order/offer!",
          icon: "/favicon.ico",
          requireInteraction: true,
          tag: "crave-order-alert",
          renotify: true,
          vibrate: [500, 250, 500, 250, 500, 250, 500],
          silent: false
        };

        // Standard browser system notification with click navigation
        const notif = new Notification(title, options);
        notif.onclick = () => {
          try {
            window.focus();
          } catch (e) {}
          const route = targetRoute || '/restaurant';
          if ((window as any).__craveNavigate) {
            (window as any).__craveNavigate(route);
          } else {
            window.location.href = route;
          }
        };
      } catch (e) {
        console.warn("Notification trigger error:", e);
      }
    } else if (Notification.permission === "default") {
      requestNotificationPermission();
    }
  }

  // Device vibration API fallback for mobile phones
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([500, 250, 500, 250, 500, 250, 500]);
    } catch (e) {
      // ignore
    }
  }
}

function notifyNativeWrapperAlarm(active: boolean, title?: string, route?: string) {
  if (typeof window === 'undefined') return;
  try {
    const rnWebView = (window as any).ReactNativeWebView;
    if (rnWebView && typeof rnWebView.postMessage === 'function') {
      rnWebView.postMessage(
        JSON.stringify({
          type: active ? 'PLAY_ORDER_ALARM' : 'STOP_ORDER_ALARM',
          title: title || 'NEW CRAVE ORDER ALERT!',
          route: route || '/restaurant',
        })
      );
    }
  } catch {}
}

export function playOrderAlarm(messageTitle?: string, targetRoute?: string, sourceId = 'default') {
  const title = messageTitle || "NEW CRAVE ORDER ALERT!";
  const route = targetRoute || (title.toLowerCase().includes('driver') ? '/driver' : '/restaurant');
  const isNewSource = !activeAlarmSources.has(sourceId);
  activeAlarmSources.set(sourceId, { title, route });

  if (isNewSource || alarmInterval === null) {
    sendSystemNotification(title, route);
    lastNotificationTime = Date.now();
    notifyNativeWrapperAlarm(true, title, route);
  }

  emitAlarmState();

  if (alarmInterval !== null) return; // Alarm loop is already ringing

  const ringCycle = () => {
    if (activeAlarmSources.size === 0) {
      if (alarmInterval !== null) {
        clearInterval(alarmInterval);
        alarmInterval = null;
      }
      return;
    }

    playBeepNow();

    // Re-trigger system notification every 4 seconds to force lock screen chime and vibration on phone
    if (Date.now() - lastNotificationTime >= 4000) {
      const current = Array.from(activeAlarmSources.values()).pop();
      sendSystemNotification(current?.title || title, current?.route || route);
      lastNotificationTime = Date.now();
    }
  };

  ringCycle();
  alarmInterval = window.setInterval(ringCycle, 1400);
}

export function stopOrderAlarm(sourceId?: string) {
  if (sourceId) {
    if (!activeAlarmSources.has(sourceId)) return;
    activeAlarmSources.delete(sourceId);
  } else {
    activeAlarmSources.clear();
  }

  if (activeAlarmSources.size === 0) {
    if (alarmInterval !== null) {
      clearInterval(alarmInterval);
      alarmInterval = null;
    }
    if (fallbackAudioEl) {
      try {
        fallbackAudioEl.pause();
        fallbackAudioEl.currentTime = 0;
      } catch {}
    }
    audioBlocked = false;
    notifyNativeWrapperAlarm(false);
  }

  emitAlarmState();
}

export function isOrderAlarmAudioBlocked(): boolean {
  return audioBlocked && activeAlarmSources.size > 0;
}

export function playDriverArrivedChime() {
  try {
    const ctx = getAudioContext();
    if (ctx) {
      const playChime = () => {
        const now = ctx.currentTime;

        // Tone 1: High crisp doorbell chime (E5 - 659.25 Hz)
        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(659.25, now);
        gain1.gain.setValueAtTime(0.6, now);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.5);

        // Tone 2: Warm second chime (C5 - 523.25 Hz)
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(523.25, now + 0.22);
        gain2.gain.setValueAtTime(0.7, now + 0.22);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start(now + 0.22);
        osc2.stop(now + 0.9);
      };

      if (ctx.state === 'running') {
        playChime();
      } else {
        ctx.resume().then(() => {
          if (ctx.state === 'running') playChime();
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.error("Audio synth error:", err);
  }
}

export function sendCustomerArrivalNotification(orderId: string, deliveryPin?: string, driverName?: string) {
  const shortId = orderId.slice(-6).toUpperCase();
  const title = "🚗 Your Driver is Outside!";
  const pinSnippet = deliveryPin ? ` • PIN: ${deliveryPin}` : '';
  const driverText = driverName ? `${driverName} from The Crave` : 'Your Crave driver';
  const bodyText = `📍 ${driverText} has arrived with Order #${shortId}! Please meet them outside with your PIN${pinSnippet}.`;
  const targetRoute = `/track?orderId=${encodeURIComponent(orderId)}`;

  if (typeof window !== 'undefined' && "Notification" in window) {
    if (Notification.permission === "granted") {
      try {
        const notif = new Notification(title, {
          body: bodyText,
          icon: "/favicon.ico",
          badge: "/favicon.ico",
          requireInteraction: true,
          tag: `crave-driver-arrival-${orderId}`,
          renotify: true,
          vibrate: [400, 200, 400, 200, 800],
          silent: false
        } as any);

        notif.onclick = () => {
          try {
            window.focus();
          } catch (e) {}
          if ((window as any).__craveNavigate) {
            (window as any).__craveNavigate(targetRoute);
          } else {
            window.location.href = targetRoute;
          }
        };
      } catch (e) {
        console.warn("Arrival notification trigger error:", e);
      }
    } else if (Notification.permission === "default") {
      requestNotificationPermission();
    }
  }

  // Device vibration for mobile browsers
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([400, 200, 400, 200, 800]);
    } catch (e) {
      // ignore
    }
  }

  playDriverArrivedChime();
}
