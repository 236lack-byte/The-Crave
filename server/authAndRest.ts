import { AsyncLocalStorage } from "async_hooks";
import type express from "express";

export const requestAuthStorage = new AsyncLocalStorage<{ idToken?: string }>();

export const SERVER_TIMESTAMP_MARKER = "__CRAVE_SERVER_TIMESTAMP__";

export function extractFirebaseIdToken(req: express.Request, allowQueryToken = false): string {
  const customHeader = req.headers["x-firebase-auth"];
  if (typeof customHeader === "string" && customHeader.trim()) {
    const cleaned = customHeader.trim();
    return cleaned.startsWith("Bearer ") ? cleaned.slice(7).trim() : cleaned;
  }
  if (typeof req.body?.firebaseIdToken === "string" && req.body.firebaseIdToken.trim()) {
    return req.body.firebaseIdToken.trim();
  }
  const authorization = req.headers.authorization || "";
  if (authorization.startsWith("Bearer ")) {
    return authorization.slice(7).trim();
  }
  if (allowQueryToken && typeof req.query?.token === "string" && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return "";
}

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Non-browser clients (Paystack webhooks, native HTTP, external ERP server calls)
  const lower = origin.trim().toLowerCase();
  if (lower === "null" || lower.startsWith("file://")) {
    return true; // Native WebView local bundle origin
  }
  if (
    lower.startsWith("capacitor://localhost") ||
    lower.startsWith("ionic://localhost") ||
    lower.startsWith("exp://")
  ) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1") {
    return true;
  }
  if (parsed.protocol !== "https:") {
    return false;
  }

  if (
    host === "thecrave.co.za" ||
    host === "www.thecrave.co.za" ||
    host.endsWith(".thecrave.co.za") ||
    host === "aistudio.google.com" ||
    host.endsWith(".run.app") ||
    host.endsWith(".googleusercontent.com") ||
    host.endsWith(".web.app") ||
    host.endsWith(".firebaseapp.com")
  ) {
    return true;
  }

  const extraOrigins = (process.env.ALLOWED_CORS_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return extraOrigins.some((allowed) => lower === allowed);
}

export function createCorsMiddleware(): express.RequestHandler {
  return (req, res, next) => {
    const origin = req.headers.origin;
    const publicAssetPaths = [
      "/manifest.json",
      "/site.webmanifest",
      "/manifest.webmanifest",
      "/apple-app-site-association",
      "/.well-known/apple-app-site-association",
      "/api/health"
    ];

    if (publicAssetPaths.includes(req.path)) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      if (req.method === "OPTIONS") return res.sendStatus(200);
      return next();
    }

    if (origin && !isAllowedCorsOrigin(origin)) {
      if (req.method === "OPTIONS") {
        return res.status(403).json({ error: "CORS origin denied" });
      }
      if (req.path.startsWith("/api/")) {
        return res.status(403).json({ error: "CORS origin denied" });
      }
      return next();
    }

    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Firebase-Auth, X-Crave-API-Key, X-Crave-API-Secret, X-Paystack-Signature"
    );

    if (req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    next();
  };
}

// =========================================================================
// FIRESTORE v1 REST ADAPTER (FOR PER-CALLER ID-TOKEN PASS-THROUGH WHEN NO SERVICE ACCOUNT)
// =========================================================================

function getFirestoreRestBase(projectId: string, databaseId: string): string {
  const safeDb = databaseId || "(default)";
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(safeDb)}/documents`;
}

function isServerTimestampSentinel(val: unknown): boolean {
  if (!val) return false;
  if (val === SERVER_TIMESTAMP_MARKER) return true;
  if (typeof val === "object") {
    const anyVal = val as any;
    if (anyVal._methodName === "serverTimestamp" || anyVal._methodName === "FieldValue.serverTimestamp") {
      return true;
    }
  }
  return false;
}

export function toFirestoreValue(val: unknown): any {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (isServerTimestampSentinel(val)) {
    return { timestampValue: new Date().toISOString() };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === "boolean") {
    return { booleanValue: val };
  }
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === "string") {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map((v) => toFirestoreValue(v))
      }
    };
  }
  if (typeof val === "object") {
    const anyObj = val as Record<string, any>;
    if (typeof anyObj.toDate === "function") {
      try {
        return { timestampValue: anyObj.toDate().toISOString() };
      } catch {
        return { stringValue: String(val) };
      }
    }
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(anyObj)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(fv: any): any {
  if (!fv || typeof fv !== "object") return undefined;
  if ("nullValue" in fv) return null;
  if ("booleanValue" in fv) return Boolean(fv.booleanValue);
  if ("integerValue" in fv) return Number(fv.integerValue);
  if ("doubleValue" in fv) return Number(fv.doubleValue);
  if ("stringValue" in fv) return String(fv.stringValue);
  if ("timestampValue" in fv) {
    const iso = String(fv.timestampValue);
    return iso;
  }
  if ("arrayValue" in fv) {
    const vals = Array.isArray(fv.arrayValue?.values) ? fv.arrayValue.values : [];
    return vals.map((item: any) => fromFirestoreValue(item));
  }
  if ("mapValue" in fv) {
    const fields = fv.mapValue?.fields || {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeDocumentFields(docJson: any): Record<string, any> {
  const fields = docJson?.fields || {};
  const data: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    data[k] = fromFirestoreValue(v);
  }
  return data;
}

function extractDocIdFromName(name: string): string {
  const parts = String(name || "").split("/");
  return parts[parts.length - 1] || "";
}

export interface QueryConstraintSpec {
  type: "where" | "limit" | "orderBy";
  field?: string;
  op?: string;
  value?: any;
  direction?: "asc" | "desc";
  limitCount?: number;
}

const OP_MAP: Record<string, string> = {
  "==": "EQUAL",
  "!=": "NOT_EQUAL",
  "<": "LESS_THAN",
  "<=": "LESS_THAN_OR_EQUAL",
  ">": "GREATER_THAN",
  ">=": "GREATER_THAN_OR_EQUAL",
  "array-contains": "ARRAY_CONTAINS",
  "in": "IN",
  "not-in": "NOT_IN",
  "array-contains-any": "ARRAY_CONTAINS_ANY"
};

export async function firestoreRestGetDoc(params: {
  projectId: string;
  databaseId: string;
  pathSegments: string[];
  idToken: string;
}): Promise<{ id: string; exists: boolean; data: () => Record<string, any> | undefined }> {
  const base = getFirestoreRestBase(params.projectId, params.databaseId);
  const docPath = params.pathSegments.map(encodeURIComponent).join("/");
  const docId = params.pathSegments[params.pathSegments.length - 1] || "";
  const resp = await fetch(`${base}/${docPath}`, {
    headers: { Authorization: `Bearer ${params.idToken}` }
  });
  if (resp.status === 404) {
    return { id: docId, exists: false, data: () => undefined };
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Firestore REST get failed (${resp.status}): ${errText}`);
  }
  const json = await resp.json();
  const decoded = decodeDocumentFields(json);
  return {
    id: extractDocIdFromName(json.name) || docId,
    exists: true,
    data: () => decoded
  };
}

