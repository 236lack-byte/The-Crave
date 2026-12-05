# HQ Driver Portal — pilot implementation notes

This feature is being developed on `feature/hq-driver-portal` and is intentionally not merged into `main`.

## Data model foundation
- `authorized_users/{hq-email}`: `hqDriverPortalEnabled`, `hqCompanyName`, and optional `hqBankDetails` identify the single driver-role account acting as a fleet HQ.
- `authorized_users/{driver-email}` and the matching `users/{uid}` profile: `hqCompanyId` links an ordinary driver to the HQ account email.
- `orders`: optional `hqCompanyId` and `hqCompanyName` fields provide auditable company attribution. These fields must never be used to exclude a driver from the shared dispatch pool.
- `calculateHQCompanyDue` in `src/lib/payouts.ts` aggregates the existing individual Thursday-ERP driver calculations for profiles linked to one HQ. The individual calculations remain the source of truth and are not duplicated.

## Dispatch rules to preserve when wiring the UI
- HQ and independent drivers remain in the same eligibility pool.
- Never use HQ membership as a dispatch preference.
- Prefer a free driver whose estimated pickup arrival is within 10 minutes over a closer driver who is already completing a delivery; otherwise retain the existing distance and vehicle/in-house eligibility rules.
- Keep the existing in-house delivery and 3 km restrictions unchanged.
- The current browser-side queue is not sufficient for the requested durable 60/120-second escalation or race-safe acceptance. Those state transitions need authenticated server-side handling and Firestore transactions before this feature is enabled for live orders.
- The 60-second escalation notification to a stationary peer must be sent by the server, not a phone timer.

## Payout and ERP safety
- HQ company bank details are intended for the consolidated company payout destination.
- The owner-facing amount must be calculated from the same unpaid Thursday-ERP driver runs and must not be added on top of the underlying driver balances.
- A Thursday ERP export change must be coordinated with the existing `ERPBridgePanel` format and tested against a real export before production use.

## Pilot status
The type and payout aggregation foundation is present. The HQ registration UI, Team Management activation toggle, live fleet map, server-side dispatch state machine, Expo escalation notification, Owner Portal company grouping, and ERP export mapping are not yet wired. Do not enable this feature on production orders until those pieces and Firestore security rules are completed and tested.


## Current branch implementation status (2026-12-05)

The pilot branch now also contains:
- Team Management activation for a driver-role HQ account, with a company name and an email-derived company ID.
- AuthProvider synchronisation of the HQ flag/company membership for both existing and newly created driver profiles.
- A protected `/driver/hq` route and a shortcut from the normal Driver Portal for enabled HQ accounts.
- An HQ dashboard with a live Firestore driver-location map, driver registration through `authorized_users`, date-filtered completed-delivery reporting, and an aggregate unpaid balance using the existing per-driver payout calculator.

## Explicitly not complete / do not use for live payouts yet

The following are still not implemented on this branch:
- A server-authoritative dispatch state machine, durable 60/120-second offer timers, atomic accept/reject transactions, HQ + driver push fan-out, and the stationary-driver escalation.
- The shared dispatch ranking change (10-minute available-driver preference) and regression tests proving restaurant in-house / 3 km restrictions remain intact.
- HQ company bank-detail capture and validation.
- Owner Portal > Drivers consolidated HQ rows and the corresponding Thursday ERP company-level invoice/bank transfer integration.
- Automated end-to-end tests, a local TypeScript/build run, and a deployment verification.

The existing dispatch flow has deliberately not been changed in this pilot. The HQ dashboard is suitable for an initial UI/data smoke test only; it is not a complete end-to-end fleet payout or dispatch release. Do not deploy or use it to execute payments until the outstanding items above are completed and tested.

## Initial smoke test

1. In Admin > Team Management, edit the intended driver-role HQ account, enable **HQ Fleet Portal**, enter the fleet name, and save.
2. Sign in with that account and open Driver Portal > **Open Fleet HQ** (or visit `/driver/hq`).
3. Register a test driver using an email and access code. Have that account sign in; it should be linked to the HQ company after authentication.
4. Toggle the test driver online and enable location tracking in the normal Driver Portal. Confirm the driver appears on the HQ map.
5. Create/complete test deliveries assigned to that driver and confirm the HQ dashboard reports them and shows the aggregate due amount.
6. Check that independent drivers still use the existing Driver Portal and are not linked to the HQ company.
