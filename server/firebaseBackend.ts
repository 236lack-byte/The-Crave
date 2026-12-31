import type express from "express";
import admin from "firebase-admin";
import { getFirestore as getAdminFirestore, FieldValue as AdminFieldValue } from "firebase-admin/firestore";
import { getApps, initializeApp as initClientApp } from "firebase/app";
import {
  getFirestore as getClientFirestore,
  initializeFirestore as initializeClientFirestore,
  setLogLevel as setClientFirestoreLogLevel,
  doc as clientDoc,
  getDoc as getClientDoc,
  setDoc as setClientDoc,
  deleteDoc as deleteClientDoc,
  collection as clientCollection,
  getDocs as getClientDocs,
  query as clientQuery,
  where as clientWhere,
  limit as clientLimit,
  orderBy as clientOrderBy,
  serverTimestamp
} from "firebase/firestore/lite";
import firebaseConfig from "../firebase-applet-config.json" with { type: "json" };
import {
  extractFirebaseIdToken,
  firestoreRestDeleteDoc,
  firestoreRestGetDoc,
  firestoreRestRunQuery,
  firestoreRestSetDoc,
  QueryConstraintSpec,
  requestAuthStorage,
  SERVER_TIMESTAMP_MARKER
} from "./authAndRest.js";

export { firebaseConfig };

const PROJECT_ID = firebaseConfig.projectId || "gen-lang-client-0692277257";
const DATABASE_ID = (firebaseConfig as any).firestoreDatabaseId || "ai-studio-43f294b2-e896-4822-bde9-763a785c7a51";

let dbInstance: any = null;
let fieldValueInstance: any = {
  serverTimestamp: () => SERVER_TIMESTAMP_MARKER
};
let isUsingAdminSdk = false;

const isTransientFirestoreNetError = (err: any): boolean => {
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "unknown" ||
    code === "unavailable" ||
    code === "deadline-exceeded" ||
    code === "aborted" ||
    msg.includes("request failed with error: undefined") ||
    msg.includes("fetch failed") ||
    msg.includes("network") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("socket")
  );
};

const isPermissionDeniedError = (err: any): boolean => {
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "permission-denied" ||
    code === "unauthenticated" ||
    msg.includes("missing or insufficient permissions") ||
    msg.includes("permission_denied") ||
    msg.includes("(403)")
  );
};

const PUBLIC_CATALOG_COLLECTIONS = new Set([
  "restaurants",
  "products",
  "menu_add_ons",
  "menu_extras",
  "menu_pop_up_extras"
]);

const isPublicListQuery = (colPathSegments: string[], constraints: QueryConstraintSpec[]): boolean => {
  if (colPathSegments.length !== 1) return false;
  const col = colPathSegments[0];
  if (PUBLIC_CATALOG_COLLECTIONS.has(col)) return true;
  if (col === "ad_images") {
    return constraints.some(
      (c) => c.type === "where" && c.field === "status" && (c.op || "==") === "==" && c.value === "approved"
    );
  }
  return false;
};

const isPublicGetDoc = (colPathSegments: string[], docId: string): boolean => {
  if (colPathSegments.length !== 1) return false;
  const col = colPathSegments[0];
  if (PUBLIC_CATALOG_COLLECTIONS.has(col)) return true;
  if (col === "push_routes") return true;
  if (col === "settings" && docId === "business") return true;
  if (col === "test" && docId === "connection") return true;
  return false;
};

const retryFirestoreOp = async <T>(op: () => Promise<T>, maxAttempts = 3): Promise<T> => {
  let lastErr: any;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await op();
    } catch (err: any) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientFirestoreNetError(err)) {
        const delayMs = attempt * 250 + Math.floor(Math.random() * 120);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
};

const replaceMarkersForClientSdk = (val: any): any => {
  if (val === SERVER_TIMESTAMP_MARKER) return serverTimestamp();
  if (Array.isArray(val)) return val.map(replaceMarkersForClientSdk);
  if (val && typeof val === "object" && !(val instanceof Date)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) out[k] = replaceMarkersForClientSdk(v);
    }
    return out;
  }
  return val;
};

