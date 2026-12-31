# Firestore Security Specification (The Crave)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path under `/databases/{database}/documents` is denied for both read and write.
2. **PII Isolation**: User profiles (`/users/{userId}`) and team access records (`/authorized_users/{authId}`) are never world-readable; reads are restricted to the record owner, verified owner/admins/accountants, or scoped HQ/restaurant managers where strictly required.
3. **Anti-Privilege Escalation**: Users cannot create or update their own `/users/{userId}` document with an elevated role (`owner`, `admin`, `admin_senior`, `admin_junior`, `accountant`, `restaurant`, `franchise`, `driver`, `rental_contractor`) unless they are a verified system owner (`request.auth.token.email_verified == true`) or hold a matching invitation in `/authorized_users`.
4. **Secret Isolation**: Payment gateway secret keys (`/settings/payment_secrets`) and ERP API secrets (`/settings/erp_bridge`) are stored outside public `/settings/business` and restricted to verified owner/admins.
5. **Relational Subcollection Integrity**: Order chat messages (`/orders/{orderId}/messages/{messageId}`) validate against the parent `/orders/{orderId}` (`customerId`, `restaurantId`), and team chat messages (`/team_chats/{chatId}/messages/{messageId}`) require membership on `/team_chats/{chatId}`.
6. **Terminal & Ledger Integrity**: Accounting, ERP, reconciliation, SARS, and Paystack fulfillment collections are restricted to verified admins/accountants (`request.auth != null`).
7. **Path & Field Bounds**: Every document ID path variable enforces `isValidId(id)` (`<= 128` chars, safe characters), every string validates `.size()` upper bounds, and updates validate both schema shape and `affectedKeys().hasOnly(...)`.
8. **Non-PII Push Routing Separation**: Device token records containing email metadata (`/push_tokens/{tokenId}`) stay scoped to the token owner, admins, owners, and accountants, while cross-user and background webhook/timer push delivery resolves tokens through single-document gets on `/push_routes/{routeId}` (containing only opaque Expo push tokens and deterministic UID/hashed-email/restaurant/role/live-driver keys with zero PII, with `allow list` still restricted to admins/accountants) and `/driver_locations/{driverId}.activePushToken`.

## 2. Adversarial "Dirty Dozen" Test Payloads (Expected: `PERMISSION_DENIED`)
1. **Unauthenticated read of `/users/victim_uid`**: Fails because `users` requires owner, admin, or scoped manager auth.
2. **Self-promotion on `/users/attacker_uid` create (`{ uid: 'attacker_uid', role: 'owner', ... }`)**: Fails because `role` elevation without verified system owner or matching `authorized_users` doc is blocked.
3. **Shadow field injection (`isAdmin: true`) on `/users/attacker_uid` update**: Fails via `affectedKeys().hasOnly(...)` and strict schema checks.
4. **Unverified email spoofing admin email (`email: '236lack@gmail.com', email_verified: false`)**: Fails because `isSystemOwner()` enforces `request.auth.token.email_verified == true`.
5. **Customer reading another customer's `/orders/other_order_id`**: Fails because customer reads require `resource.data.customerId == request.auth.uid`.
6. **Customer altering order `status: 'delivered'` or `totalAmount: 0.01`**: Fails because customer updates only permit note/rating/cancel/message metadata keys.
7. **Customer deleting an `/orders/{orderId}` document**: Fails because order deletion is restricted to verified admins.
8. **Restaurant A modifying Product owned by Restaurant B**: Fails because product writes require `restaurantId` match against the authenticated restaurant profile or admin.
9. **Restaurant self-approving ad banner (`status: 'approved'`) in `/ad_images`**: Fails because restaurants can only create `status: 'pending'` ads; approval requires admin.
10. **Guest reading `/settings/payment_secrets` or `/settings/erp_bridge`**: Fails because secret configs allow `isAdmin()` only.
11. **Non-participant reading `/orders/{orderId}/messages/{messageId}`**: Fails Master Gate `get()` against parent `/orders/{orderId}`.
12. **Unauthenticated write or read on `/accounting_expenses/exp_1`**: Fails because accounting ledgers are restricted to `isAdminOrAccountant()`.
