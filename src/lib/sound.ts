// Web Audio API Sound & Notification Alarm Manager

let audioCtx: AudioContext | null = null;
let alarmInterval: number | null = null;
let lastNotificationTime = 0;

if (typeof window !== 'undefined') {
  const unlockAudio = () => {
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    } else if (!audioCtx) {
      getAudioContext();
    }
  };
  window.addEventListener('click', unlockAudio, { passive: true });
  window.addEventListener('touchstart', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });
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

function getAudioContext(): AudioContext | null {
  try {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioContextClass) {
        audioCtx = new AudioContextClass();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch (err) {
    console.warn("Could not instantiate AudioContext:", err);
    return null;
  }
}

function sendSystemNotification(title: string) {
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

        // Try standard notification
        new Notification(title, options);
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

export function playOrderAlarm(messageTitle?: string) {
  const title = messageTitle || "NEW CRAVE ORDER ALERT!";
  
  // Send immediate OS notification
  sendSystemNotification(title);
  lastNotificationTime = Date.now();

  if (alarmInterval !== null) return; // Alarm is already ringing

  const ringBeep = () => {
    try {
      const ctx = getAudioContext();
      if (ctx) {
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
    } catch (err) {
      console.error("Audio synth error:", err);
    }

    // Re-trigger system notification every 4 seconds to force lock screen chime and vibration on phone
    if (Date.now() - lastNotificationTime >= 4000) {
      sendSystemNotification(title);
      lastNotificationTime = Date.now();
    }
  };

  ringBeep();
  alarmInterval = window.setInterval(ringBeep, 1400);
}

export function stopOrderAlarm() {
  if (alarmInterval !== null) {
    clearInterval(alarmInterval);
    alarmInterval = null;
  }
}

