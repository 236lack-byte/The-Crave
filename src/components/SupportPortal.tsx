import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { 
  MessageCircle, 
  RefreshCcw, 
  Send, 
  CheckCircle2, 
  ChevronLeft, 
  Clock,
  AlertCircle,
  CreditCard,
  User,
  Phone,
  Mail,
  Building2,
  Hash,
  BadgeCent
} from 'lucide-react';
import { db, auth } from '../firebase';
import { 
  collection, 
  addDoc, 
  query, 
  where, 
  orderBy, 
  onSnapshot,
  doc,
  getDoc
} from 'firebase/firestore';
import { SupportTicket, SupportTicketStatus } from '../types';

interface SupportPortalProps {
  onBack: () => void;
}

const SupportPortal: React.FC<SupportPortalProps> = ({ onBack }) => {
  const [activeTab, setActiveTab] = useState<'enquiry' | 'refund' | 'my-tickets'>('enquiry');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  
  // Form states
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [orderId, setOrderId] = useState('');
  const [bankDetails, setBankDetails] = useState({
    accountHolder: '',
    bankName: '',
    accountNumber: '',
    branchCode: ''
  });

  useEffect(() => {
    if (!auth.currentUser) return;

    const q = query(
      collection(db, 'support_tickets'),
      where('customerId', '==', auth.currentUser.uid),
      orderBy('createdAt', 'desc')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const ticketsData = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as SupportTicket[];
      setTickets(ticketsData);
    });

    return () => unsubscribe();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) return;

    setLoading(true);
    try {
      const userProfileDoc = await getDoc(doc(db, 'users', auth.currentUser.uid));
      const profile = userProfileDoc.data();

      const ticketData: Omit<SupportTicket, 'id'> = {
        customerId: auth.currentUser.uid,
        customerName: profile ? `${profile.firstName} ${profile.lastName}` : auth.currentUser.displayName || 'Anonymous',
        customerEmail: auth.currentUser.email || '',
        customerPhone: profile?.phone || '',
        type: activeTab === 'refund' ? 'refund' : 'enquiry',
        subject,
        message,
        status: 'open',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      if (activeTab === 'refund') {
        ticketData.orderId = orderId;
        ticketData.bankDetails = bankDetails;
      }

      await addDoc(collection(db, 'support_tickets'), ticketData);
      setSuccess(true);
      
      // Reset form
      setSubject('');
      setMessage('');
      setOrderId('');
      setBankDetails({
        accountHolder: '',
        bankName: '',
        accountNumber: '',
        branchCode: ''
      });

      setTimeout(() => {
        setSuccess(false);
        setActiveTab('my-tickets');
      }, 3000);
    } catch (error) {
      console.error('Error submitting ticket:', error);
      alert('Failed to submit request. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status: SupportTicketStatus) => {
    switch (status) {
      case 'open': return 'bg-blue-500/20 text-blue-400 border border-blue-500/30';
      case 'in-progress': return 'bg-amber-500/20 text-amber-400 border border-amber-500/30';
      case 'resolved': return 'bg-green-500/20 text-green-400 border border-green-500/30';
      case 'rejected': return 'bg-red-500/20 text-red-400 border border-red-500/30';
      default: return 'bg-white/10 text-white/60';
    }
  };

  return (
    <div className="relative min-h-screen text-white font-sans pb-20 overflow-x-hidden bg-[#0a0a0a]">
      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a] pointer-events-none">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-25"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-stone-950/85 to-black/95" />
      </div>

      <div className="relative z-10">
        <header className="bg-transparent border-b border-white/10 sticky top-0 z-10 px-4 py-4 flex items-center justify-between backdrop-blur-md">
          <button onClick={onBack} className="p-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-full transition-colors group">
            <ChevronLeft className="text-white/60 group-hover:text-white transition-colors" />
          </button>
          <h1 className="text-xl font-black text-white tracking-widest uppercase italic">Support Portal</h1>
          <div className="w-10" />
        </header>

        <div className="max-w-xl mx-auto px-4 mt-8">
          {/* Tabs */}
          <div className="flex bg-white/5 p-1 rounded-xl border border-white/10 shadow-sm mb-6">
            <button 
              onClick={() => setActiveTab('enquiry')}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${activeTab === 'enquiry' ? 'bg-primary text-white shadow-md shadow-primary/20' : 'text-white/60 hover:text-white'}`}
            >
              <MessageCircle size={14} /> Enquiry
            </button>
            <button 
              onClick={() => setActiveTab('refund')}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${activeTab === 'refund' ? 'bg-primary text-white shadow-md shadow-primary/20' : 'text-white/60 hover:text-white'}`}
            >
              <RefreshCcw size={14} /> Refund
            </button>
            <button 
              onClick={() => setActiveTab('my-tickets')}
              className={`flex-1 py-2.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${activeTab === 'my-tickets' ? 'bg-primary text-white shadow-md shadow-primary/20' : 'text-white/60 hover:text-white'}`}
            >
              <Clock size={14} /> History
            </button>
          </div>

          {success ? (
            <motion.div 
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="bg-white/5 border border-white/10 p-10 rounded-[2rem] text-center"
            >
              <div className="w-16 h-16 bg-green-500/20 border border-green-500/30 rounded-full flex items-center justify-center mx-auto mb-4">
                <CheckCircle2 className="text-green-400" size={32} />
              </div>
              <h2 className="text-xl font-bold text-white uppercase italic">Request Submitted!</h2>
              <p className="text-white/40 text-sm mt-2">We've received your request and will get back to you shortly.</p>
            </motion.div>
          ) : (
            <>
              {activeTab === 'my-tickets' ? (
                <div className="space-y-4">
                  {tickets.length === 0 ? (
                    <div className="text-center py-20 bg-white/5 rounded-[2rem] border border-dashed border-white/10">
                      <AlertCircle className="mx-auto text-white/20 mb-3 animate-pulse" size={32} />
                      <p className="text-white/40 font-bold uppercase tracking-wider text-xs">No support history yet</p>
                    </div>
                  ) : (
                    tickets.map((ticket, index) => (
                      <motion.div 
                        key={ticket.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.05 }}
                        className="bg-white/5 p-5 rounded-[1.5rem] border border-white/10 shadow-sm"
                      >
                        <div className="flex justify-between items-center mb-3">
                          <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${getStatusColor(ticket.status)}`}>
                            {ticket.status}
                          </span>
                          <span className="text-[10px] font-mono text-white/40">
                            {new Date(ticket.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <h3 className="font-bold text-white text-sm">{ticket.subject}</h3>
                        <p className="text-xs text-white/60 mt-2 leading-relaxed">{ticket.message}</p>
                        
                        {ticket.adminNotes && (
                          <div className="mt-4 p-4 bg-white/5 rounded-xl border border-white/10">
                            <p className="text-[10px] font-bold text-primary uppercase mb-1 tracking-wider">Admin Response:</p>
                            <p className="text-xs text-white/80 italic">"{ticket.adminNotes}"</p>
                          </div>
                        )}
                      </motion.div>
                    ))
                  )}
                </div>
              ) : (
                <motion.form 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  onSubmit={handleSubmit}
                  className="bg-white/5 p-6 md:p-8 rounded-[2rem] border border-white/10 shadow-xl"
                >
                  <div className="space-y-5">
                    <div>
                      <label className="text-[11px] font-bold text-white/40 uppercase tracking-widest block mb-2">Subject</label>
                      <input 
                        required
                        value={subject}
                        onChange={e => setSubject(e.target.value)}
                        placeholder={activeTab === 'refund' ? "e.g., Refund for incorrect order" : "e.g., Question about delivery"}
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary text-white placeholder-white/20 outline-none transition-all"
                      />
                    </div>

                    {activeTab === 'refund' && (
                      <div>
                        <label className="text-[11px] font-bold text-white/40 uppercase tracking-widest block mb-2">Order ID (optional)</label>
                        <input 
                          value={orderId}
                          onChange={e => setOrderId(e.target.value)}
                          placeholder="e.g., #ORD-12345"
                          className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary text-white placeholder-white/20 outline-none transition-all"
                        />
                      </div>
                    )}

                    <div>
                      <label className="text-[11px] font-bold text-white/40 uppercase tracking-widest block mb-2">Message</label>
                      <textarea 
                        required
                        value={message}
                        onChange={e => setMessage(e.target.value)}
                        rows={4}
                        placeholder="Please provide as much detail as possible..."
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-primary/20 focus:border-primary text-white placeholder-white/20 outline-none transition-all resize-none"
                      />
                    </div>

                    {activeTab === 'refund' && (
                      <div className="pt-4 border-t border-white/10">
                        <div className="flex items-center gap-2 mb-4">
                          <CreditCard className="text-primary" size={18} />
                          <h3 className="font-bold text-sm text-white uppercase italic">Refund Bank Details</h3>
                        </div>
                        
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Account Holder</label>
                            <div className="relative">
                              <User className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" size={14} />
                              <input 
                                required={activeTab === 'refund'}
                                value={bankDetails.accountHolder}
                                onChange={e => setBankDetails({...bankDetails, accountHolder: e.target.value})}
                                className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-xs text-white focus:border-primary outline-none"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Bank Name</label>
                            <div className="relative">
                              <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" size={14} />
                              <input 
                                required={activeTab === 'refund'}
                                value={bankDetails.bankName}
                                onChange={e => setBankDetails({...bankDetails, bankName: e.target.value})}
                                className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-xs text-white focus:border-primary outline-none"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Account Number</label>
                            <div className="relative">
                              <Hash className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" size={14} />
                              <input 
                                required={activeTab === 'refund'}
                                value={bankDetails.accountNumber}
                                onChange={e => setBankDetails({...bankDetails, accountNumber: e.target.value})}
                                className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-xs text-white focus:border-primary outline-none"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Branch Code</label>
                            <div className="relative">
                              <BadgeCent className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" size={14} />
                              <input 
                                required={activeTab === 'refund'}
                                value={bankDetails.branchCode}
                                onChange={e => setBankDetails({...bankDetails, branchCode: e.target.value})}
                                className="w-full bg-white/5 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-xs text-white focus:border-primary outline-none"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    <button 
                      disabled={loading}
                      className="w-full py-4 bg-primary text-white rounded-xl font-black text-xs uppercase tracking-widest hover:opacity-90 active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {loading ? (
                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      ) : (
                        <>
                          <Send size={16} /> 
                          Submit {activeTab === 'refund' ? "Refund Request" : "Enquiry"}
                        </>
                      )}
                    </button>
                    
                    <p className="text-[10px] text-center text-white/30 uppercase tracking-widest font-bold">
                      Our team typically responds within 24 hours.
                    </p>
                  </div>
                </motion.form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default SupportPortal;