export function initFirebaseBackend(): { db: any; FieldValue: any; usingAdminSdk: boolean } {
  if (dbInstance) {
    return { db: dbInstance, FieldValue: fieldValueInstance, usingAdminSdk: isUsingAdminSdk };
  }

  console.log("[Firebase] Initializing Firebase backend SDK...");
  try {
    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (serviceAccountJson) {
      const serviceAccount = JSON.parse(serviceAccountJson);
      if (typeof serviceAccount.private_key === "string") {
        serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, "\n");
      }
      const credential = admin.credential.cert(serviceAccount);
      const adminApp = admin.apps.length
        ? admin.app()
        : admin.initializeApp({
            credential,
            projectId: PROJECT_ID,
            storageBucket: firebaseConfig.storageBucket || "gen-lang-client-0692277257.firebasestorage.app"
          });
      dbInstance = DATABASE_ID ? getAdminFirestore(adminApp, DATABASE_ID) : getAdminFirestore(adminApp);
      fieldValueInstance = AdminFieldValue;
      isUsingAdminSdk = true;
      console.log("[Firebase] Admin SDK initialized with service account.");
      return { db: dbInstance, FieldValue: fieldValueInstance, usingAdminSdk: true };
    } else {
      if (!admin.apps.length) {
        try {
          admin.initializeApp({ projectId: PROJECT_ID });
        } catch {}
      }
      console.log("[Firebase] No FIREBASE_SERVICE_ACCOUNT found; using authenticated REST + Client SDK adapter.");
    }
  } catch (adminError: any) {
    console.warn("[Firebase] Admin SDK initialization note:", adminError?.message || adminError);
  }

  try {
    try {
      setClientFirestoreLogLevel("silent");
    } catch {}

    const clientApp = getApps().length ? getApps()[0] : initClientApp(firebaseConfig);
    let clientDb: any;
    try {
      clientDb = DATABASE_ID
        ? initializeClientFirestore(clientApp, { ignoreUndefinedProperties: true }, DATABASE_ID)
        : initializeClientFirestore(clientApp, { ignoreUndefinedProperties: true });
    } catch {
      clientDb = DATABASE_ID ? getClientFirestore(clientApp, DATABASE_ID) : getClientFirestore(clientApp);
    }

    const formatDocSnapshot = (snap: any, pathSegments?: string[]) => {
      const exists = typeof snap.exists === "function" ? snap.exists() : !!snap.exists;
      return {
        id: snap.id,
        exists,
        data: () => (typeof snap.data === "function" ? snap.data() : snap.data),
        ref: {
          id: snap.id,
          delete: async () => {
            try {
              const idToken = requestAuthStorage.getStore()?.idToken;
              if (idToken && pathSegments) {
                await retryFirestoreOp(() =>
                  firestoreRestDeleteDoc({
                    projectId: PROJECT_ID,
                    databaseId: DATABASE_ID,
                    pathSegments: [...pathSegments, snap.id],
                    idToken
                  })
                );
              } else if (snap.ref) {
                await retryFirestoreOp(() => deleteClientDoc(snap.ref));
              }
            } catch (e) {
              console.warn("[Firestore Adapter] doc ref.delete error:", e);
            }
          }
        }
      };
    };

    const executeQuery = async (colPathSegments: string[], constraints: QueryConstraintSpec[], clientQ: any) => {
      const idToken = requestAuthStorage.getStore()?.idToken;
      const publicQuery = isPublicListQuery(colPathSegments, constraints);

      if (idToken) {
        try {
          const restDocs = await retryFirestoreOp(() =>
            firestoreRestRunQuery({
              projectId: PROJECT_ID,
              databaseId: DATABASE_ID,
              colPathSegments,
              constraints,
              idToken
            })
          );
          const docs = restDocs.map((d) => formatDocSnapshot(d, colPathSegments));
          return {
            empty: docs.length === 0,
            size: docs.length,
            docs,
            forEach: (cb: (doc: any) => void) => docs.forEach(cb)
          };
        } catch (restErr: any) {
          const transient = isTransientFirestoreNetError(restErr);
          if (!transient && !isPermissionDeniedError(restErr)) {
            console.warn("[Firestore REST Adapter] Query failed:", restErr?.message || restErr);
          }
          // Do not fall back to unauthenticated Client SDK when an authenticated REST query
          // failed cleanly (e.g. 403/400) or targets a protected collection.
          if (!transient || !publicQuery) {
            return { empty: true, size: 0, docs: [], forEach: () => {} };
          }
        }
      }

      if (!publicQuery) {
        return { empty: true, size: 0, docs: [], forEach: () => {} };
      }

      try {
        const snap = await retryFirestoreOp(() => getClientDocs(clientQ));
        const docs = snap.docs.map((d: any) => formatDocSnapshot(d, colPathSegments));
        return {
          empty: snap.empty,
          size: snap.size,
          docs,
          forEach: (cb: (doc: any) => void) => docs.forEach(cb)
        };
      } catch (queryErr: any) {
        if (!isTransientFirestoreNetError(queryErr) && !isPermissionDeniedError(queryErr)) {
          console.warn("[Firestore Adapter] Query get failed:", queryErr?.message || queryErr);
        }
        return { empty: true, size: 0, docs: [], forEach: () => {} };
      }
    };

    const createQueryAdapter = (colPathSegments: string[], constraints: QueryConstraintSpec[], currentQuery: any): any => ({
      where: (field: string, op: any, value: any) =>
        createQueryAdapter(
          colPathSegments,
          [...constraints, { type: "where", field, op, value }],
          clientQuery(currentQuery, clientWhere(field, op, value))
        ),
      limit: (n: number) =>
        createQueryAdapter(
          colPathSegments,
          [...constraints, { type: "limit", limitCount: n }],
          clientQuery(currentQuery, clientLimit(n))
        ),
      orderBy: (field: string, direction?: "asc" | "desc") =>
        createQueryAdapter(
          colPathSegments,
          [...constraints, { type: "orderBy", field, direction }],
          clientQuery(currentQuery, clientOrderBy(field, direction))
        ),
      get: () => executeQuery(colPathSegments, constraints, currentQuery)
    });

    const createDocAdapter = (colPathSegments: string[], docId?: string): any => {
      const colRef = clientCollection(clientDb, colPathSegments[0], ...colPathSegments.slice(1));
      const docRef = docId
        ? clientDoc(clientDb, colPathSegments[0], ...colPathSegments.slice(1), docId)
        : clientDoc(colRef);
      const id = docRef.id;
      const fullSegments = [...colPathSegments, id];

      return {
        id,
        collection: (subCollectionName: string) => createCollectionAdapter([...fullSegments, subCollectionName]),
        get: async () => {
          const idToken = requestAuthStorage.getStore()?.idToken;
          const publicDoc = isPublicGetDoc(colPathSegments, id);

          if (idToken) {
            try {
              const snap = await retryFirestoreOp(() =>
                firestoreRestGetDoc({
                  projectId: PROJECT_ID,
                  databaseId: DATABASE_ID,
                  pathSegments: fullSegments,
                  idToken
                })
              );
              return formatDocSnapshot(snap, colPathSegments);
            } catch (restErr: any) {
              const transient = isTransientFirestoreNetError(restErr);
              if (!transient && !isPermissionDeniedError(restErr)) {
                console.warn(
                  `[Firestore REST Adapter] doc get (${fullSegments.join("/")}) note:`,
                  restErr?.message || restErr
                );
              }
              if (!transient || !publicDoc) {
                return { id, exists: false, data: () => undefined };
              }
            }
          }

          if (!publicDoc) {
            return { id, exists: false, data: () => undefined };
          }

          try {
            const snap = await retryFirestoreOp(() => getClientDoc(docRef));
            return formatDocSnapshot(snap, colPathSegments);
          } catch (docErr: any) {
            if (!isTransientFirestoreNetError(docErr) && !isPermissionDeniedError(docErr)) {
              console.warn(`[Firestore Adapter] doc get (${fullSegments.join("/")}) failed:`, docErr?.message || docErr);
            }
            return { id, exists: false, data: () => undefined };
          }
        },
        set: async (data: any, options?: { merge?: boolean }) => {
          const idToken = requestAuthStorage.getStore()?.idToken;
          if (idToken) {
            return await retryFirestoreOp(() =>
              firestoreRestSetDoc({
                projectId: PROJECT_ID,
                databaseId: DATABASE_ID,
                pathSegments: fullSegments,
                data,
                merge: Boolean(options?.merge),
                idToken
              })
            );
          }
          const clean = replaceMarkersForClientSdk(data);
          return options
            ? await retryFirestoreOp(() => setClientDoc(docRef, clean, options))
            : await retryFirestoreOp(() => setClientDoc(docRef, clean));
        },
        update: async (data: any) => {
          const idToken = requestAuthStorage.getStore()?.idToken;
          if (idToken) {
            return await retryFirestoreOp(() =>
              firestoreRestSetDoc({
                projectId: PROJECT_ID,
                databaseId: DATABASE_ID,
                pathSegments: fullSegments,
                data,
                merge: true,
                idToken
              })
            );
          }
          const clean = replaceMarkersForClientSdk(data);
          return await retryFirestoreOp(() => setClientDoc(docRef, clean, { merge: true }));
        },
        delete: async () => {
          const idToken = requestAuthStorage.getStore()?.idToken;
          if (idToken) {
            return await retryFirestoreOp(() =>
              firestoreRestDeleteDoc({
                projectId: PROJECT_ID,
                databaseId: DATABASE_ID,
                pathSegments: fullSegments,
                idToken
              })
            );
          }
          return await retryFirestoreOp(() => deleteClientDoc(docRef));
        }
      };
    };

    const createCollectionAdapter = (colPathSegments: string[]): any => {
      const colRef = clientCollection(clientDb, colPathSegments[0], ...colPathSegments.slice(1));
      return {
        doc: (docId?: string) => createDocAdapter(colPathSegments, docId),
        get: () => executeQuery(colPathSegments, [], colRef),
        where: (field: string, op: any, value: any) =>
          createQueryAdapter(
            colPathSegments,
            [{ type: "where", field, op, value }],
            clientQuery(colRef, clientWhere(field, op, value))
          ),
        limit: (n: number) =>
          createQueryAdapter(colPathSegments, [{ type: "limit", limitCount: n }], clientQuery(colRef, clientLimit(n))),
        orderBy: (field: string, direction?: "asc" | "desc") =>
          createQueryAdapter(
            colPathSegments,
            [{ type: "orderBy", field, direction }],
            clientQuery(colRef, clientOrderBy(field, direction))
          ),
        add: async (data: any) => {
          const docAdapter = createDocAdapter(colPathSegments);
          await docAdapter.set(data);
          return { id: docAdapter.id };
        }
      };
    };

    dbInstance = {
      collection: (collectionName: string) => createCollectionAdapter([collectionName]),
      runTransaction: async <T>(updateFn: (tx: any) => Promise<T>): Promise<T> => {
        const writes: Array<() => Promise<any>> = [];
        const tx = {
          get: async (docRef: any) => docRef.get(),
          update: (docRef: any, data: any) => {
            writes.push(async () => {
              if (docRef && typeof docRef.update === "function") return docRef.update(data);
            });
          },
          set: (docRef: any, data: any, options?: any) => {
            writes.push(async () => {
              if (docRef && typeof docRef.set === "function") return docRef.set(data, options);
            });
          },
          delete: (docRef: any) => {
            writes.push(async () => {
              if (docRef && typeof docRef.delete === "function") return docRef.delete();
            });
          }
        };
        const result = await updateFn(tx);
        for (const writeOp of writes) {
          await writeOp();
        }
        return result;
      },
      batch: () => {
        const ops: Array<() => Promise<any>> = [];
        return {
          set: (docRef: any, data: any, options?: any) => {
            ops.push(async () => {
              if (docRef && typeof docRef.set === "function") return docRef.set(data, options);
            });
          },
          update: (docRef: any, data: any) => {
            ops.push(async () => {
              if (docRef && typeof docRef.update === "function") return docRef.update(data);
            });
          },
          delete: (docRef: any) => {
            ops.push(async () => {
              if (docRef && typeof docRef.delete === "function") return docRef.delete();
            });
          },
          commit: async () => {
            for (const op of ops) {
              try {
                await op();
              } catch (e) {
                console.warn("[Firestore Batch Adapter] Op failed:", e);
              }
            }
          }
        };
      }
    };
    fieldValueInstance = { serverTimestamp: () => SERVER_TIMESTAMP_MARKER };
    isUsingAdminSdk = false;
  } catch (err: any) {
    console.error("[Firebase] Client-side SDK initialization failed:", err?.message || err);
  }

  return { db: dbInstance, FieldValue: fieldValueInstance, usingAdminSdk: isUsingAdminSdk };
}

