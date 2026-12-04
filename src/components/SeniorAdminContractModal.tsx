import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldCheck, FileText, Lock, Sparkles, Scale, ExternalLink, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../firebase';
import { 
  detectSeniorAdminDetails, 
  SENIOR_ADMIN_CONTRACT_TEXT, 
  archiveSeniorAdminContractInBackground,
  SeniorAdminDetails 
} from '../utils/seniorAdminContract';
import { getInMemoryOwnerDriveToken } from '../utils/ownerContractDriveArchive';

interface SeniorAdminContractModalProps {
  onDismiss?: () => void;
  isOpenOverride?: boolean;
}

export const SeniorAdminContractModal: React.FC<SeniorAdminContractModalProps> = ({ 
  onDismiss,
  isOpenOverride 
}) => {
  const { user, profile, isAdminSenior, isOwner } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [details, setDetails] = useState<SeniorAdminDetails>({
    name: '',
    idNumber: '',
    email: '',
    roleDescription: ''
  });
  const [signedState, setSignedState] = useState<boolean>(false);
  const [driveLink, setDriveLink] = useState<string | null>(null);
  const [showToast, setShowToast] = useState(false);

  // Determine if user is Senior Admin
  const isUserSeniorAdmin = Boolean(
    isAdminSenior || 
    isOwner || 
    profile?.role === 'admin_senior' || 
    profile?.role === 'admin' ||
    user?.email?.toLowerCase().includes('frans') ||
    user?.email?.toLowerCase().includes('bongani') ||
    user?.email?.toLowerCase().includes('linda') ||
    user?.email?.toLowerCase().includes('236lack')
  );

  useEffect(() => {
    if (!user || !isUserSeniorAdmin) {
      setIsOpen(false);
      return;
    }

    const d = detectSeniorAdminDetails(user.email, profile?.displayName || user.displayName);
    setDetails(d);

    // Check if contract already signed in profile
    const alreadySigned = Boolean(
      profile?.seniorAdminContractSigned || 
      localStorage.getItem(`senior_admin_signed_${user.uid}`) === 'true'
    );

    setSignedState(alreadySigned);

    if (isOpenOverride !== undefined) {
      setIsOpen(Boolean(isOpenOverride));
    } else {
      setIsOpen(false);
    }
  }, [user, profile, isUserSeniorAdmin, isOpenOverride]);

  if (!user || !isUserSeniorAdmin || (!isOpen && !showToast)) {
    return null;
  }

  const handleAgreeAndSubmit = () => {
    if (!agreed) return;

    // 1. INSTANT NON-BLOCKING UI TRANSITION (Satisfying prompt constraint)
    setIsOpen(false);
    setSignedState(true);
    localStorage.setItem(`senior_admin_signed_${user.uid}`, 'true');
    setShowToast(true);

    // Auto-hide toast after 6 seconds
    setTimeout(() => {
      setShowToast(false);
    }, 6000);

    if (onDismiss) {
      onDismiss();
    }

    // 2. BACKGROUND PROCESSING (Record in Firestore & queue for 236lack@gmail.com Drive archive)
    const googleToken = getInMemoryOwnerDriveToken();
    archiveSeniorAdminContractInBackground(user.uid, details, googleToken, (res) => {
      if (res?.driveLink) {
        setDriveLink(res.driveLink);
      }
    });
  };

  return (
    <>
      {/* Non-blocking Background Process Toast */}
      <AnimatePresence>
        {showToast && (
          <motion.div
            initial={{ opacity: 0, y: -50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.9 }}
            className="fixed top-5 right-5 z-[9999] bg-stone-900 border border-amber-500/40 text-white p-4 rounded-2xl shadow-2xl max-w-md flex items-center gap-3 backdrop-blur-md"
          >
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
              <CheckCircle2 size={20} className="animate-pulse" />
            </div>
            <div className="flex-1 text-left">
              <h4 className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                Contract Signed & Recorded
              </h4>
              <p className="text-[11px] text-stone-300 font-medium">
                Your contract is recorded for <strong>{details.name}</strong> ({details.idNumber}) and queued for owner Google Drive archival.
              </p>
            </div>
            <button 
              onClick={() => setShowToast(false)}
              className="text-stone-400 hover:text-white text-xs font-bold px-2 py-1 rounded"
            >
              ✕
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Senior Admin Interactive Contract Modal */}
      <AnimatePresence>
        {isOpen && (
          <div 
            className="fixed inset-0 z-[9990] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md overflow-y-auto"
            style={{
              paddingTop: 'max(44px, var(--admin-top-padding, 0px))',
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-stone-900 border border-amber-500/30 w-full max-w-3xl rounded-3xl overflow-hidden shadow-2xl flex flex-col my-auto max-h-[90vh]"
            >
              {/* Modal Header */}
              <div className="bg-gradient-to-r from-stone-950 via-stone-900 to-stone-950 p-6 border-b border-amber-500/20 flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                    <Scale size={24} />
                  </div>
                  <div className="text-left">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[9px] font-black uppercase tracking-widest rounded-full">
                        Senior Admin Exclusive Contract
                      </span>
                      <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[9px] font-black uppercase tracking-widest rounded-full flex items-center gap-1">
                        <Lock size={10} /> Binding Agreement
                      </span>
                    </div>
                    <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight mt-1">
                      PRIVACY POLICY, INTERACTIVE CONTRACT & PLATFORM TERMS OF SERVICE
                    </h2>
                  </div>
                </div>

                {signedState && (
                  <button 
                    onClick={() => setIsOpen(false)}
                    className="text-stone-400 hover:text-white font-bold text-xs px-3 py-1.5 bg-white/5 hover:bg-white/10 rounded-xl transition-all cursor-pointer"
                  >
                    Close
                  </button>
                )}
              </div>

              {/* Signatory Banner */}
              <div className="bg-amber-500/10 border-b border-amber-500/20 p-4 px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-left shrink-0">
                <div className="space-y-0.5">
                  <span className="text-[10px] text-amber-400/80 font-black uppercase tracking-widest block">
                    Recognized Senior Admin Signatory
                  </span>
                  <div className="flex items-baseline gap-2">
                    <strong className="text-white font-extrabold text-sm">{details.name}</strong>
                    <span className="text-amber-300 font-mono text-xs font-bold">ID: {details.idNumber}</span>
                  </div>
                  <p className="text-[11px] text-stone-400">{details.roleDescription} ({details.email})</p>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-[10px] text-stone-400 uppercase tracking-widest block font-bold">System Architect & Owner</span>
                  <strong className="text-amber-400 text-xs font-extrabold">Linda Mabuya (ID: 0009195210084)</strong>
                </div>
              </div>

              {/* Contract Scrollable Body */}
              <div className="p-6 overflow-y-auto text-left text-xs text-stone-300 leading-relaxed space-y-4 font-mono bg-stone-950/60 flex-1">
                <div className="p-3 bg-white/5 border border-white/10 rounded-xl text-stone-300 text-[11px]">
                  <strong>Effective Date:</strong> Upon Digital Acceptance via App Initialization<br />
                  <strong>Applicable Architecture:</strong> "The Crave" Platform & "Crave ERP" Ecosystem (including all API connectors)
                </div>

                <p className="text-stone-200 font-sans italic text-xs bg-amber-500/5 p-3 rounded-xl border border-amber-500/20">
                  By selecting "I Agree," engaging the validation mechanism, or initiating any API calls, data requests, or user sessions within this system, you ("the User", "Shareholder", "Promoter", or "Affiliated Party") explicitly enter into a legally binding agreement under the laws of the Republic of South Africa.
                </p>

                <div className="space-y-3 font-sans text-xs">
                  <div>
                    <h3 className="text-amber-400 font-black uppercase tracking-wider text-xs mb-1">
                      1. ABSOLUTE SYSTEM & PROPRIETARY OWNERSHIP
                    </h3>
                    <p className="text-stone-300">
                      <strong>Unified Ecosystem Intellectual Property:</strong> The consumer-facing platform known as "The Crave", the enterprise resource planning engine known as "Crave ERP", all underlying Application Programming Interfaces (APIs), source code, database schemas, object code, UI/UX designs, and proprietary algorithms are the exclusive personal property of Linda Mabuya.<br /><br />
                      <strong>Statutory Protection:</strong> This entire software architecture is protected under the South African Copyright Act No. 98 of 1978 as protected computer programs and literary works. All proprietary rights are solely vested in Linda Mabuya.<br /><br />
                      <strong>Asset Isolation (Pre and Post Registration):</strong> While "The Crave" and "Crave ERP" are utilized to service, automate, or facilitate the daily operational workflows of the business concept or its upcoming registered corporate entity (the "Company"), the software stack, data pipelines, and code bases are completely separate from the business and are NOT corporate, company, or partnership assets.
                    </p>
                  </div>

                  <div>
                    <h3 className="text-amber-400 font-black uppercase tracking-wider text-xs mb-1">
                      2. OWNERSHIP OF FUTURE UPDATES, MODULES, AND FEEDBACK
                    </h3>
                    <p className="text-stone-300">
                      <strong>Assignment of Future Rights:</strong> If you suggest, request, or conceptually outline any future features, modules, design tweaks, API extensions, or functional updates for "The Crave" or "Crave ERP", you hereby irrevocably assign all current and future intellectual property rights of those concepts to Linda Mabuya.<br /><br />
                      <strong>No Compensation for Ideas:</strong> Any updates, expansions, or new modules built or integrated into the platform based on shareholder input or feedback will be owned 100% exclusively by Linda Mabuya from inception. You will not be entitled to any royalties, extra shares, or claim to the code for suggesting them.
                    </p>
                  </div>

                  <div>
                    <h3 className="text-amber-400 font-black uppercase tracking-wider text-xs mb-1">
                      3. CONDITIONAL, REVOCABLE OPERATING LICENSE
                    </h3>
                    <p className="text-stone-300">
                      <strong>Permitted Use:</strong> Shareholders, promoters, and company operations are granted a restricted, non-exclusive, non-transferable, and fully revocable license to utilize the APIs and interface with "The Crave" and "Crave ERP" solely for approved commercial operations.<br /><br />
                      <strong>Unilateral Revocation:</strong> Linda Mabuya retains the definitive, absolute right to cut off API endpoints, revoke database read/write permissions, suspend individual shareholder access, or completely terminate the app’s connection to the business infrastructure at any time, without warning, notice, or financial liability.
                    </p>
                  </div>

                  <div>
                    <h3 className="text-amber-400 font-black uppercase tracking-wider text-xs mb-1">
                      4. EXCLUSION OF DATA OUTFLOWS & PROPRIETARY DATA RIGHTS
                    </h3>
                    <p className="text-stone-300">
                      <strong>Database & Architecture Restrictions:</strong> Shareholders, operators, and users are strictly prohibited from reverse-engineering the APIs, extracting raw source code, or duplicating the architectural layout of "Crave ERP".<br /><br />
                      <strong>Data Ownership:</strong> Any custom infrastructure, automated modules, or functional data environments built to keep "The Crave" connected to "Crave ERP" via API remain the sole IP of Linda Mabuya.
                    </p>
                  </div>

                  <div>
                    <h3 className="text-amber-400 font-black uppercase tracking-wider text-xs mb-1">
                      5. TOTAL WAIVER OF CONTEXTUAL & CONCEPTUAL CLAIMS
                    </h3>
                    <p className="text-stone-300">
                      <strong>The "Concept Person" Void:</strong> You explicitly acknowledge that verbal commands, suggestions, generic feature requests, or the abstract prompt to "make a food app" carry zero legal weight and do not translate into equity, shares, or joint copyright ownership.<br /><br />
                      <strong>Irrevocable Waiver:</strong> You hereby unconditionally waive any past, present, or future legal claim to the code, software assets, or independent revenue generated by "The Crave" platform and "Crave ERP" systems.
                    </p>
                  </div>

                  <div>
                    <h3 className="text-amber-400 font-black uppercase tracking-wider text-xs mb-1">
                      6. GOVERNING LAW AND JURISDICTION
                    </h3>
                    <p className="text-stone-300">
                      This digital contract is governed, construed, and enforced strictly in accordance with the laws of the Republic of South Africa. Any legal friction or disputes arising from this system shall fall under the exclusive jurisdiction of the South African courts.
                    </p>
                  </div>
                </div>
              </div>

              {/* Electronic Acceptance & Non-blocking Submit Footer */}
              <div className="p-6 bg-stone-900 border-t border-amber-500/20 shrink-0 space-y-4">
                <label className="flex items-start gap-3 p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-2xl cursor-pointer hover:bg-amber-500/15 transition-all text-left">
                  <input 
                    type="checkbox"
                    checked={agreed}
                    onChange={(e) => setAgreed(e.target.checked)}
                    className="mt-1 w-5 h-5 rounded border-amber-500 text-amber-500 focus:ring-amber-500 cursor-pointer shrink-0"
                  />
                  <span className="text-xs text-stone-200 font-medium leading-normal">
                    <strong>ELECTRONIC REGISTRATION, ACCEPTANCE & ACKNOWLEDGEMENT:</strong><br />
                    I hereby represent and warrant that I am an authorised shareholder, founder, or promoter of the upcoming business entity. I certify that I have read, understood, and unconditionally agree to be bound by these operational terms. I explicitly acknowledge that "The Crave" and "Crave ERP" (including all API configurations, current modules, and future updates) are the exclusive personal property of Linda Mabuya.
                  </span>
                </label>

                <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="text-left text-[11px] text-stone-400 font-mono">
                    Signatory: <strong className="text-white">{details.name}</strong> ({details.idNumber})
                  </div>

                  <button
                    disabled={!agreed}
                    onClick={handleAgreeAndSubmit}
                    className="w-full sm:w-auto px-8 py-3.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black font-black text-xs uppercase tracking-widest rounded-2xl shadow-lg shadow-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    <ShieldCheck size={16} />
                    I Agree & Sign Contract (Instant Access)
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};

export default SeniorAdminContractModal;
