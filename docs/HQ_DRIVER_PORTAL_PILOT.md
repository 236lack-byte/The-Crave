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
