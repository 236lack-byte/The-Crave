import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  collection,
  query,
  orderBy,
  onSnapshot,
  addDoc,
  setDoc,
  updateDoc,
  doc,
} from 'firebase/firestore';
import { User as FirebaseUser } from 'firebase/auth';
import {
  Send,
  Search,
  Users,
  UserPlus,
  MessageSquarePlus,
  MessageCircle,
  Check,
  CheckCheck,
  ArrowLeft,
  Bell,
  BellOff,
  Reply,
  X,
  Info,
  Trash2,
  Crown,
  Landmark,
  ShieldCheck,
  Loader2,
  Edit2,
  LogOut,
  Plus,
  Smartphone,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType, isSystemOwnerEmail } from '../firebase';
import {
  AuthorizedUser,
  TeamChat,
  TeamChatMessage,
  TeamChatParticipant,
  UserProfile,
  UserRole,
} from '../types';
import { cn } from '../lib/utils';

interface TeamChatPanelProps {
  currentUser: FirebaseUser | null;
  currentProfile: UserProfile | null;
  allUsers: UserProfile[];
  authorizedUsers: AuthorizedUser[];
  chats: TeamChat[];
  initialChatId?: string | null;
  compact?: boolean;
}

interface EligibleMember {
  uid?: string;
  email: string;
  safeKey: string;
  name: string;
  role: UserRole;
  pushTokenCount: number;
}

const ELIGIBLE_TEAM_ROLES = new Set<string>([
  'owner',
  'admin',
  'admin_senior',
  'admin_junior',
  'accountant',
]);

export function emailToSafeKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

function formatRoleLabel(role: string): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'admin_senior':
      return 'Admin Senior';
    case 'admin_junior':
      return 'Admin Junior';
    case 'admin':
      return 'Admin';
    case 'accountant':
      return 'Accountant';
    default:
      return role.replace(/_/g, ' ');
  }
}

function getRoleBadgeStyle(role: string): string {
  switch (role) {
    case 'owner':
      return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    case 'accountant':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    case 'admin_senior':
    case 'admin':
      return 'bg-purple-500/20 text-purple-300 border-purple-500/40';
    case 'admin_junior':
      return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
    default:
      return 'bg-white/10 text-white/70 border-white/15';
  }
}

function getRoleAvatarBg(role: string): string {
  switch (role) {
    case 'owner':
      return 'bg-amber-500 text-stone-950';
    case 'accountant':
      return 'bg-emerald-500 text-stone-950';
    case 'admin_senior':
    case 'admin':
      return 'bg-purple-500 text-white';
    case 'admin_junior':
      return 'bg-sky-500 text-white';
    default:
      return 'bg-stone-700 text-white';
  }
}

function RoleIcon({ role, size = 12 }: { role: string; size?: number }) {
  if (role === 'owner') return <Crown size={size} className="shrink-0" />;
  if (role === 'accountant') return <Landmark size={size} className="shrink-0" />;
  return <ShieldCheck size={size} className="shrink-0" />;
}

function formatChatTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(yesterdayStart.getDate() - 1);

  if (date >= todayStart) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (date >= yesterdayStart) {
    return 'Yesterday';
  }
  return date.toLocaleDateString([], { day: '2-digit', month: 'short' });
}

function formatMessageTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDayLabel(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(yesterdayStart.getDate() - 1);

  if (date >= todayStart) return 'Today';
  if (date >= yesterdayStart) return 'Yesterday';
  return date.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function TeamChatPanel({
  currentUser,
  currentProfile,
  allUsers,
  authorizedUsers,
  chats,
  initialChatId,
  compact = false,
}: TeamChatPanelProps) {
  const myEmail = (currentUser?.email || currentProfile?.email || '').trim().toLowerCase();
  const mySafeKey = emailToSafeKey(myEmail);
  const myUid = currentUser?.uid || currentProfile?.uid || '';
  const myRole: UserRole = useMemo(() => {
    if (isSystemOwnerEmail(myEmail) || currentProfile?.role === 'owner') return 'owner';
    return currentProfile?.role || 'admin';
  }, [myEmail, currentProfile?.role]);

  const myName = useMemo(() => {
    const full = [currentProfile?.firstName, currentProfile?.lastName].filter(Boolean).join(' ').trim();
    return full || currentProfile?.displayName || currentUser?.displayName || myEmail.split('@')[0] || 'Team Member';
  }, [currentProfile, currentUser, myEmail]);

  // Build unified deduplicated member directory (Owner, Admins, Accountants)
  const eligibleMembers = useMemo<EligibleMember[]>(() => {
    const map = new Map<string, EligibleMember>();

    const upsertMember = (entry: {
      uid?: string;
      email?: string;
      name?: string;
      role?: string;
      pushToken?: string;
      pushTokens?: string[];
    }) => {
      const email = (entry.email || '').trim().toLowerCase();
      if (!email || !email.includes('@')) return;

      const ownerCheck = isSystemOwnerEmail(email);
      const rawRole = ownerCheck ? 'owner' : String(entry.role || '').trim().toLowerCase();
      if (!ELIGIBLE_TEAM_ROLES.has(rawRole)) return;

      const existing = map.get(email);
      const tokenSet = new Set<string>();
      if (typeof entry.pushToken === 'string' && entry.pushToken.trim()) {
        tokenSet.add(entry.pushToken.trim());
      }
      if (Array.isArray(entry.pushTokens)) {
        entry.pushTokens.forEach((t) => {
          if (typeof t === 'string' && t.trim()) tokenSet.add(t.trim());
        });
      }

      const fallbackName = email.split('@')[0].replace(/[._-]+/g, ' ');
      const cleanedName = (entry.name || '').trim() || existing?.name || fallbackName;

      map.set(email, {
        uid: entry.uid || existing?.uid,
        email,
        safeKey: emailToSafeKey(email),
        name: cleanedName,
        role: (ownerCheck ? 'owner' : (rawRole as UserRole)),
        pushTokenCount: Math.max(existing?.pushTokenCount || 0, tokenSet.size),
      });
    };

    // 1. Always ensure system owner is listed
    upsertMember({
      email: '236lack@gmail.com',
      name: 'Platform Owner',
      role: 'owner',
    });

    // 2. Merge pre-authorized team members
    authorizedUsers.forEach((au) => {
      upsertMember({
        email: au.email,
        role: au.role,
      });
    });

    // 3. Merge live user profiles (takes priority for UID, full name, and push tokens)
    allUsers.forEach((u) => {
      const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.displayName;
      upsertMember({
        uid: u.uid || u.id,
        email: u.email,
        name: fullName,
        role: u.role,
        pushToken: u.pushToken,
        pushTokens: u.pushTokens,
      });
    });

    // 4. Ensure current caller is represented accurately
    if (myEmail) {
      upsertMember({
        uid: myUid,
        email: myEmail,
        name: myName,
        role: myRole,
        pushToken: currentProfile?.pushToken,
        pushTokens: currentProfile?.pushTokens,
      });
    }

    const roleOrder: Record<string, number> = {
      owner: 0,
      admin_senior: 1,
      admin: 2,
      admin_junior: 3,
      accountant: 4,
    };

    return Array.from(map.values()).sort((a, b) => {
      const ra = roleOrder[a.role] ?? 9;
      const rb = roleOrder[b.role] ?? 9;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });
  }, [allUsers, authorizedUsers, myEmail, myUid, myName, myRole, currentProfile]);

  const memberByEmail = useMemo(() => {
    const record: Record<string, EligibleMember> = {};
    eligibleMembers.forEach((m) => {
      record[m.email] = m;
    });
    return record;
  }, [eligibleMembers]);

  const otherEligibleMembers = useMemo(
    () => eligibleMembers.filter((m) => m.email !== myEmail),
    [eligibleMembers, myEmail]
  );

  // Filter chats relevant to current user & sort by latest activity
  const visibleChats = useMemo(() => {
    const isOwnerCaller = isSystemOwnerEmail(myEmail) || myRole === 'owner';
    return chats
      .filter((c) => {
        const emails = (c.participantEmails || []).map((e) => e.toLowerCase());
        const uids = c.participantUids || [];
        return (
          emails.includes(myEmail) ||
          (myUid && uids.includes(myUid)) ||
          (isOwnerCaller && emails.includes('236lack@gmail.com'))
        );
      })
      .sort((a, b) => {
        const tA = new Date(a.lastMessageAt || a.updatedAt || a.createdAt || 0).getTime();
        const tB = new Date(b.lastMessageAt || b.updatedAt || b.createdAt || 0).getTime();
        return tB - tA;
      });
  }, [chats, myEmail, myUid, myRole]);

  // UI state
  const [selectedChatId, setSelectedChatId] = useState<string | null>(initialChatId || null);
  const [chatSearch, setChatSearch] = useState('');
  const [chatFilter, setChatFilter] = useState<'all' | 'direct' | 'group' | 'unread'>('all');
  const [messages, setMessages] = useState<TeamChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messageText, setMessageText] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [replyingTo, setReplyingTo] = useState<TeamChatMessage | null>(null);
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [pushFeedback, setPushFeedback] = useState<{ type: 'ok' | 'warn'; text: string } | null>(null);

  // Modals / Drawers
  const [isNewDmOpen, setIsNewDmOpen] = useState(false);
  const [dmSearch, setDmSearch] = useState('');
  const [isNewGroupOpen, setIsNewGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupDescription, setGroupDescription] = useState('');
  const [selectedGroupEmails, setSelectedGroupEmails] = useState<string[]>([]);
  const [creatingChat, setCreatingChat] = useState(false);

  const [isGroupInfoOpen, setIsGroupInfoOpen] = useState(false);
  const [editingGroupName, setEditingGroupName] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState('');
  const [addingMembersToGroup, setAddingMembersToGroup] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync deep-linked initialChatId
  useEffect(() => {
    if (initialChatId) {
      setSelectedChatId(initialChatId);
    }
  }, [initialChatId]);

  const selectedChat = useMemo(
    () => visibleChats.find((c) => c.id === selectedChatId) || null,
    [visibleChats, selectedChatId]
  );

  // Auto-clear push feedback pill after a few seconds
  useEffect(() => {
    if (!pushFeedback) return;
    const timer = setTimeout(() => setPushFeedback(null), 5000);
    return () => clearTimeout(timer);
  }, [pushFeedback]);

  // Listen to messages of the selected chat in real time
  useEffect(() => {
    if (!selectedChatId) {
      setMessages([]);
      return;
    }
    setLoadingMessages(true);
    const messagesPath = `team_chats/${selectedChatId}/messages`;
    const q = query(collection(db, 'team_chats', selectedChatId, 'messages'), orderBy('createdAt', 'asc'));

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as TeamChatMessage));
        setMessages(list);
        setLoadingMessages(false);
      },
      (err) => {
        setLoadingMessages(false);
        handleFirestoreError(err, OperationType.LIST, messagesPath);
      }
    );

    return () => unsub();
  }, [selectedChatId]);

  // Auto-scroll to latest message
  useEffect(() => {
    if (messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, selectedChatId]);

  // Clear my unread count & mark read receipts when viewing a chat
  useEffect(() => {
    if (!selectedChat || !myEmail) return;
    const currentUnread = selectedChat.unreadBy?.[mySafeKey] || 0;
    if (currentUnread > 0) {
      updateDoc(doc(db, 'team_chats', selectedChat.id), {
        [`unreadBy.${mySafeKey}`]: 0,
      }).catch((err) => console.warn('Failed clearing unread counter:', err));
    }

    const unreadMessages = messages.filter(
      (m) =>
        m.senderEmail?.toLowerCase() !== myEmail &&
        !(m.readByEmails || []).map((e) => e.toLowerCase()).includes(myEmail)
    );

    if (unreadMessages.length > 0) {
      unreadMessages.slice(-20).forEach((m) => {
        const existingReads = Array.isArray(m.readByEmails) ? m.readByEmails : [];
        if (!existingReads.includes(myEmail)) {
          updateDoc(doc(db, 'team_chats', selectedChat.id, 'messages', m.id), {
            readByEmails: [...existingReads, myEmail],
          }).catch(() => {});
        }
      });
    }
  }, [selectedChat?.id, selectedChat?.unreadBy?.[mySafeKey], messages, myEmail, mySafeKey]);

  // Helper to resolve display details for a chat
  const getChatDisplay = (chat: TeamChat) => {
    if (chat.type === 'group') {
      const participantList = Object.values(chat.participants || {});
      const tokenTotal = (chat.participantEmails || []).reduce((acc, em) => {
        const normalized = em.toLowerCase();
        if (normalized === myEmail) return acc;
        return acc + (memberByEmail[normalized]?.pushTokenCount || 0);
      }, 0);
      return {
        title: chat.name || 'Team Group',
        subtitle: `${Math.max(participantList.length, (chat.participantEmails || []).length)} members`,
        role: 'group' as const,
        otherEmail: '',
        pushReadyCount: tokenTotal,
      };
    }

    // 1-on-1 DM: find the other participant
    const otherParticipant = Object.values(chat.participants || {}).find(
      (p) => p.email?.toLowerCase() !== myEmail
    );
    const otherEmail =
      otherParticipant?.email?.toLowerCase() ||
      (chat.participantEmails || []).find((e) => e.toLowerCase() !== myEmail)?.toLowerCase() ||
      myEmail;
    const directoryMatch = memberByEmail[otherEmail];

    return {
      title: directoryMatch?.name || otherParticipant?.name || otherEmail.split('@')[0] || 'Team Chat',
      subtitle: formatRoleLabel(directoryMatch?.role || otherParticipant?.role || 'admin'),
      role: (directoryMatch?.role || otherParticipant?.role || 'admin') as UserRole,
      otherEmail,
      pushReadyCount: directoryMatch?.pushTokenCount || 0,
    };
  };

  // Filtered sidebar conversations
  const filteredChats = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    return visibleChats.filter((chat) => {
      if (chatFilter === 'direct' && chat.type !== 'direct') return false;
      if (chatFilter === 'group' && chat.type !== 'group') return false;
      if (chatFilter === 'unread' && !(chat.unreadBy?.[mySafeKey] > 0)) return false;

      if (!q) return true;
      const meta = getChatDisplay(chat);
      const participantText = (chat.participantEmails || []).join(' ').toLowerCase();
      return (
        meta.title.toLowerCase().includes(q) ||
        meta.subtitle.toLowerCase().includes(q) ||
        participantText.includes(q) ||
        (chat.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [visibleChats, chatFilter, chatSearch, mySafeKey, memberByEmail]);

  // Start or open existing 1-on-1 DM
  const handleStartDirectChat = async (target: EligibleMember) => {
    if (!myEmail || creatingChat) return;
    const pair = [myEmail, target.email].sort();
    const dmKey = pair.join('__');

    const existing = visibleChats.find(
      (c) =>
        c.type === 'direct' &&
        (c.dmKey === dmKey ||
          ((c.participantEmails || []).length === 2 &&
            c.participantEmails.map((e) => e.toLowerCase()).includes(target.email) &&
            c.participantEmails.map((e) => e.toLowerCase()).includes(myEmail)))
    );

    if (existing) {
      setSelectedChatId(existing.id);
      setIsNewDmOpen(false);
      setDmSearch('');
      return;
    }

    try {
      setCreatingChat(true);
      const now = new Date().toISOString();
      const participants: Record<string, TeamChatParticipant> = {
        [mySafeKey]: {
          ...(myUid ? { uid: myUid } : {}),
          email: myEmail,
          name: myName,
          role: myRole,
          joinedAt: now,
        },
        [target.safeKey]: {
          ...(target.uid ? { uid: target.uid } : {}),
          email: target.email,
          name: target.name,
          role: target.role,
          joinedAt: now,
        },
      };

      const participantUids = Array.from(new Set([myUid, target.uid].filter((v): v is string => Boolean(v))));
      const payload: Omit<TeamChat, 'id'> = {
        type: 'direct',
        name: target.name,
        dmKey,
        participantUids,
        participantEmails: pair,
        participants,
        createdByUid: myUid || myEmail,
        createdByEmail: myEmail,
        createdByName: myName,
        createdAt: now,
        updatedAt: now,
        unreadBy: {
          [mySafeKey]: 0,
          [target.safeKey]: 0,
        },
      };

      const ref = await addDoc(collection(db, 'team_chats'), payload);
      setSelectedChatId(ref.id);
      setIsNewDmOpen(false);
      setDmSearch('');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'team_chats');
    } finally {
      setCreatingChat(false);
    }
  };

  // Create new Group Chat
  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = groupName.trim();
    if (!cleanedName || selectedGroupEmails.length === 0 || !myEmail || creatingChat) return;

    try {
      setCreatingChat(true);
      const now = new Date().toISOString();
      const allEmails = Array.from(new Set([myEmail, ...selectedGroupEmails.map((em) => em.toLowerCase())]));
      const participants: Record<string, TeamChatParticipant> = {};
      const uidSet = new Set<string>();
      const unreadBy: Record<string, number> = {};

      allEmails.forEach((em) => {
        const m = memberByEmail[em];
        const safe = emailToSafeKey(em);
        const uid = em === myEmail ? myUid : m?.uid;
        if (uid) uidSet.add(uid);
        unreadBy[safe] = 0;
        participants[safe] = {
          ...(uid ? { uid } : {}),
          email: em,
          name: em === myEmail ? myName : m?.name || em.split('@')[0],
          role: em === myEmail ? myRole : m?.role || 'admin',
          joinedAt: now,
        };
      });

      const payload: Omit<TeamChat, 'id'> = {
        type: 'group',
        name: cleanedName,
        ...(groupDescription.trim() ? { description: groupDescription.trim() } : {}),
        participantUids: Array.from(uidSet),
        participantEmails: allEmails,
        participants,
        createdByUid: myUid || myEmail,
        createdByEmail: myEmail,
        createdByName: myName,
        createdAt: now,
        updatedAt: now,
        lastMessageText: `${myName} created group "${cleanedName}"`,
        lastMessageSenderEmail: myEmail,
        lastMessageSenderName: myName,
        lastMessageAt: now,
        unreadBy,
      };

      const chatRef = await addDoc(collection(db, 'team_chats'), payload);

      // Seed welcome system note inside group messages
      await addDoc(collection(db, 'team_chats', chatRef.id, 'messages'), {
        chatId: chatRef.id,
        senderUid: myUid || myEmail,
        senderEmail: myEmail,
        senderName: myName,
        senderRole: myRole,
        text: `Group "${cleanedName}" created with ${allEmails.length} team members.`,
        createdAt: now,
        readByEmails: [myEmail],
      });

      setSelectedChatId(chatRef.id);
      setIsNewGroupOpen(false);
      setGroupName('');
      setGroupDescription('');
      setSelectedGroupEmails([]);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'team_chats');
    } finally {
      setCreatingChat(false);
    }
  };

  // Send message + trigger Expo Push Notifications to relevant recipient devices
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedChat || !myEmail || sendingMessage) return;
    const text = messageText.trim();
    if (!text) return;

    const replySnapshot = replyingTo
      ? {
          id: replyingTo.id,
          senderName: replyingTo.senderName,
          text: replyingTo.text.slice(0, 120),
        }
      : undefined;

    setSendingMessage(true);
    setMessageText('');
    setReplyingTo(null);

    try {
      const now = new Date().toISOString();
      const msgPayload: Omit<TeamChatMessage, 'id'> = {
        chatId: selectedChat.id,
        senderUid: myUid || myEmail,
        senderEmail: myEmail,
        senderName: myName,
        senderRole: myRole,
        text,
        createdAt: now,
        ...(replySnapshot ? { replyTo: replySnapshot } : {}),
        readByEmails: [myEmail],
      };

      const msgRef = await addDoc(collection(db, 'team_chats', selectedChat.id, 'messages'), msgPayload);

      // Compute updated unread counts and make sure UIDs stay fresh for push resolution
      const updatedUnreadBy: Record<string, number> = { ...(selectedChat.unreadBy || {}) };
      const uidSet = new Set<string>(selectedChat.participantUids || []);
      if (myUid) uidSet.add(myUid);

      (selectedChat.participantEmails || []).forEach((em) => {
        const lower = em.toLowerCase();
        const key = emailToSafeKey(lower);
        const memberUid = memberByEmail[lower]?.uid;
        if (memberUid) uidSet.add(memberUid);

        if (lower === myEmail) {
          updatedUnreadBy[key] = 0;
        } else {
          updatedUnreadBy[key] = (updatedUnreadBy[key] || 0) + 1;
        }
      });

      await updateDoc(doc(db, 'team_chats', selectedChat.id), {
        lastMessageText: text,
        lastMessageSenderEmail: myEmail,
        lastMessageSenderName: myName,
        lastMessageAt: now,
        updatedAt: now,
        unreadBy: updatedUnreadBy,
        participantUids: Array.from(uidSet),
      });

      // Dispatch Expo Push Notification to relevant recipient account devices via backend
      if (currentUser) {
        try {
          const idToken = await currentUser.getIdToken();
          const resp = await fetch('/api/notify-team-chat-message', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Firebase-Auth': idToken,
            },
            body: JSON.stringify({
              chatId: selectedChat.id,
              messageId: msgRef.id,
              senderName: myName,
              senderRole: myRole,
              text,
              firebaseIdToken: idToken,
            }),
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok && data?.success) {
            setPushFeedback({
              type: 'ok',
              text: `Expo push sent to ${data.acceptedCount || data.sentCount || 1} device${(data.acceptedCount || data.sentCount) === 1 ? '' : 's'}`,
            });
          } else if (data?.noTokensRegistered) {
            setPushFeedback({
              type: 'warn',
              text: 'Message delivered in portal (no mobile Expo token registered on recipient account yet)',
            });
          } else if (data?.fcmCredentialsMissing) {
            setPushFeedback({
              type: 'warn',
              text: 'Message delivered in portal (upload FCM V1 key in expo.dev to enable Android push)',
            });
          }
        } catch (pushErr) {
          console.warn('Team chat push notification request failed:', pushErr);
        }
      }

      composerRef.current?.focus();
    } catch (error) {
      setMessageText(text);
      handleFirestoreError(error, OperationType.CREATE, `team_chats/${selectedChat.id}/messages`);
    } finally {
      setSendingMessage(false);
    }
  };

  // Soft delete own message (or owner moderation)
  const handleDeleteMessage = async (msg: TeamChatMessage) => {
    if (!selectedChat) return;
    if (msg.senderEmail?.toLowerCase() !== myEmail && myRole !== 'owner') return;
    try {
      await updateDoc(doc(db, 'team_chats', selectedChat.id, 'messages', msg.id), {
        text: 'This message was deleted',
        deletedAt: new Date().toISOString(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `team_chats/${selectedChat.id}/messages/${msg.id}`);
    }
  };

  // Group Info management helpers
  const handleSaveGroupName = async () => {
    if (!selectedChat || selectedChat.type !== 'group' || !groupNameDraft.trim()) return;
    try {
      await updateDoc(doc(db, 'team_chats', selectedChat.id), {
        name: groupNameDraft.trim(),
        updatedAt: new Date().toISOString(),
      });
      setEditingGroupName(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `team_chats/${selectedChat.id}`);
    }
  };

  const handleAddMemberToGroup = async (member: EligibleMember) => {
    if (!selectedChat || selectedChat.type !== 'group') return;
    const lowerEmail = member.email.toLowerCase();
    const existingEmails = (selectedChat.participantEmails || []).map((e) => e.toLowerCase());
    if (existingEmails.includes(lowerEmail)) return;

    try {
      const now = new Date().toISOString();
      const updatedEmails = [...existingEmails, lowerEmail];
      const updatedUids = Array.from(
        new Set([...(selectedChat.participantUids || []), ...(member.uid ? [member.uid] : [])])
      );

      await setDoc(
        doc(db, 'team_chats', selectedChat.id),
        {
          participantEmails: updatedEmails,
          participantUids: updatedUids,
          participants: {
            ...(selectedChat.participants || {}),
            [member.safeKey]: {
              ...(member.uid ? { uid: member.uid } : {}),
              email: lowerEmail,
              name: member.name,
              role: member.role,
              joinedAt: now,
            },
          },
          unreadBy: {
            ...(selectedChat.unreadBy || {}),
            [member.safeKey]: 0,
          },
          updatedAt: now,
        },
        { merge: true }
      );

      await addDoc(collection(db, 'team_chats', selectedChat.id, 'messages'), {
        chatId: selectedChat.id,
        senderUid: myUid || myEmail,
        senderEmail: myEmail,
        senderName: myName,
        senderRole: myRole,
        text: `${myName} added ${member.name} (${formatRoleLabel(member.role)}) to the group.`,
        createdAt: now,
        readByEmails: [myEmail],
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `team_chats/${selectedChat.id}`);
    }
  };

  const handleLeaveOrRemoveFromGroup = async (targetEmail: string) => {
    if (!selectedChat || selectedChat.type !== 'group') return;
    const lowerTarget = targetEmail.toLowerCase();
    const remainingEmails = (selectedChat.participantEmails || [])
      .map((e) => e.toLowerCase())
      .filter((e) => e !== lowerTarget);
    const targetMember = memberByEmail[lowerTarget];
    const remainingUids = (selectedChat.participantUids || []).filter(
      (uid) => uid !== targetMember?.uid && !(lowerTarget === myEmail && uid === myUid)
    );
    const nextParticipants = { ...(selectedChat.participants || {}) };
    delete nextParticipants[emailToSafeKey(lowerTarget)];

    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'team_chats', selectedChat.id), {
        participantEmails: remainingEmails,
        participantUids: remainingUids,
        participants: nextParticipants,
        updatedAt: now,
      });

      if (lowerTarget === myEmail) {
        setIsGroupInfoOpen(false);
        setSelectedChatId(null);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `team_chats/${selectedChat.id}`);
    }
  };

  const selectedChatMeta = selectedChat ? getChatDisplay(selectedChat) : null;

  const displayedMessages = useMemo(() => {
    const q = inChatSearchQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.text.toLowerCase().includes(q) ||
        m.senderName.toLowerCase().includes(q)
    );
  }, [messages, inChatSearchQuery]);

  const totalUnreadCount = useMemo(
    () => visibleChats.reduce((sum, c) => sum + (c.unreadBy?.[mySafeKey] || 0), 0),
    [visibleChats, mySafeKey]
  );

  return (
    <div
      className={cn(
        'bg-[#111b21] overflow-hidden flex flex-col',
        compact
          ? 'h-full w-full rounded-none border-0'
          : 'border border-white/10 rounded-3xl shadow-2xl h-[calc(100vh-190px)] min-h-[580px] max-h-[820px]'
      )}
    >
      {/* WhatsApp-style Split Workspace */}
      <div className="flex flex-1 min-h-0">
        {/* LEFT PANE: Conversations Sidebar */}
        <aside
          className={cn(
            'w-full bg-[#111b21] border-r border-white/10 flex flex-col min-h-0 shrink-0',
            compact ? 'md:w-[270px] lg:w-[295px]' : 'md:w-[340px] lg:w-[380px]',
            selectedChat ? 'hidden md:flex' : 'flex'
          )}
        >
          {/* Sidebar Header */}
          <div className="px-4 py-3.5 bg-[#202c33] border-b border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={cn('w-9 h-9 rounded-full flex items-center justify-center font-black text-xs shrink-0', getRoleAvatarBg(myRole))}>
                {getInitials(myName)}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-black text-white tracking-tight truncate">Team Chat</h2>
                  {totalUnreadCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#00a884] text-[#111b21] text-[10px] font-black leading-none">
                      {totalUnreadCount}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-white/50 truncate">
                  {formatRoleLabel(myRole)} • {eligibleMembers.length} team members
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsNewDmOpen(true)}
                className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Start individual 1-on-1 chat"
              >
                <MessageSquarePlus size={14} className="text-[#00a884]" />
                <span className="hidden sm:inline">New Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setIsNewGroupOpen(true)}
                className="px-2.5 py-1.5 rounded-xl bg-[#00a884] hover:bg-[#02c39a] text-[#111b21] text-xs font-black flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Create team group chat"
              >
                <Users size={14} />
                <span>Group</span>
              </button>
            </div>
          </div>

          {/* Search & Filter Chips */}
          <div className="p-3 space-y-2.5 border-b border-white/10 bg-[#111b21]">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
              <input
                type="text"
                value={chatSearch}
                onChange={(e) => setChatSearch(e.target.value)}
                placeholder="Search chats, roles, or messages..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#202c33] border border-white/10 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-[#00a884]"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'direct', label: 'Direct' },
                  { id: 'group', label: 'Groups' },
                  { id: 'unread', label: 'Unread' },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setChatFilter(chip.id)}
                  className={cn(
                    'px-3 py-1 rounded-full text-[11px] font-bold transition-colors cursor-pointer shrink-0',
                    chatFilter === chip.id
                      ? 'bg-[#00a884]/20 text-[#00a884] border border-[#00a884]/40'
                      : 'bg-[#202c33] text-white/60 hover:text-white border border-transparent'
                  )}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {/* Conversation List */}
          <div className="flex-1 overflow-y-auto divide-y divide-white/5">
            {filteredChats.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-[#202c33] text-[#00a884] flex items-center justify-center mx-auto">
                  <MessageCircle size={24} />
                </div>
                <div>
                  <p className="text-sm font-bold text-white">No conversations yet</p>
                  <p className="text-xs text-white/50 mt-1">
                    Start a 1-on-1 chat with an admin, accountant, or owner, or create a group.
                  </p>
                </div>
                <div className="flex justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsNewDmOpen(true)}
                    className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                  >
                    + Direct Chat
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsNewGroupOpen(true)}
                    className="px-3 py-1.5 rounded-xl bg-[#00a884] text-[#111b21] text-xs font-black cursor-pointer"
                  >
                    + New Group
                  </button>
                </div>
              </div>
            ) : (
              filteredChats.map((chat) => {
                const meta = getChatDisplay(chat);
                const unread = chat.unreadBy?.[mySafeKey] || 0;
                const isSelected = chat.id === selectedChatId;
                const previewSender =
                  chat.lastMessageSenderEmail?.toLowerCase() === myEmail
                    ? 'You'
                    : chat.lastMessageSenderName?.split(' ')[0];

                return (
                  <button
                    key={chat.id}
                    type="button"
                    onClick={() => {
                      setSelectedChatId(chat.id);
                      setInChatSearchOpen(false);
                      setInChatSearchQuery('');
                    }}
                    className={cn(
                      'w-full px-4 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer',
                      isSelected ? 'bg-[#2a3942]' : 'hover:bg-[#202c33]'
                    )}
                  >
                    <div className="relative shrink-0">
                      <div
                        className={cn(
                          'w-11 h-11 rounded-full flex items-center justify-center font-black text-xs',
                          chat.type === 'group'
                            ? 'bg-teal-500/20 text-[#00a884] border border-[#00a884]/40'
                            : getRoleAvatarBg(meta.role)
                        )}
                      >
                        {chat.type === 'group' ? <Users size={18} /> : getInitials(meta.title)}
                      </div>
                      {meta.pushReadyCount > 0 && (
                        <span
                          className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#00a884] border-2 border-[#111b21]"
                          title="Expo push ready on member device(s)"
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-white truncate">{meta.title}</span>
                        <span
                          className={cn(
                            'text-[10px] font-semibold shrink-0',
                            unread > 0 ? 'text-[#00a884]' : 'text-white/40'
                          )}
                        >
                          {formatChatTime(chat.lastMessageAt || chat.updatedAt)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-xs text-white/55 truncate">
                          {chat.lastMessageText ? (
                            chat.type === 'group' && previewSender ? (
                              <>
                                <span className="text-white/75 font-semibold">{previewSender}: </span>
                                {chat.lastMessageText}
                              </>
                            ) : (
                              <>
                                {chat.lastMessageSenderEmail?.toLowerCase() === myEmail && (
                                  <span className="text-[#53bdeb] mr-1">✓✓</span>
                                )}
                                {chat.lastMessageText}
                              </>
                            )
                          ) : (
                            <span className="italic text-white/35">Tap to start messaging...</span>
                          )}
                        </p>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {chat.type === 'direct' && (
                            <span
                              className={cn(
                                'px-1.5 py-0.5 rounded text-[9px] font-black uppercase border',
                                getRoleBadgeStyle(meta.role)
                              )}
                            >
                              {meta.role === 'owner'
                                ? 'Owner'
                                : meta.role === 'accountant'
                                ? 'Acc'
                                : 'Admin'}
                            </span>
                          )}
                          {unread > 0 && (
                            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#00a884] text-[#111b21] text-[10px] font-black flex items-center justify-center">
                              {unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Active Message Thread */}
        <section
          className={cn(
            'flex-1 flex flex-col min-w-0 min-h-0 bg-[#0b141a]',
            !selectedChat ? 'hidden md:flex' : 'flex'
          )}
        >
          {!selectedChat || !selectedChatMeta ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-5">
              <div className="w-20 h-20 rounded-3xl bg-[#202c33] border border-white/10 flex items-center justify-center text-[#00a884] shadow-xl">
                <MessageCircle size={38} />
              </div>
              <div className="max-w-md space-y-2">
                <h3 className="text-xl font-black text-white tracking-tight">
                  Owner Portal Team Chat
                </h3>
                <p className="text-xs text-white/55 leading-relaxed">
                  Direct message or create WhatsApp-style groups with the{' '}
                  <strong className="text-amber-300">Owner</strong>,{' '}
                  <strong className="text-purple-300">Admins</strong>, and{' '}
                  <strong className="text-emerald-300">Accountants</strong>. Every message
                  triggers an instant <strong className="text-[#00a884]">Expo Push Notification</strong> to
                  relevant team members' devices.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsNewDmOpen(true)}
                  className="px-4 py-2.5 rounded-xl bg-[#202c33] hover:bg-[#2a3942] border border-white/10 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <UserPlus size={15} className="text-[#00a884]" />
                  Message an Individual
                </button>
                <button
                  type="button"
                  onClick={() => setIsNewGroupOpen(true)}
                  className="px-4 py-2.5 rounded-xl bg-[#00a884] hover:bg-[#02c39a] text-[#111b21] text-xs font-black flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Users size={15} />
                  Create Team Group
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-4 py-3 bg-[#202c33] border-b border-white/10 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedChatId(null)}
                    className="md:hidden p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer"
                    aria-label="Back to chats"
                  >
                    <ArrowLeft size={18} />
                  </button>

                  <div
                    className={cn(
                      'w-10 h-10 rounded-full flex items-center justify-center font-black text-xs shrink-0',
                      selectedChat.type === 'group'
                        ? 'bg-teal-500/20 text-[#00a884] border border-[#00a884]/40'
                        : getRoleAvatarBg(selectedChatMeta.role)
                    )}
                  >
                    {selectedChat.type === 'group' ? (
                      <Users size={18} />
                    ) : (
                      getInitials(selectedChatMeta.title)
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-black text-white truncate">
                        {selectedChatMeta.title}
                      </h3>
                      {selectedChat.type === 'direct' && (
                        <span
                          className={cn(
                            'px-2 py-0.5 rounded-full text-[10px] font-black uppercase border flex items-center gap-1 shrink-0',
                            getRoleBadgeStyle(selectedChatMeta.role)
                          )}
                        >
                          <RoleIcon role={selectedChatMeta.role} size={10} />
                          {selectedChatMeta.subtitle}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-white/50 truncate">
                      {selectedChat.type === 'group'
                        ? (Object.values(selectedChat.participants || {}) as TeamChatParticipant[])
                            .map((p) => (p.name || p.email || 'Member').split(' ')[0])
                            .join(', ') || selectedChatMeta.subtitle
                        : selectedChatMeta.otherEmail}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={cn(
                      'hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border',
                      selectedChatMeta.pushReadyCount > 0
                        ? 'bg-[#00a884]/15 text-[#00a884] border-[#00a884]/30'
                        : 'bg-white/5 text-white/50 border-white/10'
                    )}
                    title={
                      selectedChatMeta.pushReadyCount > 0
                        ? 'Expo push token registered for recipient device(s)'
                        : 'Recipient has not registered a mobile Expo push token yet'
                    }
                  >
                    {selectedChatMeta.pushReadyCount > 0 ? (
                      <>
                        <Bell size={11} />
                        Push Ready ({selectedChatMeta.pushReadyCount})
                      </>
                    ) : (
                      <>
                        <BellOff size={11} />
                        Portal Only
                      </>
                    )}
                  </span>

                  <button
                    type="button"
                    onClick={() => setInChatSearchOpen((prev) => !prev)}
                    className={cn(
                      'p-2 rounded-xl transition-colors cursor-pointer',
                      inChatSearchOpen
                        ? 'bg-[#00a884]/20 text-[#00a884]'
                        : 'text-white/60 hover:text-white hover:bg-white/10'
                    )}
                    title="Search messages"
                  >
                    <Search size={16} />
                  </button>

                  {selectedChat.type === 'group' && (
                    <button
                      type="button"
                      onClick={() => {
                        setGroupNameDraft(selectedChat.name || '');
                        setEditingGroupName(false);
                        setAddingMembersToGroup(false);
                        setIsGroupInfoOpen(true);
                      }}
                      className="p-2 rounded-xl text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                      title="Group Info & Members"
                    >
                      <Info size={16} />
                    </button>
                  )}
                </div>
              </div>

              {/* Optional In-Chat Search Strip */}
              {inChatSearchOpen && (
                <div className="px-4 py-2 bg-[#1a252c] border-b border-white/10 flex items-center gap-2">
                  <Search size={14} className="text-white/40" />
                  <input
                    type="text"
                    value={inChatSearchQuery}
                    onChange={(e) => setInChatSearchQuery(e.target.value)}
                    placeholder="Search within this conversation..."
                    autoFocus
                    className="flex-1 bg-transparent text-xs text-white placeholder:text-white/40 focus:outline-none"
                  />
                  {inChatSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setInChatSearchQuery('')}
                      className="text-white/50 hover:text-white cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              )}

              {/* Subtle Push Delivery Banner */}
              {pushFeedback && (
                <div
                  className={cn(
                    'px-4 py-1.5 text-[11px] font-bold flex items-center justify-between border-b',
                    pushFeedback.type === 'ok'
                      ? 'bg-emerald-950/60 text-emerald-300 border-emerald-500/20'
                      : 'bg-amber-950/50 text-amber-300 border-amber-500/20'
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <Smartphone size={12} />
                    {pushFeedback.text}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPushFeedback(null)}
                    className="opacity-60 hover:opacity-100 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}

              {/* Messages Feed */}
              <div
                className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-2.5"
                style={{
                  backgroundImage:
                    'radial-gradient(rgba(255,255,255,0.035) 1px, transparent 1px)',
                  backgroundSize: '20px 20px',
                }}
              >
                {loadingMessages ? (
                  <div className="flex items-center justify-center h-full text-white/50 gap-2 text-xs font-bold">
                    <Loader2 size={16} className="animate-spin text-[#00a884]" />
                    Loading messages...
                  </div>
                ) : displayedMessages.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-center space-y-2">
                    <span className="px-3 py-1 rounded-xl bg-[#202c33] text-[11px] text-white/60 border border-white/10">
                      {inChatSearchQuery
                        ? 'No messages match your search.'
                        : 'Messages are encrypted in transit and deliver Expo push notifications to relevant team devices.'}
                    </span>
                  </div>
                ) : (
                  displayedMessages.map((msg, idx) => {
                    const prevMsg = idx > 0 ? displayedMessages[idx - 1] : null;
                    const currentDay = formatDayLabel(msg.createdAt);
                    const prevDay = prevMsg ? formatDayLabel(prevMsg.createdAt) : '';
                    const showDateDivider = currentDay !== prevDay;

                    const isMine = msg.senderEmail?.toLowerCase() === myEmail;
                    const otherParticipants = (selectedChat.participantEmails || [])
                      .map((e) => e.toLowerCase())
                      .filter((e) => e !== myEmail);
                    const readEmails = (msg.readByEmails || []).map((e) => e.toLowerCase());
                    const allOthersRead =
                      otherParticipants.length > 0 &&
                      otherParticipants.every((em) => readEmails.includes(em));
                    const anyOtherRead = otherParticipants.some((em) => readEmails.includes(em));

                    return (
                      <React.Fragment key={msg.id}>
                        {showDateDivider && currentDay && (
                          <div className="flex justify-center my-3">
                            <span className="px-3 py-1 rounded-xl bg-[#182229] text-white/60 text-[11px] font-bold border border-white/5 shadow-sm">
                              {currentDay}
                            </span>
                          </div>
                        )}

                        <div
                          className={cn(
                            'flex group',
                            isMine ? 'justify-end' : 'justify-start'
                          )}
                        >
                          <div
                            className={cn(
                              'relative max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 py-2 shadow-md border',
                              isMine
                                ? 'bg-[#005c4b] text-white border-[#00a884]/25 rounded-tr-sm'
                                : 'bg-[#202c33] text-white border-white/10 rounded-tl-sm'
                            )}
                          >
                            {/* Sender Header on Incoming / Group Messages */}
                            {!isMine && (
                              <div className="flex items-center gap-2 mb-1">
                                <span
                                  className={cn(
                                    'text-[11px] font-black',
                                    msg.senderRole === 'owner'
                                      ? 'text-amber-300'
                                      : msg.senderRole === 'accountant'
                                      ? 'text-emerald-300'
                                      : 'text-sky-300'
                                  )}
                                >
                                  {msg.senderName}
                                </span>
                                <span
                                  className={cn(
                                    'px-1.5 py-0.2 rounded text-[9px] font-black uppercase border',
                                    getRoleBadgeStyle(msg.senderRole)
                                  )}
                                >
                                  {formatRoleLabel(msg.senderRole)}
                                </span>
                              </div>
                            )}

                            {/* Quoted Reply Snippet */}
                            {msg.replyTo && !msg.deletedAt && (
                              <div className="mb-1.5 pl-2.5 pr-2 py-1 rounded-lg bg-black/25 border-l-4 border-[#00a884] text-[11px]">
                                <div className="font-black text-[#00a884] text-[10px]">
                                  {msg.replyTo.senderName}
                                </div>
                                <div className="text-white/70 truncate">{msg.replyTo.text}</div>
                              </div>
                            )}

                            {/* Message Body */}
                            <p
                              className={cn(
                                'text-sm whitespace-pre-wrap break-words leading-relaxed',
                                msg.deletedAt ? 'italic text-white/50' : 'text-white'
                              )}
                            >
                              {msg.text}
                            </p>

                            {/* Timestamp + Read Ticks + Quick Actions */}
                            <div className="flex items-center justify-end gap-1.5 mt-1">
                              {!msg.deletedAt && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplyingTo(msg);
                                    composerRef.current?.focus();
                                  }}
                                  className="opacity-0 group-hover:opacity-100 p-0.5 text-white/50 hover:text-white transition-opacity cursor-pointer"
                                  title="Reply"
                                >
                                  <Reply size={12} />
                                </button>
                              )}
                              {!msg.deletedAt && (isMine || myRole === 'owner') && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMessage(msg)}
                                  className="opacity-0 group-hover:opacity-100 p-0.5 text-white/50 hover:text-red-300 transition-opacity cursor-pointer"
                                  title="Delete message"
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                              <span className="text-[10px] text-white/60">
                                {formatMessageTime(msg.createdAt)}
                              </span>
                              {isMine && (
                                <span
                                  className={cn(
                                    anyOtherRead || allOthersRead ? 'text-[#53bdeb]' : 'text-white/60'
                                  )}
                                  title={
                                    allOthersRead
                                      ? 'Read by all recipients'
                                      : anyOtherRead
                                      ? 'Read'
                                      : 'Delivered'
                                  }
                                >
                                  {anyOtherRead || allOthersRead ? (
                                    <CheckCheck size={13} />
                                  ) : (
                                    <Check size={13} />
                                  )}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Reply Quote Preview + Message Composer */}
              <div className="bg-[#202c33] border-t border-white/10 p-3 space-y-2">
                {replyingTo && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#111b21] border-l-4 border-[#00a884]">
                    <div className="min-w-0">
                      <p className="text-[11px] font-black text-[#00a884]">
                        Replying to {replyingTo.senderName}
                      </p>
                      <p className="text-xs text-white/65 truncate">{replyingTo.text}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyingTo(null)}
                      className="p-1 text-white/50 hover:text-white cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                <form onSubmit={handleSendMessage} className="flex items-end gap-2">
                  <textarea
                    ref={composerRef}
                    rows={1}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendMessage();
                      }
                    }}
                    placeholder={`Message ${selectedChatMeta.title} (Enter to send, Shift+Enter for new line)...`}
                    className="flex-1 max-h-32 resize-none rounded-2xl bg-[#2a3942] border border-white/10 px-4 py-2.5 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-[#00a884]"
                  />
                  <button
                    type="submit"
                    disabled={!messageText.trim() || sendingMessage}
                    className="w-11 h-11 rounded-2xl bg-[#00a884] hover:bg-[#02c39a] disabled:opacity-40 text-[#111b21] flex items-center justify-center shrink-0 font-black transition-all cursor-pointer"
                    title="Send message & push notification"
                  >
                    {sendingMessage ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                  </button>
                </form>
              </div>
            </>
          )}
        </section>
      </div>

      {/* NEW 1-ON-1 DIRECT CHAT MODAL */}
      {isNewDmOpen && (
        <div className="fixed inset-0 z-[2100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#202c33] border border-white/15 rounded-3xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-white">New Direct Chat</h3>
                <p className="text-[11px] text-white/50">
                  Owner, Admins & Accountants ({otherEligibleMembers.length})
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsNewDmOpen(false);
                  setDmSearch('');
                }}
                className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 border-b border-white/10">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                <input
                  type="text"
                  value={dmSearch}
                  onChange={(e) => setDmSearch(e.target.value)}
                  placeholder="Search team member by name, email, or role..."
                  autoFocus
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#111b21] border border-white/10 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-[#00a884]"
                />
              </div>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-white/5">
              {otherEligibleMembers
                .filter((m) => {
                  const q = dmSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    m.name.toLowerCase().includes(q) ||
                    m.email.toLowerCase().includes(q) ||
                    formatRoleLabel(m.role).toLowerCase().includes(q)
                  );
                })
                .map((member) => (
                  <button
                    key={member.email}
                    type="button"
                    disabled={creatingChat}
                    onClick={() => handleStartDirectChat(member)}
                    className="w-full px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#2a3942] transition-colors text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={cn(
                          'w-10 h-10 rounded-full flex items-center justify-center font-black text-xs shrink-0',
                          getRoleAvatarBg(member.role)
                        )}
                      >
                        {getInitials(member.name)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{member.name}</p>
                        <p className="text-[11px] text-white/50 truncate">{member.email}</p>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-[10px] font-black uppercase border',
                          getRoleBadgeStyle(member.role)
                        )}
                      >
                        {formatRoleLabel(member.role)}
                      </span>
                      <span className="text-[10px] text-white/45 flex items-center gap-1">
                        {member.pushTokenCount > 0 ? (
                          <>
                            <Bell size={10} className="text-[#00a884]" />
                            Push Ready
                          </>
                        ) : (
                          'Portal Chat'
                        )}
                      </span>
                    </div>
                  </button>
                ))}
              {otherEligibleMembers.length === 0 && (
                <div className="p-6 text-center text-xs text-white/50">
                  No other owner, admin, or accountant accounts found yet. Add team members under Settings → Team Management.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CREATE NEW GROUP MODAL */}
      {isNewGroupOpen && (
        <div className="fixed inset-0 z-[2100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateGroup}
            className="bg-[#202c33] border border-white/15 rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-white">Create Team Group</h3>
                <p className="text-[11px] text-white/50">
                  Select admins, accountants & owner for group chat
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsNewGroupOpen(false)}
                className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-white/60 mb-1.5">
                  Group Subject *
                </label>
                <input
                  type="text"
                  required
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g. Finance & Ops Sync, Dispatch Escalations..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#111b21] border border-white/10 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-[#00a884]"
                />
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-white/60 mb-1.5">
                  Description (Optional)
                </label>
                <input
                  type="text"
                  value={groupDescription}
                  onChange={(e) => setGroupDescription(e.target.value)}
                  placeholder="Purpose of this group..."
                  className="w-full px-3.5 py-2 rounded-xl bg-[#111b21] border border-white/10 text-xs text-white placeholder:text-white/35 focus:outline-none focus:border-[#00a884]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-white/60">
                    Add Members ({selectedGroupEmails.length} selected)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedGroupEmails(otherEligibleMembers.map((m) => m.email))}
                      className="text-[11px] font-bold text-[#00a884] hover:underline cursor-pointer"
                    >
                      Select All
                    </button>
                    {selectedGroupEmails.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedGroupEmails([])}
                        className="text-[11px] font-bold text-white/50 hover:text-white cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="bg-[#111b21] border border-white/10 rounded-2xl max-h-56 overflow-y-auto divide-y divide-white/5">
                  {otherEligibleMembers.map((member) => {
                    const checked = selectedGroupEmails.includes(member.email);
                    return (
                      <label
                        key={member.email}
                        className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-white/5 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedGroupEmails((prev) =>
                                prev.includes(member.email)
                                  ? prev.filter((e) => e !== member.email)
                                  : [...prev, member.email]
                              )
                            }
                            className="w-4 h-4 accent-[#00a884] rounded"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">{member.name}</p>
                            <p className="text-[10px] text-white/45 truncate">{member.email}</p>
                          </div>
                        </div>
                        <span
                          className={cn(
                            'px-2 py-0.5 rounded-full text-[9px] font-black uppercase border shrink-0',
                            getRoleBadgeStyle(member.role)
                          )}
                        >
                          {formatRoleLabel(member.role)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-white/10 flex justify-end gap-2 bg-[#1a252c]">
              <button
                type="button"
                onClick={() => setIsNewGroupOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white/60 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!groupName.trim() || selectedGroupEmails.length === 0 || creatingChat}
                className="px-5 py-2 rounded-xl bg-[#00a884] hover:bg-[#02c39a] disabled:opacity-40 text-[#111b21] text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {creatingChat ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}
                Create Group
              </button>
            </div>
          </form>
        </div>
      )}

      {/* GROUP INFO & MEMBERS MODAL */}
      {isGroupInfoOpen && selectedChat && selectedChat.type === 'group' && (
        <div className="fixed inset-0 z-[2100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#202c33] border border-white/15 rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <h3 className="text-base font-black text-white">Group Info</h3>
              <button
                type="button"
                onClick={() => setIsGroupInfoOpen(false)}
                className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Group Name Editor */}
              <div className="p-4 rounded-2xl bg-[#111b21] border border-white/10 space-y-2">
                {editingGroupName ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={groupNameDraft}
                      onChange={(e) => setGroupNameDraft(e.target.value)}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#202c33] border border-[#00a884] text-sm text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleSaveGroupName}
                      className="px-3 py-1.5 rounded-lg bg-[#00a884] text-[#111b21] text-xs font-black cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-base font-black text-white">{selectedChat.name}</h4>
                      {selectedChat.description && (
                        <p className="text-xs text-white/55 mt-0.5">{selectedChat.description}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setGroupNameDraft(selectedChat.name || '');
                        setEditingGroupName(true);
                      }}
                      className="p-1.5 rounded-lg text-white/50 hover:text-white hover:bg-white/10 cursor-pointer"
                      title="Rename group"
                    >
                      <Edit2 size={15} />
                    </button>
                  </div>
                )}
              </div>

              {/* Members List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-white/60">
                    Participants ({(selectedChat.participantEmails || []).length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddingMembersToGroup((p) => !p)}
                    className="text-xs font-bold text-[#00a884] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={13} />
                    {addingMembersToGroup ? 'Done Adding' : 'Add Member'}
                  </button>
                </div>

                {addingMembersToGroup && (
                  <div className="p-3 rounded-2xl bg-[#111b21] border border-[#00a884]/30 space-y-1.5">
                    <p className="text-[10px] font-bold uppercase text-[#00a884]">
                      Tap a team member to add
                    </p>
                    {otherEligibleMembers
                      .filter(
                        (m) =>
                          !(selectedChat.participantEmails || [])
                            .map((e) => e.toLowerCase())
                            .includes(m.email)
                      )
                      .map((m) => (
                        <button
                          key={m.email}
                          type="button"
                          onClick={() => handleAddMemberToGroup(m)}
                          className="w-full px-3 py-2 rounded-xl hover:bg-white/5 flex items-center justify-between text-left cursor-pointer"
                        >
                          <div>
                            <p className="text-xs font-bold text-white">{m.name}</p>
                            <p className="text-[10px] text-white/45">{m.email}</p>
                          </div>
                          <span className="text-[10px] font-black text-[#00a884]">+ Add</span>
                        </button>
                      ))}
                  </div>
                )}

                <div className="bg-[#111b21] border border-white/10 rounded-2xl divide-y divide-white/5">
                  {(selectedChat.participantEmails || []).map((em) => {
                    const lower = em.toLowerCase();
                    const p = selectedChat.participants?.[emailToSafeKey(lower)];
                    const dir = memberByEmail[lower];
                    const displayName = dir?.name || p?.name || lower.split('@')[0];
                    const displayRole = dir?.role || p?.role || 'admin';
                    const canRemove =
                      lower !== myEmail &&
                      (myRole === 'owner' ||
                        selectedChat.createdByEmail?.toLowerCase() === myEmail);

                    return (
                      <div key={lower} className="px-4 py-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={cn(
                              'w-8 h-8 rounded-full flex items-center justify-center font-black text-[11px] shrink-0',
                              getRoleAvatarBg(displayRole)
                            )}
                          >
                            {getInitials(displayName)}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              {displayName} {lower === myEmail ? '(You)' : ''}
                            </p>
                            <p className="text-[10px] text-white/45 truncate">{lower}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-[9px] font-black uppercase border',
                              getRoleBadgeStyle(displayRole)
                            )}
                          >
                            {formatRoleLabel(displayRole)}
                          </span>
                          {canRemove && (
                            <button
                              type="button"
                              onClick={() => handleLeaveOrRemoveFromGroup(lower)}
                              className="p-1 text-white/40 hover:text-red-400 cursor-pointer"
                              title="Remove from group"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-white/10 flex justify-between items-center bg-[#1a252c]">
              <button
                type="button"
                onClick={() => handleLeaveOrRemoveFromGroup(myEmail)}
                className="px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut size={14} />
                Leave Group
              </button>
              <button
                type="button"
                onClick={() => setIsGroupInfoOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
