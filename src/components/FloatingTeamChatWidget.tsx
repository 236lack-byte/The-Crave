import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { collection, onSnapshot, query } from 'firebase/firestore';
import { ExternalLink, MessageCircle, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { db, handleFirestoreError, OperationType, useAuth } from '../firebase';
import { AuthorizedUser, TeamChat, UserProfile } from '../types';
import TeamChatPanel, { emailToSafeKey } from './TeamChatPanel';

/**
 * Global small floating Team Chat button + quick WhatsApp-style chat drawer
 * rendered on ALL pages strictly for Admins, Accountants, and the Owner.
 * Customers (and drivers/restaurants/franchises without admin/accountant/owner access)
 * will never see this widget or attach Team Chat Firestore listeners.
 */
export default function FloatingTeamChatWidget() {
  const { user, profile, loading, isAdmin, isAccountant, isOwner, needsVerification } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const isEligible = Boolean(!loading && user && !needsVerification && (isAdmin || isAccountant || isOwner));

  const [isOpen, setIsOpen] = useState(false);
  const [teamChats, setTeamChats] = useState<TeamChat[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedUser[]>([]);

  // Close drawer automatically on route change if user navigates to full Owner Portal Team Chat
  useEffect(() => {
    if (location.pathname === '/admin') {
      const params = new URLSearchParams(location.search);
      if (params.get('tab') === 'team_chat') {
        setIsOpen(false);
      }
    }
  }, [location.pathname, location.search]);

  // Listen to live team_chats for unread badge counts only when user is eligible
  useEffect(() => {
    if (!isEligible) {
      setTeamChats([]);
      setIsOpen(false);
      return;
    }

    const qChats = query(collection(db, 'team_chats'));
    const unsub = onSnapshot(
      qChats,
      (snapshot) => {
        setTeamChats(snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as TeamChat)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'team_chats')
    );

    return () => unsub();
  }, [isEligible]);

  // Load directory lists only while the floating chat drawer is open
  useEffect(() => {
    if (!isEligible || !isOpen) return;

    const unsubUsers = onSnapshot(
      query(collection(db, 'users')),
      (snapshot) => {
        setAllUsers(snapshot.docs.map((d) => ({ uid: d.id, id: d.id, ...d.data() } as UserProfile)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'users')
    );

    const unsubAuth = onSnapshot(
      query(collection(db, 'authorized_users')),
      (snapshot) => {
        setAuthorizedUsers(snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as unknown as AuthorizedUser)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'authorized_users')
    );

    return () => {
      unsubUsers();
      unsubAuth();
    };
  }, [isEligible, isOpen]);

  const myEmail = (user?.email || profile?.email || '').trim().toLowerCase();
  const mySafeKey = myEmail ? emailToSafeKey(myEmail) : '';
  const myUid = user?.uid || profile?.uid || '';

  const totalUnread = useMemo(() => {
    if (!mySafeKey) return 0;
    return teamChats.reduce((sum, chat) => {
      const emails = (chat.participantEmails || []).map((e) => e.toLowerCase());
      const uids = chat.participantUids || [];
      const isMember =
        emails.includes(myEmail) ||
        (myUid && uids.includes(myUid)) ||
        (isOwner && emails.includes('236lack@gmail.com'));
      if (!isMember) return sum;
      return sum + (chat.unreadBy?.[mySafeKey] || 0);
    }, 0);
  }, [teamChats, myEmail, mySafeKey, myUid, isOwner]);

  // Never render anything for customers or non-privileged users
  if (!isEligible) return null;

  return (
    <>
      {/* Small Floating Team Chat Logo on all pages */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Open Team Chat"
        title="Team Chat (Owner, Admins & Accountants)"
        className="fixed bottom-24 left-4 sm:bottom-6 sm:left-6 z-[950] w-12 h-12 rounded-full bg-[#00a884] hover:bg-[#02c39a] text-[#111b21] shadow-[0_8px_28px_rgba(0,168,132,0.45)] border-2 border-[#111b21] flex items-center justify-center transition-transform hover:scale-105 active:scale-95 cursor-pointer group"
      >
        {isOpen ? (
          <X size={21} strokeWidth={2.5} />
        ) : (
          <MessageCircle size={22} strokeWidth={2.4} />
        )}

        {!isOpen && totalUnread > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center border-2 border-[#111b21] shadow-md">
            {totalUnread > 99 ? '99+' : totalUnread}
          </span>
        )}
      </button>

      {/* Quick Floating WhatsApp-Style Chat Drawer */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 sm:inset-auto sm:bottom-20 sm:left-6 sm:w-[760px] sm:max-w-[calc(100vw-3rem)] sm:h-[580px] sm:max-h-[calc(100vh-7rem)] z-[1100] bg-[#111b21] sm:rounded-3xl shadow-[0_24px_70px_rgba(0,0,0,0.75)] border border-white/15 flex flex-col overflow-hidden"
          >
            <div className="px-4 py-2.5 bg-[#182229] border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-[#00a884] text-[#111b21] flex items-center justify-center">
                  <MessageCircle size={15} strokeWidth={2.5} />
                </div>
                <div>
                  <div className="text-xs font-black text-white tracking-wide uppercase">
                    Team Chat
                  </div>
                  <div className="text-[10px] text-white/50">
                    Owner, Admins & Accountants
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    navigate('/admin?tab=team_chat');
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Open full Team Chat inside Owner Portal"
                >
                  <ExternalLink size={12} className="text-[#00a884]" />
                  <span>Full Portal View</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close Team Chat"
                  className="p-1.5 rounded-xl text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0">
              <TeamChatPanel
                compact
                currentUser={user}
                currentProfile={profile}
                allUsers={allUsers}
                authorizedUsers={authorizedUsers}
                chats={teamChats}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
