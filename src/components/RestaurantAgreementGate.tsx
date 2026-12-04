import React, { useState, useEffect } from 'react';
import {
  doc,
  updateDoc,
  getDoc
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { Restaurant } from '../types';
import { DEFAULT_ADMIN_DRIVE_FOLDER_ID } from '../constants';
import {
  OWNER_ARCHIVE_EMAIL,
  isOwnerArchiveAccount,
  getInMemoryOwnerDriveToken,
  archiveRestaurantContractToOwnerDrive
} from '../utils/ownerContractDriveArchive';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  ShieldCheck,
  Loader2,
  AlertTriangle,
  LogOut,
  Check,
  ArrowLeft
} from 'lucide-react';

interface RestaurantAgreementGateProps {
  restaurant: Restaurant;
  user: any;
  onSigned: (updatedRestaurant: Restaurant) => void;
  onLogout: () => void;
}

export default function RestaurantAgreementGate({ 
  restaurant, 
  user, 
  onSigned, 
  onLogout 
}: RestaurantAgreementGateProps) {
  const navigate = useNavigate();
  const isInformalSpot = Boolean(restaurant.isInformalSpot || restaurant.spotType === 'kota_spot');

  // Representative states
  const [businessName, setBusinessName] = useState(restaurant.name || '');
  const [repName, setRepName] = useState('');
  const [repTitle, setRepTitle] = useState('');
  const [termsChecked, setTermsChecked] = useState(false);

  // Submission states
  const [isSigning, setIsSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const [ipAddress, setIpAddress] = useState('127.0.0.1');
  const [contractFontSize, setContractFontSize] = useState<'normal' | 'large' | 'xlarge'>('normal');

  // Fetch client IP on load for audit trail compliance
  useEffect(() => {
    fetch('https://api.ipify.org?format=json')
      .then(res => res.json())
      .then(data => setIpAddress(data.ip))
      .catch((err) => {
        console.warn('Failed to fetch client IP, using fallback:', err);
        setIpAddress('127.0.0.1');
      });
  }, []);

  // Submit and Sign Contract
  const handleAcceptAndSign = async () => {
    if (!repName.trim() || !repTitle.trim() || !businessName.trim()) {
      setSignError('Please complete all representative and business fields before signing.');
      return;
    }
    if (!termsChecked) {
      setSignError('You must check the agreement box indicating your acceptance of the terms.');
      return;
    }

    setIsSigning(true);
    setSignError(null);

    const isInformalSpot = Boolean(restaurant.isInformalSpot || restaurant.spotType === 'kota_spot');
    const timestampStr = new Date().toUTCString();
    const uniqueHash = 'HASH_' + Math.random().toString(36).substring(2, 10).toUpperCase() + '_' + Date.now();

    const standardContractText = `========================================================================
MASTER MERCHANT MARKETPLACE ENROLMENT AGREEMENT
(FOOD DELIVERY SERVICES)
========================================================================

This Master Merchant Marketplace Enrolment Agreement (the "Agreement") is entered into by and between:

1. THE PLATFORM OPERATOR: Crave (operating via https://thecrave.co.za) (hereinafter referred to as the "Platform").
2. THE MERCHANT: ${businessName}, executing this digital agreement via the onboarding interface (hereinafter referred to as the "Merchant").

The Platform and the Merchant may collectively be referred to as the "Parties" and individually as a "Party."

------------------------------------------------------------------------
1. NATURE OF THE SERVICES
------------------------------------------------------------------------
1.1 The Platform operates a digital food marketplace website and mobile application infrastructure that acts strictly as a marketplace facilitator. 
1.2 The Platform connects Franchises and independent restaurants with end-user consumers ("Customers") and independent delivery providers ("Couriers").
1.3 The Merchant acknowledges and agrees that the Platform does not prepare food or act as an agent for the Merchant. The Merchant is an independent vendor utilizing the Platform's software to market its cooked meals.

------------------------------------------------------------------------
2. MERCHANT ELIGIBILITY & FOOD SAFETY COMPLIANCE
------------------------------------------------------------------------
2.1 The Merchant warrants that it is a legally registered business entity in good standing with local corporate registries.
2.2 The Merchant must provide a valid Certificate of Acceptability (CoA) or local municipal health permit verifying that its kitchen premises meet national food hygiene standards.
2.3 The Merchant is solely responsible for maintaining the accuracy of its menu, pricing, operational hours, ingredient transparency, and allergen disclosures on the Platform dashboard.
2.4 The Merchant must maintain its own commercial liability insurance covering product liability, foodborne illness, and food contamination.

------------------------------------------------------------------------
3. LOW-MARGIN FINANCIAL TERMS AND PLATFORM COMMISSIONS
------------------------------------------------------------------------
3.1 Tiered Commission Structure & Operational Models: To support restaurant, franchise, and informal food artisan profitability, the Platform operates on a transparent tiered model:
    a) Franchise Outlets: 10% - 16% corporate commission with customer delivery discounts (R15 off R280+ or R5 off R120+). Platform customer service fee: R10.00.
    b) Standard Independent Outlets (Platform Couriers): Basic Tier at 13% commission (2 free ad banners/mo, R15 off R220+ or R5 off R100+ delivery discounts); Silver Tier at 16% commission (4 free ad banners/mo); Gold Tier at 18% commission (10 free ad banners/mo). Platform customer service fee: R10.00.
    c) Independent Outlets with In-House Drivers: Qualified independent merchants operating their own delivery personnel set custom delivery charges and operate at low-margin commissions: 5% (equivalent to 13% Basic Tier visibility & 2 banners), 7% (equivalent to 16% Silver Tier visibility & 4 banners), and 9% (equivalent to 18% Gold Tier visibility & 10 banners). Platform customer service fee: R5.00.
    d) Informal Kota Spots: 8% - 12% commission tier, operating with dedicated in-house township couriers and a reduced R2.00 customer service fee.
    e) 5-Minute Batching Discounts: Additional customer orders batched within our 5-minute checkout window receive subtotal-tiered commission discounts (Gold: 5% off under R250 / 9% off R250+; Silver: 3% off under R250 / 6% off R250+; Basic & Franchise: 2% off under R250 / 3% off R250+, down to a 10% minimum floor). Qualifying batched customers receive a R5.00 delivery fee discount.
3.2 Payment Processing: Transactions are collected by the Platform’s integrated secure payment gateway. The Platform will deduct its low-margin commission fee, payment gateway card processing fees shared 50/50 between the Merchant and the Platform (~0.7% + R0.50 merchant share), and any applicable statutory taxes before remitting the remaining balance to the Merchant.
3.3 Payout Cycles: The Platform will credit the Merchant’s verified business bank account on a Weekly on Fridays frequency. The Platform will explicitly reject any payouts requested to personal, non-business bank accounts.

------------------------------------------------------------------------
4. TRANSPARENT DRIVER LOGISTICS AND COMPENSATION
------------------------------------------------------------------------
4.1 Zero Driver Delivery Commissions: The Platform operates a pro-driver logistics network. The Platform does not charge a commission on Couriers' delivery fees. Couriers keep 100% of their delivery fees and 85% of customer tips (subject to a 15% platform tip fee).
4.2 Base Delivery Fee: To sustainably fund this high-incentive driver ecosystem, the Platform charges customers a higher, transparent "Base Delivery Fee" per order. 
4.3 Delivery Fulfillment Models:
    a) Platform Couriers: The Merchant is entirely exempt from paying courier logistics fees, courier commissions, or delivery subsidies for orders fulfilled by platform drivers.
    b) In-House Delivery Operations: Merchants operating under the In-House Driver Model (including qualified Independent Outlets and Informal Kota Spots) retain 100% of custom delivery fees charged to customers, deploy their own courier staff, and assume full operational and statutory responsibility (including COIDA and RAF indemnification) for their in-house drivers.

------------------------------------------------------------------------
5. FOOD DISPUTE TIMELINES AND PERFORMANCE PENALTIES
------------------------------------------------------------------------
5.1 Strict 48-Hour Food Dispute Window: Because the Merchant is selling freshly cooked food items that degrade rapidly, any disputes regarding customer refunds, missing items, delivery slip-ups, or weekly payout calculations must be lodged in writing with the Platform within forty-eight (48) hours of the order time. Failure to lodge a dispute within 48 hours constitutes an absolute waiver of the Merchant's right to challenge the transaction.
5.2 Order Rejections and Cancellations: Once a food order is transmitted to the kitchen, the Merchant must accept or reject it immediately. If the Merchant accepts an order and subsequently cancels it (due to running out of ingredients, closing early, etc.), the Merchant shall be assessed a penalty fee of R50 to offset customer recovery vouchers.
5.3 Order Inaccuracy & Missing Items: If a Customer submits a valid claim for a missing meal component, wrong item, or incorrect order fulfillment, and the Platform issues a refund to the Customer, the Platform will back-charge the Merchant 100% of the value of the missing food item plus an administrative penalty fee of R20.

------------------------------------------------------------------------
6. OPERATIONAL RESPONSIBILITIES & TAMPER-EVIDENT FOOD PACKAGING
------------------------------------------------------------------------
6.1 The Merchant retains sole legal liability for food safety, thermal temperature management, freshness, hygiene, and strict compliance with local consumer protection and food safety laws.
6.2 The Merchant must pack all cooked meals using secure, tamper-evident packaging (such as branded security stickers, heat seals, or heavy-duty staples) to safeguard the meal during transport.
6.3 If a meal arrives at a customer with an intact seal, any food safety, contamination, or incorrect item complaints are the exclusive liability of the Merchant. If the seal is explicitly broken during transit, the Platform's logistics dispute process will apply.

------------------------------------------------------------------------
7. INDEMNIFICATION AND LIMITATION OF LIABILITY
------------------------------------------------------------------------
7.1 Indemnification: The Merchant agrees to indemnify, defend, and hold harmless the Platform, its website affiliates, parent entities, directors, and employees from any claims, losses, civil lawsuits, health department fines, or damages (including legal fees) arising from food poisoning, allergic reactions, unhygienic conditions, trademark infringements on uploaded menu assets, or any breach of local regulatory laws by the Merchant.
7.2 Limitation of Liability: To the maximum extent permitted by applicable law, the Platform’s maximum aggregate liability to the Merchant for any claims arising out of this Agreement, whether in contract or tort, shall not exceed the total commission fees actually paid by the Merchant to the Platform during the three (3) month period immediately preceding the event giving rise to liability.
7.3 Website/App Uptime: The Platform provides its website and merchant interface on an "as-is" and "as-available" basis. The Platform is not liable for revenue lost due to unexpected technical downtime, server maintenance, or internet service provider failures.

------------------------------------------------------------------------
8. DATA PRIVACY (PoPIA / GDPR COMPLIANCE)
------------------------------------------------------------------------
8.1 The Merchant will receive limited Customer Personal Information (including names, telephone numbers, and delivery addresses) solely to facilitate order preparation or hand-off.
8.2 The Merchant is strictly prohibited from harvesting, downloading, storing, or utilizing this Customer data for independent marketing purposes, nor may they contact the Customer outside the strict scope of fulfilling the specific order. Any violation will result in immediate termination of access to the Platform.

------------------------------------------------------------------------
9. TERMINATION
------------------------------------------------------------------------
9.1 Either Party may terminate this Agreement for convenience at any time by giving 30 Days written notice.
9.2 The Platform reserves the right to suspend or terminate the Merchant's digital store visibility immediately and without notice if the Merchant breaches food safety standards, accumulates excessive customer complaints, or fails to pay outstanding penalty balances.

------------------------------------------------------------------------
10. GOVERNING LAW AND DISPUTE RESOLUTION
------------------------------------------------------------------------
10.1 This Agreement shall be governed by and construed in accordance with the laws of South Africa. 
10.2 Any disputes arising from this agreement shall first be attempted to be resolved via amicable mediation before escalating to formal arbitration.

------------------------------------------------------------------------
11. ELECTRONIC SIGNATURES AND CLICK-WRAP ACCEPTANCE
------------------------------------------------------------------------
11.1 The Parties acknowledge and agree that this Agreement is entered into electronically.
11.2 By checking the box labeled "I agree to the Master Merchant Marketplace Enrolment Agreement" (or similar wording) and clicking the "Submit", "Accept", or "Register" button via the Platform’s digital merchant onboarding dashboard, the Merchant:
    a) Explicitly consents to conduct business electronically with the Platform.
    b) Affirms that the individual clicking the box is an authorized representative of the Merchant business with the lawful power to bind the business to legal contracts.
    c) Acknowledges that checking the box constitutes a valid, enforceable legal signature equivalent to a handwritten physical signature under local electronic communication and transaction legislation.
11.3 The Platform's systems will automatically log and archive the digital signature metadata. This digital metadata log serves as conclusive evidence of the execution of this Agreement.

========================================================================
DIGITAL LOGGING AND AUDIT TRAIL DATA
========================================================================
[X] I hereby accept and agree to all terms and conditions outlined in this Master Merchant Marketplace Enrolment Agreement.

* Merchant Business Name: ${businessName}
* Authorized Representative Full Name: ${repName}
* Authorized Representative Title: ${repTitle}
* IP Address of Signee: ${ipAddress}
* Timestamp of Acceptance: ${timestampStr} (UTC)
* Logged-in User Account ID: ${user.uid}
* Logged-in User Email: ${user.email}
* Document Authentication Hash: ${uniqueHash}
========================================================================
`;

    const informalContractText = `========================================================================
INFORMAL MERCHANT & IN-HOUSE LOGISTICS MARKETPLACE AGREEMENT
(FOOD PREPARATION, UNREGISTERED OUTLET INDEMNITY, HEALTH DISCLAIMER, AND IN-HOUSE DRIVER LIABILITY ASSUMPTION)
========================================================================

This Informal Merchant & In-House Logistics Marketplace Agreement (the "Agreement") is entered into by and between:

1. THE PLATFORM OPERATOR: Crave (operating via https://thecrave.co.za) (hereinafter referred to as the "Platform").
2. THE INFORMAL MERCHANT / KOTA SPOT OPERATOR: ${businessName}, executing this digital agreement via the onboarding portal (hereinafter referred to as the "Merchant").

PREAMBLE & RECITALS:
WHEREAS the Merchant operates an informal, non-traditional, or township-based food preparation establishment (such as a Kota Spot, Spaza Fast Food, Street Food Kitchen, or Informal Eatery) ("Informal Outlet");
WHEREAS the Informal Outlet may operate as an unregistered sole proprietorship or informal partnership and may not currently possess formal CIPC company registration, SARS Tax Clearance certificates, or municipal health Certificates of Acceptability (R638 CoA);
WHEREAS the Informal Outlet utilizes an in-house delivery model employing or contracting its own drivers, runners, or couriers ("In-House Drivers") to deliver orders directly to customers;
WHEREAS the Platform provides marketplace facilitation software to enable customers to browse menus and place orders with the Informal Outlet;
NOW THEREFORE, the Parties agree as follows under South African law:

------------------------------------------------------------------------
1. NATURE OF MARKETPLACE FACILITATION SERVICES
------------------------------------------------------------------------
1.1 The Platform acts strictly as a digital marketplace software provider and technological intermediary.
1.2 The Platform connects end-user consumers ("Customers") with informal food vendors.
1.3 The Merchant acknowledges and agrees that the Platform does NOT prepare, cook, inspect, handle, or package food, nor does the Platform employ, supervise, or dispatch delivery drivers for the Merchant.

------------------------------------------------------------------------
2. INFORMAL STATUS & STATUTORY TAX / REGISTRATION INDEMNITY
------------------------------------------------------------------------
2.1 Independent Informal Vendor: The Merchant confirms it operates as an independent informal commercial operator.
2.2 Statutory Tax & Revenue Disclaimers: The Merchant assumes 100% sole legal responsibility for declaring all earnings to the South African Revenue Service (SARS) and complying with all relevant tax legislation under the Tax Administration Act 28 of 2011 and Income Tax Act 58 of 1962. The Platform assumes ZERO liability, statutory tax reporting obligations, or tax withholdings on behalf of the informal vendor.
2.3 Validity of Informal Contracting: The absence of formal CIPC registration or corporate documentation shall not invalidate or impair the legal enforceability of this Agreement under the Electronic Communications and Transactions Act 25 of 2002 (ECTA).

------------------------------------------------------------------------
3. UNREGISTERED PREMISES, FOOD HYGIENE & TOTAL HEALTH INDEMNITY
------------------------------------------------------------------------
3.1 Self-Warranted Food Hygiene: The Merchant warrants that all food prepared, assembled, or sold from its kitchen premises is prepared using fresh, unexpired, and wholesome ingredients under safe and hygienic conditions.
3.2 Waiver of Health Certificates (R638 CoA Exemption): The Merchant explicitly acknowledges that the Platform does NOT inspect, test, audit, or certify the Merchant's kitchen premises, preparation standards, or health compliance, nor does the Platform verify or require a municipal Certificate of Acceptability (CoA under R638 Health Regulations) as a precondition to marketplace access.
3.3 Absolute Food Liability Assumption (CPA Section 61): Under Section 61 of the Consumer Protection Act 68 of 2008 (CPA), the Merchant is the sole supplier and producer of food items. The Merchant assumes 100% full, exclusive, and unyielding liability for any foodborne illness, food poisoning, food contamination, allergic reactions, foreign objects, bodily injury, or death arising from food cooked or sold by the Merchant.
3.4 Hold Harmless & Legal Defense: The Merchant agrees to defend, indemnify, and hold completely harmless the Platform, its directors, software developers, employees, and parent entities from any civil suits, consumer claims, health inspector fines, or legal expenses resulting from food sold by the Merchant.

------------------------------------------------------------------------
4. IN-HOUSE DRIVER LOGISTICS & COMPLETE DRIVER LIABILITY ASSUMPTION
------------------------------------------------------------------------
4.1 Exclusive Merchant In-House Delivery Model: The Merchant explicitly acknowledges that it operates under an In-House Driver Model. All couriers, drivers, riders, or runners utilized to deliver orders are hired, employed, engaged, or dispatched EXCLUSIVELY by the Merchant.
4.2 Zero Platform Employment Relationship: The Platform is NOT the employer, joint employer, principal, contractor, or supervisor of any In-House Driver. No employment, labor, or agency relationship exists between the Platform and the Merchant’s drivers under the Basic Conditions of Employment Act 75 of 1997 or Labour Relations Act 66 of 1995.
4.3 Driver Licensing & Vehicle Roadworthiness: The Merchant accepts sole responsibility for verifying that all In-House Drivers possess valid South African driver's licenses, and that all vehicles, motorbikes, scooters, or bicycles used are fully roadworthy and lawfully operated under the National Road Traffic Act 93 of 1996.
4.4 Total Third-Party & Traffic Accident Indemnity: The Merchant accepts 100% sole civil, criminal, vicarious, and third-party liability for all actions, omissions, traffic violations, fines, motor vehicle accidents, pedestrian collisions, personal injuries, third-party property damage, loss, or theft caused by or involving its In-House Drivers.
4.5 COIDA & RAF Disclaimers: The Merchant indemnifies and holds harmless the Platform against any claims under the Compensation for Occupational Injuries and Diseases Act 130 of 1993 (COIDA), Road Accident Fund (RAF) disputes, or labor arbitrations involving In-House Drivers.

------------------------------------------------------------------------
5. LOW COMMISSION RATES AND FINANCIAL TERMS
------------------------------------------------------------------------
5.1 Informal Outlet Commission Tier: Informal Kota Spots operate on a discounted 8% - 12% commission tier with a reduced customer service fee of R2.00 (R5.00 for orders over 3km, compared to the standard R10.00 service fee).
5.2 Shared Gateway Fees: Paystack payment gateway card processing fees are split 65% Platform and 35% Merchant.
5.3 Weekly Payouts: Net payouts are remitted directly to the Merchant's nominated bank account on a Weekly on Fridays schedule.

------------------------------------------------------------------------
6. TAMPER-EVIDENT PACKAGING & 48-HOUR DISPUTE WINDOW
------------------------------------------------------------------------
6.1 Tamper Packaging: The Merchant must securely seal all cooked meals (e.g. using staples, security tape, or branded stickers) before handing meals to its In-House Drivers.
6.2 Strict 48-Hour Dispute Window: Any customer order refund claims, missing item reports, or payout calculation adjustments must be submitted in writing within 48 hours of order time.

------------------------------------------------------------------------
7. CONSUMER PROTECTION ACT (CPA) & ELECTRONIC SIGNATURE (ECTA)
------------------------------------------------------------------------
7.1 Plain Language Compliance (CPA Section 49): The Merchant confirms that it has read and understood all liability disclaimers, waivers, and indemnity obligations, which have been presented in clear, bold, plain language.
7.2 ECTA Click-Wrap Binding: Digital check-box acceptance and IP/timestamp metadata logging constitute a valid, legally enforceable signature under Section 13 of the Electronic Communications and Transactions Act 25 of 2002.

========================================================================
DIGITAL LOGGING AND AUDIT TRAIL DATA
========================================================================
[X] I hereby accept and agree to all terms and conditions outlined in this Informal Merchant & In-House Logistics Marketplace Agreement.

* Merchant Business Name: ${businessName}
* Authorized Representative Full Name: ${repName}
* Authorized Representative Title: ${repTitle}
* IP Address of Signee: ${ipAddress}
* Timestamp of Acceptance: ${timestampStr} (UTC)
* Logged-in User Account ID: ${user.uid}
* Logged-in User Email: ${user.email}
* Document Authentication Hash: ${uniqueHash}
========================================================================
`;

    const fullContractText = isInformalSpot ? informalContractText : standardContractText;

    try {
      const sanitizedName = businessName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
      const fileName = isInformalSpot
        ? `Informal_Merchant_Agreement_${sanitizedName}.txt`
        : `Master_Merchant_Agreement_${sanitizedName}.txt`;
      const acceptedAtIso = new Date().toISOString();

      // Update restaurant document in Firestore immediately; owner Drive archival happens later via 236lack@gmail.com
      const updateData = {
        name: businessName,
        contractAccepted: true,
        contractAcceptedAt: acceptedAtIso,
        contractRepresentativeName: repName,
        contractRepresentativeTitle: repTitle,
        contractIpAddress: ipAddress,
        contractText: fullContractText,
        contractFileName: fileName,
        contractArchiveStatus: 'pending_owner_drive_archive',
        contractOwnerArchiveTargetEmail: OWNER_ARCHIVE_EMAIL,
        // Default commission: Informal Spot (8%-12%, default 8%; owner can set 5%-12% with in-house drivers), Standard (13%)
        commissionPercentage: isInformalSpot
          ? (restaurant.commissionPercentage ?? 8)
          : (restaurant.commissionPercentage ?? 13)
      };

      await updateDoc(doc(db, 'restaurants', restaurant.id), updateData);

      // If the owner (236lack@gmail.com) happens to be signed in with an active in-memory Drive token, archive silently in background
      const ownerToken = isOwnerArchiveAccount(user?.email) ? getInMemoryOwnerDriveToken() : null;
      if (ownerToken) {
        (async () => {
          try {
            let masterFolderId = DEFAULT_ADMIN_DRIVE_FOLDER_ID;
            try {
              const settingsSnap = await getDoc(doc(db, 'settings', 'business'));
              if (settingsSnap.exists() && settingsSnap.data()?.adminDriveFolderId) {
                masterFolderId = settingsSnap.data().adminDriveFolderId;
              }
            } catch {
              // fallback to DEFAULT_ADMIN_DRIVE_FOLDER_ID
            }
            await archiveRestaurantContractToOwnerDrive(
              { ...restaurant, ...updateData },
              ownerToken,
              masterFolderId
            );
          } catch (bgErr) {
            console.warn('Background owner Drive archival note:', bgErr);
          }
        })();
      }

      // Trigger onSigned callback immediately without requiring Drive auth from the merchant
      onSigned({
        ...restaurant,
        ...updateData
      });

    } catch (err: any) {
      console.error('Agreement Signing Failure:', err);
      handleFirestoreError(err, OperationType.UPDATE, `restaurants/${restaurant.id}`);
      setSignError(err?.message || 'Failed to save your signed agreement. Please check your internet connection and try again.');
    } finally {
      setIsSigning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#080b11] text-stone-100 flex items-center justify-center p-4 md:p-6 select-text">
      {/* Dynamic Background */}
      <div className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-5 mix-blend-overlay pointer-events-none"
        style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
      />
      <div className="absolute inset-0 bg-gradient-to-tr from-teal-950/20 via-[#080b11] to-amber-950/10 pointer-events-none" />

      <div className="relative w-full max-w-7xl bg-[#111622] rounded-[2rem] border border-stone-800 shadow-2xl flex flex-col md:flex-row overflow-hidden z-10 max-h-[95vh] md:h-[88vh]">
        
        {/* Left Side: Summary & Instructions */}
        <div className="w-full md:w-[30%] p-6 md:p-8 border-b md:border-b-0 md:border-r border-stone-800 flex flex-col justify-between bg-[#141b2c] overflow-y-auto">
          <div>
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 bg-[#005f73]/20 border border-[#005f73]/40 rounded-xl flex items-center justify-center text-[#0a9396]">
                <ShieldCheck size={22} />
              </div>
              <div>
                <h1 className="text-xl font-black uppercase tracking-tight text-white italic">CRAVE</h1>
                <p className="text-[10px] uppercase tracking-widest font-bold text-teal-400">Merchant Portal Gate</p>
              </div>
            </div>

            <h2 className="text-2xl font-black text-white leading-tight mb-4">
              {isInformalSpot ? 'Informal Merchant Agreement' : 'Master Merchant Agreement'}
            </h2>
            
            <p className="text-stone-400 text-xs leading-relaxed mb-6">
              {isInformalSpot 
                ? 'Welcome to Crave. Before accessing your Kota Spot portal, review and digitally sign our Informal Merchant & In-House Logistics Agreement covering food safety disclaimers, tax indemnities, and in-house driver risk assumption.' 
                : 'Welcome to the Crave Platform. Before you can access your restaurant dashboard and start accepting customer orders, you must review and digitally sign our Master Merchant Marketplace Enrolment Agreement.'}
            </p>

            {/* Competitive Perks Highlight */}
            <div className="space-y-4 mb-6">
              <div className="bg-[#111622]/60 p-3.5 rounded-xl border border-stone-800/80 flex items-start gap-3">
                <Check className="text-[#0a9396] shrink-0 mt-0.5" size={16} />
                <div>
                  <h4 className="text-xs font-bold text-white">
                    {isInformalSpot ? 'Discounted Informal Tier (8% - 12%)' : 'Fair Commission Tiers & 65/35 Gateway Split'}
                  </h4>
                  <p className="text-[10px] text-stone-400">
                    {isInformalSpot 
                      ? 'Informal Kota Spots enjoy a low 8%-12% commission rate and R2.00 customer service fee (R5.00 over 3km) with 65% platform / 35% merchant card gateway fee sharing.' 
                      : 'Franchises (10%-16%), Independent Outlets (13%-18%), and Informal Spots (8%-12%). Payment gateway fees are split 65% platform and 35% merchant.'}
                  </p>
                </div>
              </div>

              <div className="bg-[#111622]/60 p-3.5 rounded-xl border border-stone-800/80 flex items-start gap-3">
                <Check className="text-[#0a9396] shrink-0 mt-0.5" size={16} />
                <div>
                  <h4 className="text-xs font-bold text-white">
                    {isInformalSpot ? 'In-House Driver Risk Waiver' : 'No Driver Commissions'}
                  </h4>
                  <p className="text-[10px] text-stone-400">
                    {isInformalSpot 
                      ? 'Merchant manages its own drivers/runners. Crave bears zero liability or vicarious responsibility for driver traffic accidents or actions.' 
                      : 'Drivers keep 100% of delivery fees and 85% of customer tips (15% platform fee). Merchants pay nothing towards driver logistics.'}
                  </p>
                </div>
              </div>

              <div className="bg-[#111622]/60 p-3.5 rounded-xl border border-stone-800/80 flex items-start gap-3">
                <Check className="text-[#0a9396] shrink-0 mt-0.5" size={16} />
                <div>
                  <h4 className="text-xs font-bold text-white">
                    {isInformalSpot ? 'Self-Warranted Hygiene & CPA Indemnity' : 'Strict 48-Hour Disputes'}
                  </h4>
                  <p className="text-[10px] text-stone-400">
                    {isInformalSpot 
                      ? 'Merchant assumes 100% legal responsibility for food freshness, hygiene, tax declarations, and product liability under CPA Section 61.' 
                      : 'Quick, efficient 48-hour cooked-food resolution window protects both parties.'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-stone-800 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[10px] text-stone-400 uppercase tracking-wider font-bold">Logged In User</span>
                <span className="text-xs text-white font-medium truncate max-w-[150px]" title={user?.email || ''}>
                  {user?.email || 'N/A'}
                </span>
              </div>
              <button
                onClick={onLogout}
                className="px-4 py-2 bg-stone-900 border border-stone-800 hover:bg-stone-800 text-stone-300 font-bold text-xs rounded-xl flex items-center gap-2 transition-all"
              >
                <LogOut size={14} />
                Logout
              </button>
            </div>

            <button
              onClick={() => navigate('/order')}
              className="w-full py-3 bg-teal-800/20 hover:bg-teal-800/40 border border-teal-700/40 hover:border-teal-600/50 text-teal-300 hover:text-teal-200 font-extrabold text-xs rounded-xl flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer"
            >
              <ArrowLeft size={14} />
              Exit to Menu / Order Now
            </button>
          </div>
        </div>

        {/* Right Side: Contract Text & Signing Form */}
        <div className="w-full md:w-[70%] flex flex-col justify-between overflow-y-auto max-h-[95vh] md:h-full bg-[#0a0f18]/25 scrollbar-thin scrollbar-thumb-stone-800 scrollbar-track-transparent">
          
          {/* Contract Section (No inner max-height limit so it flows naturally in the single right panel container) */}
          <div className="p-6 md:p-8 border-b border-stone-800 bg-[#0a0f18]/40 select-text">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 border-b border-stone-850 pb-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#ee9b00]">
                <FileText size={14} />
                Contract Document Preview
              </div>
              <div className="flex items-center gap-1 bg-stone-900 border border-stone-800 p-0.5 rounded-lg shrink-0">
                <span className="text-[9px] uppercase font-bold tracking-wider text-stone-500 px-1.5">Size:</span>
                <button
                  type="button"
                  onClick={() => setContractFontSize('normal')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded ${contractFontSize === 'normal' ? 'bg-[#005f73] text-white' : 'text-stone-400 hover:text-white hover:bg-stone-800'}`}
                >
                  Small
                </button>
                <button
                  type="button"
                  onClick={() => setContractFontSize('large')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded ${contractFontSize === 'large' ? 'bg-[#005f73] text-white' : 'text-stone-400 hover:text-white hover:bg-stone-800'}`}
                >
                  Medium
                </button>
                <button
                  type="button"
                  onClick={() => setContractFontSize('xlarge')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded ${contractFontSize === 'xlarge' ? 'bg-[#005f73] text-white' : 'text-stone-400 hover:text-white hover:bg-stone-800'}`}
                >
                  Large
                </button>
              </div>
            </div>

            <div className={`text-stone-400 font-mono space-y-4 whitespace-pre-wrap leading-relaxed select-text select-all ${
              contractFontSize === 'xlarge' ? 'text-sm md:text-base' : contractFontSize === 'large' ? 'text-[13px] md:text-sm' : 'text-[11px]'
            }`}>
              {isInformalSpot ? (
                <>
                  <h1 className={`font-black text-white border-b border-stone-800 pb-2 mb-3 ${
                    contractFontSize === 'xlarge' ? 'text-lg' : contractFontSize === 'large' ? 'text-base' : 'text-sm'
                  }`}>
                    INFORMAL MERCHANT & IN-HOUSE LOGISTICS MARKETPLACE AGREEMENT
                    <span className="block text-xs font-semibold text-[#ee9b00] mt-1">
                      (FOOD PREPARATION, UNREGISTERED OUTLET INDEMNITY, HEALTH DISCLAIMER & IN-HOUSE DRIVER LIABILITY ASSUMPTION)
                    </span>
                  </h1>
                  
                  This Informal Merchant & In-House Logistics Marketplace Agreement (the &quot;Agreement&quot;) is entered into by and between:
                  <br/><br/>
                  1. <strong className="text-white">THE PLATFORM OPERATOR</strong>: Crave, operating via its digital web and mobile application infrastructure at https://thecrave.co.za (hereinafter referred to as the &quot;Platform&quot;).
                  <br/>
                  2. <strong className="text-white">THE INFORMAL MERCHANT / KOTA SPOT OPERATOR</strong>: {businessName || '[Insert Business Name]'}, executing this digital agreement via the onboarding interface (hereinafter referred to as the &quot;Merchant&quot;).
                  <br/><br/>
                  <strong className="text-amber-400">PREAMBLE & RECITALS:</strong>
                  <br/>
                  WHEREAS the Merchant operates an informal, non-traditional, or township-based food preparation establishment (&quot;Informal Outlet&quot;) such as a Kota Spot, Spaza Fast Food, Street Food Kitchen, or Informal Eatery;
                  <br/>
                  WHEREAS the Informal Outlet may operate as an unregistered sole proprietorship or informal partnership without formal CIPC company registration, SARS Tax Clearance certificates, or municipal health Certificates of Acceptability (R638 CoA);
                  <br/>
                  WHEREAS the Informal Outlet utilizes an in-house delivery model employing or contracting its own drivers, runners, or couriers (&quot;In-House Drivers&quot;) to deliver orders directly to customers;
                  <br/>
                  WHEREAS the Platform provides marketplace facilitation software to enable customers to browse menus and place orders with the Informal Outlet;
                  <br/>
                  NOW THEREFORE, the Parties agree as follows under South African law:
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">1. NATURE OF MARKETPLACE FACILITATION SERVICES</h3>
                  1.1 The Platform acts strictly as a digital marketplace software provider and technological intermediary connecting end-user consumers (&quot;Customers&quot;) with informal food vendors.
                  <br/>
                  1.2 The Merchant acknowledges and agrees that the Platform does NOT prepare, cook, inspect, handle, or package food, nor does the Platform employ, supervise, or dispatch delivery drivers for the Merchant.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">2. INFORMAL STATUS & STATUTORY TAX / REGISTRATION INDEMNITY</h3>
                  2.1 <strong className="text-white">Independent Informal Vendor:</strong> The Merchant confirms it operates as an independent informal commercial operator.
                  <br/>
                  2.2 <strong className="text-white">Statutory Tax & Revenue Disclaimers:</strong> The Merchant assumes 100% sole legal responsibility for declaring all earnings to the South African Revenue Service (SARS) and complying with all relevant tax legislation under the Tax Administration Act 28 of 2011 and Income Tax Act 58 of 1962. The Platform assumes ZERO liability, statutory tax reporting obligations, or tax withholdings on behalf of the informal vendor.
                  <br/>
                  2.3 <strong className="text-white">Validity of Informal Contracting:</strong> The absence of formal CIPC registration or corporate documentation shall not invalidate or impair the legal enforceability of this Agreement under the Electronic Communications and Transactions Act 25 of 2002 (ECTA).
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">3. UNREGISTERED PREMISES, FOOD HYGIENE & TOTAL HEALTH INDEMNITY</h3>
                  3.1 <strong className="text-white">Self-Warranted Food Hygiene:</strong> The Merchant warrants that all food prepared, assembled, or sold from its kitchen premises is prepared using fresh, unexpired, and wholesome ingredients under safe and hygienic conditions.
                  <br/>
                  3.2 <strong className="text-white">Waiver of Health Certificates (R638 CoA Exemption):</strong> The Merchant explicitly acknowledges that the Platform does NOT inspect, test, audit, or certify the Merchant's kitchen premises, preparation standards, or health compliance, nor does the Platform verify or require a municipal Certificate of Acceptability (CoA under R638 Health Regulations) as a precondition to marketplace access.
                  <br/>
                  3.3 <strong className="text-white">Absolute Food Liability Assumption (CPA Section 61):</strong> Under Section 61 of the Consumer Protection Act 68 of 2008 (CPA), the Merchant is the sole supplier and producer of food items. The Merchant assumes 100% full, exclusive, and unyielding liability for any foodborne illness, food poisoning, food contamination, allergic reactions, foreign objects, bodily injury, or death arising from food cooked or sold by the Merchant.
                  <br/>
                  3.4 <strong className="text-white">Hold Harmless & Legal Defense:</strong> The Merchant agrees to defend, indemnify, and hold completely harmless the Platform, its directors, software developers, employees, and parent entities from any civil suits, consumer claims, health inspector fines, or legal expenses resulting from food sold by the Merchant.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">4. IN-HOUSE DRIVER LOGISTICS & COMPLETE DRIVER LIABILITY ASSUMPTION</h3>
                  4.1 <strong className="text-white">Exclusive Merchant In-House Delivery Model:</strong> The Merchant explicitly acknowledges that it operates under an In-House Driver Model. All couriers, drivers, riders, or runners utilized to deliver orders are hired, employed, engaged, or dispatched EXCLUSIVELY by the Merchant.
                  <br/>
                  4.2 <strong className="text-white">Zero Platform Employment Relationship:</strong> The Platform is NOT the employer, joint employer, principal, contractor, or supervisor of any In-House Driver. No employment, labor, or agency relationship exists between the Platform and the Merchant’s drivers under the Basic Conditions of Employment Act 75 of 1997 or Labour Relations Act 66 of 1995.
                  <br/>
                  4.3 <strong className="text-white">Driver Licensing & Vehicle Roadworthiness:</strong> The Merchant accepts sole responsibility for verifying that all In-House Drivers possess valid South African driver's licenses, and that all vehicles, motorbikes, scooters, or bicycles used are fully roadworthy and lawfully operated under the National Road Traffic Act 93 of 1996.
                  <br/>
                  4.4 <strong className="text-white">Total Third-Party & Traffic Accident Indemnity:</strong> The Merchant accepts 100% sole civil, criminal, vicarious, and third-party liability for all actions, omissions, traffic violations, fines, motor vehicle accidents, pedestrian collisions, personal injuries, third-party property damage, loss, or theft caused by or involving its In-House Drivers.
                  <br/>
                  4.5 <strong className="text-white">COIDA & RAF Disclaimers:</strong> The Merchant indemnifies and holds harmless the Platform against any claims under the Compensation for Occupational Injuries and Diseases Act 130 of 1993 (COIDA), Road Accident Fund (RAF) disputes, or labor arbitrations involving In-House Drivers.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">5. LOW COMMISSION RATES AND FINANCIAL TERMS</h3>
                  5.1 <strong className="text-white">Informal Outlet Commission Tier:</strong> Informal Kota Spots operate on a discounted <strong className="text-purple-400">8% - 12% commission tier</strong> with a reduced customer service fee of R2.00 (R5.00 for orders over 3km, compared to the standard R10.00 service fee).
                  <br/>
                  5.2 <strong className="text-white">Shared Gateway Fees:</strong> Paystack payment gateway card processing fees are split 65% Platform and 35% Merchant.
                  <br/>
                  5.3 <strong className="text-white">Weekly Payouts:</strong> Net payouts are remitted directly to the Merchant's nominated bank account on a Weekly on Fridays schedule.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">6. TAMPER-EVIDENT PACKAGING & 48-HOUR DISPUTE WINDOW</h3>
                  6.1 <strong className="text-white">Tamper Packaging:</strong> The Merchant must securely seal all cooked meals (e.g. using staples, security tape, or branded stickers) before handing meals to its In-House Drivers.
                  <br/>
                  6.2 <strong className="text-white">Strict 48-Hour Dispute Window:</strong> Any customer order refund claims, missing item reports, or payout calculation adjustments must be submitted in writing within 48 hours of order time.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">7. CONSUMER PROTECTION ACT (CPA) & ELECTRONIC SIGNATURE (ECTA)</h3>
                  7.1 <strong className="text-white">Plain Language Compliance (CPA Section 49):</strong> The Merchant confirms that it has read and understood all liability disclaimers, waivers, and indemnity obligations, which have been presented in clear, bold, plain language.
                  <br/>
                  7.2 <strong className="text-white">ECTA Click-Wrap Binding:</strong> Digital check-box acceptance and IP/timestamp metadata logging constitute a valid, legally enforceable signature under Section 13 of the Electronic Communications and Transactions Act 25 of 2002.
                </>
              ) : (
                <>
                  <h1 className={`font-black text-white border-b border-stone-800 pb-2 mb-3 ${
                    contractFontSize === 'xlarge' ? 'text-lg' : contractFontSize === 'large' ? 'text-base' : 'text-sm'
                  }`}>
                    MASTER MERCHANT MARKETPLACE ENROLMENT AGREEMENT (FOOD DELIVERY SERVICES)
                  </h1>
                  
                  This Master Merchant Marketplace Enrolment Agreement (the &quot;Agreement&quot;) is entered into by and between:
                  <br/><br/>
                  1. <strong className="text-white">THE PLATFORM OPERATOR</strong>: Crave, operating via its digital web and mobile application infrastructure (hereinafter referred to as the &quot;Platform&quot;).
                  <br/>
                  2. <strong className="text-white">THE MERCHANT</strong>: {businessName || '[Insert Business Name]'}, executing this digital agreement via the onboarding interface (hereinafter referred to as the &quot;Merchant&quot;).
                  <br/><br/>
                  The Platform and the Merchant may collectively be referred to as the &quot;Parties&quot; and individually as a &quot;Party.&quot;
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">1. NATURE OF THE SERVICES</h3>
                  1.1 The Platform operates a digital food marketplace website and mobile application infrastructure that acts strictly as a marketplace facilitator.
                  <br/>
                  1.2 The Platform connects Franchises and independent restaurants with end-user consumers (&quot;Customers&quot;) and independent delivery providers (&quot;Couriers&quot;).
                  <br/>
                  1.3 The Merchant acknowledges and agrees that the Platform does not prepare food or act as an agent for the Merchant. The Merchant is an independent vendor utilizing the Platform's software to market its cooked meals.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">2. MERCHANT ELIGIBILITY & FOOD SAFETY COMPLIANCE</h3>
                  2.1 The Merchant warrants that it is a legally registered business entity in good standing with local corporate registries.
                  <br/>
                  2.2 The Merchant must provide a valid Certificate of Acceptability (CoA) or local municipal health permit verifying that its kitchen premises meet national food hygiene standards.
                  <br/>
                  2.3 The Merchant is solely responsible for maintaining the accuracy of its menu, pricing, operational hours, ingredient transparency, and allergen disclosures on the Platform dashboard.
                  <br/>
                  2.4 The Merchant must maintain its own commercial liability insurance covering product liability, foodborne illness, and food contamination.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">3. LOW-MARGIN FINANCIAL TERMS AND PLATFORM COMMISSIONS</h3>
                  3.1 <strong className="text-white">Tiered Commission Structure & Operational Models:</strong> To support restaurant, franchise, and informal outlet profitability, the Platform operates on a transparent commission model:
                  <br/>
                  • <strong className="text-amber-400">Franchise Outlets:</strong> 10% - 16% corporate commission, R15 free delivery on R280+ baskets, R10.00 service fee.
                  <br/>
                  • <strong className="text-emerald-400">Standard Independent Outlets:</strong> Basic 13% (2 free banners/mo, R15 off R220+), Silver 16% (4 banners/mo), Gold 18% (10 banners/mo). R10.00 service fee.
                  <br/>
                  • <strong className="text-teal-400">Independent Outlets with In-House Drivers:</strong> 5% lowest tier (equivalent to 13% visibility & 2 banners), 7% silver tier (equivalent to 16% visibility & 4 banners), 9% gold tier (equivalent to 18% visibility & 10 banners). Custom delivery fee control and discounted R5.00 customer service fee.
                  <br/>
                  • <strong className="text-purple-400">Informal Kota Spots:</strong> 8% - 12% commission tier, operating with dedicated in-house couriers and a reduced R2.00 customer service fee (R5.00 over 3km).
                  <br/>
                  • <strong className="text-white">5-Minute Batch Window:</strong> Additional customer orders batched within our 5-minute checkout window receive a subtotal-tiered commission discount (Gold: 5% off under R250 / 9% off R250+; Silver: 3% off under R250 / 6% off R250+; Basic & Franchise: 2% off under R250 / 3% off R250+, down to 10% floor). Qualifying customers receive a R5.00 delivery discount.
                  <br/>
                  3.2 <strong className="text-white">Payment Processing:</strong> Transactions are collected by the Platform’s integrated secure payment gateway. The Platform will deduct its low-margin commission fee, payment card gateway fees <strong className="text-white">split 65% Platform and 35% Merchant</strong>, and any applicable statutory taxes before remitting the remaining balance to the Merchant.
                  <br/>
                  3.3 <strong className="text-white">Payout Cycles:</strong> The Platform will credit the Merchant’s verified business bank account on a <strong className="text-white">Weekly on Fridays</strong> frequency. The Platform will explicitly reject any payouts requested to personal, non-business bank accounts.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">4. TRANSPARENT DRIVER LOGISTICS AND COMPENSATION</h3>
                  4.1 <strong className="text-white">Zero Driver Delivery Commissions:</strong> The Platform operates a pro-driver logistics network. The Platform does not charge a commission on Couriers&apos; delivery fees. Couriers keep 100% of their delivery fees and 85% of customer tips (subject to a 15% platform tip fee).
                  <br/>
                  4.2 <strong className="text-white">Base Delivery Fee:</strong> To sustainably fund this high-incentive driver ecosystem, the Platform charges customers a higher, transparent &quot;Base Delivery Fee&quot; per order.
                  <br/>
                  4.3 <strong className="text-white">Delivery Fulfillment Models:</strong> (a) Platform Couriers: The Merchant is entirely exempt from paying courier logistics fees, courier commissions, or delivery subsidies. (b) In-House Delivery Operations: Merchants operating with In-House Drivers (qualified Independent Outlets and Informal Kota Spots) retain 100% of custom delivery fees, manage their couriers directly, and assume full operational and statutory responsibility (including COIDA and RAF indemnification) for their delivery staff.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">5. FOOD DISPUTE TIMELINES AND PERFORMANCE PENALTIES</h3>
                  5.1 <strong className="text-white">Strict 48-Hour Food Dispute Window:</strong> Because the Merchant is selling freshly cooked food items that degrade rapidly, any disputes regarding customer refunds, missing items, delivery slip-ups, or weekly payout calculations must be lodged in writing with the Platform within forty-eight (48) hours of the order time. Failure to lodge a dispute within 48 hours constitutes an absolute waiver of the Merchant's right to challenge the transaction.
                  <br/>
                  5.2 <strong className="text-white">Order Rejections and Cancellations:</strong> Once a food order is transmitted to the kitchen, the Merchant must accept or reject it immediately. If the Merchant accepts an order and subsequently cancels it (due to running out of ingredients, closing early, etc.), the Merchant shall be assessed a penalty fee of <strong className="text-white">R50</strong> to offset customer recovery vouchers.
                  <br/>
                  5.3 <strong className="text-white">Order Inaccuracy & Missing Items:</strong> If a Customer submits a valid claim for a missing meal component, wrong item, or incorrect order fulfillment, and the Platform issues a refund to the Customer, the Platform will back-charge the Merchant 100% of the value of the missing food item plus an administrative penalty fee of <strong className="text-white">R20</strong>.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">6. OPERATIONAL RESPONSIBILITIES & TAMPER-EVIDENT FOOD PACKAGING</h3>
                  6.1 The Merchant retains sole legal liability for food safety, thermal temperature management, freshness, hygiene, and strict compliance with local consumer protection and food safety laws.
                  <br/>
                  6.2 The Merchant must pack all cooked meals using secure, tamper-evident packaging (such as branded security stickers, heat seals, or heavy-duty staples) to safeguard the meal during transport.
                  <br/>
                  6.3 If a meal arrives at a customer with an intact seal, any food safety, contamination, or incorrect item complaints are the exclusive liability of the Merchant. If the seal is explicitly broken during transit, the Platform's logistics dispute process will apply.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">7. INDEMNIFICATION AND LIMITATION OF LIABILITY</h3>
                  7.1 <strong className="text-white">Indemnification:</strong> The Merchant agrees to indemnify, defend, and hold harmless the Platform, its website affiliates, parent entities, directors, and employees from any claims, losses, civil lawsuits, health department fines, or damages (including legal fees) arising from food poisoning, allergic reactions, unhygienic conditions, trademark infringements on uploaded menu assets, or any breach of local regulatory laws by the Merchant.
                  <br/>
                  7.2 <strong className="text-white">Limitation of Liability:</strong> To the maximum extent permitted by applicable law, the Platform’s maximum aggregate liability to the Merchant for any claims arising out of this Agreement, whether in contract or tort, shall not exceed the total commission fees actually paid by the Merchant to the Platform during the three (3) month period immediately preceding the event giving rise to liability.
                  <br/>
                  7.3 <strong className="text-white">Website/App Uptime:</strong> The Platform provides its website and merchant interface on an &quot;as-is&quot; and &quot;as-available&quot; basis. The Platform is not liable for revenue lost due to unexpected technical downtime, server maintenance, or internet service provider failures.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">8. DATA PRIVACY (PoPIA / GDPR COMPLIANCE)</h3>
                  8.1 The Merchant will receive limited Customer Personal Information (including names, telephone numbers, and delivery addresses) solely to facilitate order preparation or hand-off.
                  <br/>
                  8.2 The Merchant is strictly prohibited from harvesting, downloading, storing, or utilizing this Customer data for independent marketing purposes, nor may they contact the Customer outside the strict scope of fulfilling the specific order. Any violation will result in immediate termination of access to the Platform.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">9. TERMINATION</h3>
                  9.1 Either Party may terminate this Agreement for convenience at any time by giving <strong className="text-white">30 Days</strong> written notice.
                  <br/>
                  9.2 The Platform reserves the right to suspend or terminate the Merchant's digital store visibility immediately and without notice if the Merchant breaches food safety standards, accumulates excessive customer complaints, or fails to pay outstanding penalty balances.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">10. GOVERNING LAW AND DISPUTE RESOLUTION</h3>
                  10.1 This Agreement shall be governed by and construed in accordance with the laws of South Africa.
                  <br/>
                  10.2 Any disputes arising from this agreement shall first be attempted to be resolved via amicable mediation before escalating to formal arbitration.
                  
                  <h3 className="text-xs font-bold text-white uppercase mt-4">11. ELECTRONIC SIGNATURES AND CLICK-WRAP ACCEPTANCE</h3>
                  11.1 The Parties acknowledge and agree that this Agreement is entered into electronically.
                  <br/>
                  11.2 By checking the box labeled &quot;I agree to the Master Merchant Marketplace Enrolment Agreement&quot; and clicking the sign-off button via the digital portal, the Merchant:
                  <br/>
                  a) Explicitly consents to conduct business electronically with the Platform.
                  <br/>
                  b) Affirms that the individual signing is an authorized representative of the Merchant business with the lawful power to bind the business to legal contracts.
                  <br/>
                  c) Acknowledges that checking the box constitutes a valid, enforceable legal signature equivalent to a handwritten physical signature.
                  <br/>
                  11.3 The Platform's systems will automatically log and archive the digital signature metadata. This digital metadata log serves as conclusive evidence of the execution of this Agreement.
                </>
              )}
            </div>
          </div>

          {/* Form & Signing Actions */}
          <div className="p-6 md:p-8 space-y-6">
            
            {signError && (
              <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-xs flex items-start gap-2.5 animate-pulse">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <span>{signError}</span>
              </div>
            )}

            {/* Inputs: Rep Details */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-[10px] uppercase font-bold text-stone-400 mb-1.5">Merchant Business Name</label>
                <input 
                  type="text" 
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="w-full bg-[#0a0f18] border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-[#0a9396] transition-colors"
                  placeholder="e.g. Bella Italia"
                />
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-stone-400 mb-1.5">Authorized Signee Name</label>
                <input 
                  type="text" 
                  value={repName}
                  onChange={(e) => setRepName(e.target.value)}
                  className="w-full bg-[#0a0f18] border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-[#0a9396] transition-colors"
                  placeholder="Full Legal Name"
                />
              </div>

              <div>
                <label className="block text-[10px] uppercase font-bold text-stone-400 mb-1.5">Signee Title / Role</label>
                <input 
                  type="text" 
                  value={repTitle}
                  onChange={(e) => setRepTitle(e.target.value)}
                  className="w-full bg-[#0a0f18] border border-stone-800 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-[#0a9396] transition-colors"
                  placeholder="e.g. Owner, Director"
                />
              </div>
            </div>

            {/* Click-wrap agreement checkbox */}
            <div className="pt-2">
              <label className="flex items-start gap-3 select-none cursor-pointer">
                <input 
                  type="checkbox" 
                  checked={termsChecked}
                  onChange={(e) => setTermsChecked(e.target.checked)}
                  className="w-4 h-4 rounded border-stone-800 bg-[#0a0f18] text-[#0a9396] focus:ring-0 focus:ring-offset-0 mt-0.5 accent-[#0a9396]"
                />
                <span className="text-[11px] leading-relaxed text-stone-400 font-medium">
                  I hereby accept and agree to all terms and conditions outlined in this <strong className="text-white">{isInformalSpot ? 'Informal Merchant & In-House Logistics Marketplace Agreement' : 'Master Merchant Marketplace Enrolment Agreement'}</strong>, including all health disclaimers, tax indemnities, and in-house driver risk waivers, and warrant that I am authorized to bind the merchant.
                </span>
              </label>
            </div>

            {/* Meta Data Audit Preview */}
            <div className="p-3.5 bg-[#0a0f18] border border-stone-800/80 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4 text-[10px] text-stone-500 font-mono">
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span><strong className="text-stone-400">IP ADDRESS:</strong> {ipAddress}</span>
                <span><strong className="text-stone-400">ACCOUNT ID:</strong> {user.uid}</span>
                <span><strong className="text-stone-400">TIMESTAMP:</strong> [Captured on Submit]</span>
              </div>
              <div className="flex items-center gap-1 text-teal-500/80 font-bold uppercase">
                <ShieldCheck size={12} />
                Legally Compliant Click-Wrap
              </div>
            </div>

            {/* Submit Actions */}
            <div className="pt-4 flex items-center justify-end gap-4 border-t border-stone-800/80">
              <button
                type="button"
                onClick={onLogout}
                className="px-6 py-3 bg-transparent hover:bg-stone-900 border border-stone-800 text-stone-400 hover:text-stone-300 font-bold text-xs rounded-xl transition-all"
              >
                Cancel and Logout
              </button>

              <button
                type="button"
                onClick={handleAcceptAndSign}
                disabled={isSigning || !termsChecked}
                className="bg-[#005f73] hover:bg-[#0a9396] disabled:bg-stone-800 disabled:border-stone-800 disabled:text-stone-600 font-black text-xs uppercase tracking-wider px-8 py-3.5 rounded-xl transition-all shadow-md flex items-center justify-center gap-2 text-white border border-[#005f73]"
              >
                {isSigning ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Digitally Signing...
                  </>
                ) : (
                  <>
                    <ShieldCheck size={16} />
                    Digitally Sign & Open Portal
                  </>
                )}
              </button>
            </div>

          </div>

        </div>
      </div>
    </div>
  );
}
