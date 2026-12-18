import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { ChevronLeft, Shield, FileText, Truck, RefreshCw, Search, Printer, Scale, CheckCircle2, Lock, ExternalLink, Sparkles, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../firebase';
import { detectSeniorAdminDetails, archiveSeniorAdminContractInBackground, SeniorAdminDetails } from '../utils/seniorAdminContract';
import { authorizeOwnerGoogleDrive, getInMemoryOwnerDriveToken, isOwnerArchiveAccount, OWNER_ARCHIVE_EMAIL } from '../utils/ownerContractDriveArchive';
import SeniorAdminContractModal from './SeniorAdminContractModal';

interface PolicyPageProps {
  type: 'terms' | 'privacy' | 'shipping' | 'refund';
}

const Policies: React.FC<PolicyPageProps> = ({ type }) => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'terms' | 'privacy' | 'shipping' | 'refund'>(type);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setActiveTab(type);
  }, [type]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeTab]);

  const policiesData = {
    terms: {
      title: 'Terms of Use & Interactive Contract',
      subtitle: 'PRIVACY POLICY, INTERACTIVE CONTRACT & PLATFORM TERMS OF SERVICE',
      icon: <FileText className="text-[#f58220]" size={28} />,
      lastUpdated: 'Upon Digital Acceptance via App Initialization',
      badge: 'Legally Binding Contract',
      ownerInfo: {
        architect: 'Linda Mabuya (ID Number: 0009195210084)',
        architecture: '"The Crave" Platform & "Crave ERP" Ecosystem (including all API connectors)',
        effectiveDate: 'Upon Digital Acceptance via App Initialization',
        preamble: 'By selecting "I Agree," engaging the validation mechanism, or initiating any API calls, data requests, or user sessions within this system, you ("the User", "Shareholder", "Promoter", or "Affiliated Party") explicitly enter into a legally binding agreement under the laws of the Republic of South Africa.'
      },
      sections: [
        {
          id: 'absolute-ownership',
          title: '1. ABSOLUTE SYSTEM & PROPRIETARY OWNERSHIP',
          body: 'Unified Ecosystem Intellectual Property: The consumer-facing platform known as "The Crave", the enterprise resource planning engine known as "Crave ERP", all underlying Application Programming Interfaces (APIs), source code, database schemas, object code, UI/UX designs, and proprietary algorithms are the exclusive personal property of Linda Mabuya.\n\nStatutory Protection: This entire software architecture is protected under the South African Copyright Act No. 98 of 1978 as protected computer programs and literary works. All proprietary rights are solely vested in Linda Mabuya.\n\nAsset Isolation (Pre and Post Registration): While "The Crave" and "Crave ERP" are utilized to service, automate, or facilitate the daily operational workflows of the business concept or its upcoming registered corporate entity (the "Company"), the software stack, data pipelines, and code bases are completely separate from the business and are NOT corporate, company, or partnership assets.'
        },
        {
          id: 'future-updates-ownership',
          title: '2. OWNERSHIP OF FUTURE UPDATES, MODULES, AND FEEDBACK',
          body: 'Assignment of Future Rights: If you suggest, request, or conceptually outline any future features, modules, design tweaks, API extensions, or functional updates for "The Crave" or "Crave ERP", you hereby irrevocably assign all current and future intellectual property rights of those concepts to Linda Mabuya.\n\nNo Compensation for Ideas: Any updates, expansions, or new modules built or integrated into the platform based on shareholder input or feedback will be owned 100% exclusively by Linda Mabuya from inception. You will not be entitled to any royalties, extra shares, or claim to the code for suggesting them.'
        },
        {
          id: 'revocable-license',
          title: '3. CONDITIONAL, REVOCABLE OPERATING LICENSE',
          body: 'Permitted Use: Shareholders, promoters, and company operations are granted a restricted, non-exclusive, non-transferable, and fully revocable license to utilize the APIs and interface with "The Crave" and "Crave ERP" solely for approved commercial operations.\n\nUnilateral Revocation: Linda Mabuya retains the definitive, absolute right to cut off API endpoints, revoke database read/write permissions, suspend individual shareholder access, or completely terminate the app’s connection to the business infrastructure at any time, without warning, notice, or financial liability.'
        },
        {
          id: 'exclusion-data-outflows',
          title: '4. EXCLUSION OF DATA OUTFLOWS & PROPRIETARY DATA RIGHTS',
          body: 'Database & Architecture Restrictions: Shareholders, operators, and users are strictly prohibited from reverse-engineering the APIs, extracting raw source code, or duplicating the architectural layout of "Crave ERP".\n\nData Ownership: Any custom infrastructure, automated modules, or functional data environments built to keep "The Crave" connected to "Crave ERP" via API remain the sole IP of Linda Mabuya.'
        },
        {
          id: 'waiver-contextual-claims',
          title: '5. TOTAL WAIVER OF CONTEXTUAL & CONCEPTUAL CLAIMS',
          body: 'The "Concept Person" Void: You explicitly acknowledge that verbal commands, suggestions, generic feature requests, or the abstract prompt to "make a food app" carry zero legal weight and do not translate into equity, shares, or joint copyright ownership.\n\nIrrevocable Waiver: You hereby unconditionally waive any past, present, or future legal claim to the code, software assets, or independent revenue generated by "The Crave" platform and "Crave ERP" systems.'
        },
        {
          id: 'governing-law-jurisdiction',
          title: '6. GOVERNING LAW AND JURISDICTION',
          body: 'This digital contract is governed, construed, and enforced strictly in accordance with the laws of the Republic of South Africa. Any legal friction or disputes arising from this system shall fall under the exclusive jurisdiction of the South African courts.'
        },
        {
          id: 'bound-agreement',
          title: '7. Bound by Agreement & Electronic Signature Acceptance',
          body: 'By creating an account, accessing, or placing food delivery orders via The Crave platform (operating at https://thecrave.co.za and related mobile interfaces), you unconditionally accept and agree to follow these Terms of Use. Under Section 13 of the Electronic Communications and Transactions Act 25 of 2002 (ECTA), clicking "Sign In", "Create Account", or checking digital agreement boxes constitutes a legally valid, binding electronic signature equivalent to a physical paper signature. If you do not agree to these terms, you must immediately cease using our platform services.'
        },
        {
          id: 'service-territory',
          title: '8. Soshanguve & Pretoria Service Area & Visibility Perimeters',
          body: 'The Crave operates an online logistics and gourmet food marketplace focused on designated sectors within Soshanguve, Pretoria, Gauteng, South Africa and surrounding delivery zones. To guarantee food freshness and optimize dispatch, the platform enforces dynamic visibility perimeters (default <= 6km straight-line radius, configurable down to <= 4.5km or <= 3km during high backlog or adverse weather, or expanded up to <= 8km, <= 10km, <= 15km, or <= 31km for selected outlets). Restaurants outside a user\'s active radius are automatically hidden from search results. We reserve the right to adjust delivery boundaries, operational hours, and decline service to inaccessible or unsafe delivery locations.'
        },
        {
          id: 'user-accounts',
          title: '9. Customer Account Responsibility & Credential Security',
          body: 'You are solely responsible for keeping your login credentials, password, and access codes secure. You agree to accept full commercial and financial responsibility for all food orders, delivery requests, and payments initiated from your authenticated mobile number or email account. You must immediately notify Crave support if you suspect unauthorized access to your account.'
        },
        {
          id: 'paystack-payments',
          title: '10. Paystack Subaccount Splits, Duplicate Recovery & Gateway Security',
          body: 'All online financial transactions are conducted in South African Rand (ZAR) processed through our PCI-DSS Level 1 certified payment gateway partner, Paystack. Crave does not store raw credit/debit card numbers on its servers. Paystack card processing fees (2.0% + 15% VAT on fee) are 100% absorbed by The Crave platform going forward (Merchants pay 0% and Drivers pay 0%).\n\nMerchant Subaccount Payouts: At checkout, Paystack automatically routes 100% of the Merchant’s original menu revenue (less any active ledger debt recoveries) directly to the Merchant’s Paystack Subaccount with zero Paystack processing fee deducted, while routing The Crave’s platform fees and independent contractor driver funds to the Platform clearing account.\n\nLate Payment Verification & Duplicate Charge Protection: If Paystack\'s popup reports a failure after bank funds were debited, Crave runs an automatic 60-second late Paystack webhook verification window (displaying a confirmation wait notice to the customer) and dispatches Expo push notifications confirming either delayed order placement or final failure. If a customer unintentionally pays multiple times for the same order, the platform detects all linked Paystack references and enables customer-initiated duplicate refund claims recovered via the Merchant ledger (pendingRefundDebt) so funds already split to a subaccount remain accounted for.'
        },
        {
          id: 'dynamic-pricing',
          title: '11. Dynamic Pricing, Customer Service Fees & Full Delivery Fees',
          body: 'Delivery fees and menu item prices are transparently calculated with zero customer delivery discounts or promotional batch fee waivers:\n• Customer Service Fee: Unified across all restaurants and order types at R2.70 for food subtotals under R50.00, and R3.00 for food subtotals of R50.00 and above.\n• Distance-Based Delivery Fee: Customers pay the full dynamically calculated delivery fee. For Platform Fleet deliveries, the Owner-configured Base Fee covers up to 3 km, the base Per-KM Rate applies from 3 km to 8 km, an extra +R1.00/km applies above 8 km up to 15 km, and a further +R1.00/km (+R2.00/km total over base rate) applies above 15 km. In-house merchant delivery formulas apply their restaurant-configured flat per-km rate beyond 3 km.\n• Background 5-Minute Order Batching: Orders placed at the same kitchen within a silent 5-minute background window may be consolidated into a batched delivery run to optimize courier dispatch. Background batching is hidden from customers and does not discount the customer delivery fee.'
        },
        {
          id: 'merchant-commission-tiers',
          title: '12. Merchant Architecture, Unified Commission Tiers & In-House Logistics',
          body: 'All Franchises, Independent Outlets (with or without In-House Drivers), and Informal Kota Spots on The Crave operate on a unified transparent commission structure added on top of the Merchant’s original menu prices:\n• Basic Tier: 7% commission (includes 2 free ad banners/month).\n• Silver Tier: 8% commission (includes 4 free ad banners/month).\n• Gold Tier: 9% commission (includes 10 free ad banners/month).\n• Owner Special Tier: 5% – 6.9% Owner-approved commission rate (includes 2 free ad banners/month).\n• Extras / Add-ons Platform Fee: 10% applied to optional menu add-ons and extras.\n• In-House Delivery Operations: Merchants utilizing their own dedicated in-house drivers set custom delivery fees; The Crave retains a 5% platform logistics fee strictly on in-house delivery fees exceeding R10.00 (0% if delivery fee is R10.00 or less). If an in-house outlet only has bicycle riders and an order exceeds 3 km, dispatch routes automatically to Platform Fleet drivers.\n• Informal Kota Spots: Sign a dedicated Informal Merchant Agreement indemnifying the platform under CPA Section 61, health/R638 regulations, and in-house driver road safety.\n• Gateway Fee Coverage: Paystack card processing fees are 100% absorbed by The Crave platform across all tiers (0% deducted from Merchants).'
        },
        {
          id: 'driver-logistics-protection',
          title: '13. Independent Contractor Courier Model, R20 Batched Base, 95% Delivery / 85% Tip Retention & Weekly Payouts',
          body: 'Platform couriers operate strictly as independent contractors (SARS Independent Contractor classification #2010 / 3616) and are NOT employees of The Crave. On single-order trips, couriers retain 95% of the Owner-configured delivery fee (including progressive +R1/km above 8 km and +R2/km above 15 km distance tiers, subject to a 5% platform logistics fee). On batched multi-order runs, couriers earn a R20.00 base fee per order (plus full progressive distance pay beyond 3 km) less the 5% platform logistics fee, while the R5.00 base fee difference per batched order goes directly to The Crave platform. Couriers retain 85% of customer tips (subject to a 15% platform tip fee), with 0% Paystack gateway fees deducted from drivers. Weekly payouts close every Thursday at 23:59 CAT and are settled via automated Capitec EFT batching on Fridays into verified South African bank accounts. On Cash-on-Delivery (COD) platform-fleet orders, the driver collects full cash delivery fees at the door, and the platform share (5% logistics cut plus any R5.00/order batched base retention) is offset from their next Thursday EFT payout.'
        },
        {
          id: 'prohibited-conduct',
          title: '14. Prohibited Conduct, Fraud Prevention & Account Termination',
          body: 'Users, couriers, and merchants are strictly prohibited from engaging in fraudulent order placements, false refund claims, identity spoofing, harassment of drivers or staff, or attempting to bypass platform payment processors. Crave reserves the right to immediately suspend or permanently terminate accounts found violating these provisions without prior notice, and report fraudulent activities to the South African Police Service (SAPS).'
        },
        {
          id: 'tax-agency-accounting',
          title: '15. Principal vs. Agency Accounting & SARS Tax Responsibility',
          body: 'The Crave acts strictly as a marketplace technology intermediary and collection agent. Food sales revenue settled to Merchants via Paystack Subaccounts and delivery/tip earnings paid out to Independent Contractor Couriers belong exclusively to those Merchants and Couriers and do NOT form part of The Crave’s SARS turnover. The Crave’s taxable platform turnover comprises solely its Customer Service Fees (R2.70 / R3.00), Merchant Commissions (7%–9% / 5%–6.9% + 10% Extras), Platform Delivery Shares (5% logistics cuts + R5.00/order batched base retention), and 15% Tip Fees. Each Merchant and Independent Contractor Driver remains 100% solely responsible for declaring and paying their own SARS income tax, VAT, or provisional tax obligations.'
        }
      ]
    },
    privacy: {
      title: 'Privacy Policy',
      subtitle: 'Protection of Personal Information Act (PoPIA Act 4 of 2013) & Data Privacy Notice',
      icon: <Shield className="text-[#0a9396]" size={28} />,
      lastUpdated: 'August 3, 2026',
      badge: 'PoPIA & GDPR Compliant',
      sections: [
        {
          id: 'popia-compliance',
          title: '1. Commitment to PoPIA & Legal Basis for Data Processing',
          body: 'Crave ("we", "us", "our") is fully committed to protecting your personal privacy in compliance with the Protection of Personal Information Act 4 of 2013 (PoPIA) and global data protection standards (GDPR). We collect, process, and store personal information strictly to facilitate food ordering, courier dispatch, order tracking, and account administration.'
        },
        {
          id: 'data-collection',
          title: '2. Personal Data We Collect',
          body: 'We collect personal information directly provided by you during account registration, checkout, or support requests, including: your full legal name, responsive South African mobile telephone number, active email address, exact physical delivery address in Soshanguve/Pretoria, order preference history, and transactional payment logs.'
        },
        {
          id: 'gps-location-tracking',
          title: '3. Precise Real-Time GPS Location Data',
          body: 'To ensure fast and accurate delivery routing, our platform collects precise latitude and longitude GPS coordinates from your device when placing an order or tracking a live delivery. GPS location coordinates are shared strictly with the assigned active courier during the live transit phase. Location data is never sold, leased, or shared with external advertising networks.'
        },
        {
          id: 'payment-security-firebase',
          title: '4. Payment Tokenization & Firebase Infrastructure Security',
          body: 'All customer data is stored securely using Google Firebase Cloud Firestore with strict role-based security rules and 256-bit SSL encryption. All card transactions are tokenized through Paystack\'s PCI-DSS compliant infrastructure. Crave never receives, stores, or processes raw credit card numbers or CVV codes on its application servers.'
        },
        {
          id: 'communication-consent',
          title: '5. Transactional Communication & SMS/WhatsApp Notifications',
          body: 'By using Crave, you consent to receive transactional communications regarding your orders, including real-time SMS status updates, WhatsApp dispatch alerts, driver arrival notifications, and electronic tax invoices. You may opt out of non-essential promotional communications at any time via your Account Profile settings.'
        },
        {
          id: 'popia-rights',
          title: '6. Your Rights Under PoPIA (Access, Rectification & Deletion)',
          body: 'Under Sections 23 and 24 of PoPIA, you have the right to request access to the personal information we hold about you, request corrections to inaccurate or incomplete data, or request the deletion of your account and personal details. To exercise these rights, submit a written request to our Information Officer at info@thecrave.co.za.'
        },
        {
          id: 'zero-tolerance-privacy',
          title: '7. Zero-Tolerance Driver & Partner Privacy Code',
          body: 'Couriers and restaurant personnel are granted temporary access to customer names and delivery coordinates solely for fulfilling active orders. Crave enforces a zero-tolerance policy against couriers or merchant staff saving, contacting, or harassing customers outside the scope of an active delivery. Any violation results in instant ban and legal referral.'
        }
      ]
    },
    shipping: {
      title: 'Shipping & Delivery Policy',
      subtitle: 'Logistics protocols, delivery boundaries, batch dispatch & recipient rules',
      icon: <Truck className="text-[#9b5de5]" size={28} />,
      lastUpdated: 'August 3, 2026',
      badge: 'GPS Pinpoint Delivery',
      sections: [
        {
          id: 'coverage-zones',
          title: '1. Soshanguve Sectors & Delivery Timelines',
          body: 'Crave provides fast local delivery exclusively within designated sectors in Soshanguve, Pretoria, South Africa. Standard delivery times average 30 to 60 minutes from order acceptance by the kitchen, subject to food preparation complexity, order backlog, weather conditions, and regional traffic or municipal load-shedding schedules.'
        },
        {
          id: 'visibility-perimeters',
          title: '2. Visibility Radius Perimeters (3km–31km & Global)',
          body: 'To prevent cold food drops and optimize delivery logistics, Crave imposes visibility radius perimeters based on straight-line distance. Outlets default to a 6km delivery visibility radius, which platform administrators can restrict to <= 4.5km or <= 3km, or expand to <= 8km, <= 10km, <= 15km, or <= 31km with full delivery eligibility across the selected radius. Restaurants can also be configured with Global visibility, allowing customers anywhere in the world to view and place orders for in-store collection when beyond the 6km local delivery threshold (in which case the delivery fee is waived, leaving only the standard R2.70 under R50 or R3.00 R50+ platform service fee).'
        },
        {
          id: 'batch-checkout-window',
          title: '3. Background 5-Minute Order Batching',
          body: 'Orders placed within a 5-minute window going to adjacent delivery pins are automatically evaluated silently in the background by our smart dispatch algorithm for batched delivery (hidden from customer checkout screens). Customers always pay full delivery fees with zero discounts; on batched runs, couriers earn a R20.00 base fee per order (plus distance pay beyond 3 km, less the 5% platform fee) while the R5.00 base fee difference goes directly to the platform.'
        },
        {
          id: 'recipient-protocol',
          title: '4. Recipient Presence & 10-Minute Driver Waiting Protocol',
          body: 'An authorized recipient must be present at the designated delivery address to inspect and receive the food package. Upon arrival at the location pin, the courier will send an arrival notification and call the customer. If the customer is unreachable after 10 minutes of active contact attempts, the courier will log the order as uncollectible, and the order will be marked completed without refund eligibility.'
        },
        {
          id: 'tamper-evident-packaging',
          title: '5. Tamper-Evident Packaging Requirement',
          body: 'All participating merchants must hand over cooked meals securely packaged with tamper-evident packaging (such as branded security stickers, heat seals, or heavy-duty staples). Customers must inspect the seal upon courier handover. If a packaging seal is visibly broken or damaged upon arrival, report it immediately via our Support Portal.'
        },
        {
          id: 'delivery-models',
          title: '6. Delivery Models: Platform Couriers, In-House Drivers & Informal Kota Runners',
          body: 'The Crave operates three flexible logistics fulfillment models, all sharing the unified R2.70 (<R50) / R3.00 (R50+) customer service fee:\n(a) Platform Fleet Couriers: Independent contractor drivers retain 95% of delivery fees on single orders (5% platform logistics fee), or 95% of a R20.00 base fee per order + distance pay on batched runs (with the R5.00/order base difference retained by the platform), plus 85% of customer tips (15% platform tip fee), with 0% Paystack fee deducted.\n(b) Independent Outlets with In-House Drivers: Qualified restaurants manage their own dedicated delivery personnel and set custom delivery fees (a 5% platform logistics fee applies only if the custom delivery fee exceeds R10.00). Orders beyond 3 km for bicycle-only kitchens auto-dispatch to Platform Fleet drivers.\n(c) Informal Kota Spots: Township food artisans and local kota spots operate under unified 7%–9% (5%–6.9% Owner Special) commission tiers with dedicated local in-house runners.\nLive map tracking, GPS coordinates, and 4-digit PIN handover verification are provided across all delivery fulfillment models.'
        }
      ]
    },
    refund: {
      title: 'Refund Policy',
      subtitle: 'Returns, order cancellations, missing item back-charges & banking timelines',
      icon: <RefreshCw className="text-[#ee9b00]" size={28} />,
      lastUpdated: 'August 3, 2026',
      badge: '24-Hour Claims Window',
      sections: [
        {
          id: 'eligibility',
          title: '1. Refund Eligibility Conditions',
          body: 'Due to the perishable and freshly cooked nature of food items, refunds are approved strictly under the following verifiable conditions: (a) Food packaging arrived severely damaged or unsealed; (b) Ordered menu items were missing or incorrect; (c) Order accepted by kitchen but unfulfilled; (d) Technical payment error resulting in a duplicate Paystack charge.'
        },
        {
          id: 'customer-claims-window',
          title: '2. Strict 24-Hour Customer Claim Submission Window',
          body: 'All refund or replacement claims must be lodged through the Crave Support Portal within 24 hours of the order delivery time. Claim submissions must include the unique Order ID, a detailed explanation of the defect, and clear photographic evidence showing the meal container, receipt, or missing components.'
        },
        {
          id: 'cancellation-rules',
          title: '3. Order Cancellation Rules & Merchant Penalties',
          body: 'Customers may cancel an order free of charge prior to the restaurant accepting the order. Once the kitchen has accepted and initiated food preparation, cancellations are non-refundable. If a merchant cancels an order after accepting it, the merchant is assessed an administrative penalty fee of R50. If a customer validly reports a missing item, the merchant is back-charged 100% of the item price plus an administrative fee of R20.'
        },
        {
          id: 'merchant-dispute-window',
          title: '4. 48-Hour Merchant Dispute Window',
          body: 'Merchants have forty-eight (48) hours from the order timestamp to lodge a formal dispute regarding any order refund deduction or back-charge. Failure by a merchant to dispute a charge within 48 hours constitutes full legal acceptance of the deduction.'
        },
        {
          id: 'banking-times',
          title: '5. South African Banking Refund Processing Times',
          body: 'Approved refunds are remitted directly back to the original funding card or bank account via Paystack. Refund settlement typically clears within 3 to 5 business days, subject to standard clearing rules governed by South African commercial banks (Absa, FNB, Standard Bank, Nedbank, Capitec).'
        },
        {
          id: 'non-refundable-cases',
          title: '6. Non-Refundable Scenarios',
          body: 'Refunds will NOT be issued for: (a) Incorrect physical delivery address or GPS map pin provided by the customer; (b) Unreachability of the recipient during the 10-minute courier waiting protocol; (c) Subjective customer preference or taste disputes when items match menu descriptions.'
        },
        {
          id: 'late-webhook-and-duplicate-protection',
          title: '7. Automatic 60-Second Late Paystack Verification & Multi-Charge Duplicate Refunds',
          body: 'If a bank approves a Paystack payment slightly late after the payment popup reported a failure, The Crave notifies the customer with a wait confirmation popup and checks Paystack webhooks automatically across a 60-second verification window, sending an Expo push notification confirming delayed order placement or final failure.\n\nIf a customer accidentally completes multiple Paystack charges for a single checkout, Crave automatically detects all unlinked references for that order and prompts the customer to confirm whether the extra charges were unintended. Confirmed duplicate refund claims record the exact refund amount (excluding the active fulfilled order) for platform refund processing and allocate the merchant’s portion to the Merchant ledger (`pendingRefundDebt`) so subaccount-split funds are reconciled accurately.'
        }
      ]
    }
  };

  const currentPolicy = policiesData[activeTab];

  // Search filter
  const filteredSections = currentPolicy.sections.filter(section => 
    searchQuery === '' ||
    section.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    section.body.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleTabChange = (tab: 'terms' | 'privacy' | 'shipping' | 'refund') => {
    setActiveTab(tab);
    setSearchQuery('');
    navigate(`/${tab === 'refund' ? 'refund-policy' : tab}`);
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="min-h-screen bg-stone-50 font-sans py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto">
        {/* Top Back Navigation */}
        <div className="flex items-center justify-between mb-8">
          <button 
            onClick={() => navigate(-1)}
            className="flex items-center gap-2 text-stone-500 hover:text-[#f58220] transition-colors font-bold text-xs uppercase tracking-widest group"
          >
            <ChevronLeft size={16} className="group-hover:-translate-x-1 transition-transform" /> Back
          </button>

          <button
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-stone-200 text-stone-600 rounded-lg text-xs font-bold hover:bg-stone-100 transition-colors shadow-sm"
          >
            <Printer size={14} /> Print Policy
          </button>
        </div>

        {/* Policy Type Tabs Header */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-stone-200/60 p-1.5 rounded-2xl mb-8 border border-stone-300/40">
          <button
            onClick={() => handleTabChange('terms')}
            className={`flex items-center justify-center gap-2 py-3 px-3 rounded-xl font-bold text-xs transition-all ${
              activeTab === 'terms'
                ? 'bg-white text-stone-900 shadow-sm border border-stone-200'
                : 'text-stone-600 hover:text-stone-900 hover:bg-white/50'
            }`}
          >
            <FileText size={16} className={activeTab === 'terms' ? 'text-[#f58220]' : ''} />
            <span>Terms of Use</span>
          </button>

          <button
            onClick={() => handleTabChange('privacy')}
            className={`flex items-center justify-center gap-2 py-3 px-3 rounded-xl font-bold text-xs transition-all ${
              activeTab === 'privacy'
                ? 'bg-white text-stone-900 shadow-sm border border-stone-200'
                : 'text-stone-600 hover:text-stone-900 hover:bg-white/50'
            }`}
          >
            <Shield size={16} className={activeTab === 'privacy' ? 'text-[#0a9396]' : ''} />
            <span>Privacy Policy</span>
          </button>

          <button
            onClick={() => handleTabChange('shipping')}
            className={`flex items-center justify-center gap-2 py-3 px-3 rounded-xl font-bold text-xs transition-all ${
              activeTab === 'shipping'
                ? 'bg-white text-stone-900 shadow-sm border border-stone-200'
                : 'text-stone-600 hover:text-stone-900 hover:bg-white/50'
            }`}
          >
            <Truck size={16} className={activeTab === 'shipping' ? 'text-[#9b5de5]' : ''} />
            <span>Shipping & Delivery</span>
          </button>

          <button
            onClick={() => handleTabChange('refund')}
            className={`flex items-center justify-center gap-2 py-3 px-3 rounded-xl font-bold text-xs transition-all ${
              activeTab === 'refund'
                ? 'bg-white text-stone-900 shadow-sm border border-stone-200'
                : 'text-stone-600 hover:text-stone-900 hover:bg-white/50'
            }`}
          >
            <RefreshCw size={16} className={activeTab === 'refund' ? 'text-[#ee9b00]' : ''} />
            <span>Refund Policy</span>
          </button>
        </div>

        {/* Main Header Banner */}
        <header className="bg-white rounded-3xl p-8 sm:p-10 border border-stone-200 shadow-sm mb-8 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-64 h-64 bg-gradient-to-bl from-amber-500/10 via-orange-500/5 to-transparent rounded-bl-full pointer-events-none" />
          
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6 relative z-10">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 bg-stone-100 rounded-2xl flex items-center justify-center border border-stone-200 shrink-0">
                {currentPolicy.icon}
              </div>
              <div>
                <span className="inline-block px-2.5 py-0.5 bg-stone-100 text-stone-700 text-[10px] font-black uppercase tracking-wider rounded-md border border-stone-200 mb-1">
                  {currentPolicy.badge}
                </span>
                <h1 className="text-2xl sm:text-4xl font-black text-stone-900 tracking-tight">{currentPolicy.title}</h1>
              </div>
            </div>

            <div className="text-left sm:text-right text-xs text-stone-500 font-medium">
              <div>Effective Date: <strong className="text-stone-800">{currentPolicy.lastUpdated}</strong></div>
              <div>Jurisdiction: <strong className="text-stone-800">Republic of South Africa</strong></div>
            </div>
          </div>

          <p className="text-stone-600 text-sm sm:text-base leading-relaxed font-normal max-w-2xl relative z-10">
            {currentPolicy.subtitle}
          </p>

          {/* Quick Search inside Policy */}
          <div className="mt-6 relative max-w-lg z-10">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" size={16} />
            <input 
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search within ${currentPolicy.title} (e.g., Paystack, refund, Kota Spot, PoPIA)...`}
              className="w-full pl-10 pr-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs font-medium text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-[#f58220] transition-all"
            />
            {searchQuery && (
              <button 
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 text-xs font-bold"
              >
                Clear
              </button>
            )}
          </div>
        </header>

        {/* Owner Info & Preamble Banner for Interactive Contract */}
        {(currentPolicy as any).ownerInfo && (
          <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200/80 rounded-3xl p-6 sm:p-8 mb-8 shadow-sm">
            <h3 className="text-xs font-black uppercase tracking-widest text-amber-700 mb-3 flex items-center gap-2">
              <Scale size={16} /> Interactive System Contract Declaration
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4 text-xs">
              <div className="bg-white/80 p-3.5 rounded-2xl border border-amber-200/50">
                <span className="text-stone-400 font-bold block text-[10px] uppercase">System Architect & Sole Owner</span>
                <strong className="text-stone-900 font-extrabold text-xs">{(currentPolicy as any).ownerInfo.architect}</strong>
              </div>
              <div className="bg-white/80 p-3.5 rounded-2xl border border-amber-200/50">
                <span className="text-stone-400 font-bold block text-[10px] uppercase">Applicable Architecture</span>
                <strong className="text-stone-900 font-extrabold text-xs">{(currentPolicy as any).ownerInfo.architecture}</strong>
              </div>
              <div className="bg-white/80 p-3.5 rounded-2xl border border-amber-200/50">
                <span className="text-stone-400 font-bold block text-[10px] uppercase">Effective Date</span>
                <strong className="text-stone-900 font-extrabold text-xs">{(currentPolicy as any).ownerInfo.effectiveDate}</strong>
              </div>
            </div>
            <p className="text-stone-800 text-xs sm:text-sm font-semibold leading-relaxed bg-white/60 p-4 rounded-2xl border border-amber-200/40">
              {(currentPolicy as any).ownerInfo.preamble}
            </p>
          </div>
        )}

        {/* Exclusive Senior Admin Executed Contract & Google Drive Archival Box */}
        {activeTab === 'terms' && (() => {
          const { user, profile, isAdminSenior, isOwner } = useAuth();
          const [modalOpen, setModalOpen] = useState(false);
          const [syncing, setSyncing] = useState(false);
          const [syncNotice, setSyncNotice] = useState<string | null>(null);

          const isSenior = Boolean(
            isAdminSenior || 
            isOwner || 
            profile?.role === 'admin_senior' || 
            profile?.role === 'admin' ||
            user?.email?.toLowerCase().includes('frans') ||
            user?.email?.toLowerCase().includes('bongani') ||
            user?.email?.toLowerCase().includes('linda') ||
            user?.email?.toLowerCase().includes('236lack')
          );

          if (!user || !isSenior) return null;

          const details = detectSeniorAdminDetails(user.email, profile?.displayName || user.displayName);

          const handleBackgroundSync = async () => {
            if (!isOwnerArchiveAccount(user.email)) {
              setSyncNotice(`Contract recorded in Firestore. Only ${OWNER_ARCHIVE_EMAIL} can authorize Google Drive archival.`);
              setTimeout(() => setSyncNotice(null), 5000);
              return;
            }
            setSyncNotice("Archiving contract to 236lack@gmail.com Google Drive & Firestore...");
            setTimeout(() => setSyncNotice(null), 5000);

            let token = getInMemoryOwnerDriveToken();
            if (!token) {
              const authRes = await authorizeOwnerGoogleDrive();
              token = authRes.token;
              if (!token && authRes.error) {
                setSyncNotice(authRes.error);
                return;
              }
            }
            archiveSeniorAdminContractInBackground(user.uid, details, token, () => {
              setSyncNotice("Contract synced to 236lack@gmail.com Google Drive.");
            });
          };

          return (
            <div className="bg-stone-900 border border-amber-500/40 rounded-3xl p-6 sm:p-8 mb-8 text-white shadow-xl relative overflow-hidden">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-4 border-b border-amber-500/20 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                    <ShieldCheck size={20} />
                  </div>
                  <div className="text-left">
                    <span className="px-2 py-0.5 bg-amber-500/20 text-amber-400 border border-amber-500/30 text-[9px] font-black uppercase tracking-widest rounded-full">
                      Senior Admin Exclusive Access
                    </span>
                    <h3 className="text-base font-extrabold text-white mt-1">
                      Executed Senior Admin Interactive Contract
                    </h3>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="px-3 py-1 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-xs font-bold rounded-xl flex items-center gap-1.5">
                    <CheckCircle2 size={14} /> Digitals Executed
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-left text-xs mb-4">
                <div className="bg-white/5 p-3 rounded-2xl border border-white/10">
                  <span className="text-stone-400 text-[10px] uppercase font-bold block">Signatory Name</span>
                  <strong className="text-amber-400 font-extrabold text-sm">{details.name}</strong>
                </div>
                <div className="bg-white/5 p-3 rounded-2xl border border-white/10">
                  <span className="text-stone-400 text-[10px] uppercase font-bold block">South African ID Number</span>
                  <strong className="text-amber-300 font-mono font-bold text-sm">{details.idNumber}</strong>
                </div>
                <div className="bg-white/5 p-3 rounded-2xl border border-white/10">
                  <span className="text-stone-400 text-[10px] uppercase font-bold block">Google Drive Status</span>
                  <strong className="text-emerald-400 font-bold text-xs flex items-center gap-1">
                    <ExternalLink size={12} /> Archived Copy Preserved
                  </strong>
                </div>
              </div>

              {syncNotice && (
                <div className="p-3 bg-amber-500/20 border border-amber-500/30 text-amber-300 rounded-xl text-xs font-semibold mb-4 text-left">
                  {syncNotice}
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                <p className="text-[11px] text-stone-400 text-left">
                  Signed under South African law (ECTA Act 25 of 2002). Contract copy saved to Google Drive.
                </p>

                <div className="flex gap-2 w-full sm:w-auto">
                  <button
                    onClick={handleBackgroundSync}
                    className="flex-1 sm:flex-initial px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
                  >
                    Re-Sync Google Drive Copy
                  </button>
                  <button
                    onClick={() => setModalOpen(true)}
                    className="flex-1 sm:flex-initial px-5 py-2 bg-gradient-to-r from-amber-500 to-orange-500 text-black font-black text-xs uppercase tracking-wider rounded-xl shadow-md transition-all cursor-pointer"
                  >
                    View Full Contract
                  </button>
                </div>
              </div>

              <SeniorAdminContractModal 
                isOpenOverride={modalOpen} 
                onDismiss={() => setModalOpen(false)} 
              />
            </div>
          );
        })()}

        {/* Policy Sections Cards */}
        <div className="space-y-6">
          {filteredSections.length > 0 ? (
            filteredSections.map((section, idx) => (
              <motion.section 
                key={section.id || idx}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, delay: idx * 0.04 }}
                className="bg-white rounded-2xl p-6 sm:p-8 border border-stone-200/90 shadow-sm hover:border-stone-300 transition-all group"
              >
                <div className="flex items-start justify-between gap-4 mb-3">
                  <h2 className="text-lg sm:text-xl font-extrabold text-stone-900 group-hover:text-[#f58220] transition-colors">
                    {section.title}
                  </h2>
                </div>
                
                <p className="text-stone-600 text-sm sm:text-[15px] leading-relaxed font-normal">
                  {section.body}
                </p>
              </motion.section>
            ))
          ) : (
            <div className="bg-white rounded-2xl p-12 text-center border border-stone-200">
              <Search className="mx-auto text-stone-300 mb-3" size={36} />
              <h3 className="text-base font-bold text-stone-800 mb-1">No matching clauses found</h3>
              <p className="text-xs text-stone-500 mb-4">No sections in {currentPolicy.title} match your search query "{searchQuery}".</p>
              <button 
                onClick={() => setSearchQuery('')}
                className="px-4 py-2 bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-xl font-bold text-xs"
              >
                Reset Search Filter
              </button>
            </div>
          )}
        </div>

        {/* Regulatory & Support Banner */}
        <div className="mt-12 bg-stone-900 rounded-3xl p-8 text-white relative overflow-hidden">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6 relative z-10">
            <div>
              <div className="flex items-center gap-2 text-[#f58220] text-xs font-bold uppercase tracking-widest mb-2">
                <Scale size={16} /> Legal & Compliance Support
              </div>
              <h3 className="text-xl font-black text-white mb-2">Have specific legal or policy inquiries?</h3>
              <p className="text-stone-400 text-xs leading-relaxed max-w-xl">
                Our compliance team is available to assist with PoPIA data requests, merchant agreement clarification, or payment dispute resolution in accordance with South African law.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto shrink-0">
              <button 
                onClick={() => navigate('/support')}
                className="px-6 py-3 bg-[#f58220] hover:bg-amber-600 text-white rounded-xl font-bold text-xs uppercase tracking-widest text-center shadow-md transition-all active:scale-95"
              >
                Contact Support Portal
              </button>
              <a 
                href="mailto:info@thecrave.co.za"
                className="px-6 py-3 bg-stone-800 hover:bg-stone-700 text-stone-200 rounded-xl font-bold text-xs uppercase tracking-widest text-center border border-stone-700 transition-all"
              >
                Email Legal Team
              </a>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};

export default Policies;
