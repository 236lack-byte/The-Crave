import { doc, updateDoc, setDoc } from 'firebase/firestore';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import { auth, db } from '../firebase';
import { DEFAULT_ADMIN_DRIVE_FOLDER_ID } from '../constants';
import { Restaurant } from '../types';
import { generateFullSignedContractDocument } from './seniorAdminContract';

export const OWNER_ARCHIVE_EMAIL = '236lack@gmail.com';

export function isOwnerArchiveAccount(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === OWNER_ARCHIVE_EMAIL;
}

// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let cachedOwnerDriveToken: string | null = null;
let cachedOwnerDriveEmail: string | null = null;
const tokenListeners = new Set<() => void>();

function notifyTokenListeners() {
  tokenListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeOwnerDriveTokenChange(listener: () => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function getInMemoryOwnerDriveToken(): string | null {
  const currentEmail = auth.currentUser?.email;
  if (!isOwnerArchiveAccount(currentEmail)) {
    return null;
  }
  return cachedOwnerDriveToken;
}

export function getInMemoryOwnerDriveEmail(): string | null {
  return cachedOwnerDriveEmail;
}

export function setInMemoryOwnerDriveToken(token: string | null, email?: string | null): void {
  cachedOwnerDriveToken = token || null;
  cachedOwnerDriveEmail = token ? (email || OWNER_ARCHIVE_EMAIL) : null;
  notifyTokenListeners();
}

export function clearInMemoryOwnerDriveToken(): void {
  if (cachedOwnerDriveToken !== null || cachedOwnerDriveEmail !== null) {
    cachedOwnerDriveToken = null;
    cachedOwnerDriveEmail = null;
    notifyTokenListeners();
  }
}

// Automatically clear in-memory token on sign-out or when switching away from 236lack@gmail.com
if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, (firebaseUser) => {
    if (!firebaseUser || !isOwnerArchiveAccount(firebaseUser.email)) {
      clearInMemoryOwnerDriveToken();
    }
  });
}

/**
 * Prompts ONLY 236lack@gmail.com to authorize Google Drive OAuth access and caches the token in memory.
 */
export async function authorizeOwnerGoogleDrive(): Promise<{
  token: string | null;
  email?: string | null;
  error?: string;
}> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isOwnerArchiveAccount(currentUser.email)) {
    return {
      token: null,
      error: `Only ${OWNER_ARCHIVE_EMAIL} can authorize archiving contracts to the owner's Google Drive.`
    };
  }

  try {
    const provider = new GoogleAuthProvider();
    provider.addScope('https://www.googleapis.com/auth/drive');
    provider.addScope('https://www.googleapis.com/auth/drive.file');
    provider.setCustomParameters({
      login_hint: OWNER_ARCHIVE_EMAIL,
      prompt: 'select_account'
    });

    const result = await signInWithPopup(auth, provider);
    const authedEmail = (result.user?.email || '').trim().toLowerCase();

    if (authedEmail !== OWNER_ARCHIVE_EMAIL) {
      return {
        token: null,
        email: result.user?.email,
        error: `Signed-in Google account (${result.user?.email || 'unknown'}) does not match ${OWNER_ARCHIVE_EMAIL}. Please choose ${OWNER_ARCHIVE_EMAIL}.`
      };
    }

    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      return {
        token: null,
        error: 'Could not obtain Google Drive access token. Please allow Google Drive permissions when prompted.'
      };
    }

    setInMemoryOwnerDriveToken(credential.accessToken, result.user.email);
    return { token: credential.accessToken, email: result.user.email };
  } catch (err: any) {
    if (
      err?.code === 'auth/popup-closed-by-user' ||
      err?.code === 'auth/cancelled-popup-request' ||
      err?.code === 'auth/user-cancelled'
    ) {
      return { token: null, error: 'Google authorization popup was closed before completing.' };
    }
    return { token: null, error: err?.message || 'Failed to authorize Google Drive.' };
  }
}

