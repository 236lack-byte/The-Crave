import FingerprintJS from '@fingerprintjs/fingerprintjs';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';

let fpPromise: Promise<any> | null = null;

export async function getDeviceFingerprint(): Promise<string> {
  try {
    if (typeof window !== 'undefined') {
      if (!fpPromise) {
        fpPromise = FingerprintJS.load();
      }
      const fp = await fpPromise;
      const result = await fp.get();
      if (result && result.visitorId) {
        return result.visitorId;
      }
    }
  } catch (err) {
    console.warn('FingerprintJS initialization/load warning:', err);
  }

  // Fallback persistent unique device ID in localStorage
  if (typeof window !== 'undefined') {
    let fallbackId = localStorage.getItem('crave_fallback_device_id');
    if (!fallbackId) {
      fallbackId = 'dev_' + Math.random().toString(36).substring(2, 15) + '_' + Date.now().toString(36);
      localStorage.setItem('crave_fallback_device_id', fallbackId);
    }
    return fallbackId;
  }
  return 'unknown_device';
}

export interface WelcomeCreditsResult {
  creditsToAssign: number;
  deviceAlreadyClaimed: boolean;
  visitorId: string;
  reason?: string;
}

function sanitizeEmailDocKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9_@.-]/g, '_');
}

/**
 * Registers a user's device & email in Firestore as having claimed/used welcome credits.
 */
export async function registerClaimedUser(userUid: string, userEmail?: string): Promise<void> {
  const visitorId = await getDeviceFingerprint();
  const now = new Date().toISOString();

  if (typeof window !== 'undefined') {
    localStorage.setItem(`crave_welcome_claimed_${visitorId}`, 'true');
    localStorage.setItem('crave_welcome_claimed_global', 'true');
    if (userEmail) {
      localStorage.setItem(`crave_welcome_claimed_email_${userEmail.toLowerCase()}`, 'true');
    }
  }

  try {
    // 1. Register device
    const deviceRef = doc(db, 'claimed_devices', visitorId);
    await setDoc(deviceRef, {
      visitorId,
      claimedByUid: userUid,
      claimedByEmail: userEmail || '',
      claimedAt: now
    }, { merge: true });

    // 2. Register email
    if (userEmail && userEmail.trim() !== '') {
      const emailKey = sanitizeEmailDocKey(userEmail);
      const emailRef = doc(db, 'claimed_emails', emailKey);
      await setDoc(emailRef, {
        email: userEmail.toLowerCase(),
        claimedByUid: userUid,
        visitorId,
        claimedAt: now
      }, { merge: true });
    }
  } catch (err) {
    console.warn('Error registering claimed device/email in Firestore:', err);
  }
}

export interface DeviceTelemetry {
  screenResolution: string | null;
  colorDepth: number | null;
  localStorageCapable: boolean;
  hardwareConcurrency: number | null;
  canvasRendering: string | null;
  platform: string | null;
  language: string | null;
  hasPersistentCookies: boolean;
  adBlockerDetected: boolean;
  timezone: string | null;
  userAgent: string | null;
}

/**
 * Gathers complete browser and device telemetry for Security Gateway auditing
 */
export function collectDeviceTelemetry(): DeviceTelemetry {
  if (typeof window === 'undefined') {
    return {
      screenResolution: null,
      colorDepth: null,
      localStorageCapable: false,
      hardwareConcurrency: null,
      canvasRendering: null,
      platform: null,
      language: null,
      hasPersistentCookies: false,
      adBlockerDetected: false,
      timezone: null,
      userAgent: null
    };
  }

  let localStorageCapable = false;
  try {
    localStorage.setItem('crave_test_ls', '1');
    localStorage.removeItem('crave_test_ls');
    localStorageCapable = true;
  } catch {
    localStorageCapable = false;
  }

  let canvasData: string | null = null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 150;
    canvas.height = 30;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.textBaseline = 'top';
      ctx.font = '14px "Arial"';
      ctx.fillStyle = '#f60';
      ctx.fillRect(125, 1, 62, 20);
      ctx.fillStyle = '#069';
      ctx.fillText('TheCrave.co.za Security Gateway', 2, 15);
      canvasData = canvas.toDataURL().slice(-64);
    }
  } catch {
    canvasData = null;
  }

  // Check persistent structural cookies
  let hasPersistentCookies = false;
  try {
    hasPersistentCookies = Boolean(document.cookie && document.cookie.length > 0);
  } catch {
    hasPersistentCookies = false;
  }

  // Check ad blocker presence payload
  let adBlockerDetected = false;
  try {
    const testElem = document.createElement('div');
    testElem.className = 'adsbox ad-banner google-ad sponsored-content';
    testElem.style.position = 'absolute';
    testElem.style.left = '-9999px';
    document.body.appendChild(testElem);
    if (testElem.offsetHeight === 0 || window.getComputedStyle(testElem).display === 'none') {
      adBlockerDetected = true;
    }
    document.body.removeChild(testElem);
  } catch {
    adBlockerDetected = false;
  }

  const screenResolution = window.screen ? `${window.screen.width}x${window.screen.height}` : null;
  const colorDepth = window.screen ? window.screen.colorDepth : null;
  const hardwareConcurrency = navigator.hardwareConcurrency || null;
  const platform = navigator.platform || null;
  const language = navigator.language || null;
  const userAgent = navigator.userAgent || null;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;

  return {
    screenResolution,
    colorDepth,
    localStorageCapable,
    hardwareConcurrency,
    canvasRendering: canvasData,
    platform,
    language,
    hasPersistentCookies,
    adBlockerDetected,
    timezone,
    userAgent
  };
}

