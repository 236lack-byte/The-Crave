/**
 * Firestore Security Rules Specification & Verification Cases (Dirty Dozen)
 * References security_spec.md invariants for local emulator or CI rule verification.
 */
export interface RuleAuditCase {
  id: string;
  description: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  actor: 'unauthenticated' | 'customer' | 'unverified_owner_spoof' | 'restaurant_b' | 'driver';
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_RULE_CASES: RuleAuditCase[] = [
  {
    id: 'DD-01',
    description: 'Unauthenticated read of victim user profile',
    collection: '/users/victim_uid',
    operation: 'get',
    actor: 'unauthenticated',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    description: 'Customer self-assigning owner role on user document create',
    collection: '/users/attacker_uid',
    operation: 'create',
    actor: 'customer',
    payload: { uid: 'attacker_uid', email: 'attacker@example.com', role: 'owner' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    description: 'Shadow field update injecting role or admin privilege',
    collection: '/users/attacker_uid',
    operation: 'update',
    actor: 'customer',
    payload: { role: 'admin', accessCodeVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    description: 'Unverified email spoofing owner email address',
    collection: '/settings/payment_secrets',
    operation: 'get',
    actor: 'unverified_owner_spoof',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    description: 'Customer reading another customer order document',
    collection: '/orders/other_order_123',
    operation: 'get',
    actor: 'customer',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    description: 'Customer tampering with order totalAmount or payoutStatus',
    collection: '/orders/own_order_123',
    operation: 'update',
    actor: 'customer',
    payload: { totalAmount: 0.01, payoutStatus: 'paid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    description: 'Customer attempting to delete order record',
    collection: '/orders/own_order_123',
    operation: 'delete',
    actor: 'customer',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    description: 'Restaurant B modifying Restaurant A product price',
    collection: '/products/rest_a_prod_1',
    operation: 'update',
    actor: 'restaurant_b',
    payload: { price: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    description: 'Restaurant self-approving an ad banner directly',
    collection: '/ad_images/ad_1',
    operation: 'create',
    actor: 'restaurant_b',
    payload: { restaurantId: 'rest_b', status: 'approved', imageUrl: 'https://example.com/ad.jpg' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    description: 'Unauthenticated read of payment secret keys or ERP bridge config',
    collection: '/settings/payment_secrets',
    operation: 'get',
    actor: 'unauthenticated',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    description: 'Uninvolved user reading private order chat message',
    collection: '/orders/other_order_123/messages/msg_1',
    operation: 'get',
    actor: 'customer',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    description: 'Unauthenticated read/write on accounting expenses ledger',
    collection: '/accounting_expenses/exp_1',
    operation: 'create',
    actor: 'unauthenticated',
    payload: { amount: 99999, vendor: 'Spoof' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-13',
    description: 'Customer reading another user email-bearing push_tokens document',
    collection: '/push_tokens/ExponentPushToken%5Bvictim%5D',
    operation: 'get',
    actor: 'customer',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-14',
    description: 'Customer injecting unauthorized token or PII field into a restaurant push_routes bucket',
    collection: '/push_routes/rest_the_crave',
    operation: 'update',
    actor: 'customer',
    payload: { routeType: 'restaurant', restaurantId: 'the_crave', userEmail: 'leak@example.com', updatedAt: '2026-12-31T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-15',
    description: 'Customer hijacking another driver active GPS push route bucket',
    collection: '/push_routes/drv_victim_driver_uid',
    operation: 'update',
    actor: 'customer',
    payload: { routeType: 'driver_live', driverId: 'victim_driver_uid', ownerUid: 'victim_driver_uid', updatedAt: '2026-12-31T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-16',
    description: 'Attacker attempting to overwrite another active user email_hash push route bucket',
    collection: '/push_routes/em_victim_email_hash_sha256',
    operation: 'update',
    actor: 'customer',
    payload: { routeType: 'email_hash', emailHash: 'victim_email_hash_sha256', ownerUid: 'attacker_uid', updatedAt: '2026-12-31T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
];