export const getDb = () => dbInstance;
export const getFieldValue = () => fieldValueInstance;
export const isUsingAdminSdkBackend = () => isUsingAdminSdk;

export const getTokenVerifierAuth = () => {
  const verifierAppName = "crave-token-verifier";
  const existing = admin.apps.find((a) => a && a.name === verifierAppName);
  if (existing) return admin.auth(existing);
  if (admin.apps.length > 0 && admin.apps[0]) return admin.auth(admin.apps[0]);
  const initialized = admin.initializeApp({ projectId: PROJECT_ID }, verifierAppName);
  return admin.auth(initialized);
};

export const verifyFirebaseToken = async (
  idToken: string
): Promise<{ uid: string; email?: string; email_verified?: boolean; [key: string]: any }> => {
  const decoded = await getTokenVerifierAuth().verifyIdToken(idToken);
  const uid = String((decoded as any)?.uid || (decoded as any)?.user_id || (decoded as any)?.sub || "").trim();
  if (!uid) {
    throw new Error("Token missing subject UID");
  }
  return { ...decoded, uid };
};

export interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: string;
  restaurantId: string;
  driverHqId: string;
  contractorId: string;
  isInHouseDriver: boolean;
  idToken: string;
}

export const verifySignedInCaller = async (
  req: express.Request,
  allowQueryToken = false
): Promise<VerifiedCaller | null> => {
  const idToken = extractFirebaseIdToken(req, allowQueryToken);
  if (!idToken) return null;

  let decoded: any;
  try {
    decoded = await verifyFirebaseToken(idToken);
  } catch {
    return null;
  }

  const uid = String(decoded.uid || "").trim();
  const email = String(decoded.email || "").trim().toLowerCase();
  const emailVerified = Boolean(decoded.email_verified);
  if (!uid) return null;

  const isOwnerEmail = emailVerified && (email === "236lack@gmail.com" || email.includes("thewu"));
  let role = isOwnerEmail ? "owner" : "customer";
  let restaurantId = "";
  let driverHqId = "";
  let contractorId = "";
  let isInHouseDriver = false;

  if (dbInstance) {
    await requestAuthStorage.run({ idToken }, async () => {
      try {
        const userSnap = await dbInstance.collection("users").doc(uid).get();
        if (userSnap && userSnap.exists) {
          const uData = userSnap.data() || {};
          if (!isOwnerEmail && uData.role) {
            role = String(uData.role).toLowerCase();
          }
          restaurantId = String(uData.restaurantId || "");
          driverHqId = String(uData.driverHqId || "");
          contractorId = String(uData.contractorId || "");
          isInHouseDriver = Boolean(uData.isInHouseDriver);
        }
        if (!isOwnerEmail && role === "customer" && email) {
          let authData: Record<string, any> | null = null;
          const authSnap = await dbInstance.collection("authorized_users").doc(email).get();
          if (authSnap && authSnap.exists) {
            authData = authSnap.data() || {};
          } else {
            const qAuth = await dbInstance.collection("authorized_users").where("email", "==", email).limit(1).get();
            if (qAuth && !qAuth.empty) {
              authData = qAuth.docs[0].data() || {};
            }
          }
          if (authData) {
            if (authData.role) role = String(authData.role).toLowerCase();
            if (!restaurantId && authData.restaurantId) restaurantId = String(authData.restaurantId);
            if (!driverHqId && authData.driverHqId) driverHqId = String(authData.driverHqId);
            if (!contractorId && authData.contractorId) contractorId = String(authData.contractorId);
          }
        }
      } catch (err) {
        console.warn("[Auth] Profile/role lookup note:", err);
      }
    });
  }

  return {
    uid,
    email,
    emailVerified,
    role,
    restaurantId,
    driverHqId,
    contractorId,
    isInHouseDriver,
    idToken
  };
};