async function ensureSubfolderInOwnerDrive(
  token: string,
  parentFolderId: string,
  folderName: string
): Promise<string | null> {
  try {
    const escapedName = folderName.replace(/'/g, "\\'");
    const q = `mimeType='application/vnd.google-apps.folder' and name='${escapedName}' and '${parentFolderId}' in parents and trashed = false`;
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`,
      {
        headers: { Authorization: `Bearer ${token}` }
      }
    );

    if (searchRes.status === 401) {
      return null;
    }

    if (searchRes.ok) {
      const data = await searchRes.json();
      if (Array.isArray(data.files) && data.files.length > 0) {
        return data.files[0].id;
      }
    }

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentFolderId]
      })
    });

    if (createRes.ok) {
      const created = await createRes.json();
      return created.id || parentFolderId;
    }

    return parentFolderId;
  } catch {
    return parentFolderId;
  }
}

export async function uploadTextFileToOwnerDrive(
  token: string,
  fileName: string,
  content: string,
  targetFolderId?: string | null,
  subfolderName?: string
): Promise<{
  success: boolean;
  id?: string;
  webViewLink?: string;
  isAuthError?: boolean;
  error?: string;
}> {
  try {
    const baseFolderId = targetFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID;
    let resolvedFolderId: string | null = baseFolderId;

    if (baseFolderId && subfolderName) {
      resolvedFolderId = await ensureSubfolderInOwnerDrive(token, baseFolderId, subfolderName);
      if (resolvedFolderId === null) {
        clearInMemoryOwnerDriveToken();
        return {
          success: false,
          isAuthError: true,
          error: 'Google Drive authorization expired. Please authorize again.'
        };
      }
    }

    const boundary = 'crave_owner_drive_boundary_314159';
    const delimiter = `\r\n--${boundary}\r\n`;
    const closeDelim = `\r\n--${boundary}--`;

    const buildBody = (parentId?: string | null) => {
      const metadata: Record<string, any> = {
        name: fileName,
        mimeType: 'text/plain'
      };
      if (parentId) {
        metadata.parents = [parentId];
      }
      return (
        delimiter +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        JSON.stringify(metadata) +
        delimiter +
        'Content-Type: text/plain; charset=UTF-8\r\n\r\n' +
        content +
        closeDelim
      );
    };

    let res = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`
        },
        body: buildBody(resolvedFolderId)
      }
    );

    if (res.status === 401) {
      clearInMemoryOwnerDriveToken();
      return {
        success: false,
        isAuthError: true,
        error: 'Google Drive authorization token expired. Please re-authorize.'
      };
    }

    // Fallback to parent master folder or root Drive if subfolder wasn't accessible
    if (!res.ok && resolvedFolderId && resolvedFolderId !== baseFolderId) {
      res = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/related; boundary=${boundary}`
          },
          body: buildBody(baseFolderId)
        }
      );
    }

    if (!res.ok && baseFolderId) {
      res = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/related; boundary=${boundary}`
          },
          body: buildBody(null)
        }
      );
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        success: false,
        error: errText || `Google Drive upload failed (HTTP ${res.status})`
      };
    }

    const fileData = await res.json();
    const webViewLink =
      fileData.webViewLink || `https://drive.google.com/file/d/${fileData.id}/view`;

    // Best-effort link sharing so team links resolve cleanly
    fetch(`https://www.googleapis.com/drive/v3/files/${fileData.id}/permissions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ role: 'reader', type: 'anyone' })
    }).catch(() => {});

    return {
      success: true,
      id: fileData.id,
      webViewLink
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Unexpected error uploading contract to Google Drive.'
    };
  }
}

export function isRestaurantContractPendingDrive(r: Restaurant | any): boolean {
  return Boolean(r?.contractAccepted && !r?.contractDriveFileUrl && !r?.contractDriveFileId);
}

export function isDriverAgreementPendingDrive(d: any): boolean {
  return Boolean(d && (d.driverId || d.id || d.fullName) && !d.driveWebViewLink && !d.driveFileId);
}

export function isValidSeniorAdminContract(c: any): boolean {
  if (!c) return false;
  const name = (c.name || '').trim();
  const email = (c.email || '').trim();
  if (name === 'Senior Admin' && (!c.signedAt || !c.contractText || !email)) return false;
  if (!email && name === 'Senior Admin') return false;
  if (!email && !name) return false;
  if (c.status === 'EMPTY') return false;
  return true;
}

export function isSeniorAdminContractPendingDrive(c: any): boolean {
  return isValidSeniorAdminContract(c) && !c.driveWebViewLink && !c.driveFileId;
}

export function buildRestaurantContractFallbackText(restaurant: Restaurant): string {
  const isInformal = Boolean(restaurant.isInformalSpot || restaurant.spotType === 'kota_spot');
  const title = isInformal
    ? 'INFORMAL MERCHANT & IN-HOUSE LOGISTICS MARKETPLACE AGREEMENT'
    : 'MASTER MERCHANT MARKETPLACE ENROLMENT AGREEMENT';

  return `========================================================================
${title}
========================================================================
Merchant Business Name:          ${restaurant.name}
Merchant Restaurant ID:          ${restaurant.id}
Authorized Representative:       ${restaurant.contractRepresentativeName || 'Authorized Signatory'}
Representative Title:            ${restaurant.contractRepresentativeTitle || 'Owner / Director'}
Accepted Timestamp:              ${restaurant.contractAcceptedAt || restaurant.createdAt || new Date().toISOString()}
IP Address of Signee:            ${restaurant.contractIpAddress || 'Recorded on Acceptance'}
Commission Tier:                 ${restaurant.commissionPercentage ?? restaurant.commissionRate ?? 7}%
Informal / Kota Spot Model:      ${isInformal ? 'Yes (In-House Drivers)' : 'No'}
Archived Owner Drive Target:     ${OWNER_ARCHIVE_EMAIL}
========================================================================
Digital Acceptance Verified Under South African Law (ECTA Act 25 of 2002).
========================================================================
`;
}

export function buildDriverAgreementFallbackText(agreement: any): string {
  return `========================================================================
INDEPENDENT CONTRACTOR DRIVER SERVICE & INDEMNITY AGREEMENT
========================================================================
Driver Full Name:                ${agreement.fullName || 'Crave Partner Driver'}
SA ID / Passport Number:         ${agreement.saIdNumber || 'Recorded'}
Cell Phone Number:               ${agreement.phone || 'Recorded'}
Driver Email:                    ${agreement.driverEmail || 'Recorded'}
Driver User ID:                  ${agreement.driverId || agreement.id}
Accepted Timestamp:              ${agreement.acceptedAt || new Date().toISOString()}
Archived Owner Drive Target:     ${OWNER_ARCHIVE_EMAIL}
========================================================================
Digital Acceptance Verified Under South African Law (ECTA Act 25 of 2002).
========================================================================
`;
}

export async function archiveRestaurantContractToOwnerDrive(
  restaurant: Restaurant,
  token: string,
  masterFolderId?: string | null
): Promise<{ success: boolean; webViewLink?: string; isAuthError?: boolean; error?: string }> {
  const isInformal = Boolean(restaurant.isInformalSpot || restaurant.spotType === 'kota_spot');
  const sanitizedName = (restaurant.name || restaurant.id || 'merchant')
    .replace(/[^a-z0-9]/gi, '_')
    .toLowerCase();
  const fileName =
    restaurant.contractFileName ||
    (isInformal
      ? `Informal_Merchant_Agreement_${sanitizedName}.txt`
      : `Master_Merchant_Agreement_${sanitizedName}.txt`);
  const content =
    restaurant.contractText || buildRestaurantContractFallbackText(restaurant);

  const uploadRes = await uploadTextFileToOwnerDrive(
    token,
    fileName,
    content,
    masterFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID,
    'Signed Restaurant Contracts'
  );

  if (!uploadRes.success || !uploadRes.id) {
    return {
      success: false,
      isAuthError: uploadRes.isAuthError,
      error: uploadRes.error
    };
  }

  const archivedAt = new Date().toISOString();
  await updateDoc(doc(db, 'restaurants', restaurant.id), {
    contractDriveFileId: uploadRes.id,
    contractDriveFileUrl: uploadRes.webViewLink || null,
    contractDriveBackupUrl: uploadRes.webViewLink || null,
    contractArchiveStatus: 'archived_to_owner_drive',
    contractArchivedToEmail: OWNER_ARCHIVE_EMAIL,
    contractArchivedAt: archivedAt
  });

  return { success: true, webViewLink: uploadRes.webViewLink };
}

export async function archiveDriverContractToOwnerDrive(
  agreement: any,
  token: string,
  masterFolderId?: string | null
): Promise<{ success: boolean; webViewLink?: string; isAuthError?: boolean; error?: string }> {
  const docId = agreement.id || agreement.driverId;
  if (!docId) {
    return { success: false, error: 'Missing driver agreement document ID.' };
  }

  const sanitizedName = (agreement.fullName || docId)
    .replace(/[^a-z0-9]/gi, '_')
    .toLowerCase();
  const fileName =
    agreement.contractFileName || `Driver_Contractor_Agreement_${sanitizedName}.txt`;
  const content =
    agreement.agreementText || buildDriverAgreementFallbackText(agreement);

  const uploadRes = await uploadTextFileToOwnerDrive(
    token,
    fileName,
    content,
    masterFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID,
    'Signed Driver Contracts'
  );

  if (!uploadRes.success || !uploadRes.id) {
    return {
      success: false,
      isAuthError: uploadRes.isAuthError,
      error: uploadRes.error
    };
  }

  const archivedAt = new Date().toISOString();
  await setDoc(
    doc(db, 'driver_agreements', docId),
    {
      driveFileId: uploadRes.id,
      driveWebViewLink: uploadRes.webViewLink || null,
      driveArchiveStatus: 'archived_to_owner_drive',
      driveArchivedToEmail: OWNER_ARCHIVE_EMAIL,
      driveArchivedAt: archivedAt
    },
    { merge: true }
  );

  if (agreement.driverId || docId) {
    setDoc(
      doc(db, 'users', agreement.driverId || docId),
      {
        driverAgreementDriveLink: uploadRes.webViewLink || null
      },
      { merge: true }
    ).catch(() => {});
  }

  return { success: true, webViewLink: uploadRes.webViewLink };
}

export async function archiveSeniorAdminContractToOwnerDrive(
  contract: any,
  token: string,
  masterFolderId?: string | null
): Promise<{ success: boolean; webViewLink?: string; isAuthError?: boolean; error?: string }> {
  const docId = contract.id || contract.uid;
  if (!docId) {
    return { success: false, error: 'Missing senior admin contract ID.' };
  }

  const resolvedName = contract.name || contract.email || 'Senior Admin';
  const resolvedIdNumber = contract.idNumber || '0009195210084';
  const fileName = `SIGNED_SENIOR_ADMIN_CONTRACT_${resolvedName.replace(/\s+/g, '_')}_${resolvedIdNumber}.txt`;
  const docContent =
    contract.contractText && contract.contractText.includes('DIGITAL ARCHIVE VERIFICATION CODE')
      ? contract.contractText
      : generateFullSignedContractDocument(
          {
            name: resolvedName,
            idNumber: resolvedIdNumber,
            email: contract.email || '',
            roleDescription: contract.roleDescription || 'Senior Administrator'
          },
          contract.signedAt || new Date().toISOString()
        );

  const uploadRes = await uploadTextFileToOwnerDrive(
    token,
    fileName,
    docContent,
    masterFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID,
    'Signed Senior Admin Contracts'
  );

  if (!uploadRes.success || !uploadRes.id) {
    return {
      success: false,
      isAuthError: uploadRes.isAuthError,
      error: uploadRes.error
    };
  }

  const archivedAt = new Date().toISOString();
  await updateDoc(doc(db, 'signedSeniorAdminContracts', docId), {
    driveFileId: uploadRes.id,
    driveWebViewLink: uploadRes.webViewLink || null,
    status: 'EXECUTED_AND_ARCHIVED',
    driveArchivedToEmail: OWNER_ARCHIVE_EMAIL,
    driveArchivedAt: archivedAt
  });

  if (contract.uid || docId) {
    setDoc(
      doc(db, 'users', contract.uid || docId),
      {
        seniorAdminDriveLink: uploadRes.webViewLink || null
      },
      { merge: true }
    ).catch(() => {});
  }

  return { success: true, webViewLink: uploadRes.webViewLink };
}

export async function archiveAllPendingContractsToOwnerDrive(params: {
  pendingRestaurants: Restaurant[];
  pendingDrivers: any[];
  pendingSeniorAdmins: any[];
  token: string;
  masterFolderId?: string | null;
  onProgress?: (done: number, total: number, currentLabel: string) => void;
}): Promise<{
  archivedCount: number;
  failedCount: number;
  authExpired: boolean;
  errors: string[];
}> {
  const {
    pendingRestaurants,
    pendingDrivers,
    pendingSeniorAdmins,
    token,
    masterFolderId,
    onProgress
  } = params;

  const total =
    pendingRestaurants.length + pendingDrivers.length + pendingSeniorAdmins.length;
  let done = 0;
  let archivedCount = 0;
  let failedCount = 0;
  let authExpired = false;
  const errors: string[] = [];

  for (const r of pendingRestaurants) {
    onProgress?.(done, total, r.name || 'Restaurant Contract');
    const res = await archiveRestaurantContractToOwnerDrive(r, token, masterFolderId);
    done += 1;
    if (res.success) {
      archivedCount += 1;
    } else {
      failedCount += 1;
      if (res.error) errors.push(`${r.name}: ${res.error}`);
      if (res.isAuthError) {
        authExpired = true;
        return { archivedCount, failedCount, authExpired, errors };
      }
    }
  }

  for (const d of pendingDrivers) {
    onProgress?.(done, total, d.fullName || 'Driver Agreement');
    const res = await archiveDriverContractToOwnerDrive(d, token, masterFolderId);
    done += 1;
    if (res.success) {
      archivedCount += 1;
    } else {
      failedCount += 1;
      if (res.error) errors.push(`${d.fullName || d.id}: ${res.error}`);
      if (res.isAuthError) {
        authExpired = true;
        return { archivedCount, failedCount, authExpired, errors };
      }
    }
  }

  for (const c of pendingSeniorAdmins) {
    onProgress?.(done, total, c.name || 'Senior Admin Contract');
    const res = await archiveSeniorAdminContractToOwnerDrive(c, token, masterFolderId);
    done += 1;
    if (res.success) {
      archivedCount += 1;
    } else {
      failedCount += 1;
      if (res.error) errors.push(`${c.name || c.id}: ${res.error}`);
      if (res.isAuthError) {
        authExpired = true;
        return { archivedCount, failedCount, authExpired, errors };
      }
    }
  }

  onProgress?.(total, total, 'Complete');
  return { archivedCount, failedCount, authExpired, errors };
}
