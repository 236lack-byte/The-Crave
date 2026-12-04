/**
 * Gmail Workspace Integration Service
 * Provides client-side helpers to read, compose, and send emails via Gmail API.
 */
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { auth } from '../firebase';

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  snippet?: string;
  from?: string;
  to?: string;
  subject?: string;
  date?: string;
}

let cachedGmailAccessToken: string | null = null;

export const GMAIL_SCOPES = [
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.labels'
];

/**
 * Connects the user's Google account to authorize Gmail access.
 */
export async function connectGmailAccount(): Promise<string> {
  const provider = new GoogleAuthProvider();
  GMAIL_SCOPES.forEach(scope => provider.addScope(scope));

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken;

  if (!token) {
    throw new Error('Could not obtain Google OAuth access token for Gmail.');
  }

  cachedGmailAccessToken = token;
  return token;
}

/**
 * Returns the active in-memory cached access token for Gmail.
 */
export function getGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

/**
 * Sets or updates the in-memory cached access token.
 */
export function setGmailAccessToken(token: string | null) {
  cachedGmailAccessToken = token;
}

/**
 * Lists the latest Gmail messages for the authenticated user.
 */
export async function listGmailMessages(maxResults = 10, q = ''): Promise<{ messages: { id: string; threadId: string }[]; resultSizeEstimate: number }> {
  const token = cachedGmailAccessToken;
  if (!token) {
    throw new Error('Gmail is not connected. Please connect your Google account first.');
  }

  const queryParams = new URLSearchParams({
    maxResults: String(maxResults),
    ...(q ? { q } : {})
  });

  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${queryParams.toString()}`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Gmail API error (${response.status}): ${errorText}`);
  }

  const data = await response.json();
  return {
    messages: data.messages || [],
    resultSizeEstimate: data.resultSizeEstimate || 0
  };
}

/**
 * Gets details and parsed headers of a specific Gmail message.
 */
export async function getGmailMessageDetails(messageId: string): Promise<GmailMessageSummary> {
  const token = cachedGmailAccessToken;
  if (!token) {
    throw new Error('Gmail is not connected.');
  }

  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch message details for ${messageId}`);
  }

  const data = await response.json();
  const headers = data.payload?.headers || [];
  const getHeader = (name: string) => headers.find((h: any) => h.name?.toLowerCase() === name.toLowerCase())?.value;

  return {
    id: data.id,
    threadId: data.threadId,
    snippet: data.snippet,
    from: getHeader('from'),
    to: getHeader('to'),
    subject: getHeader('subject'),
    date: getHeader('date')
  };
}

/**
 * Sends an email message through the user's connected Gmail account.
 */
export async function sendGmailMessage(params: {
  to: string;
  subject: string;
  body: string;
  from?: string;
}): Promise<{ id: string; threadId: string }> {
  const token = cachedGmailAccessToken;
  if (!token) {
    throw new Error('Gmail is not connected. Please connect your Google account first.');
  }

  const utf8Subject = `=?utf-8?B?${btoa(unescape(encodeURIComponent(params.subject)))}?=`;
  const messageParts = [
    `To: ${params.to}`,
    'Content-Type: text/html; charset=utf-8',
    'MIME-Version: 1.0',
    `Subject: ${utf8Subject}`,
    '',
    params.body
  ];

  const rawMessage = messageParts.join('\r\n');
  const encodedMessage = btoa(unescape(encodeURIComponent(rawMessage)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ raw: encodedMessage })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to send email via Gmail (${response.status}): ${errorText}`);
  }

  return await response.json();
}
