import React, { useState, useEffect } from 'react';
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup 
} from 'firebase/auth';
import { 
  doc, 
  updateDoc, 
  collection, 
  query, 
  where, 
  getDocs,
  getDoc
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { Restaurant } from '../types';
import { useNavigate } from 'react-router-dom';
import { 
  FileText, 
  ShieldCheck, 
  CheckCircle, 
  Folder, 
  Search, 
  Loader2, 
  AlertTriangle, 
  LogOut, 
  Check, 
  ExternalLink,
  ChevronRight,
  Info,
  ArrowLeft
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface RestaurantAgreementGateProps {
  restaurant: Restaurant;
  user: any;
  onSigned: (updatedRestaurant: Restaurant) => void;
  onLogout: () => void;
}

export default function RestaurantAgreementGate({ 
  restaurant, 
  user, 
  onSigned, 
  onLogout 
}: RestaurantAgreementGateProps) {
  const navigate = useNavigate();
  // Representative states
  const [businessName, setBusinessName] = useState(restaurant.name || '');
  const [repName, setRepName] = useState('');
  const [repTitle, setRepTitle] = useState('');
  const [termsChecked, setTermsChecked] = useState(false);

  // Connection & OAuth states
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [googleUserEmail, setGoogleUserEmail] = useState<string | null>(null);
  const [authProgress, setAuthProgress] = useState(false);
  const [isSigning, setIsSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  // Drive integration states
  const [driveFolders, setDriveFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedFolderName, setSelectedFolderName] = useState<string | null>(null);
  const [adminBackupFolderId, setAdminBackupFolderId] = useState<string | null>(null);
  const [isFolderPickerOpen, setIsFolderPickerOpen] = useState(false);
  const [driveSearchQuery, setDriveSearchQuery] = useState('');
  const [driveLoading, setDriveLoading] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [ipAddress, setIpAddress] = useState('127.0.0.1');
  const [contractFontSize, setContractFontSize] = useState<'normal' | 'large' | 'xlarge'>('normal');

  // Fetch client IP on load for audit trail compliance
  useEffect(() => {
    fetch('https://api.ipify.org?format=json')
      .then(res => res.json())
      .then(data => setIpAddress(data.ip))
      .catch((err) => {
        console.warn('Failed to fetch client IP, using fallback:', err);
        setIpAddress('127.0.0.1');
      });
  }, []);

  // Auto-lookup onboarding folder from previous submissions (Join us!)
  useEffect(() => {
    const lookupOnboardingFolder = async () => {
      if (!user?.email) return;
      try {
        const q = query(
          collection(db, 'partner_applications'),
          where('email', '==', user.email),
          where('type', '==', 'merchant')
        );
        const snap = await getDocs(q);
        if (!snap.empty) {
          const appDoc = snap.docs[0].data();
          if (appDoc.driveFolderId) {
            setSelectedFolderId(appDoc.driveFolderId);
            setSelectedFolderName(appDoc.driveFolderUrl ? 'Default Join Us Onboarding Folder' : 'onboarding_folder');
          }
          if (appDoc.adminBackupFolderId) {
            setAdminBackupFolderId(appDoc.adminBackupFolderId);
          }
        }
      } catch (err) {
        console.warn('Error fetching partner onboarding application folder:', err);
        handleFirestoreError(err, OperationType.LIST, 'partner_applications');
      }
    };
    lookupOnboardingFolder();
  }, [user]);

  // Authenticate with Google Drive scopes
  const handleConnectGoogleDrive = async () => {
    setAuthProgress(true);
    setSignError(null);
    try {
      const auth = getAuth();
      const provider = new GoogleAuthProvider();
      provider.addScope('https://www.googleapis.com/auth/drive');
      provider.addScope('https://www.googleapis.com/auth/drive.file');
      
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential || !credential.accessToken) {
        throw new Error('Could not retrieve Google Drive access token. Please verify your permissions and try again.');
      }
      setGoogleToken(credential.accessToken);
      setGoogleUserEmail(result.user.email);
      
      // Load initial folders list
      await loadDriveFolders(credential.accessToken);
    } catch (err: any) {
      console.error('Google Auth Error:', err);
      setSignError(err?.message || 'Failed to authenticate with Google Drive.');
    } finally {
      setAuthProgress(false);
    }
  };

  // List folders from Google Drive
  const loadDriveFolders = async (token: string, search: string = '') => {
    setDriveLoading(true);
    try {
      let qStr = "mimeType='application/vnd.google-apps-folder' and trashed = false";
      if (search) {
        // Safe escaping of quotes for query
        const escapedSearch = search.replace(/'/g, "\\'");
        qStr += ` and name contains '${escapedSearch}'`;
      }
      const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(qStr)}&fields=files(id,name)&orderBy=name&pageSize=15`;
      const res = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (!res.ok) {
        throw new Error('Failed to retrieve folders from Google Drive');
      }
      const data = await res.json();
      setDriveFolders(data.files || []);
    } catch (e: any) {
      console.error('Error listing folders:', e);
      setSignError('Could not load Google Drive folders: ' + e.message);
    } finally {
      setDriveLoading(false);
    }
  };

  const handleFolderSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (googleToken) {
      loadDriveFolders(googleToken, driveSearchQuery);
    }
  };

  // Create a new folder specifically for the agreement
  const handleCreateNewFolder = async () => {
    if (!googleToken) return;
    setCreatingFolder(true);
    setSignError(null);
    try {
      const folderName = `Crave Merchant Agreement - ${businessName}`;
      const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${googleToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: folderName,
          mimeType: 'application/vnd.google-apps.folder'
        })
      });

      if (!res.ok) {
        throw new Error('Google Drive folder creation failed');
      }

      const folderData = await res.json();

      // Make folder readable by anyone with link (so admin can view files uploaded inside it)
      await fetch(`https://www.googleapis.com/drive/v3/files/${folderData.id}/permissions`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${googleToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone'
        })
      });

      setSelectedFolderId(folderData.id);
      setSelectedFolderName(folderName);
      setIsFolderPickerOpen(false);
      
      // Reload folders list
      loadDriveFolders(googleToken);
    } catch (err: any) {
      console.error('Error creating folder:', err);
      setSignError('Failed to create new folder: ' + err.message);
    } finally {
      setCreatingFolder(false);
    }
  };

  // Upload file helper
  const uploadContractToGoogleDrive = async (
    file: File, 
    folderId: string, 
    token: string
  ): Promise<{ id: string; webViewLink: string }> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const arrayBuffer = reader.result as ArrayBuffer;
          const bytes = new Uint8Array(arrayBuffer);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const base64Data = btoa(binary);
          
          const boundary = 'c_r_a_v_e_b_o_u_n_d_a_r_y';
          const delimiter = "\r\n--" + boundary + "\r\n";
          const closeDelim = "\r\n--" + boundary + "--";

          const metadata = {
            name: file.name,
            parents: [folderId]
          };

          const multipartRequestBody =
            delimiter +
            'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
            JSON.stringify(metadata) +
            delimiter +
            'Content-Type: ' + (file.type || 'application/octet-stream') + '\r\n' +
            'Content-Transfer-Encoding: base64\r\n\r\n' +
            base64Data +
            closeDelim;

          const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': `multipart/related; boundary=${boundary}`
            },
            body: multipartRequestBody
          });

          if (!res.ok) {
            const errText = await res.text();
            throw new Error(`Google Drive Upload API Failed: ${errText}`);
          }

          const fileData = await res.json();
          
          // Set anyone-with-link permission so App Admin can access the file
          await fetch(`https://www.googleapis.com/drive/v3/files/${fileData.id}/permissions`, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              role: 'reader',
              type: 'anyone'
            })
          });

          resolve({
            id: fileData.id,
            webViewLink: fileData.webViewLink
          });
        } catch (e) {
          reject(e);
        }
      };
      reader.onerror = () => reject(new Error('Failed to read file contents'));
      reader.readAsArrayBuffer(file);
    });
  };

  // Submit and Sign Contract
  const handleAcceptAndSign = async () => {
    if (!repName.trim() || !repTitle.trim() || !businessName.trim()) {
      setSignError('Please complete all representative and business fields before signing.');
      return;
    }
    if (!termsChecked) {
      setSignError('You must check the agreement box indicating your acceptance of the terms.');
      return;
    }
    if (!googleToken) {
      setSignError('Please connect your Google Drive first to securely archive a copy of this agreement.');
      return;
    }
    if (!selectedFolderId) {
      setSignError('Please select or create a Google Drive folder where your signed agreement will be securely stored.');
      return;
    }

    setIsSigning(true);
    setSignError(null);

    const timestampStr = new Date().toUTCString();
    const uniqueHash = 'HASH_' + Math.random().toString(36).substring(2, 10).toUpperCase() + '_' + Date.now();

    const fullContractText = `========================================================================
MASTER MERCHANT MARKETPLACE ENROLMENT AGREEMENT
(FOOD DELIVERY SERVICES)
========================================================================

This Master Merchant Marketplace Enrolment Agreement (the "Agreement") is entered into by and between:

1. THE PLATFORM OPERATOR: Crave (operating via https://thecrave.co.za) (hereinafter referred to as the "Platform").
2. THE MERCHANT: ${businessName}, executing this digital agreement via the onboarding interface (hereinafter referred to as the "Merchant").

The Platform and the Merchant may collectively be referred to as the "Parties" and individually as a "Party."

------------------------------------------------------------------------
1. NATURE OF THE SERVICES
------------------------------------------------------------------------
1.1 The Platform operates a digital food marketplace website and mobile application infrastructure that acts strictly as a marketplace facilitator. 
1.2 The Platform connects Franchises and independent restaurants with end-user consumers ("Customers") and independent delivery providers ("Couriers").
1.3 The Merchant acknowledges and agrees that the Platform does not prepare food or act as an agent for the Merchant. The Merchant is an independent vendor utilizing the Platform's software to market its cooked meals.

------------------------------------------------------------------------
2. MERCHANT ELIGIBILITY & FOOD SAFETY COMPLIANCE
------------------------------------------------------------------------
2.1 The Merchant warrants that it is a legally registered business entity in good standing with local corporate registries.
2.2 The Merchant must provide a valid Certificate of Acceptability (CoA) or local municipal health permit verifying that its kitchen premises meet national food hygiene standards.
2.3 The Merchant is solely responsible for maintaining the accuracy of its menu, pricing, operational hours, ingredient transparency, and allergen disclosures on the Platform dashboard.
2.4 The Merchant must maintain its own commercial liability insurance covering product liability, foodborne illness, and food contamination.

------------------------------------------------------------------------
3. LOW-MARGIN FINANCIAL TERMS AND PLATFORM COMMISSIONS
------------------------------------------------------------------------
3.1 Tiered Commission Structure: To support independent restaurant and franchise profitability, the Platform operates on a transparent 3-tier commission structure based on order basket size: Basic Tier (18% for orders under R140), Silver Tier (15% for orders R140 - R199.99), and Gold Tier (12% for orders R200.00+). Qualifying customer orders batched within our 5-minute checkout window receive a R5.00 delivery discount.
3.2 Payment Processing: Transactions are collected by the Platform’s integrated secure payment gateway. The Platform will deduct its low-margin commission fee, card processing fees of 2.5%, and any applicable statutory taxes before remitting the remaining balance to the Merchant.
3.3 Payout Cycles: The Platform will credit the Merchant’s verified business bank account on a Weekly on Fridays frequency. The Platform will explicitly reject any payouts requested to personal, non-business bank accounts.

------------------------------------------------------------------------
4. TRANSPARENT DRIVER LOGISTICS AND COMPENSATION
------------------------------------------------------------------------
4.1 Zero Driver Commissions: The Platform operates a pro-driver logistics network. The Platform does not charge a commission on Couriers. Couriers keep 100% of their delivery fees and 100% of customer tips.
4.2 Base Delivery Fee: To sustainably fund this high-incentive driver ecosystem, the Platform charges customers a higher, transparent "Base Delivery Fee" per order. 
4.3 Merchant Exclusion from Delivery Costs: The Merchant is entirely exempt from paying courier logistics fees, courier commissions, or delivery subsidies. The Merchant's sole financial obligation to the platform is the base merchant commission outlined in Section 3.1.

------------------------------------------------------------------------
5. FOOD DISPUTE TIMELINES AND PERFORMANCE PENALTIES
------------------------------------------------------------------------
5.1 Strict 48-Hour Food Dispute Window: Because the Merchant is selling freshly cooked food items that degrade rapidly, any disputes regarding customer refunds, missing items, delivery slip-ups, or weekly payout calculations must be lodged in writing with the Platform within forty-eight (48) hours of the order time. Failure to lodge a dispute within 48 hours constitutes an absolute waiver of the Merchant's right to challenge the transaction.
5.2 Order Rejections and Cancellations: Once a food order is transmitted to the kitchen, the Merchant must accept or reject it immediately. If the Merchant accepts an order and subsequently cancels it (due to running out of ingredients, closing early, etc.), the Merchant shall be assessed a penalty fee of R50 to offset customer recovery vouchers.
5.3 Order Inaccuracy & Missing Items: If a Customer submits a valid claim for a missing meal component, wrong item, or incorrect order fulfillment, and the Platform issues a refund to the Customer, the Platform will back-charge the Merchant 100% of the value of the missing food item plus an administrative penalty fee of R20.

------------------------------------------------------------------------
6. OPERATIONAL RESPONSIBILITIES & TAMPER-EVIDENT FOOD PACKAGING
------------------------------------------------------------------------
6.1 The Merchant retains sole legal liability for food safety, thermal temperature management, freshness, hygiene, and strict compliance with local consumer protection and food safety laws.
6.2 The Merchant must pack all cooked meals using secure, tamper-evident packaging (such as branded security stickers, heat seals, or heavy-duty staples) to safeguard the meal during transport.
6.3 If a meal arrives at a customer with an intact seal, any food safety, contamination, or incorrect item complaints are the exclusive liability of the Merchant. If the seal is explicitly broken during transit, the Platform's logistics dispute process will apply.

------------------------------------------------------------------------
7. INDEMNIFICATION AND LIMITATION OF LIABILITY
------------------------------------------------------------------------
7.1 Indemnification: The Merchant agrees to indemnify, defend, and hold harmless the Platform, its website affiliates, parent entities, directors, and employees from any claims, losses, civil lawsuits, health department fines, or damages (including legal fees) arising from food poisoning, allergic reactions, unhygienic conditions, trademark infringements on uploaded menu assets, or any breach of local regulatory laws by the Merchant.
7.2 Limitation of Liability: To the maximum extent permitted by applicable law, the Platform’s maximum aggregate liability to the Merchant for any claims arising out of this Agreement, whether in contract or tort, shall not exceed the total commission fees actually paid by the Merchant to the Platform during the three (3) month period immediately preceding the event giving rise to liability.
7.3 Website/App Uptime: The Platform provides its website and merchant interface on an "as-is" and "as-available" basis. The Platform is not liable for revenue lost due to unexpected technical downtime, server maintenance, or internet service provider failures.

------------------------------------------------------------------------
8. DATA PRIVACY (PoPIA / GDPR COMPLIANCE)
------------------------------------------------------------------------
8.1 The Merchant will receive limited Customer Personal Information (including names, telephone numbers, and delivery addresses) solely to facilitate order preparation or hand-off.
8.2 The Merchant is strictly prohibited from harvesting, downloading, storing, or utilizing this Customer data for independent marketing purposes, nor may they contact the Customer outside the strict scope of fulfilling the specific order. Any violation will result in immediate termination of access to the Platform.

------------------------------------------------------------------------
9. TERMINATION
------------------------------------------------------------------------
9.1 Either Party may terminate this Agreement for convenience at any time by giving 30 Days written notice.
9.2 The Platform reserves the right to suspend or terminate the Merchant's digital store visibility immediately and without notice if the Merchant breaches food safety standards, accumulates excessive customer complaints, or fails to pay outstanding penalty balances.

------------------------------------------------------------------------
10. GOVERNING LAW AND DISPUTE RESOLUTION
------------------------------------------------------------------------
10.1 This Agreement shall be governed by and construed in accordance with the laws of South Africa. 
10.2 Any disputes arising from this agreement shall first be attempted to be resolved via amicable mediation before escalating to formal arbitration.

------------------------------------------------------------------------
11. ELECTRONIC SIGNATURES AND CLICK-WRAP ACCEPTANCE
------------------------------------------------------------------------
11.1 The Parties acknowledge and agree that this Agreement is entered into electronically.
11.2 By checking the box labeled "I agree to the Master Merchant Marketplace Enrolment Agreement" (or similar wording) and clicking the "Submit", "Accept", or "Register" button via the Platform’s digital merchant onboarding dashboard, the Merchant:
    a) Explicitly consents to conduct business electronically with the Platform.
    b) Affirms that the individual clicking the box is an authorized representative of the Merchant business with the lawful power to bind the business to legal contracts.
    c) Acknowledges that checking the box constitutes a valid, enforceable legal signature equivalent to a handwritten physical signature under local electronic communication and transaction legislation.
11.3 The Platform's systems will automatically log and archive the digital signature metadata. This digital metadata log serves as conclusive evidence of the execution of this Agreement.

========================================================================
DIGITAL LOGGING AND AUDIT TRAIL DATA
========================================================================
[X] I hereby accept and agree to all terms and conditions outlined in this Master Merchant Marketplace Enrolment Agreement.

* Merchant Business Name: ${businessName}
* Authorized Representative Full Name: ${repName}
* Authorized Representative Title: ${repTitle}
* IP Address of Signee: ${ipAddress}
* Timestamp of Acceptance: ${timestampStr} (UTC)
* Logged-in User Account ID: ${user.uid}
* Logged-in User Email: ${user.email}
* Document Authentication Hash: ${uniqueHash}
========================================================================
`;

    try {
      // 1. Resolve or auto-create Admin's Backup Folder for this merchant if configured
      let backupFolderId = adminBackupFolderId;
      if (!backupFolderId && googleToken) {
        try {
          const settingsSnap = await getDoc(doc(db, 'settings', 'business'));
          if (settingsSnap.exists()) {
            const settingsData = settingsSnap.data();
            const adminDriveFolderId = settingsData.adminDriveFolderId;
            if (adminDriveFolderId) {
              const fRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,webViewLink', {
                method: 'POST',
                headers: {
                  'Authorization': `Bearer ${googleToken}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  name: `Crave Merchant Backup - ${businessName}`,
                  mimeType: 'application/vnd.google-apps.folder',
                  parents: [adminDriveFolderId]
                })
              });
              if (fRes.ok) {
                const fData = await fRes.json();
                backupFolderId = fData.id;
                setAdminBackupFolderId(fData.id);

                // Set reader permission so Admin can access it
                await fetch(`https://www.googleapis.com/drive/v3/files/${fData.id}/permissions`, {
                  method: 'POST',
                  headers: {
                    'Authorization': `Bearer ${googleToken}`,
                    'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({
                    role: 'reader',
                    type: 'anyone'
                  })
                });
                
                // Back-update the partner application so the admin dashboard references the backup folder too
                try {
                  const q = query(
                    collection(db, 'partner_applications'),
                    where('email', '==', user.email),
                    where('type', '==', 'merchant')
                  );
                  const appSnap = await getDocs(q);
                  if (!appSnap.empty) {
                    await updateDoc(doc(db, 'partner_applications', appSnap.docs[0].id), {
                      adminBackupFolderId: fData.id,
                      adminBackupFolderUrl: fData.webViewLink
                    });
                  }
                } catch (dbErr) {
                  console.warn('Failed back-updating application with admin folder ID:', dbErr);
                  handleFirestoreError(dbErr, OperationType.UPDATE, 'partner_applications');
                }
              }
            }
          }
        } catch (settingsErr) {
          console.warn('Failed resolving/auto-creating Admin backup folder:', settingsErr);
          handleFirestoreError(settingsErr, OperationType.GET, 'settings/business');
        }
      }

      // 2. Create a File object from our contract string
      const blob = new Blob([fullContractText], { type: 'text/plain;charset=utf-8' });
      const sanitizedName = businessName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
      const fileName = `Master_Merchant_Agreement_${sanitizedName}.txt`;
      const contractFile = new File([blob], fileName, { type: 'text/plain' });

      // 3. Upload file to Merchant's selected Google Drive folder
      const uploadRes = await uploadContractToGoogleDrive(contractFile, selectedFolderId || 'root', googleToken);

      // 4. Duplicate upload of contract to Admin's Google Drive backup folder
      let backupFileUrl = '';
      if (backupFolderId) {
        try {
          const backupRes = await uploadContractToGoogleDrive(contractFile, backupFolderId, googleToken);
          backupFileUrl = backupRes.webViewLink;
        } catch (backupUploadErr) {
          console.warn('Failed duplicate contract upload to Admin Backup folder:', backupUploadErr);
        }
      }

      // 5. Update restaurant document in Firestore
      const updateData = {
        name: businessName,
        contractAccepted: true,
        contractAcceptedAt: new Date().toISOString(),
        contractRepresentativeName: repName,
        contractRepresentativeTitle: repTitle,
        contractIpAddress: ipAddress,
        contractDriveFileId: uploadRes.id,
        contractDriveFileUrl: uploadRes.webViewLink,
        contractDriveBackupUrl: backupFileUrl || null,
        // Default commission to competitive 13% (with batching discounts down to 10%)
        commissionPercentage: 13 
      };

      await updateDoc(doc(db, 'restaurants', restaurant.id), updateData);

      // 6. Trigger onSigned callback
      onSigned({
        ...restaurant,
        ...updateData
      });

    } catch (err: any) {
      console.error('Agreement Signing Failure:', err);
      handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurant.id}`);
      setSignError(err?.message || 'Failed to securely complete and upload your signed agreement. Please check your internet connection or try connecting your Google Drive again.');
    } finally {
      setIsSigning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#080b11] text-stone-100 flex items-center justify-center p-4 md:p-6 select-text">
      {/* Dynamic Background */}
      <div className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-5 mix-blend-overlay pointer-events-none"
        style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
      />
      <div className="absolute inset-0 bg-gradient-to-tr from-teal-950/20 via-[#080b11] to-amber-950/10 pointer-events-none" />

      <div className="relative w-full max-w-7xl bg-[#111622] rounded-[2rem] border border-stone-800 shadow-2xl flex flex-col md:flex-row overflow-hidden z-10 max-h-[95vh] md:h-[88vh]">
        
        {/* Left Side: Summary & Instructions */}
        <div className="w-full md:w-[30%] p-6 md:p-8 border-b md:border-b-0 md:border-r border-stone-800 flex flex-col justify-between bg-[#141b2c] overflow-y-auto">
          <div>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 bg-[#005f73]/20 border border-[#005f73]/40 rounded-xl flex items-center justify-center text-[#0a9396]">
                <ShieldCheck size={22} />
              </div>
              <div>
                <h1 className="text-xl font-black uppercase tracking-tight text-white italic">CRAVE</h1>
                <p className="text-[10px] uppercase tracking-widest font-bold text-teal-400">Merchant Portal Gate</p>
              </div>
            </div>

            <h2 className="text-2xl font-black text-white leading-tight mb-4">
              Master Merchant Agreement
            </h2>
            
            <p className="text-stone-400 text-xs leading-relaxed mb-6">
              Welcome to the Crave Platform. Before you can access your restaurant dashboard and start accepting customer orders, you must review, digitally sign, and archive our Master Merchant Marketplace Enrolment Agreement.
            </p>

            {/* Competitive Perks Highlight */}
            <div className="space-y-4 mb-6">
              <div className="bg-[#111622]/60 p-3.5 rounded-xl border border-stone-800/80 flex items-start gap-3">
                <Check className="text-[#0a9396] shrink-0 mt-0.5" size={16} />
                <div>
                  <h4 className="text-xs font-bold text-white">Tiered 18% / 15% / 12% Commission & 5-Min Batch Window</h4>
                  <p className="text-[10px] text-stone-400">Save up to 6% commission on larger basket sizes (down to 12% on R200+ orders) with R5 batch discounts during 5-minute checkout windows.</p>
                </div>
              </div>

              <div className="bg-[#111622]/60 p-3.5 rounded-xl border border-stone-800/80 flex items-start gap-3">
                <Check className="text-[#0a9396] shrink-0 mt-0.5" size={16} />
                <div>
                  <h4 className="text-xs font-bold text-white">No Driver Commissions</h4>
                  <p className="text-[10px] text-stone-400">Drivers keep 100% of delivery fees and tips. Merchants pay nothing towards driver logistics.</p>
                </div>
              </div>

              <div className="bg-[#111622]/60 p-3.5 rounded-xl border border-stone-800/80 flex items-start gap-3">
                <Check className="text-[#0a9396] shrink-0 mt-0.5" size={16} />
                <div>
                  <h4 className="text-xs font-bold text-white">Strict 48-Hour Disputes</h4>
                  <p className="text-[10px] text-stone-400">Quick, efficient 48-hour cooked-food resolution window protects both parties.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-stone-800 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[10px] text-stone-400 uppercase tracking-wider font-bold">Logged In User</span>
                <span className="text-xs text-white font-medium truncate max-w-[150px]" title={user?.email || ''}>
                  {user?.email || 'N/A'}
                </span>
              </div>
              <button
                onClick={onLogout}
                className="px-4 py-2 bg-stone-900 border border-stone-800 hover:bg-stone-800 text-stone-300 font-bold text-xs rounded-xl flex items-center gap-2 transition-all"
              >
                <LogOut size={14} />
                Logout
              </button>
            </div>

            <button
              onClick={() => navigate('/order')}
              className="w-full py-3 bg-teal-800/20 hover:bg-teal-800/40 border border-teal-700/40 hover:border-teal-600/50 text-teal-300 hover:text-teal-200 font-extrabold text-xs rounded-xl flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer"
            >
              <ArrowLeft size={14} />
              Exit to Menu / Order Now
            </button>
          </div>
        </div>

        {/* Right Side: Contract Text, Google Drive & Signing Form */}
        <div className="w-full md:w-[70%] flex flex-col justify-between overflow-y-auto max-h-[95vh] md:h-full bg-[#0a0f18]/25 scrollbar-thin scrollbar-thumb-stone-800 scrollbar-track-transparent">
          
          {/* Contract Section (No inner max-height limit so it flows naturally in the single right panel container) */}
          <div className="p-6 md:p-8 border-b border-stone-800 bg-[#0a0f18]/40 select-text">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 border-b border-stone-850 pb-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#ee9b00]">
                <FileText size={14} />
                Contract Document Preview
              </div>
              <div className="flex items-center gap-1 bg-stone-900 border border-stone-800 p-0.5 rounded-lg shrink-0">
                <span className="text-[9px] uppercase font-bold tracking-wider text-stone-500 px-1.5">Size:</span>
                <button
                  type="button"
                  onClick={() => setContractFontSize('normal')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded ${contractFontSize === 'normal' ? 'bg-[#005f73] text-white' : 'text-stone-400 hover:text-white hover:bg-stone-800'}`}
                >
                  Small
                </button>
                <button
                  type="button"
                  onClick={() => setContractFontSize('large')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded ${contractFontSize === 'large' ? 'bg-[#005f73] text-white' : 'text-stone-400 hover:text-white hover:bg-stone-800'}`}
                >
                  Medium
                </button>
                <button
                  type="button"
                  onClick={() => setContractFontSize('xlarge')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded ${contractFontSize === 'xlarge' ? 'bg-[#005f73] text-white' : 'text-stone-400 hover:text-white hover:bg-stone-800'}`}
                >
                  Large
                </button>
              </div>
            </div>

            <div className={`text-stone-400 font-mono space-y-4 whitespace-pre-wrap leading-relaxed select-text select-all ${
              contractFontSize === 'xlarge' ? 'text-sm md:text-base' : contractFontSize === 'large' ? 'text-[13px] md:text-sm' : 'text-[11px]'
            }`}>
              <h1 className={`font-black text-white border-b border-stone-800 pb-2 mb-3 ${
                contractFontSize === 'xlarge' ? 'text-lg' : contractFontSize === 'large' ? 'text-base' : 'text-sm'
              }`}>
                MASTER MERCHANT MARKETPLACE ENROLMENT AGREEMENT (FOOD DELIVERY SERVICES)
              </h1>
              
              This Master Merchant Marketplace Enrolment Agreement (the &quot;Agreement&quot;) is entered into by and between:
              <br/><br/>
              1. <strong className="text-white">THE PLATFORM OPERATOR</strong>: Crave, operating via its digital web and mobile application infrastructure (hereinafter referred to as the &quot;Platform&quot;).
              <br/>
              2. <strong className="text-white">THE MERCHANT</strong>: {businessName || '[Insert Business Name]'}, executing this digital agreement via the onboarding interface (hereinafter referred to as the &quot;Merchant&quot;).
              <br/><br/>
              The Platform and the Merchant may collectively be referred to as the &quot;Parties&quot; and individually as a &quot;Party.&quot;
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">1. NATURE OF THE SERVICES</h3>
              1.1 The Platform operates a digital food marketplace website and mobile application infrastructure that acts strictly as a marketplace facilitator.
              <br/>
              1.2 The Platform connects Franchises and independent restaurants with end-user consumers (&quot;Customers&quot;) and independent delivery providers (&quot;Couriers&quot;).
              <br/>
              1.3 The Merchant acknowledges and agrees that the Platform does not prepare food or act as an agent for the Merchant. The Merchant is an independent vendor utilizing the Platform's software to market its cooked meals.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">2. MERCHANT ELIGIBILITY & FOOD SAFETY COMPLIANCE</h3>
              2.1 The Merchant warrants that it is a legally registered business entity in good standing with local corporate registries.
              <br/>
              2.2 The Merchant must provide a valid Certificate of Acceptability (CoA) or local municipal health permit verifying that its kitchen premises meet national food hygiene standards.
              <br/>
              2.3 The Merchant is solely responsible for maintaining the accuracy of its menu, pricing, operational hours, ingredient transparency, and allergen disclosures on the Platform dashboard.
              <br/>
              2.4 The Merchant must maintain its own commercial liability insurance covering product liability, foodborne illness, and food contamination.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">3. LOW-MARGIN FINANCIAL TERMS AND PLATFORM COMMISSIONS</h3>
              3.1 <strong className="text-white">Tiered Commission Structure:</strong> To support independent restaurant and franchise profitability, the Platform operates on a transparent 3-tier commission model based on order basket size: Basic Tier (<strong className="text-white">18%</strong> for orders under R140), Silver Tier (<strong className="text-[#0a9396]">15%</strong> for orders R140 - R199.99), and Gold Tier (<strong className="text-[#f58220]">12%</strong> for orders R200.00+). Qualifying customer orders batched within our 5-minute checkout window receive a R5.00 delivery discount.
              <br/>
              3.2 <strong className="text-white">Payment Processing:</strong> Transactions are collected by the Platform’s integrated secure payment gateway. The Platform will deduct its low-margin commission fee, card processing fees of <strong className="text-white">2.5%</strong>, and any applicable statutory taxes before remitting the remaining balance to the Merchant.
              <br/>
              3.3 <strong className="text-white">Payout Cycles:</strong> The Platform will credit the Merchant’s verified business bank account on a <strong className="text-white">Weekly on Fridays</strong> frequency. The Platform will explicitly reject any payouts requested to personal, non-business bank accounts.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">4. TRANSPARENT DRIVER LOGISTICS AND COMPENSATION</h3>
              4.1 <strong className="text-white">Zero Driver Commissions:</strong> The Platform operates a pro-driver logistics network. The Platform does not charge a commission on Couriers. Couriers keep 100% of their delivery fees and 100% of customer tips.
              <br/>
              4.2 <strong className="text-white">Base Delivery Fee:</strong> To sustainably fund this high-incentive driver ecosystem, the Platform charges customers a higher, transparent &quot;Base Delivery Fee&quot; per order.
              <br/>
              4.3 <strong className="text-white">Merchant Exclusion from Delivery Costs:</strong> The Merchant is entirely exempt from paying courier logistics fees, courier commissions, or delivery subsidies. The Merchant's sole financial obligation to the platform is the base merchant commission outlined in Section 3.1.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">5. FOOD DISPUTE TIMELINES AND PERFORMANCE PENALTIES</h3>
              5.1 <strong className="text-white">Strict 48-Hour Food Dispute Window:</strong> Because the Merchant is selling freshly cooked food items that degrade rapidly, any disputes regarding customer refunds, missing items, delivery slip-ups, or weekly payout calculations must be lodged in writing with the Platform within forty-eight (48) hours of the order time. Failure to lodge a dispute within 48 hours constitutes an absolute waiver of the Merchant's right to challenge the transaction.
              <br/>
              5.2 <strong className="text-white">Order Rejections and Cancellations:</strong> Once a food order is transmitted to the kitchen, the Merchant must accept or reject it immediately. If the Merchant accepts an order and subsequently cancels it (due to running out of ingredients, closing early, etc.), the Merchant shall be assessed a penalty fee of <strong className="text-white">R50</strong> to offset customer recovery vouchers.
              <br/>
              5.3 <strong className="text-white">Order Inaccuracy & Missing Items:</strong> If a Customer submits a valid claim for a missing meal component, wrong item, or incorrect order fulfillment, and the Platform issues a refund to the Customer, the Platform will back-charge the Merchant 100% of the value of the missing food item plus an administrative penalty fee of <strong className="text-white">R20</strong>.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">6. OPERATIONAL RESPONSIBILITIES & TAMPER-EVIDENT FOOD PACKAGING</h3>
              6.1 The Merchant retains sole legal liability for food safety, thermal temperature management, freshness, hygiene, and strict compliance with local consumer protection and food safety laws.
              <br/>
              6.2 The Merchant must pack all cooked meals using secure, tamper-evident packaging (such as branded security stickers, heat seals, or heavy-duty staples) to safeguard the meal during transport.
              <br/>
              6.3 If a meal arrives at a customer with an intact seal, any food safety, contamination, or incorrect item complaints are the exclusive liability of the Merchant. If the seal is explicitly broken during transit, the Platform's logistics dispute process will apply.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">7. INDEMNIFICATION AND LIMITATION OF LIABILITY</h3>
              7.1 <strong className="text-white">Indemnification:</strong> The Merchant agrees to indemnify, defend, and hold harmless the Platform, its website affiliates, parent entities, directors, and employees from any claims, losses, civil lawsuits, health department fines, or damages (including legal fees) arising from food poisoning, allergic reactions, unhygienic conditions, trademark infringements on uploaded menu assets, or any breach of local regulatory laws by the Merchant.
              <br/>
              7.2 <strong className="text-white">Limitation of Liability:</strong> To the maximum extent permitted by applicable law, the Platform’s maximum aggregate liability to the Merchant for any claims arising out of this Agreement, whether in contract or tort, shall not exceed the total commission fees actually paid by the Merchant to the Platform during the three (3) month period immediately preceding the event giving rise to liability.
              <br/>
              7.3 <strong className="text-white">Website/App Uptime:</strong> The Platform provides its website and merchant interface on an &quot;as-is&quot; and &quot;as-available&quot; basis. The Platform is not liable for revenue lost due to unexpected technical downtime, server maintenance, or internet service provider failures.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">8. DATA PRIVACY (PoPIA / GDPR COMPLIANCE)</h3>
              8.1 The Merchant will receive limited Customer Personal Information (including names, telephone numbers, and delivery addresses) solely to facilitate order preparation or hand-off.
              <br/>
              8.2 The Merchant is strictly prohibited from harvesting, downloading, storing, or utilizing this Customer data for independent marketing purposes, nor may they contact the Customer outside the strict scope of fulfilling the specific order. Any violation will result in immediate termination of access to the Platform.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">9. TERMINATION</h3>
              9.1 Either Party may terminate this Agreement for convenience at any time by giving <strong className="text-white">30 Days</strong> written notice.
              <br/>
              9.2 The Platform reserves the right to suspend or terminate the Merchant's digital store visibility immediately and without notice if the Merchant breaches food safety standards, accumulates excessive customer complaints, or fails to pay outstanding penalty balances.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">10. GOVERNING LAW AND DISPUTE RESOLUTION</h3>
              10.1 This Agreement shall be governed by and construed in accordance with the laws of South Africa.
              <br/>
              10.2 Any disputes arising from this agreement shall first be attempted to be resolved via amicable mediation before escalating to formal arbitration.
              
              <h3 className="text-xs font-bold text-white uppercase mt-4">11. ELECTRONIC SIGNATURES AND CLICK-WRAP ACCEPTANCE</h3>
              11.1 The Parties acknowledge and agree that this Agreement is entered into electronically.
              <br/>
              11.2 By checking the box labeled &quot;I agree to the Master Merchant Marketplace Enrolment Agreement&quot; and clicking the sign-off button via the digital portal, the Merchant:
              <br/>
              a) Explicitly consents to conduct business electronically with the Platform.
              <br/>
              b) Affirms that the individual signing is an authorized representative of the Merchant business with the lawful power to bind the business to legal contracts.
              <br/>
              c) Acknowledges that checking the box constitutes a valid, enforceable legal signature equivalent to a handwritten physical signature.
              <br/>
              11.3 The Platform's systems will automatically log and archive the digital signature metadata. This digital metadata log serves as conclusive evidence of the execution of this Agreement.
            </div>
          </div>

          {/* Form & Google Drive Integration Actions */}
          <div className="p-6 md:p-8 space-y-6">
            
            {signError && (
              <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-xs flex items-start gap-2.5 animate-pulse">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <span>{signError}</span>
              </div>
            )}

            {/* Inputs: Rep Details */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[10px] uppercase font-bold text-stone-400 mb-1.5">Merchant Business Name</label>
                <input 
                  type="text" 
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="w-full bg-[#0a0f18] border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-[#0a9396] transition-colors"
                  placeholder="e.g. Bella Italia"
                />
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-stone-400 mb-1.5">Authorized Signee Name</label>
                <input 
                  type="text" 
                  value={repName}
                  onChange={(e) => setRepName(e.target.value)}
                  className="w-full bg-[#0a0f18] border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-[#0a9396] transition-colors"
                  placeholder="Full Legal Name"
                />
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-stone-400 mb-1.5">Signee Title / Role</label>
                <input 
                  type="text" 
                  value={repTitle}
                  onChange={(e) => setRepTitle(e.target.value)}
                  className="w-full bg-[#0a0f18] border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-[#0a9396] transition-colors"
                  placeholder="e.g. Owner, Director"
                />
              </div>
            </div>

            {/* Step 1: Connect Google Drive (MANDATORY ARCHIVE) */}
            <div className="bg-[#141b2c] rounded-2xl p-4 border border-stone-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 bg-[#ee9b00]/20 border border-[#ee9b00]/40 rounded-full flex items-center justify-center text-[#ee9b00] text-[10px] font-bold">1</span>
                  <h4 className="text-xs font-bold text-white">Secure Google Drive Archival</h4>
                </div>
                <p className="text-[10px] text-stone-400">
                  {googleToken 
                    ? `Archival linked successfully to: ${googleUserEmail}` 
                    : 'Connect your Google Drive so we can automatically save a signed copy in your merchant folder.'}
                </p>
              </div>

              {googleToken ? (
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                  <CheckCircle size={16} />
                  Connected
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleConnectGoogleDrive}
                  disabled={authProgress}
                  className="bg-gradient-to-r from-teal-600 to-teal-500 hover:opacity-95 text-white font-bold text-xs px-5 py-2.5 rounded-xl transition-all shadow-md flex items-center justify-center gap-2"
                >
                  {authProgress ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Connecting...
                    </>
                  ) : (
                    <>
                      <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-4 h-4 bg-white p-0.5 rounded-full" alt="Google" referrerPolicy="no-referrer" />
                      Connect Google Drive
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Step 2: Choose target folder (MANDATORY) */}
            {googleToken && (
              <div className="bg-[#141b2c] rounded-2xl p-4 border border-stone-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 bg-[#ee9b00]/20 border border-[#ee9b00]/40 rounded-full flex items-center justify-center text-[#ee9b00] text-[10px] font-bold">2</span>
                    <h4 className="text-xs font-bold text-white">Target Archival Folder</h4>
                  </div>
                  <p className="text-[10px] text-stone-400">
                    {selectedFolderId 
                      ? `Saving directly into: ${selectedFolderName || 'Selected Folder'}` 
                      : 'Please choose or create a Google Drive folder manually.'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsFolderPickerOpen(true);
                      loadDriveFolders(googleToken);
                    }}
                    className="bg-stone-800 hover:bg-stone-700 text-white font-bold text-xs px-4 py-2 rounded-xl transition-all border border-stone-700 flex items-center gap-1.5"
                  >
                    <Folder size={14} />
                    Choose Folder Manually
                  </button>

                  {!selectedFolderId && (
                    <button
                      type="button"
                      onClick={handleCreateNewFolder}
                      disabled={creatingFolder}
                      className="bg-stone-900 hover:bg-stone-800 text-stone-300 font-bold text-xs px-4 py-2 rounded-xl transition-all border border-stone-800 flex items-center gap-1.5"
                    >
                      {creatingFolder ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          Creating...
                        </>
                      ) : (
                        'Auto-Create Folder'
                      )}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Folder Picker Modal (Sleek UI) */}
            <AnimatePresence>
              {isFolderPickerOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className="bg-[#111622] rounded-3xl border border-stone-800 p-6 max-w-lg w-full flex flex-col max-h-[80vh] shadow-2xl relative"
                  >
                    <h3 className="text-lg font-bold text-white mb-2 flex items-center gap-2">
                      <Folder size={20} className="text-[#ee9b00]" />
                      Select Google Drive Destination
                    </h3>
                    <p className="text-[11px] text-stone-400 mb-4 leading-relaxed">
                      Select where to archive your Master Merchant Agreement file from the directory below, or search for a specific folder.
                    </p>

                    {/* Search folders */}
                    <form onSubmit={handleFolderSearch} className="flex gap-2 mb-4">
                      <div className="relative flex-1">
                        <Search className="absolute left-3 top-2.5 text-stone-500" size={14} />
                        <input 
                          type="text" 
                          value={driveSearchQuery}
                          onChange={(e) => setDriveSearchQuery(e.target.value)}
                          className="w-full bg-[#0a0f18] border border-stone-800 rounded-xl pl-9 pr-4 py-2 text-xs text-white focus:outline-none focus:border-[#0a9396]"
                          placeholder="Search folders..."
                        />
                      </div>
                      <button 
                        type="submit"
                        className="px-4 py-2 bg-stone-800 text-white rounded-xl text-xs font-bold hover:bg-stone-700 transition-all"
                      >
                        Search
                      </button>
                    </form>

                    {/* List area */}
                    <div className="flex-1 overflow-y-auto space-y-2 max-h-[300px] pr-1">
                      {driveLoading ? (
                        <div className="py-12 flex flex-col items-center justify-center text-stone-500 text-xs">
                          <Loader2 className="animate-spin text-teal-400 mb-2" size={24} />
                          Retrieving directories...
                        </div>
                      ) : driveFolders.length === 0 ? (
                        <div className="py-12 text-center text-stone-500 text-xs border border-dashed border-stone-800 rounded-2xl">
                          No folders found. Click "Create Agreement Folder" to start a new directory.
                        </div>
                      ) : (
                        driveFolders.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              setSelectedFolderId(f.id);
                              setSelectedFolderName(f.name);
                              setIsFolderPickerOpen(false);
                            }}
                            className={`w-full p-3 rounded-xl border flex items-center justify-between text-left transition-all ${
                              selectedFolderId === f.id 
                                ? 'bg-[#005f73]/20 border-[#0a9396] text-white' 
                                : 'bg-[#0a0f18] border-stone-800 hover:border-stone-700 text-stone-300'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <Folder size={16} className={selectedFolderId === f.id ? 'text-[#0a9396]' : 'text-stone-500'} />
                              <span className="text-xs font-bold truncate max-w-[280px]">{f.name}</span>
                            </div>
                            <ChevronRight size={14} className="text-stone-600" />
                          </button>
                        ))
                      )}
                    </div>

                    {/* Footer buttons */}
                    <div className="mt-6 pt-4 border-t border-stone-800 flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={handleCreateNewFolder}
                        disabled={creatingFolder}
                        className="px-4 py-2 bg-[#005f73]/20 hover:bg-[#005f73]/30 border border-[#005f73]/50 text-white font-bold text-xs rounded-xl transition-all"
                      >
                        {creatingFolder ? 'Creating...' : '+ Create Agreement Folder'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsFolderPickerOpen(false)}
                        className="px-4 py-2 bg-stone-900 border border-stone-800 text-stone-400 font-bold text-xs rounded-xl transition-all hover:bg-stone-800"
                      >
                        Cancel
                      </button>
                    </div>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>

            {/* Click-wrap agreement checkbox */}
            <div className="pt-2">
              <label className="flex items-start gap-3 select-none cursor-pointer">
                <input 
                  type="checkbox" 
                  checked={termsChecked}
                  onChange={(e) => setTermsChecked(e.target.checked)}
                  className="w-4 h-4 rounded border-stone-800 bg-[#0a0f18] text-[#0a9396] focus:ring-0 focus:ring-offset-0 mt-0.5 accent-[#0a9396]"
                />
                <span className="text-[11px] leading-relaxed text-stone-400 font-medium">
                  I hereby accept and agree to all terms and conditions outlined in this <strong className="text-white">Master Merchant Marketplace Enrolment Agreement</strong>, and warrant that I am authorized to bind the merchant business entity.
                </span>
              </label>
            </div>

            {/* Meta Data Audit Preview */}
            <div className="p-3.5 bg-[#0a0f18] border border-stone-800/80 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4 text-[10px] text-stone-500 font-mono">
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span><strong className="text-stone-400">IP ADDRESS:</strong> {ipAddress}</span>
                <span><strong className="text-stone-400">ACCOUNT ID:</strong> {user.uid}</span>
                <span><strong className="text-stone-400">TIMESTAMP:</strong> [Captured on Submit]</span>
              </div>
              <div className="flex items-center gap-1 text-teal-500/80 font-bold uppercase">
                <ShieldCheck size={12} />
                Legally Compliant Click-Wrap
              </div>
            </div>

            {/* Submit Actions */}
            <div className="pt-4 flex items-center justify-end gap-4 border-t border-stone-800/80">
              <button
                type="button"
                onClick={onLogout}
                className="px-6 py-3 bg-transparent hover:bg-stone-900 border border-stone-800 text-stone-400 hover:text-stone-300 font-bold text-xs rounded-xl transition-all"
              >
                Cancel and Logout
              </button>

              <button
                type="button"
                onClick={handleAcceptAndSign}
                disabled={isSigning || !termsChecked || !googleToken || !selectedFolderId}
                className="bg-[#005f73] hover:bg-[#0a9396] disabled:bg-stone-800 disabled:border-stone-800 disabled:text-stone-600 font-black text-xs uppercase tracking-wider px-8 py-3.5 rounded-xl transition-all shadow-md flex items-center justify-center gap-2 text-white border border-[#005f73]"
              >
                {isSigning ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Signing & Archiving...
                  </>
                ) : (
                  <>
                    <ShieldCheck size={16} />
                    Digitally Sign & Open Portal
                  </>
                )}
              </button>
            </div>

          </div>

        </div>
      </div>
    </div>
  );
}