export const verifyAdminCaller = async (
  req: express.Request,
  allowQueryToken = false
): Promise<{ uid: string; email: string } | null> => {
  const caller = await verifySignedInCaller(req, allowQueryToken);
  if (!caller) return null;
  if (["owner", "admin", "admin_senior", "admin_junior"].includes(caller.role)) {
    return { uid: caller.uid, email: caller.email };
  }
  return null;
};

export const verifyAdminOrAccountantCaller = async (
  req: express.Request,
  allowQueryToken = false
): Promise<VerifiedCaller | null> => {
  const caller = await verifySignedInCaller(req, allowQueryToken);
  if (!caller) return null;
  if (["owner", "admin", "admin_senior", "admin_junior", "accountant"].includes(caller.role)) {
    return caller;
  }
  return null;
};

export const resolvePaystackSecretKey = async (preferTestMode: boolean): Promise<string> => {
  const rawEnvSecret = process.env.PAYSTACK_SECRET_KEY?.trim() || "";
  let secretKey = preferTestMode
    ? process.env.PAYSTACK_TEST_SECRET_KEY?.trim() || (rawEnvSecret.startsWith("sk_test_") ? rawEnvSecret : "")
    : process.env.PAYSTACK_LIVE_SECRET_KEY?.trim() || (rawEnvSecret.startsWith("sk_live_") ? rawEnvSecret : "");

  if (!secretKey && dbInstance) {
    try {
      const secretsSnap = await dbInstance.collection("settings").doc("payment_secrets").get();
      if (secretsSnap && secretsSnap.exists) {
        const sData = secretsSnap.data() || {};
        secretKey = preferTestMode
          ? String(sData.paystackTestSecretKey || "").trim()
          : String(sData.paystackLiveSecretKey || "").trim();
      }
    } catch {}
  }

  if (!secretKey && dbInstance) {
    try {
      const settingsSnap = await dbInstance.collection("settings").doc("business").get();
      if (settingsSnap && settingsSnap.exists) {
        const bData = settingsSnap.data() || {};
        const bank = bData.bankDetails || {};
        const bSecret = String(bData.paystackSecretKey || bank.paystackSecretKey || "").trim();
        secretKey = preferTestMode
          ? String(bData.paystackTestSecretKey || bank.paystackTestSecretKey || "").trim() ||
            (bSecret.startsWith("sk_test_") ? bSecret : "")
          : String(bData.paystackLiveSecretKey || bank.paystackLiveSecretKey || "").trim() ||
            (bSecret.startsWith("sk_live_") ? bSecret : "");
      }
    } catch (err) {
      console.warn("Could not read business settings for Paystack secret key:", err);
    }
  }
  return secretKey;
};
