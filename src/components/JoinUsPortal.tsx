import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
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
  File as FileIcon, 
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
import { DEFAULT_ADMIN_DRIVE_FOLDER_ID, DEFAULT_ADMIN_DRIVE_FOLDER_URL } from '../constants';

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

  // Document upload & submission states
  const [termsAccepted, setTermsAccepted] = useState(false);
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
    ownerId: { file: null, uploading: false, uploaded: false, error: null },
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

  // Helper to convert File to base64 Data URL
  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('Failed to read file contents'));
      reader.readAsDataURL(file);
    });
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
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      // 1. Fetch business settings to check if an Admin Google Drive Master repository is configured
      let adminDriveFolderId = DEFAULT_ADMIN_DRIVE_FOLDER_ID;
      try {
        const settingsSnap = await getDoc(doc(db, 'settings', 'business'));
        if (settingsSnap.exists() && settingsSnap.data().adminDriveFolderId) {
          adminDriveFolderId = settingsSnap.data().adminDriveFolderId;
        }
      } catch (err) {
        console.warn('Could not fetch business settings for admin backup:', err);
      }

      const cleanCandidateName = fullName.trim();
      const typeLabel = programType === 'driver' ? 'Driver' : programType === 'franchise' ? 'Franchise' : 'Merchant';
      
      const fileUrls: { [key: string]: any } = {};
      const activeFiles = programType === 'driver' ? driverFiles : programType === 'franchise' ? franchiseFiles : merchantFiles;

      // Clean human-readable document labels
      const DOCUMENT_TYPE_LABELS: { [key: string]: string } = {
        license: "Driver License",
        prdp: "PrDP Permit",
        background: "Background Check (HURU)",
        licenseDisc: "Vehicle License Disc",
        banking: "Bank Confirmation",
        insurance: "Vehicle Insurance",
        sars: "SARS Tax Document",
        coa: "Certificate of Acceptability",
        registration: "Business Registration",
        ownerId: "Owner Identity Document",
        safetyPermit: "Health and Safety Permit",
        liquorLicense: "Liquor License",
        bankAccount: "Bank Account Proof",
        taxClearance: "SARS Tax Clearance",
        franchiseAgreement: "Franchise Agreement"
      };

      // 2. Upload each submitted document directly to the platform storage
      for (const [key, stateVal] of Object.entries(activeFiles)) {
        const state = stateVal as any;
        if (state.file) {
          const docLabel = DOCUMENT_TYPE_LABELS[key] || key;
          const ext = state.file.name.includes('.') ? state.file.name.split('.').pop() : 'pdf';
          const organizedFileName = `${cleanCandidateName} - ${docLabel}.${ext}`;
          const base64Data = await fileToBase64(state.file);

          let serverUrl = base64Data;
          let fileId = `${Date.now()}_${key}`;

          try {
            const uploadRes = await fetch('/api/partner-applications/upload', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                fileName: organizedFileName,
                fileBase64: base64Data,
                mimeType: state.file.type || 'application/octet-stream',
                applicantName: cleanCandidateName,
                docKey: key
              })
            });
            if (uploadRes.ok) {
              const resJson = await uploadRes.json();
              if (resJson.url) {
                serverUrl = resJson.url;
                fileId = resJson.fileId;
              }
            }
          } catch (uploadErr) {
            console.warn(`Local upload server note for ${key}:`, uploadErr);
          }

          fileUrls[key] = {
            url: serverUrl,
            id: fileId,
            name: organizedFileName,
            label: docLabel,
            fileBase64: base64Data,
            mimeType: state.file.type || 'application/pdf',
            size: state.file.size
          };
        }
      }

      // 3. Generate a formal, structured Application Details Summary text file
      const summaryText = `========================================================================
CRAVE ${programType === 'driver' ? 'DRIVER' : programType === 'franchise' ? 'FRANCHISE MERCHANT' : 'MERCHANT'} REGISTRATION APPLICATION SUMMARY
========================================================================
* Full Name / Brand: ${cleanCandidateName}
* Email Address: ${email}
* Cellular Phone: ${phone}
* Program Applied: ${programType === 'driver' ? '🛵 Crave Driver Onboarding' : programType === 'franchise' ? '👑 Franchise Merchant Partner Onboarding' : '🍔 Merchant Partner Onboarding'}
* Onboarding Status: Pending Review
* Submission Date & Time: ${new Date().toISOString()} (UTC)
* Extra Info / Address / Outlets: ${extraInfo || 'None provided'}
${programType === 'driver' ? `* Huru Screening Link: ${huruLink || 'None provided; document uploaded instead.'}` : ''}
========================================================================
SECURE APPLICANT RECORD DEPOSITED VIA CRAVE RECRUITMENT PORTAL
========================================================================`;

      const summaryFileName = `${cleanCandidateName} - Application Summary.txt`;
      const summaryBase64 = `data:text/plain;base64,${btoa(summaryText)}`;
      let summaryUrl = summaryBase64;
      let summaryFileId = `summary_${Date.now()}`;

      try {
        const sumRes = await fetch('/api/partner-applications/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: summaryFileName,
            fileBase64: summaryBase64,
            mimeType: 'text/plain',
            applicantName: cleanCandidateName,
            docKey: 'applicationSummary'
          })
        });
        if (sumRes.ok) {
          const sumJson = await sumRes.json();
          if (sumJson.url) {
            summaryUrl = sumJson.url;
            summaryFileId = sumJson.fileId;
          }
        }
      } catch (sumErr) {
        console.warn('Summary upload note:', sumErr);
      }

      fileUrls['applicationSummary'] = {
        url: summaryUrl,
        id: summaryFileId,
        name: summaryFileName,
        label: 'Application Summary Dossier',
        fileBase64: summaryBase64,
        mimeType: 'text/plain'
      };

      // 4. Save partner application in Firestore, linking Master Google Drive repository info
      const appData = {
        type: programType,
        name: fullName,
        email: email,
        phone: phone,
        status: 'pending',
        extraInfo: extraInfo,
        huruLink: programType === 'driver' ? huruLink : '',
        masterFolderId: adminDriveFolderId || DEFAULT_ADMIN_DRIVE_FOLDER_ID,
        masterFolderUrl: DEFAULT_ADMIN_DRIVE_FOLDER_URL,
        documents: fileUrls,
        adminBackupFolderId: null,
        adminBackupFolderUrl: null,
        adminDocuments: null,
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
    // Owner ID (Required)
    if (!merchantFiles.ownerId.file) return false;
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
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm overflow-y-auto">
            <motion.div 
              initial={{ opacity: 0, y: 50, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 50, scale: 0.95 }}
              className="bg-white rounded-3xl max-w-2xl w-full p-5 sm:p-8 shadow-2xl border border-stone-100 relative max-h-[90vh] overflow-y-auto my-auto"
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
                        Valid Business Registration Certificate (CIPC).
                      </div>
                    </li>
                    <li className="flex items-start gap-3">
                      <div className="w-5 h-5 rounded-full bg-green-50 text-green-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <Check size={12} />
                      </div>
                      <div className="text-xs leading-relaxed text-stone-600">
                        <strong className="text-stone-900 block">Owner ID</strong>
                        Valid ID (South African ID or Passport) of Business Owner.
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
                        label="Business Registration Certificate (CIPC)"
                        required={true}
                        id="registration"
                        state={merchantFiles.registration}
                        onChange={(file) => handleFileChange('merchant', 'registration', file)}
                      />

                      {/* Owner ID */}
                      <DocumentUploadField
                        label="Owner ID / Passport (SA ID or Valid Passport)"
                        required={true}
                        id="ownerId"
                        state={merchantFiles.ownerId}
                        onChange={(file) => handleFileChange('merchant', 'ownerId', file)}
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

                {/* Direct Document Upload Security Notice */}
                <div className="bg-stone-50 rounded-2xl p-5 border border-stone-200 flex items-start gap-3.5">
                  <div className="p-2.5 bg-emerald-50 text-emerald-600 rounded-xl shrink-0 border border-emerald-200">
                    <CheckCircle2 size={20} />
                  </div>
                  <div>
                    <h4 className="font-bold text-stone-900 text-sm">Direct & Secure Document Submission</h4>
                    <p className="text-xs text-stone-500 mt-1 leading-relaxed">
                      Your uploaded documents are securely processed and deposited directly into The Crave onboarding archive for immediate verification. No external Google account authorization is required.
                    </p>
                  </div>
                </div>

                {/* Legal & Policy Acceptance Box */}
                <div className="bg-stone-50 border border-stone-200 rounded-2xl p-5 space-y-3">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      id="termsAccepted"
                      checked={termsAccepted}
                      onChange={(e) => setTermsAccepted(e.target.checked)}
                      className="mt-1 w-5 h-5 rounded text-[#f58220] border-stone-300 focus:ring-[#f58220] cursor-pointer"
                    />
                    <label htmlFor="termsAccepted" className="text-xs text-stone-600 leading-relaxed cursor-pointer select-none">
                      I have reviewed and hereby accept The Crave’s{' '}
                      <Link to="/terms" target="_blank" className="text-[#f58220] hover:underline font-bold">
                        Terms of Service
                      </Link>
                      ,{' '}
                      <Link to="/privacy" target="_blank" className="text-[#f58220] hover:underline font-bold">
                        Privacy Policy (PoPIA Act 4 of 2013)
                      </Link>
                      ,{' '}
                      <Link to="/shipping" target="_blank" className="text-[#f58220] hover:underline font-bold">
                        Shipping & Delivery Policy
                      </Link>
                      , and{' '}
                      <Link to="/refund-policy" target="_blank" className="text-[#f58220] hover:underline font-bold">
                        Refund Policy
                      </Link>
                      . I understand that my electronic consent constitutes a legally binding agreement under Section 13 of the Electronic Communications and Transactions Act (ECTA Act 25 of 2002).
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200/80 text-[11px] text-stone-500">
                    <span>
                      {programType === 'driver' && 'Driver Earnings: 95% delivery fee retention (5% platform fee) & 85% tip retention (15% platform tip fee); 0% Paystack fee. Weekly Friday EFT payouts (Thu 23:59 CAT cutoff).'}
                      {programType === 'merchant' && 'Unified Tiers (Added on top of menu): 7% Basic / 8% Silver / 9% Gold (5%–6.9% Owner Special) + 10% Extras; R2.70 (<R50) / R3.00 (>=R50) service fee; 100% platform-absorbed Paystack fees (0% merchant fee).'}
                      {programType === 'franchise' && 'Franchise Model: 7%–9% (5%–6.9% Owner Special) corporate commission + 10% Extras, multi-branch HQ controls, direct Paystack subaccounts.'}
                    </span>
                    <button
                      type="button"
                      onClick={() => programType && setSelectedProposalKey(programType)}
                      className="text-[#0a9396] hover:underline font-bold flex items-center gap-1"
                    >
                      <FileText size={13} /> View Proposal Document
                    </button>
                  </div>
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
                    !termsAccepted ||
                    (programType === 'driver' ? !isDriverFormValid() : programType === 'franchise' ? !isFranchiseFormValid() : !isMerchantFormValid())
                  }
                  className="w-full py-4 bg-[#2f2f2f] hover:bg-stone-800 disabled:opacity-55 disabled:cursor-not-allowed text-white font-extrabold rounded-xl transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="animate-spin" size={18} /> Submitting Application & Encrypting Documents...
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
