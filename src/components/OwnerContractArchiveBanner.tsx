import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, query } from 'firebase/firestore';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, FileText, Folder, Loader2, X, AlertCircle } from 'lucide-react';
import { db, useAuth } from '../firebase';
import { DEFAULT_ADMIN_DRIVE_FOLDER_ID } from '../constants';
import { Restaurant } from '../types';
import {
  OWNER_ARCHIVE_EMAIL,
  archiveAllPendingContractsToOwnerDrive,
  authorizeOwnerGoogleDrive,
  getInMemoryOwnerDriveToken,
  isDriverAgreementPendingDrive,
  isOwnerArchiveAccount,
  isRestaurantContractPendingDrive,
  isSeniorAdminContractPendingDrive,
  subscribeOwnerDriveTokenChange
} from '../utils/ownerContractDriveArchive';

export default function OwnerContractArchiveBanner() {
  const { user } = useAuth();
  const isOwnerDriveUser = isOwnerArchiveAccount(user?.email);

  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [driverAgreements, setDriverAgreements] = useState<any[]>([]);
  const [seniorContracts, setSeniorContracts] = useState<any[]>([]);
  const [masterFolderId, setMasterFolderId] = useState<string>(DEFAULT_ADMIN_DRIVE_FOLDER_ID);
  const [hasOwnerToken, setHasOwnerToken] = useState<boolean>(() => Boolean(getInMemoryOwnerDriveToken()));

  const [dismissedCountKey, setDismissedCountKey] = useState<string | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const syncToken = () => setHasOwnerToken(Boolean(getInMemoryOwnerDriveToken()));
    syncToken();
    return subscribeOwnerDriveTokenChange(syncToken);
  }, []);

  useEffect(() => {
    if (!isOwnerDriveUser) {
      setRestaurants([]);
      setDriverAgreements([]);
      setSeniorContracts([]);
      return;
    }

    const unsubRestaurants = onSnapshot(
      query(collection(db, 'restaurants')),
      (snap) => {
        setRestaurants(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Restaurant)));
      },
      (err) => console.warn('Owner archive restaurants listener notice:', err)
    );

    const unsubDrivers = onSnapshot(
      query(collection(db, 'driver_agreements')),
      (snap) => {
        setDriverAgreements(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn('Owner archive driver agreements listener notice:', err)
    );

    const unsubSenior = onSnapshot(
      query(collection(db, 'signedSeniorAdminContracts')),
      (snap) => {
        setSeniorContracts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn('Owner archive senior contracts listener notice:', err)
    );

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'business'),
      (snap) => {
        if (snap.exists() && snap.data()?.adminDriveFolderId) {
          setMasterFolderId(snap.data().adminDriveFolderId);
        }
      },
      () => {}
    );

    return () => {
      unsubRestaurants();
      unsubDrivers();
      unsubSenior();
      unsubSettings();
    };
  }, [isOwnerDriveUser]);

  const pendingRestaurants = useMemo(
    () => restaurants.filter(isRestaurantContractPendingDrive),
    [restaurants]
  );
  const pendingDrivers = useMemo(
    () => driverAgreements.filter(isDriverAgreementPendingDrive),
    [driverAgreements]
  );
  const pendingSeniorAdmins = useMemo(
    () => seniorContracts.filter(isSeniorAdminContractPendingDrive),
    [seniorContracts]
  );

  const totalPending =
    pendingRestaurants.length + pendingDrivers.length + pendingSeniorAdmins.length;

  const batchKey = `${pendingRestaurants.length}-${pendingDrivers.length}-${pendingSeniorAdmins.length}`;

  if (!isOwnerDriveUser) {
    return null;
  }

  const shouldShow =
    totalPending > 0 && dismissedCountKey !== batchKey || Boolean(statusMessage);

  if (!shouldShow) {
    return null;
  }

  const handleAuthorizeAndArchive = async () => {
    setStatusMessage(null);
    setIsArchiving(true);
    setProgressText('Checking Google Drive authorization...');

    try {
      let token = getInMemoryOwnerDriveToken();
      if (!token) {
        const authRes = await authorizeOwnerGoogleDrive();
        if (!authRes.token) {
          setStatusMessage({
            type: 'error',
            text: authRes.error || `Please authorize ${OWNER_ARCHIVE_EMAIL} to save contracts to Google Drive.`
          });
          setIsArchiving(false);
          setProgressText(null);
          return;
        }
        token = authRes.token;
      }

      const result = await archiveAllPendingContractsToOwnerDrive({
        pendingRestaurants,
        pendingDrivers,
        pendingSeniorAdmins,
        token,
        masterFolderId,
        onProgress: (done, total, label) => {
          setProgressText(`Saving ${Math.min(done + 1, total)} of ${total}: ${label}`);
        }
      });

      if (result.authExpired) {
        setStatusMessage({
          type: 'error',
          text: 'Google Drive session expired. Click again to re-authorize 236lack@gmail.com.'
        });
      } else if (result.failedCount > 0) {
        setStatusMessage({
          type: 'error',
          text: `Saved ${result.archivedCount} contract(s); ${result.failedCount} failed (${result.errors[0] || 'retry needed'}).`
        });
      } else if (result.archivedCount > 0) {
        setStatusMessage({
          type: 'success',
          text: `Saved ${result.archivedCount} signed contract(s) into ${OWNER_ARCHIVE_EMAIL}'s Google Drive.`
        });
        setTimeout(() => {
          setStatusMessage(null);
        }, 6000);
      }
    } catch (err: any) {
      setStatusMessage({
        type: 'error',
        text: err?.message || 'Failed to archive pending contracts.'
      });
    } finally {
      setIsArchiving(false);
      setProgressText(null);
    }
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.96 }}
        className="fixed bottom-4 left-4 z-[9980] w-[calc(100vw-2rem)] max-w-sm bg-stone-950/95 border border-teal-500/40 text-white rounded-2xl p-4 shadow-2xl backdrop-blur-md text-left"
      >
        <div className="flex items-start justify-between gap-3 mb-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-400 shrink-0">
              <Folder size={18} />
            </div>
            <div>
              <h4 className="text-xs font-extrabold text-white leading-tight">
                Signed Contracts Ready for Google Drive
              </h4>
              <p className="text-[10px] text-stone-400 mt-0.5">
                Archive strictly to <span className="text-teal-300 font-semibold">{OWNER_ARCHIVE_EMAIL}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setDismissedCountKey(batchKey);
              setStatusMessage(null);
            }}
            className="text-stone-400 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Dismiss contract archive prompt"
          >
            <X size={14} />
          </button>
        </div>

        {totalPending > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-300 bg-white/5 border border-white/10 rounded-xl px-3 py-2 mb-3">
            <FileText size={13} className="text-amber-400 shrink-0" />
            <span>
              <strong>{totalPending}</strong> unsigned-to-Drive contract{totalPending === 1 ? '' : 's'}:{' '}
              {[
                pendingRestaurants.length > 0 ? `${pendingRestaurants.length} Restaurant` : '',
                pendingDrivers.length > 0 ? `${pendingDrivers.length} Driver` : '',
                pendingSeniorAdmins.length > 0 ? `${pendingSeniorAdmins.length} Senior Admin` : ''
              ]
                .filter(Boolean)
                .join(', ')}
            </span>
          </div>
        )}

        {progressText && (
          <div className="text-[11px] text-teal-300 font-medium flex items-center gap-2 mb-3">
            <Loader2 size={13} className="animate-spin shrink-0" />
            <span className="truncate">{progressText}</span>
          </div>
        )}

        {statusMessage && (
          <div
            className={`text-[11px] rounded-xl px-3 py-2 mb-3 flex items-start gap-2 border ${
              statusMessage.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/15 border-red-500/30 text-red-300'
            }`}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
            ) : (
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {totalPending > 0 && (
          <button
            type="button"
            disabled={isArchiving}
            onClick={handleAuthorizeAndArchive}
            className="w-full h-10 px-4 rounded-xl bg-white hover:bg-stone-100 text-[#1f1f1f] border border-[#747775]/40 font-semibold text-xs flex items-center justify-center gap-2.5 shadow-sm transition-all disabled:opacity-60 cursor-pointer"
          >
            {isArchiving ? (
              <>
                <Loader2 size={15} className="animate-spin text-teal-700" />
                <span>Archiving Contracts...</span>
              </>
            ) : (
              <>
                <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" className="w-4 h-4 shrink-0">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>
                  {hasOwnerToken
                    ? `Save ${totalPending} Contract${totalPending === 1 ? '' : 's'} to My Google Drive`
                    : `Authorize Google Drive & Save (${totalPending})`}
                </span>
              </>
            )}
          </button>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
