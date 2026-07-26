import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, db } from '../firebase';
import { collection, addDoc, serverTimestamp, doc, getDoc } from 'firebase/firestore';
import { GoogleAuthProvider, signInWithPopup, getAuth } from 'firebase/auth';
import { 
  Briefcase, 
  Car, 
  Building, 
  Crown,
  Store,
  Upload, 
  Check, 
  AlertCircle, 
  Loader2, 
  ArrowLeft, 
  CheckCircle2, 
  FileText, 
  File, 
  ShieldAlert, 
  DollarSign, 
  Calendar,
  X,
  ExternalLink,
  Lock,
  Download,
  Eye,
  Sparkles,
  FileCheck
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import logo from '../assets/images/the_crave_logo_1779111721398.png';
import { PROPOSALS, generatePdfDocument } from '../utils/documentGenerator';

interface FileUploadState {
  file: File | null;
  uploading: boolean;
  uploaded: boolean;
  error: string | null;
  url?: string;
  id?: string;
}

export default function JoinUsPortal() {
  const navigate = useNavigate();
  const { user } = useAuth();
  
  // Selection state: null (not chosen), 'driver' (Crave Driver), 'merchant' (Merchant Partner), 'franchise' (Franchise Merchant Partner)
  const [programType, setProgramType] = useState<'driver' | 'merchant' | 'franchise' | null>(null);
  const [showChoiceModal, setShowChoiceModal] = useState(true);
  const [selectedProposalKey, setSelectedProposalKey] = useState<'driver' | 'merchant' | 'franchise' | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  const handleDownloadProposalPdf = async (key: 'driver' | 'merchant' | 'franchise') => {
    setIsGeneratingPdf(true);
    try {
      await generatePdfDocument('proposal', key);
    } catch (err) {
      console.error('Failed generating PDF:', err);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Form input fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState('');
  const [extraInfo, setExtraInfo] = useState(''); // E.g., Physical address or business type
  const [huruLink, setHuruLink] = useState(''); // Text box in case applicant wants to share HURU link instead of safety doc

  // Google OAuth Drive integration states
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [googleUserEmail, setGoogleUserEmail] = useState<string | null>(null);
  const [authProgress, setAuthProgress] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // File states for Driver Program
  const [driverFiles, setDriverFiles] = useState<{ [key: string]: FileUploadState }>({
    license: { file: null, uploading: false, uploaded: false, error: null },
    prdp: { file: null, uploading: false, uploaded: false, error: null }, // Optional
    background: { file: null, uploading: false, uploaded: false, error: null }, // Optional if huruLink provided, otherwise compulsory
    licenseDisc: { file: null, uploading: false, uploaded: false, error: null },
    banking: { file: null, uploading: false, uploaded: false, error: null },
    insurance: { file: null, uploading: false, uploaded: false, error: null },
    sars: { file: null, uploading: false, uploaded: false, error: null },
    coa: { file: null, uploading: false, uploaded: false, error: null }
  });

  // File states for Merchant Partner
  const [merchantFiles, setMerchantFiles] = useState<{ [key: string]: FileUploadState }>({
    registration: { file: null, uploading: false, uploaded: false, error: null },
    safetyPermit: { file: null, uploading: false, uploaded: false, error: null },
    liquorLicense: { file: null, uploading: false, uploaded: false, error: null }, // Optional
    bankAccount: { file: null, uploading: false, uploaded: false, error: null },
    taxClearance: { file: null, uploading: false, uploaded: false, error: null }
  });

  // File states for Franchise Merchant Partner
  const [franchiseFiles, setFranchiseFiles] = useState<{ [key: string]: FileUploadState }>({
    registration: { file: null, uploading: false, uploaded: false, error: null },
    franchiseAgreement: { file: null, uploading: false, uploaded: false, error: null },
    safetyPermit: { file: null, uploading: false, uploaded: false, error: null },
    bankAccount: { file: null, uploading: false, uploaded: false, error: null },
    taxClearance: { file: null, uploading: false, uploaded: false, error: null }
  });

  // Handle Google Login to obtain Access Token with Drive Scopes
  const handleGoogleDriveConnect = async () => {
    setAuthProgress(true);
    setSubmitError(null);
    try {
      const auth = getAuth();
      const provider = new GoogleAuthProvider();
      // Add required scopes
      provider.addScope('https://www.googleapis.com/auth/drive');
      provider.addScope('https://www.googleapis.com/auth/drive.file');
      
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential || !credential.accessToken) {
        throw new Error('Could not retrieve Google Drive access token. Please try again.');
      }
      setGoogleToken(credential.accessToken);
      setGoogleUserEmail(result.user.email);
    } catch (err: any) {
      console.error('Google Auth Error:', err);
      setSubmitError(err?.message || 'Failed to authenticate with Google Drive.');
    } finally {
      setAuthProgress(false);
    }
  };

  // Helper to convert file to Base64 in standard multipart format
  const uploadFileToGoogleDrive = async (file: File, folderId: string, token: string): Promise<{ id: string; webViewLink: string }> => {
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
          
          // Set anyone-with-link permission so the App Admin can access the file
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

  // Helper to create Folder on Google Drive
  const createDriveFolder = async (folderName: string, token: string, parentId?: string): Promise<{ id: string; webViewLink: string }> => {
    const body: any = {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder'
    };
    if (parentId) {
      body.parents = [parentId];
    }
    const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,webViewLink', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Google Drive Folder Creation Failed: ${errText}`);
    }

    const folderData = await res.json();

    // Set permission so the App Admin can access the folder
    await fetch(`https://www.googleapis.com/drive/v3/files/${folderData.id}/permissions`, {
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

    return folderData;
  };

  const handleFileChange = (program: 'driver' | 'merchant' | 'franchise', key: string, file: File | null) => {
    if (program === 'driver') {
      setDriverFiles(prev => ({
        ...prev,
        [key]: { ...prev[key], file, error: null, uploaded: false }
      }));
    } else if (program === 'merchant') {
      setMerchantFiles(prev => ({
        ...prev,
        [key]: { ...prev[key], file, error: null, uploaded: false }
      }));
    } else {
      setFranchiseFiles(prev => ({
        ...prev,
        [key]: { ...prev[key], file, error: null, uploaded: false }
      }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleToken) {
      setSubmitError('Please connect your Google Drive first so your documents can be securely uploaded.');
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      // 1. Fetch business settings to check if an Admin Google Drive Backup repository is configured
      let adminDriveFolderId = '';
      try {
        const settingsSnap = await getDoc(doc(db, 'settings', 'business'));
        if (settingsSnap.exists()) {
          adminDriveFolderId = settingsSnap.data().adminDriveFolderId || '';
        }
      } catch (err) {
        console.warn('Could not fetch business settings for admin backup:', err);
      }

      const folderName = programType === 'driver' 
        ? `Crave Driver App - ${fullName}` 
        : programType === 'franchise'
        ? `Crave Franchise Partner App - ${fullName}`
        : `Crave Merchant App - ${fullName}`;

      // 2. Create Candidate's own Google Drive Folder
      const folderResult = await createDriveFolder(folderName, googleToken);

      // 3. Create Admin's Backup Folder for this applicant on-the-fly inside the shared backup repository if configured
      let adminFolderResult: { id: string; webViewLink: string } | null = null;
      if (adminDriveFolderId) {
        try {
          const adminFolderName = programType === 'driver'
            ? `Crave Driver Backup - ${fullName}`
            : programType === 'franchise'
            ? `Crave Franchise Backup - ${fullName}`
            : `Crave Merchant Backup - ${fullName}`;
          adminFolderResult = await createDriveFolder(adminFolderName, googleToken, adminDriveFolderId);
        } catch (backupFolderErr) {
          console.warn('Failed to auto-create candidate backup subfolder inside Admin Drive:', backupFolderErr);
        }
      }
      
      const fileUrls: { [key: string]: string } = {};
      const adminFileUrls: { [key: string]: string } = {};
      const activeFiles = programType === 'driver' ? driverFiles : programType === 'franchise' ? franchiseFiles : merchantFiles;

      // 4. Upload each submitted document to BOTH applicant folder AND Admin's backup folder
      for (const [key, stateVal] of Object.entries(activeFiles)) {
        const state = stateVal as any;
        if (state.file) {
          // Upload to Candidate's own folder
          const uploadRes = await uploadFileToGoogleDrive(state.file, folderResult.id, googleToken);
          fileUrls[key] = uploadRes.webViewLink;

          // Duplicate upload to Admin's backup folder
          if (adminFolderResult?.id) {
            try {
              const adminUploadRes = await uploadFileToGoogleDrive(state.file, adminFolderResult.id, googleToken);
              adminFileUrls[key] = adminUploadRes.webViewLink;
            } catch (backupUploadErr) {
              console.warn(`Failed duplicating upload of ${key} to Admin backup folder:`, backupUploadErr);
            }
          }
        }
      }

      // 5. Generate a formal, structured Application Details Summary text file
      const summaryText = `========================================================================
CRAVE ${programType === 'driver' ? 'DRIVER' : programType === 'franchise' ? 'FRANCHISE MERCHANT' : 'MERCHANT'} REGISTRATION APPLICATION SUMMARY
========================================================================
* Full Name / Brand: ${fullName}
* Email Address: ${email}
* Cellular Phone: ${phone}
* Program Applied: ${programType === 'driver' ? '🛵 Crave Driver Onboarding' : programType === 'franchise' ? '👑 Franchise Merchant Partner Onboarding' : '🍔 Merchant Partner Onboarding'}
* Onboarding Status: Pending Review
* Submission Date & Time: ${new Date().toISOString()} (UTC)
* Extra Info / Address / Outlets: ${extraInfo || 'None provided'}
${programType === 'driver' ? `* Huru Screening Link: ${huruLink || 'None provided; document uploaded instead.'}` : ''}
========================================================================
DUPLICATE MASTER ARCHIVE SECURELY DEPOSITED VIA CRAVE PORTAL
========================================================================`;
      const summaryBlob = new Blob([summaryText], { type: 'text/plain;charset=utf-8' });
      const summaryFile = new File([summaryBlob], `Application_Summary_${fullName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.txt`, { type: 'text/plain' });

      try {
        const summaryRes = await uploadFileToGoogleDrive(summaryFile, folderResult.id, googleToken);
        fileUrls['applicationSummary'] = summaryRes.webViewLink;
        
        if (adminFolderResult?.id) {
          const adminSummaryRes = await uploadFileToGoogleDrive(summaryFile, adminFolderResult.id, googleToken);
          adminFileUrls['applicationSummary'] = adminSummaryRes.webViewLink;
        }
      } catch (summaryErr) {
        console.warn('Could not upload summary text summary to Drive folders:', summaryErr);
      }

      // 6. Save partner application in Firestore, linking all normal and admin-secured copies
      const appData = {
        type: programType,
        name: fullName,
        email: email,
        phone: phone,
        status: 'pending',
        extraInfo: extraInfo,
        huruLink: programType === 'driver' ? huruLink : '',
        driveFolderUrl: folderResult.webViewLink,
        driveFolderId: folderResult.id,
        documents: fileUrls,
        // Admin Backup repository links
        adminBackupFolderId: adminFolderResult?.id || null,
        adminBackupFolderUrl: adminFolderResult?.webViewLink || null,
        adminDocuments: adminFileUrls || null,
        createdAt: serverTimestamp()
      };

      await addDoc(collection(db, 'partner_applications'), appData);

      setSubmitSuccess(true);
    } catch (err: any) {
      console.error('Submission Error:', err);
      setSubmitError(err?.message || 'An error occurred during submission. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectProgram = (type: 'driver' | 'merchant' | 'franchise') => {
    setProgramType(type);
    setShowChoiceModal(false);
  };

  // Document labels and compile-state check
  const isDriverFormValid = () => {
    if (!fullName || !email || !phone || !extraInfo) return false;
    
    // License
    if (!driverFiles.license.file) return false;
    // Safety check - requires file OR huruLink
    if (!driverFiles.background.file && !huruLink) return false;
    // Compulsory ones
    if (!driverFiles.licenseDisc.file) return false;
    if (!driverFiles.banking.file) return false;
    if (!driverFiles.insurance.file) return false;
    if (!driverFiles.sars.file) return false;
    if (!driverFiles.coa.file) return false;

    return true;
  };

  const isMerchantFormValid = () => {
    if (!fullName || !email || !phone || !extraInfo) return false;

    // Business Registration
    if (!merchantFiles.registration.file) return false;
    // Food Safety & Health Permit
    if (!merchantFiles.safetyPermit.file) return false;
    // Business Bank Account
    if (!merchantFiles.bankAccount.file) return false;
    // Tax/VAT Clearance
    if (!merchantFiles.taxClearance.file) return false;

    return true;
  };

  const isFranchiseFormValid = () => {
    if (!fullName || !email || !phone || !extraInfo) return false;

    // Registration
    if (!franchiseFiles.registration.file) return false;
    // Franchise Agreement
    if (!franchiseFiles.franchiseAgreement.file) return false;
    // Food Safety & Health Permit
    if (!franchiseFiles.safetyPermit.file) return false;
    // Business Bank Account
    if (!franchiseFiles.bankAccount.file) return false;
    // Tax/VAT Clearance
    if (!franchiseFiles.taxClearance.file) return false;

    return true;
  };

  if (submitSuccess) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="bg-white rounded-3xl p-8 md:p-12 shadow-xl border border-stone-100 flex flex-col items-center"
        >
          <div className="w-20 h-20 bg-green-50 text-green-500 rounded-full flex items-center justify-center mb-6">
            <CheckCircle2 size={48} />
          </div>
          <h2 className="text-3xl font-extrabold text-stone-900 mb-4">Application Submitted!</h2>
          <p className="text-stone-600 mb-8 leading-relaxed">
            Thank you for applying to join the Crave network. Your application folder has been created in Google Drive, and your documents were successfully uploaded. Our review team will assess your application and get in touch with you shortly.
          </p>
          <button 
            onClick={() => navigate('/')}
            className="px-8 py-3 bg-[#2f2f2f] text-white hover:bg-stone-800 font-bold rounded-xl transition-all shadow-md"
          >
            Back to Home
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-[85vh] bg-stone-50 py-12 px-4 sm:px-6 lg:px-8">
      {/* Selection Dialog (Overlay / Choice Popup Modal) */}
      <AnimatePresence>
        {showChoiceModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div 
              initial={{ opacity: 0, y: 50, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 50, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-2xl w-full p-8 shadow-2xl border border-stone-100 overflow-hidden relative"
            >
              <button 
                onClick={() => navigate('/')}
                className="absolute top-4 right-4 text-stone-400 hover:text-stone-600 transition-colors"
              >
                <X size={24} />
              </button>

              <div className="text-center mb-8">
                <span className="text-xs uppercase tracking-widest text-[#f58220] font-bold">Join Our Team</span>
                <h3 className="text-3xl font-extrabold text-stone-900 mt-1">Crave Partner Portal</h3>
                <p className="text-sm text-stone-500 mt-2">Choose how you would like to partner with The Crave and start earning weekly rewards.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Driver Choice Card */}
                <div className="flex flex-col items-center text-center p-6 bg-stone-50 hover:bg-stone-100/50 border-2 border-stone-200/60 hover:border-primary/40 rounded-2xl transition-all group shadow-sm hover:shadow relative">
                  <div className="w-16 h-16 bg-primary/10 text-primary rounded-2xl flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                    <Car size={32} />
                  </div>
                  <h4 className="font-bold text-lg text-stone-900 mb-2">Crave Driver Program</h4>
                  <p className="text-xs text-stone-500 leading-relaxed mb-4 flex-grow">
                    Flexible hours, weekly payouts, and competitive rates. Deliver delicious meals inside South Africa.
                  </p>
                  <div className="w-full space-y-2 mt-auto">
                    <button
                      onClick={() => selectProgram('driver')}
                      className="w-full py-2.5 bg-primary text-white text-xs font-bold rounded-xl hover:opacity-90 transition-all shadow-sm"
                    >
                      Join as Driver
                    </button>
                    <button
                      onClick={() => setSelectedProposalKey('driver')}
                      className="w-full py-2 bg-stone-200/80 hover:bg-stone-300/80 text-stone-800 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-1.5"
                    >
                      <FileText size={14} className="text-primary" /> View Business Proposal
                    </button>
                  </div>
                </div>

                {/* Merchant Choice Card */}
                <div className="flex flex-col items-center text-center p-6 bg-stone-50 hover:bg-stone-100/50 border-2 border-stone-200/60 hover:border-secondary/40 rounded-2xl transition-all group shadow-sm hover:shadow relative">
                  <div className="w-16 h-16 bg-secondary/10 text-[#f58220] rounded-2xl flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                    <Building size={32} />
                  </div>
                  <h4 className="font-bold text-lg text-stone-900 mb-2">Merchant Partner</h4>
                  <p className="text-xs text-stone-500 leading-relaxed mb-4 flex-grow">
                    Boost your restaurant sales, reach more hungry clients, and leverage our premium delivery fleet.
                  </p>
                  <div className="w-full space-y-2 mt-auto">
                    <button
                      onClick={() => selectProgram('merchant')}
                      className="w-full py-2.5 bg-[#f58220] text-white text-xs font-bold rounded-xl hover:opacity-90 transition-all shadow-sm"
                    >
                      Join as Merchant
                    </button>
                    <button
                      onClick={() => setSelectedProposalKey('merchant')}
                      className="w-full py-2 bg-stone-200/80 hover:bg-stone-300/80 text-stone-800 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-1.5"
                    >
                      <FileText size={14} className="text-[#f58220]" /> View Business Proposal
                    </button>
                  </div>
                </div>

                {/* Franchise Choice Card */}
                <div className="flex flex-col items-center text-center p-6 bg-stone-50 hover:bg-stone-100/50 border-2 border-stone-200/60 hover:border-amber-500/40 rounded-2xl transition-all group shadow-sm hover:shadow relative">
                  <div className="w-16 h-16 bg-amber-500/10 text-amber-600 rounded-2xl flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                    <Crown size={32} />
                  </div>
                  <h4 className="font-bold text-lg text-stone-900 mb-2">Franchise Merchant Partner</h4>
                  <p className="text-xs text-stone-500 leading-relaxed mb-4 flex-grow">
                    For restaurant chains, multi-outlet groups & master franchises looking for seamless fleet integration.
                  </p>
                  <div className="w-full space-y-2 mt-auto">
                    <button
                      onClick={() => selectProgram('franchise')}
                      className="w-full py-2.5 bg-amber-600 text-white text-xs font-bold rounded-xl hover:opacity-90 transition-all shadow-sm"
                    >
                      Join as Franchise Partner
                    </button>
                    <button
                      onClick={() => setSelectedProposalKey('franchise')}
                      className="w-full py-2 bg-stone-200/80 hover:bg-stone-300/80 text-stone-800 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-1.5"
                    >
                      <FileText size={14} className="text-amber-600" /> View Business Proposal
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {programType && (
        <div className="max-w-4xl mx-auto">
          {/* Back Button */}
          <button
            onClick={() => {
              setProgramType(null);
              setShowChoiceModal(true);
            }}
            className="flex items-center gap-2 text-stone-600 hover:text-stone-900 font-semibold mb-6 transition-colors"
          >
            <ArrowLeft size={18} /> Back to selection
          </button>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Left: Program Requirements Card */}
            <div className="lg:col-span-1 space-y-6">
              <div className="bg-white rounded-3xl p-6 shadow-md border border-stone-100 sticky top-24">
                <h3 className="font-extrabold text-xl text-stone-900 mb-4">
                  {programType === 'driver' ? 'Driver Requirements' : programType === 'franchise' ? 'Franchise Partner Requirements' : 'Merchant Requirements'}
                </h3>
                
                {programType === 'driver' ? (
                  <ul className="space-y-4">
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Age Limit</strong>
                        Minimum 18 years old.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Right to Work</strong>
                        South African ID or valid passport with work permit, asylum, or refugee permit.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Vehicle Spec</strong>
                        Car, scooter, or motorbike. Must be registered and insured if motorized.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">SARS Tax</strong>
                        SARS Tax Confirmation Letter required.
                      </div>
                    </li>
                  </ul>
                ) : programType === 'franchise' ? (
                  <ul className="space-y-4">
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Franchise Reg</strong>
                        CIPC / Master Brand Registration documentation.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Franchise Agreement</strong>
                        Valid Master Franchise Agreement or Brand Ownership Proof.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Health & Safety</strong>
                        Food Safety & Health permits across participating outlets.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Corporate Banking</strong>
                        Official Corporate or Franchise HQ Bank Account details.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Tax Clearance</strong>
                        SARS Tax/VAT clearance certificate.
                      </div>
                    </li>
                  </ul>
                ) : (
                  <ul className="space-y-4">
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Business Reg</strong>
                        Valid Business Registration Certificate.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Food Safety</strong>
                        Food Safety & Health permits are mandatory.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Liquor Licence</strong>
                        Required only if selling alcoholic beverages.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Banking</strong>
                        Active Business bank account for weekly payouts.
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Tax Clearance</strong>
                        SARS Tax/VAT clearance certificate.
                      </div>
                    </li>
                  </ul>
                )}

                <div className="mt-6 pt-6 border-t border-stone-100">
                  <button
                    type="button"
                    onClick={() => programType && setSelectedProposalKey(programType)}
                    className="w-full py-3 px-4 bg-gradient-to-r from-stone-900 to-stone-800 hover:from-black hover:to-stone-900 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow transition-all"
                  >
                    <FileText size={16} className="text-[#f58220]" />
                    <span>View Business Proposal & Benefits</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Right: Submission Form */}
            <div className="lg:col-span-2 bg-white rounded-3xl p-8 shadow-md border border-stone-100">
              <h2 className="text-2xl font-extrabold text-stone-900 mb-2">
                {programType === 'driver' ? 'Apply as a Crave Driver' : programType === 'franchise' ? 'Become a Franchise Merchant Partner' : 'Become a Merchant Partner'}
              </h2>
              <p className="text-stone-500 text-sm mb-8 leading-relaxed">
                Provide your details and upload the required documentation. All uploads marked with <span className="text-red-500 font-bold">*</span> are compulsory.
              </p>

              <form onSubmit={handleSubmit} className="space-y-6">
                {/* Personal / Business Details */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-2">
                      {programType === 'driver' ? 'Full Name' : programType === 'franchise' ? 'Franchise Brand / Group Name' : 'Business Name'}
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={e => setFullName(e.target.value)}
                      placeholder={programType === 'driver' ? "Your full name" : programType === 'franchise' ? "e.g. Crave Burger Group HQ" : "Your official business name"}
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 outline-none focus:border-stone-900 transition-colors text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-2">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 outline-none focus:border-stone-900 transition-colors text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-2">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={e => setPhone(e.target.value)}
                      placeholder="e.g. +27 82 123 4567"
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 outline-none focus:border-stone-900 transition-colors text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-stone-700 uppercase tracking-wider mb-2">
                      {programType === 'driver' ? 'Physical Address' : programType === 'franchise' ? 'HQ Address & Outlets Count' : 'Business Type / Cuisine'}
                    </label>
                    <input
                      type="text"
                      required
                      value={extraInfo}
                      onChange={e => setExtraInfo(e.target.value)}
                      placeholder={programType === 'driver' ? "City, suburb, and street" : programType === 'franchise' ? "e.g. Sandton HQ (12 outlets)" : "e.g. Fast Food, Burger, Cafe"}
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 outline-none focus:border-stone-900 transition-colors text-sm"
                    />
                  </div>
                </div>

                {/* File Upload Lists */}
                <div className="border-t border-stone-100 pt-6">
                  <h4 className="font-bold text-stone-900 mb-4 text-sm uppercase tracking-wider">Required Documents</h4>
                  
                  {programType === 'driver' ? (
                    <div className="space-y-4">
                      {/* Driver's License */}
                      <DocumentUploadField
                        label="Driver’s License"
                        required={true}
                        id="license"
                        state={driverFiles.license}
                        onChange={(file) => handleFileChange('driver', 'license', file)}
                      />

                      {/* PrDP */}
                      <DocumentUploadField
                        label="PrDP (Only required if vehicles exceed 3,500kg)"
                        required={false}
                        id="prdp"
                        state={driverFiles.prdp}
                        onChange={(file) => handleFileChange('driver', 'prdp', file)}
                      />

                      {/* Safety & Background Check */}
                      <div className="bg-stone-50 rounded-2xl p-4 border border-stone-100">
                        <span className="block text-xs font-bold text-stone-700 uppercase mb-2">
                          Safety & Criminal Record Screening <span className="text-red-500">*</span>
                        </span>
                        <p className="text-[11px] text-stone-500 mb-3 leading-relaxed">
                          Must be officially screened (via PostNet, Jetline, or registered MIE centers).
                          You can upload the screening certificate OR paste your HURU System shareable link.
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <DocumentUploadField
                            label="Background Screening Document"
                            required={!huruLink}
                            id="background"
                            state={driverFiles.background}
                            onChange={(file) => handleFileChange('driver', 'background', file)}
                          />
                          <div>
                            <label className="block text-[11px] font-bold text-stone-600 mb-1">
                              Or Share HURU System Link
                            </label>
                            <input
                              type="url"
                              value={huruLink}
                              onChange={e => setHuruLink(e.target.value)}
                              placeholder="https://huru.co.za/verify/..."
                              className="w-full px-3 py-2 text-xs rounded-xl border border-stone-200 outline-none focus:border-stone-900 bg-white"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Vehicle disc */}
                      <DocumentUploadField
                        label="Vehicle Documentation: Valid license disc"
                        required={true}
                        id="licenseDisc"
                        state={driverFiles.licenseDisc}
                        onChange={(file) => handleFileChange('driver', 'licenseDisc', file)}
                      />

                      {/* Banking */}
                      <DocumentUploadField
                        label="Proof of active bank account (to receive weekly payouts)"
                        required={true}
                        id="banking"
                        state={driverFiles.banking}
                        onChange={(file) => handleFileChange('driver', 'banking', file)}
                      />

                      {/* Car Insurance */}
                      <DocumentUploadField
                        label="Proof of Personal Car Insurance with 'Business Use' or 'Delivery' Extension"
                        required={true}
                        id="insurance"
                        state={driverFiles.insurance}
                        onChange={(file) => handleFileChange('driver', 'insurance', file)}
                      />

                      {/* SARS Letter */}
                      <DocumentUploadField
                        label="SARS Tax Confirmation Letter"
                        required={true}
                        id="sars"
                        state={driverFiles.sars}
                        onChange={(file) => handleFileChange('driver', 'sars', file)}
                      />

                      {/* CoA */}
                      <DocumentUploadField
                        label="Certificate of Acceptability (CoA)"
                        required={true}
                        id="coa"
                        state={driverFiles.coa}
                        onChange={(file) => handleFileChange('driver', 'coa', file)}
                      />
                    </div>
                  ) : programType === 'franchise' ? (
                    <div className="space-y-4">
                      {/* Franchise Registration */}
                      <DocumentUploadField
                        label="Franchise / Brand Registration Certificate"
                        required={true}
                        id="registration"
                        state={franchiseFiles.registration}
                        onChange={(file) => handleFileChange('franchise', 'registration', file)}
                      />

                      {/* Master Franchise Agreement */}
                      <DocumentUploadField
                        label="Master Franchise Agreement or Brand Ownership Proof"
                        required={true}
                        id="franchiseAgreement"
                        state={franchiseFiles.franchiseAgreement}
                        onChange={(file) => handleFileChange('franchise', 'franchiseAgreement', file)}
                      />

                      {/* Food Safety Permit */}
                      <DocumentUploadField
                        label="Food Safety & Health Permits"
                        required={true}
                        id="safetyPermit"
                        state={franchiseFiles.safetyPermit}
                        onChange={(file) => handleFileChange('franchise', 'safetyPermit', file)}
                      />

                      {/* Corporate Bank Account */}
                      <DocumentUploadField
                        label="Proof of Corporate / Franchise HQ Bank Account"
                        required={true}
                        id="bankAccount"
                        state={franchiseFiles.bankAccount}
                        onChange={(file) => handleFileChange('franchise', 'bankAccount', file)}
                      />

                      {/* Tax clearance */}
                      <DocumentUploadField
                        label="Tax/VAT Clearance Certificate"
                        required={true}
                        id="taxClearance"
                        state={franchiseFiles.taxClearance}
                        onChange={(file) => handleFileChange('franchise', 'taxClearance', file)}
                      />
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Business Registration */}
                      <DocumentUploadField
                        label="Business Registration Certificate"
                        required={true}
                        id="registration"
                        state={merchantFiles.registration}
                        onChange={(file) => handleFileChange('merchant', 'registration', file)}
                      />

                      {/* Food Safety Permit */}
                      <DocumentUploadField
                        label="Food Safety & Health Permits"
                        required={true}
                        id="safetyPermit"
                        state={merchantFiles.safetyPermit}
                        onChange={(file) => handleFileChange('merchant', 'safetyPermit', file)}
                      />

                      {/* Liquor Licence */}
                      <DocumentUploadField
                        label="Liquor Licence (If Applicable)"
                        required={false}
                        id="liquorLicense"
                        state={merchantFiles.liquorLicense}
                        onChange={(file) => handleFileChange('merchant', 'liquorLicense', file)}
                      />

                      {/* Business Bank Account */}
                      <DocumentUploadField
                        label="Proof of Business Bank Account"
                        required={true}
                        id="bankAccount"
                        state={merchantFiles.bankAccount}
                        onChange={(file) => handleFileChange('merchant', 'bankAccount', file)}
                      />

                      {/* Tax clearance */}
                      <DocumentUploadField
                        label="Tax/VAT Clearance Certificate"
                        required={true}
                        id="taxClearance"
                        state={merchantFiles.taxClearance}
                        onChange={(file) => handleFileChange('merchant', 'taxClearance', file)}
                      />
                    </div>
                  )}
                </div>

                {/* Google Drive Integration Security Box */}
                <div className="bg-stone-50 rounded-2xl p-6 border border-stone-200 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-stone-100 rounded-xl text-[#f58220]">
                      <Lock size={20} />
                    </div>
                    <div>
                      <h4 className="font-bold text-stone-900 text-sm">Google Drive Secure Document Sync</h4>
                      <p className="text-xs text-stone-500 mt-1 leading-relaxed">
                        To submit your application, we will securely upload your documents directly to a dedicated folder. This requires connecting with your Google account.
                      </p>
                    </div>
                  </div>

                  {googleToken ? (
                    <div className="flex items-center justify-between bg-white px-4 py-3 rounded-xl border border-green-200">
                      <div className="flex items-center gap-2 text-green-700 text-xs font-semibold">
                        <CheckCircle2 size={16} /> Connected as {googleUserEmail}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setGoogleToken(null);
                          setGoogleUserEmail(null);
                        }}
                        className="text-stone-400 hover:text-stone-600 text-xs font-bold"
                      >
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleGoogleDriveConnect}
                      disabled={authProgress}
                      className="w-full py-3 bg-white hover:bg-stone-50 text-stone-700 font-bold text-sm border-2 border-stone-200 rounded-xl flex items-center justify-center gap-2 transition-all"
                    >
                      {authProgress ? (
                        <>
                          <Loader2 className="animate-spin text-stone-500" size={18} /> Connecting to Google...
                        </>
                      ) : (
                        <>
                          <svg className="w-4 h-4" viewBox="0 0 24 24">
                            <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v3.9h6.6c-.28 1.5-.1.3-1.14 2.19l3.5 2.7c2.05-1.9 3.23-4.7 3.23-7.9c0-.28-.02-.55-.05-.82z"/>
                            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.9l-3.5-2.7c-1 .67-2.28 1.07-3.71 1.07c-2.85 0-5.26-1.92-6.12-4.51l-3.6 2.8C5.02 21.3 8.24 24 12 24z"/>
                            <path fill="#FBBC05" d="M5.88 14.96c-.22-.67-.35-1.39-.35-2.13s.13-1.46.35-2.13l-3.6-2.8C1.4 9.4 0 11.6 0 14c0 2.4.92 4.6 2.56 6.13l3.6-2.82c-.17-.11-.28-.22-.28-.35z"/>
                            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0C8.24 0 5.02 2.7 3.02 6.13l3.6 2.82c.86-2.6 3.27-4.51 6.12-4.51z"/>
                          </svg>
                          Connect Google Drive
                        </>
                      )}
                    </button>
                  )}
                </div>

                {submitError && (
                  <div className="p-4 bg-red-50 text-red-600 rounded-xl flex items-start gap-2 text-xs font-semibold">
                    <AlertCircle className="flex-shrink-0" size={16} />
                    <span>{submitError}</span>
                  </div>
                )}

                {/* Submit Action */}
                <button
                  type="submit"
                  disabled={
                    isSubmitting || 
                    !googleToken || 
                    (programType === 'driver' ? !isDriverFormValid() : programType === 'franchise' ? !isFranchiseFormValid() : !isMerchantFormValid())
                  }
                  className="w-full py-4 bg-[#2f2f2f] hover:bg-stone-800 disabled:opacity-55 disabled:cursor-not-allowed text-white font-extrabold rounded-xl transition-all shadow-md flex items-center justify-center gap-2"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="animate-spin" size={18} /> Processing Application & Syncing with Google Drive...
                    </>
                  ) : (
                    'Submit Application'
                  )}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Proposal Preview Modal */}
      <AnimatePresence>
        {selectedProposalKey && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-stone-200 overflow-hidden relative"
            >
              {/* Modal Top Header */}
              <div className="bg-[#2f2f2f] text-white p-6 flex flex-wrap items-center justify-between gap-4 border-b border-stone-800">
                <div className="flex items-center gap-4">
                  <img src={logo} alt="The Crave Logo" className="h-10 md:h-12 object-contain bg-white/10 p-1.5 rounded-xl border border-white/20" />
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-widest text-[#f58220]">
                      {PROPOSALS[selectedProposalKey].tier}
                    </span>
                    <h3 className="text-lg md:text-xl font-extrabold text-white">
                      {PROPOSALS[selectedProposalKey].title}
                    </h3>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadProposalPdf(selectedProposalKey)}
                    disabled={isGeneratingPdf}
                    className="px-4 py-2 bg-[#f58220] hover:bg-amber-600 text-white font-bold text-xs rounded-xl flex items-center gap-2 shadow transition-all disabled:opacity-50"
                  >
                    {isGeneratingPdf ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Download size={14} />
                    )}
                    <span>Download PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedProposalKey(null)}
                    className="p-2 text-stone-400 hover:text-white transition-colors"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              {/* Modal Scrollable Body */}
              <div className="p-6 md:p-8 overflow-y-auto space-y-6 flex-grow bg-stone-50/50">
                {/* Target Audience Note */}
                <div className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-4 flex items-start gap-3">
                  <Sparkles size={20} className="text-[#f58220] flex-shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-xs font-bold text-stone-900 block">Target Candidate Profile</strong>
                    <p className="text-xs text-stone-600 mt-0.5">{PROPOSALS[selectedProposalKey].targetAudience}</p>
                  </div>
                </div>

                {/* Sections */}
                {PROPOSALS[selectedProposalKey].sections.map((sec, idx) => (
                  <div key={idx} className="bg-white rounded-2xl p-6 shadow-sm border border-stone-100 space-y-3">
                    <h4 className="text-sm md:text-base font-extrabold text-stone-900 border-b border-stone-100 pb-2 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[#f58220]" />
                      {sec.heading}
                    </h4>

                    {sec.content.map((p, pIdx) => (
                      <p key={pIdx} className="text-xs text-stone-600 leading-relaxed">
                        {p}
                      </p>
                    ))}

                    {sec.bullets && (
                      <ul className="space-y-2 pt-2">
                        {sec.bullets.map((b, bIdx) => (
                          <li key={bIdx} className="text-xs text-stone-700 flex items-start gap-2">
                            <span className="text-[#f58220] font-bold">•</span>
                            <span>{b}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {sec.table && (
                      <div className="pt-3 overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse border border-stone-200 rounded-xl overflow-hidden">
                          <thead>
                            <tr className="bg-stone-900 text-white font-bold text-[11px]">
                              {sec.table.headers.map((h, hIdx) => (
                                <th key={hIdx} className="p-3 border-b border-stone-800">{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {sec.table.rows.map((row, rIdx) => (
                              <tr key={rIdx} className={rIdx % 2 === 0 ? "bg-stone-50" : "bg-white"}>
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="p-3 border-t border-stone-200 text-stone-700">{cell}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Modal Bottom Footer Bar */}
              <div className="bg-white border-t border-stone-200 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="text-xs text-stone-500">
                  <span>The Crave South Africa | Business Proposal & Partnership Blueprint</span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedProposalKey(null)}
                    className="px-5 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 font-bold text-xs rounded-xl transition-all"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadProposalPdf(selectedProposalKey)}
                    disabled={isGeneratingPdf}
                    className="px-6 py-2.5 bg-[#f58220] hover:bg-amber-600 text-white font-bold text-xs rounded-xl flex items-center gap-2 shadow transition-all disabled:opacity-50"
                  >
                    {isGeneratingPdf ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                    <span>Download Official PDF Proposal</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

interface DocumentUploadProps {
  label: string;
  required: boolean;
  id: string;
  state: FileUploadState;
  onChange: (file: File | null) => void;
}

function DocumentUploadField({ label, required, id, state, onChange }: DocumentUploadProps) {
  return (
    <div className="flex flex-col gap-1.5 p-3 rounded-xl border border-stone-200 bg-white">
      <div className="flex justify-between items-center">
        <span className="text-xs font-bold text-stone-700">
          {label} {required && <span className="text-red-500 font-bold">*</span>}
        </span>
        {state.file && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="text-xs text-red-500 hover:text-red-700 font-bold transition-colors"
          >
            Remove
          </button>
        )}
      </div>

      {state.file ? (
        <div className="flex items-center gap-2 text-xs text-stone-600 font-medium bg-stone-50 p-2.5 rounded-lg border border-stone-100">
          <FileText size={16} className="text-stone-400" />
          <span className="truncate max-w-[200px]">{state.file.name}</span>
          <span className="text-[10px] text-stone-400">({(state.file.size / 1024 / 1024).toFixed(2)} MB)</span>
          <div className="ml-auto text-green-500 flex items-center gap-1 font-bold text-[10px] uppercase">
            <Check size={12} /> Selected
          </div>
        </div>
      ) : (
        <label className="flex items-center justify-center gap-2 border-2 border-dashed border-stone-200 hover:border-stone-400 py-3 rounded-lg cursor-pointer bg-stone-50/50 hover:bg-stone-50 transition-all">
          <Upload size={14} className="text-stone-400" />
          <span className="text-xs text-stone-500 font-semibold">Select document</span>
          <input
            type="file"
            className="hidden"
            accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
            onChange={e => {
              const file = e.target.files?.[0] || null;
              onChange(file);
            }}
          />
        </label>
      )}
    </div>
  );
}