export async function firestoreRestSetDoc(params: {
  projectId: string;
  databaseId: string;
  pathSegments: string[];
  data: Record<string, any>;
  merge?: boolean;
  idToken: string;
}): Promise<void> {
  const base = getFirestoreRestBase(params.projectId, params.databaseId);
  const docPath = params.pathSegments.map(encodeURIComponent).join("/");
  const cleanEntries = Object.entries(params.data || {}).filter(([, v]) => v !== undefined);
  const fields: Record<string, any> = {};
  const fieldPaths: string[] = [];
  for (const [k, v] of cleanEntries) {
    fields[k] = toFirestoreValue(v);
    fieldPaths.push(k);
  }

  let url = `${base}/${docPath}`;
  if (params.merge) {
    if (fieldPaths.length === 0) return;
    const qs = fieldPaths.map((fp) => `updateMask.fieldPaths=${encodeURIComponent(fp)}`).join("&");
    url += `?${qs}`;
  }

  const resp = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${params.idToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ fields })
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Firestore REST set failed (${resp.status}): ${errText}`);
  }
}

export async function firestoreRestDeleteDoc(params: {
  projectId: string;
  databaseId: string;
  pathSegments: string[];
  idToken: string;
}): Promise<void> {
  const base = getFirestoreRestBase(params.projectId, params.databaseId);
  const docPath = params.pathSegments.map(encodeURIComponent).join("/");
  const resp = await fetch(`${base}/${docPath}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${params.idToken}` }
  });
  if (!resp.ok && resp.status !== 404) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Firestore REST delete failed (${resp.status}): ${errText}`);
  }
}

export async function firestoreRestRunQuery(params: {
  projectId: string;
  databaseId: string;
  colPathSegments: string[];
  constraints: QueryConstraintSpec[];
  idToken: string;
}): Promise<Array<{ id: string; exists: boolean; data: () => Record<string, any> }>> {
  const base = getFirestoreRestBase(params.projectId, params.databaseId);
  const colSegments = params.colPathSegments;
  const collectionId = colSegments[colSegments.length - 1];
  const parentPath =
    colSegments.length > 1
      ? `${base}/${colSegments.slice(0, -1).map(encodeURIComponent).join("/")}`
      : base;

  const whereFilters = params.constraints.filter((c) => c.type === "where");
  const orderBys = params.constraints.filter((c) => c.type === "orderBy");
  const limits = params.constraints.filter((c) => c.type === "limit");

  const structuredQuery: any = {
    from: [{ collectionId }]
  };

  if (whereFilters.length > 0) {
    const fieldFilters = whereFilters.map((f) => ({
      fieldFilter: {
        field: { fieldPath: f.field },
        op: OP_MAP[String(f.op || "==")] || "EQUAL",
        value: toFirestoreValue(f.value)
      }
    }));
    structuredQuery.where =
      fieldFilters.length === 1
        ? fieldFilters[0]
        : { compositeFilter: { op: "AND", filters: fieldFilters } };
  }

  if (orderBys.length > 0) {
    structuredQuery.orderBy = orderBys.map((o) => ({
      field: { fieldPath: o.field },
      direction: o.direction === "desc" ? "DESCENDING" : "ASCENDING"
    }));
  }

  if (limits.length > 0) {
    const lastLimit = limits[limits.length - 1].limitCount;
    if (typeof lastLimit === "number" && lastLimit > 0) {
      structuredQuery.limit = lastLimit;
    }
  }

  const resp = await fetch(`${parentPath}:runQuery`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.idToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ structuredQuery })
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Firestore REST query failed (${resp.status}): ${errText}`);
  }
  const rows = (await resp.json()) as any[];
  const docs: Array<{ id: string; exists: boolean; data: () => Record<string, any> }> = [];
  for (const row of rows) {
    if (row && row.document) {
      const id = extractDocIdFromName(row.document.name);
      const decoded = decodeDocumentFields(row.document);
      docs.push({
        id,
        exists: true,
        data: () => decoded
      });
    }
  }
  return docs;
}