/**
 * Checks FingerprintJS & Firestore device/email registry & Security Gateway AI telemetry audit
 * to determine if this device or email is authorized to claim the 5 free welcome Crave Credits.
 */
export async function determineWelcomeCredits(userUid: string, userEmail?: string): Promise<WelcomeCreditsResult> {
  const visitorId = await getDeviceFingerprint();
  const cleanEmail = userEmail ? userEmail.trim().toLowerCase() : '';

  // 1. Local storage check
  if (typeof window !== 'undefined') {
    const localSpecificClaim = localStorage.getItem(`crave_welcome_claimed_${visitorId}`);
    const localGlobalClaim = localStorage.getItem('crave_welcome_claimed_global');
    const localEmailClaim = cleanEmail ? localStorage.getItem(`crave_welcome_claimed_email_${cleanEmail}`) : null;
    
    if (localSpecificClaim === 'true' || localGlobalClaim === 'true' || localEmailClaim === 'true') {
      return { creditsToAssign: 0, deviceAlreadyClaimed: true, visitorId, reason: 'Device or email previously registered in local session.' };
    }
  }

  try {
    // 2. Check Firestore device registry
    const deviceRef = doc(db, 'claimed_devices', visitorId);
    const deviceSnap = await getDoc(deviceRef);

    if (deviceSnap.exists()) {
      if (typeof window !== 'undefined') {
        localStorage.setItem(`crave_welcome_claimed_${visitorId}`, 'true');
        localStorage.setItem('crave_welcome_claimed_global', 'true');
      }
      return { creditsToAssign: 0, deviceAlreadyClaimed: true, visitorId, reason: 'Device fingerprint exists in global anti-abuse registry.' };
    }

    // 3. Check Firestore email registry
    if (cleanEmail) {
      const emailKey = sanitizeEmailDocKey(cleanEmail);
      const emailRef = doc(db, 'claimed_emails', emailKey);
      const emailSnap = await getDoc(emailRef);

      if (emailSnap.exists()) {
        if (typeof window !== 'undefined') {
          localStorage.setItem(`crave_welcome_claimed_email_${cleanEmail}`, 'true');
          localStorage.setItem('crave_welcome_claimed_global', 'true');
        }
        return { creditsToAssign: 0, deviceAlreadyClaimed: true, visitorId, reason: 'Account email exists in global anti-abuse registry.' };
      }
    }

    // 4. Security Gateway Telemetry Audit Evaluation
    const telemetry = collectDeviceTelemetry();
    try {
      const auditRes = await fetch('/api/security/audit-telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userUid,
          userEmail: cleanEmail,
          visitorId,
          telemetry
        })
      });

      if (auditRes.ok) {
        const auditData = await auditRes.json();
        if (auditData.promo_eligible === false) {
          console.warn('[Security Gateway] Promotion denied:', auditData.customer_facing_reason);
          return {
            creditsToAssign: 0,
            deviceAlreadyClaimed: true,
            visitorId,
            reason: auditData.customer_facing_reason || 'Device verification required.'
          };
        }
      }
    } catch (auditErr) {
      console.warn('[Security Gateway] Audit endpoint call warning:', auditErr);
    }

    // 5. Register brand new device & email claim in Firestore
    await registerClaimedUser(userUid, cleanEmail);

    return { creditsToAssign: 5, deviceAlreadyClaimed: false, visitorId };
  } catch (err) {
    console.warn('Error checking welcome credits in Firestore:', err);
    if (typeof window !== 'undefined' && localStorage.getItem('crave_welcome_claimed_global') === 'true') {
      return { creditsToAssign: 0, deviceAlreadyClaimed: true, visitorId, reason: 'Global anti-abuse fallback flag active.' };
    }
    return { creditsToAssign: 0, deviceAlreadyClaimed: true, visitorId, reason: 'Safety verification active.' };
  }
}

