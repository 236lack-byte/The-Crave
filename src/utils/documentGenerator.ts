import jsPDF from 'jspdf';
import { 
  Document, 
  Paragraph, 
  TextRun, 
  HeadingLevel, 
  Table, 
  TableRow, 
  TableCell, 
  WidthType, 
  BorderStyle, 
  AlignmentType,
  Packer
} from 'docx';
import logoUrl from '../assets/images/the_crave_logo_1779111721398.png';
import { COMPREHENSIVE_MASTER_BUSINESS_PLAN } from '../data/masterEnterprisePlan';

// Convert logo image to base64 Data URL for jsPDF
export const getLogoDataUrl = async (): Promise<string | null> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          resolve(canvas.toDataURL('image/png'));
        } else {
          resolve(null);
        }
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = logoUrl;
  });
};

export interface ProposalContent {
  title: string;
  subtitle: string;
  tier: string;
  targetAudience: string;
  sections: {
    heading: string;
    content: string[];
    bullets?: string[];
    table?: { headers: string[]; rows: string[][] };
  }[];
}

export const PROPOSALS: Record<'driver' | 'merchant' | 'franchise', ProposalContent> = {
  driver: {
    title: "CRAVE DRIVER PARTNERSHIP PROPOSAL",
    subtitle: "Independent Logistics Contractor Onboarding & Benefit Plan",
    tier: "Standard Courier Fleet Tier",
    targetAudience: "Motorcycle, Scooter, Bicycle, and Car Delivery Drivers across South Africa",
    sections: [
      {
        heading: "1. Executive Summary & Value Proposition",
        content: [
          "The Crave provides independent logistics contractors (SARS Code 3616) with a flexible, high-earning food delivery platform built specifically for the South African market. As a Crave Driver Partner, you retain full control over your working schedule while benefiting from our algorithmic batch-dispatch system designed to maximize earnings per kilometer.",
          "Our platform guarantees transparent weekly Thursday 23:59 CAT cutoff / Friday Capitec EFT payouts: you retain 95% of Owner-configured delivery fees (subject to a 5% platform logistics fee), 85% of customer tips (subject to a 15% platform tip fee), and 0% Paystack payment gateway deductions."
        ]
      },
      {
        heading: "2. Earning Model & Driver Financial Benefits",
        content: [
          "Driver payouts combine 95% of Owner-configured delivery fees (Base Fee up to 3.0 km — capped at R20.00/order base on batched runs, with the R5.00 base difference retained by the platform — plus Per-KM distance rates beyond 3.0 km), and 85% of customer tips:"
        ],
        bullets: [
          "95% Delivery Fee Retention & R20 Batched Base: Drivers earn 95% of every Owner-configured single-order delivery fee (5% platform logistics fee). On batched runs, the driver base fee is capped at R20.00 per order (95% net = R19.00 + 95% of extra km), with the R5.00 base difference going directly to the platform. For Cash-on-Delivery (COD) platform-fleet orders, you collect 100% of the customer delivery fee in cash and the platform share (5% logistics fee + any R5.00/order batched base retention) is offset against your next Thursday EFT settlement.",
          "85% Tip Retention: 85% of customer tips are paid directly to the driver (15% platform tip fee applies); Paystack gateway fees are 0% for drivers.",
          "Weekly Thursday Cutoff / Friday EFT Payouts: Automated clearing directly to your South African bank account every Friday for trips settled up to Thursday 23:59 CAT.",
          "Radius & Bicycle Protection: Perimeter algorithms restrict pickup drops within tight regional clusters (2.5 km max separation between drop-offs); bicycle-only orders over 3.0 km automatically escalate to motorized platform couriers."
        ],
        table: {
          headers: ["Earning Category", "Rate / Structure", "Benefit / Protection"],
          rows: [
            ["Delivery Fee Share", "95% Single / R20 Batched Base", "0% Paystack fee; R20/order batched base (R5 base diff + 5% to Platform)"],
            ["Cash-on-Delivery (COD)", "Collect 100% Cash at Door", "5% logistics fee + R5/order batched base share netted on Thursday EFT CSV"],
            ["Batch Multi-Order Runs", "Up to 3 batched orders / run", "R20.00 base/order + extra km; 1km pickup / 2.5km drop radius"],
            ["Customer Tips", "85% to Driver", "15% platform tip processing fee retained"],
            ["Weekly Settlement", "Thursday 23:59 CAT Cutoff", "Friday Capitec EFT clearing directly to driver bank account"]
          ]
        }
      },
      {
        heading: "3. Operating Freedom, Contractor Status & Safety Features",
        content: [
          "Crave drivers operate strictly as independent contractors—never employees—and enjoy top-tier platform safety:"
        ],
        bullets: [
          "Independent Contractor Tax Compliance: No PAYE, UIF, or SDL is withheld from driver payouts; contractors manage their own provisional/personal SARS obligations on net profits after fuel & vehicle expenses.",
          "Flexible Working Hours: Log in whenever you want. No mandatory shift locks or minimum hours.",
          "4-Digit Delivery PIN Verification: Every customer receives a 4-digit PIN required at handover, preventing fraudulent non-delivery claims.",
          "Vehicle Flexibility: Onboard using Motorcycles, Scooters, Bicycles (<= 3 km radius), or Cars with valid roadworthy licenses."
        ]
      },
      {
        heading: "4. Required Onboarding Documents",
        content: [
          "To complete verification and go live, applicants must upload the following into their secure Google Drive folder:"
        ],
        bullets: [
          "South African ID or Valid Passport with valid Work / Asylum / Refugee Permit.",
          "Valid Driver's License and PrDP (if applicable).",
          "Valid Vehicle License Disc and Proof of Vehicle Insurance.",
          "Proof of Bank Account (less than 3 months old).",
          "SARS Tax Registration Number.",
          "Certificate of Acceptability (COA) / Food Safety handling doc or HURU Background Check Link."
        ]
      }
    ]
  },
  merchant: {
    title: "CRAVE MERCHANT PARTNER BUSINESS PROPOSAL",
    subtitle: "Restaurant & Food Outlet Growth, Direct Subaccount & Delivery Expansion Plan",
    tier: "Independent Merchant & Single Outlet Tier",
    targetAudience: "Restaurants, Cafes, Bakeries, Fast Food Outlets, Dark Kitchens & Informal Eateries",
    sections: [
      {
        heading: "1. Executive Summary & Partnership Vision",
        content: [
          "The Crave Merchant Partnership empowers local food businesses to scale online ordering while keeping 100% of their original menu food revenue (less only the agreed 35% Paystack fee share on online transactions). Commission is added transparently on top of original menu prices so your kitchen never suffers hidden margin erosion.",
          "Online orders settle directly to your verified Paystack Subaccount, backed by automated 60-second late-payment webhook verification, duplicate multi-charge refund protection, and transparent SARS-compliant agency accounting."
        ]
      },
      {
        heading: "2. Unified Commission Structure & Logistics Models",
        content: [
          "All kitchens operate under one transparent, unified commission & customer fee structure added on top of original menu item prices:"
        ],
        bullets: [
          "Unified Merchant Commission Tiers: Basic Tier (7% Commission, 2 free ad banners/mo), Silver Tier (8% Commission, 4 free ad banners/mo), Gold Tier (9% Commission, 10 free ad banners/mo), and Owner Special Tier (5.0%–6.9% custom rate, 2 free ad banners/mo). Paid menu Extras & Add-ons carry a flat 10% platform markup.",
          "Unified Customer Service Fee & Full Delivery Fees: Customers pay R2.70 on food subtotals under R50.00 or R3.00 on subtotals of R50.00+ plus full Owner-configured delivery fees (no customer delivery or batch discounts).",
          "In-House Drivers & Bicycle Fallback: Kitchens using In-House Drivers pay 0% platform cut on delivery fees of R10.00 or less, and 5% only on delivery fees exceeding R10.00. Bicycle-only kitchens exceeding 3.0 km automatically escalate to the platform courier fleet.",
          "100% Platform-Absorbed Payment Gateway Fees: Paystack gateway fees (2.0% + R0 + 15% VAT on Ozow/Capitec EFT) are 100% absorbed by The Crave platform across all tiers (0% charged to Restaurants)."
        ],
        table: {
          headers: ["Merchant Tier", "Commission (On Top)", "Free Ad Banners", "Customer Delivery Pricing", "Service Fee"],
          rows: [
            ["Basic Tier", "7.0% (+10% Extras)", "2 Banners / mo", "Full Delivery Fee (No Discounts)", "R2.70 (<R50) / R3.00 (>=R50)"],
            ["Silver Tier", "8.0% (+10% Extras)", "4 Banners / mo", "Full Delivery Fee (No Discounts)", "R2.70 (<R50) / R3.00 (>=R50)"],
            ["Gold Tier", "9.0% (+10% Extras)", "10 Banners / mo", "Full Delivery Fee (No Discounts)", "R2.70 (<R50) / R3.00 (>=R50)"],
            ["Owner Special Tier", "5.0% - 6.9% (+10% Extras)", "2 Banners / mo", "Full Delivery Fee (No Discounts)", "R2.70 (<R50) / R3.00 (>=R50)"]
          ]
        }
      },
      {
        heading: "3. Background Order Batching & Financial Protections",
        content: [
          "Partner restaurants benefit from our synchronized 5-minute background batching engine designed to consolidate courier runs and boost fulfillment efficiency without customer-facing timers or delivery/commission discounts:",
          "When additional orders from nearby customers are batched onto a single courier trip within the silent 5-minute background window, customers pay full delivery fees (no discounts) and drivers earn a R20.00/order batched base fee while keeping original kitchen menu earnings 100% intact."
        ],
        bullets: [
          "1. Gold & Silver Priority Visibility: Higher tiers unlock prime marketplace placement and up to 10 free promotional ad banners per month.",
          "2. Preserved Menu Margins: Because commissions (5%–9% and 10% Extras) are added on top of your original menu prices and The Crave absorbs 100% of Paystack processing fees, your kitchen retains 100% of its original food value.",
          "3. Paystack Subaccount Split & Duplicate Charge Protection: Food earnings route directly to your Paystack subaccount. If a customer intentionally or accidentally double-pays via late bank approvals and requests a duplicate refund, the platform logs a merchant subaccount ledger adjustment (`pendingRefundDebt`) so neither the merchant nor platform suffers net losses.",
          "4. Independent SARS Tax Compliance: Each restaurant declares its own food sales revenue to SARS; The Crave acts solely as marketplace agent and declares only its commission, service fee, and logistics fee shares (5% cut + R5/order batched base retention)."
        ],
        table: {
          headers: ["Settlement Component", "Platform Allocation", "Restaurant Allocation", "Notes"],
          rows: [
            ["Original Menu Food Value", "0% (Pass-through)", "100% to Merchant Subaccount", "Declared on Merchant SARS Return"],
            ["Commission Markup (5%-9% / 10% Extras)", "100% Platform Revenue", "Added on top of menu", "Declared on Platform SARS Return"],
            ["Paystack Gateway Fee (2% + VAT)", "100% Absorbed by Platform", "0% Deducted from Subaccount", "0% charged to Restaurants & Drivers"],
            ["In-House Delivery Fee", "0% (<=R10) / 5% (>R10)", "100% (<=R10) / 95% (>R10)", "Direct merchant delivery payout"]
          ]
        }
      },
      {
        heading: "4. Operational Advantages & Payment Recovery",
        content: [
          "The Crave platform includes advanced merchant and payment resilience tools built for South African kitchens:"
        ],
        bullets: [
          "Automatic 60s Late Webhook Recovery: If a customer's bank approves a Paystack payment slightly after the popup window shows a failure, our server webhook verifies and places the order automatically with an Expo push alert.",
          "Background Batching Toggle: Slow-cooking restaurants can turn off the silent 5-minute background batching window while keeping manual portal batching active.",
          "Kitchen Special Request & Allergy Alerts: Prominent allergy note banner highlights customer dietary needs directly on kitchen order tickets.",
          "4-Digit Delivery PIN Handover: Drivers verify customer 4-digit PINs at drop-off, eliminating chargeback disputes."
        ]
      },
      {
        heading: "5. Onboarding Requirements & Payout Terms",
        content: [
          "Online settlements route via Paystack subaccounts and weekly reconciliation statements. Onboarding requires:"
        ],
        bullets: [
          "CIPC Business Registration and Owner ID.",
          "Municipal Health & Food Safety Permit (Certificate of Acceptability).",
          "Business Bank Account Confirmation Letter for Paystack Subaccount setup.",
          "SARS Tax Clearance / VAT Registration (if registered).",
          "Original menu pricing and high-resolution food images."
        ]
      }
    ]
  },
  franchise: {
    title: "CRAVE FRANCHISE ENTERPRISE BUSINESS PROPOSAL",
    subtitle: "Multi-Outlet Chain & Master Franchise Logistics Infrastructure",
    tier: "Enterprise Franchise & Multi-Branch Group Tier",
    targetAudience: "Franchise Groups, Multi-Location Chains, Commercial Food Brands & Master Licensees",
    sections: [
      {
        heading: "1. Executive Summary & Enterprise Solution",
        content: [
          "The Crave Franchise Enterprise Partnership is built specifically for multi-outlet restaurant chains requiring centralized brand administration combined with localized store management. Our platform allows franchise headquarters to control unified menus, pricing models, and brand assets while empowering individual store managers with dedicated portal access.",
          "Franchise outlets operate seamlessly on our unified commission architecture (7% Basic, 8% Silver, 9% Gold, or 5.0%–6.9% Owner Special Corporate Tier, plus 10% on Extras) added on top of original menu prices, with direct Paystack subaccount routing per branch."
        ]
      },
      {
        heading: "2. Enterprise Features & Multi-Outlet Architecture",
        content: [
          "Key enterprise capabilities engineered for franchise operators:"
        ],
        bullets: [
          "Headquarters Master Portal: Centralized dashboard to broadcast menu updates, promotional pricing, and brand standards across all outlets simultaneously.",
          "Individual Branch Portals: Store-level access for live order fulfillment, branch-specific prep time adjustments, and local staff management.",
          "Franchise Simulation & Audit Controls: Enterprise admins can switch into any outlet portal with 1-click to inspect real-time metrics, order queues, and performance.",
          "Unified Corporate Commission & Service Fees: Negotiated corporate commission rates (5.0%–6.9% Owner Special or 7%–9% Standard Tiers + 10% Extras) paired with unified R2.70 (<R50) / R3.00 (>=R50) customer service fees and 100% platform-absorbed Paystack fees."
        ],
        table: {
          headers: ["Feature Module", "Enterprise Scope", "Operational Impact"],
          rows: [
            ["Master HQ Portal", "All Outlets Network", "1-Click menu & price synchronization"],
            ["Branch Portals", "Individual Store Locations", "Autonomous kitchen order execution"],
            ["Corporate Commission", "5.0% - 9.0% (+10% Extras)", "Commission added on top of original menu prices"],
            ["Paystack Subaccounts", "Per-Branch Direct Splits", "100% platform-absorbed gateway fees & SARS agency separation"]
          ]
        }
      },
      {
        heading: "3. Background Batching & Financial Reconciliation",
        content: [
          "Franchise outlets benefit from our intelligent 5-minute background batching engine and automated payment reconciliation:",
          "Multi-order batching runs silently in the background (hidden from customers, zero customer discounts) to consolidate deliveries within tight regional radii while routing the R5.00/order batched base retention to the platform."
        ],
        bullets: [
          "1. Unified Transparent Pricing: Customers pay unified R2.70 (<R50) / R3.00 (>=R50) service fees and full delivery fees across all franchise outlets with zero promotional or batch delivery fee discounts.",
          "2. 100% Platform-Absorbed Paystack Fees: Every branch pays 0% of Paystack gateway costs (2.0% + VAT on Ozow/Capitec) and Drivers also pay 0%.",
          "3. Duplicate Charge & Ledger Protection: Automated 60-second late Paystack webhook verification detects multi-charge duplicates and safeguards branch settlements via transparent `pendingRefundDebt` ledger offsets when duplicates are refunded.",
          "4. Consolidated Agency Tax Reporting: Branch food settlements are strictly separated from platform fees so both Franchise HQ and The Crave file clean, accurate SARS VAT & Income Tax returns."
        ],
        table: {
          headers: ["Franchise Tier", "Commission (On Top)", "Free Ad Banners", "Customer Delivery Pricing"],
          rows: [
            ["Owner Special Corporate", "5.0% - 6.9% (+10% Extras)", "2 Banners / mo", "Full Delivery Fee (No Discounts)"],
            ["Franchise Basic Tier", "7.0% (+10% Extras)", "2 Banners / mo", "Full Delivery Fee (No Discounts)"],
            ["Franchise Silver Tier", "8.0% (+10% Extras)", "4 Banners / mo", "Full Delivery Fee (No Discounts)"],
            ["Franchise Gold Tier", "9.0% (+10% Extras)", "10 Banners / mo", "Full Delivery Fee (No Discounts)"]
          ]
        }
      },
      {
        heading: "4. Fleet Dispatch, Batching & Freshness Guarantees",
        content: [
          "Our smart delivery algorithms protect your brand's food quality standards:"
        ],
        bullets: [
          "Strict 1km Perimeter Constraint: Couriers are only assigned batch add-ons if they are within 1km of your store, preventing cold food delays.",
          "2.5km Separation Limit: Drop-off points in a batch are strictly constrained to avoid wide geographic detours.",
          "3-Order Batch Car Escalation: High-volume 3-order batches automatically prioritize enclosed vehicle dispatchers first.",
          "Real-Time Fleet Tracking: Live GPS tracking for HQ and customers from kitchen collection to doorstep PIN verification."
        ]
      },
      {
        heading: "5. Onboarding Process & Corporate Agreement",
        content: [
          "Enterprise onboarding includes dedicated account management and technical menu ingestion:"
        ],
        bullets: [
          "Master Franchise Agreement / CIPC Corporate Registration.",
          "Branch Location Directory with addresses and health permits.",
          "Corporate / Branch Bank Account Details for Paystack Subaccount routing.",
          "SARS Tax Compliance Certificates."
        ]
      }
    ]
  }
};

export const ADMIN_BUSINESS_PLAN = {
  title: "THE CRAVE - COMPREHENSIVE BUSINESS PLAN & MARKETPLACE BUSINESS MODEL",
  subtitle: "Strategic Blueprint, Fee-Only Unit Economics, Algorithmic Logistics & SARS Agency Model",
  version: "v2026.2 - Official Executive Documentation",
  sections: [
    {
      heading: "1. Executive Summary & Company Profile",
      content: [
        "The Crave is a fee-only food delivery marketplace and logistics coordination platform operating in South Africa. The platform connects diners with local restaurants, dark kitchens, informal eateries, and franchise chains through an independent contractor courier fleet.",
        "By combining unified merchant commission tiers added on top of original menu prices (7% Basic, 8% Silver, 9% Gold, 5%–6.9% Owner Special, plus 10% Extras), unified customer service fees (R2.70 < R50 / R3.00 >= R50), a 5% platform logistics fee on delivery (95% retained by drivers), a 15% tip processing fee (85% to drivers), and 100% platform-absorbed Paystack processing fees (0% deducted from merchants or drivers), The Crave eliminates legacy 25%–35% aggregator commissions while maintaining high-margin platform sustainability."
      ]
    },
    {
      heading: "2. Target Market & Competitive Landscape",
      content: [
        "The South African online food delivery sector continues expanding across metropolitan and township nodes. The Crave serves three aligned stakeholder segments:"
      ],
      bullets: [
        "Consumers (Diners): Pay transparent R2.70 / R3.00 service fees and full Owner-configured delivery fees without hidden menu cuts or discount timers.",
        "Merchants (Restaurants, Franchises & Informal Kitchens): Retain 100% of original menu value (0% Paystack fee deducted) across unified 5%–9% tiers (+10% Extras) via direct Paystack subaccount settlements.",
        "Couriers (Independent Contractors - SARS 3616): Earn 95% of Owner-configured single-order delivery fees (or 95% of a R20.00/order batched base fee + extra distance pay, with the R5.00 base difference going to the platform) and 85% of customer tips with 0% Paystack fee deductions and weekly Thursday cutoff / Friday Capitec EFT payouts."
      ]
    },
    {
      heading: "3. Marketplace Fee-Only Revenue & Agency Accounting Model",
      content: [
        "Under Principal vs. Agency accounting rules (and SARS VAT / Corporate Income Tax principles), The Crave does NOT recognize restaurant food sales or independent contractor driver earnings as platform turnover. Earned platform revenue consists strictly of four platform fee streams:"
      ],
      bullets: [
        "1. Merchant Commission Markup: Added on top of original menu prices — 7% Basic, 8% Silver, 9% Gold, or 5.0%–6.9% Owner Special, plus 10% on menu Extras/Add-ons.",
        "2. Customer Service Fees: R2.70 on baskets under R50.00 or R3.00 on baskets R50.00+ (plus any small-order fee), applied uniformly across delivery and collection orders.",
        "3. Logistics & Batched Base Retention: 5% platform logistics fee on platform-fleet delivery fees plus the R5.00/order batched base difference when drivers earn the R20.00 batched base fee (including COD fees netted against Thursday EFT CSV payouts), and 5% on in-house delivery fees exceeding R10.00 (0% if <= R10.00).",
        "4. Tip Processing Fee: 15% platform fee on digital customer tips (85% paid directly to the independent contractor driver)."
      ],
      table: {
        headers: ["Revenue / Pass-Through Stream", "Platform Share", "Agency Pass-Through (Excluded from SARS Turnover)"],
        rows: [
          ["Original Menu Food Value", "0% (Direct Subaccount / COD)", "100% to Merchant (Merchant declares to SARS)"],
          ["Commission & Extras Markup", "5%-9% Menu + 10% Extras", "0% (100% Platform Earned Revenue)"],
          ["Customer Service Fee", "R2.70 (<R50) / R3.00 (>=R50)", "0% (100% Platform Earned Revenue)"],
          ["Platform Fleet Delivery Fee", "5% Logistics Cut (+ R5/order Batched Base)", "95% (R20 Base on Batched) to Contractor Driver (#2010 / SARS 3616)"],
          ["Customer Driver Tip", "15% Tip Fee", "85% to Contractor Driver (#2010 / SARS 3616)"]
        ]
      }
    },
    {
      heading: "4. Algorithmic Logistics, Payment Recovery & Operating Rules",
      content: [
        "The Crave logistics and payment engines enforce strict operational controls to guarantee meal quality, payment reliability, and financial integrity:"
      ],
      bullets: [
        "5-Minute Background Batching Window: Nearby customer orders from the same restaurant group silently within 5 minutes in the background (hidden from customers, zero discounts; disabled for slow-cooking kitchens), subject to 1.0 km store radius and 2.5 km drop-off separation limits.",
        "Automatic 60s Late Paystack Webhook Verification: Failed client payment popups display an interactive wait notice while our server webhook monitors delayed bank approvals for 60 seconds, placing qualifying late orders automatically and triggering Expo push notifications.",
        "Multi-Charge Duplicate Refund Recovery: Unintentional duplicate Paystack charges are surfaced to customers; requested refunds deduct from the merchant's Paystack subaccount balance (`pendingRefundDebt`) on future payouts so neither merchant nor platform incurs loss.",
        "4-Digit Delivery PIN & Bicycle Fallback: Every handover requires a 4-digit PIN, and bicycle-only kitchens over 3.0 km escalate to motorized platform couriers."
      ]
    },
    {
      heading: "5. Unit Economics Breakdown (Representative ZAR 150 Original Menu Order — 8% Silver Tier)",
      content: [
        "Illustrative fee-only unit economics on a ZAR 150.00 original menu order with R25.00 delivery fee and R10.00 tip paid online via Ozow/Capitec EFT (2.0% + 15% VAT Paystack rate):"
      ],
      table: {
        headers: ["Financial Line Item", "Online Order (ZAR)", "Accounting & Tax Treatment"],
        rows: [
          ["Original Menu Food Value (Pass-Through)", "R 150.00", "Direct to Merchant Paystack Subaccount (Excluded)"],
          ["Merchant Commission (8% Silver On Top)", "R 12.00", "Platform Earned Revenue (SARS Taxable)"],
          ["Customer Service Fee (>= R50)", "R 3.00", "Platform Earned Revenue (SARS Taxable)"],
          ["5% Cut on R25.00 Delivery Fee (Single)", "R 1.25", "Platform Earned Revenue (95% / R23.75 to Driver; Batched: R6.00 to Platform / R19.00 to Driver)"],
          ["15% Cut on R10.00 Customer Tip", "R 1.50", "Platform Earned Revenue (85% / R8.50 to Driver #2010)"],
          ["Total Platform Earned Revenue", "R 17.75", "100% Basis for R1M VAT Threshold & Corp Tax"],
          ["Platform 100% Paystack Fee Cost", "-R 4.60", "Deductible Gateway Expense (0% Merchant / 0% Driver)"],
          ["Net Platform Contribution / Order", "R 13.15", "74.1% Net Platform Fee Margin"]
        ]
      }
    },
    {
      heading: "6. Operational Risk, Independent Contractors & SARS Regulatory Compliance",
      content: [
        "The Crave enforces unified accounting and statutory tax boundaries across South Africa:"
      ],
      bullets: [
        "Principal vs. Agency SARS Turnover: Only Platform Earned Revenue (commissions, service fees, 5% delivery cuts + R5/order batched base retention, and 15% tip fees) counts toward the SARS R1,000,000 VAT registration threshold, Output VAT (15%), and Corporate Income Tax (27%).",
        "Independent Contractor Drivers (#2010 / SARS Code 3616): Drivers are independent contractors — 0% PAYE, UIF, or SDL applies. EMP201 payroll taxes apply strictly to internal salaried platform employees (#2020).",
        "Municipal COA, POPIA & HURU/PrDP Vetting: All kitchens submit R638 COAs; drivers undergo PrDP/roadworthy & criminal background checks archived in secure Google Drive repositories."
      ]
    }
  ]
};

// Generate PDF for Proposal or Business Plan
export const generatePdfDocument = async (
  type: 'proposal' | 'business_plan', 
  proposalKey?: 'driver' | 'merchant' | 'franchise',
  planType?: 'executive' | 'master'
) => {
  const doc = new jsPDF('p', 'mm', 'a4');
  const logoDataUrl = await getLogoDataUrl();

  const data = type === 'proposal' && proposalKey 
    ? PROPOSALS[proposalKey] 
    : (planType === 'master' ? COMPREHENSIVE_MASTER_BUSINESS_PLAN : ADMIN_BUSINESS_PLAN);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  let y = margin;

  // Colors
  const primaryOrange = [245, 130, 32]; // #f58220
  const darkBg = [47, 47, 47]; // #2f2f2f
  const textDark = [30, 30, 30];
  const textMuted = [100, 100, 100];

  // Helper: Header Banner
  const renderHeader = () => {
    // Top bar background
    doc.setFillColor(darkBg[0], darkBg[1], darkBg[2]);
    doc.rect(0, 0, pageWidth, 28, 'F');

    // Logo image if available
    if (logoDataUrl) {
      try {
        doc.addImage(logoDataUrl, 'PNG', margin, 4, 38, 20);
      } catch {
        // Fallback text logo
        doc.setTextColor(255, 255, 255);
        doc.setFont('Helvetica', 'bold');
        doc.setFontSize(16);
        doc.text('THE CRAVE', margin, 18);
      }
    } else {
      doc.setTextColor(255, 255, 255);
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(16);
      doc.text('THE CRAVE', margin, 18);
    }

    // Subtitle in header
    doc.setTextColor(primaryOrange[0], primaryOrange[1], primaryOrange[2]);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('OFFICIAL PLATFORM DOCUMENTATION', pageWidth - margin, 12, { align: 'right' });

    doc.setTextColor(200, 200, 200);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8);
    doc.text('thecrave.co.za | South Africa', pageWidth - margin, 18, { align: 'right' });

    y = 36;
  };

  // Helper: Footer
  const renderFooter = (pageNum: number, totalPages: number) => {
    doc.setPage(pageNum);
    doc.setDrawColor(220, 220, 220);
    doc.setLineWidth(0.3);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);

    doc.setTextColor(textMuted[0], textMuted[1], textMuted[2]);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`The Crave Logistics & Food Marketplace © 2026 | Confidential`, margin, pageHeight - 6);
    doc.text(`Page ${pageNum} of ${totalPages}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
  };

  renderHeader();

  // Document Title Banner
  const titleText = (data as any).title || (data as any).documentTitle || "THE CRAVE - BUSINESS PLAN";
  const subtitleText = (data as any).subtitle || "";

  const splitTitle = doc.splitTextToSize(titleText, contentWidth - 10);
  const splitSubtitle = doc.splitTextToSize(subtitleText, contentWidth - 10);

  const bannerHeight = 10 + splitTitle.length * 5 + (splitSubtitle.length > 0 ? splitSubtitle.length * 4 + 2 : 0);

  doc.setFillColor(248, 249, 250);
  doc.roundedRect(margin, y, contentWidth, bannerHeight, 3, 3, 'F');
  doc.setDrawColor(230, 230, 230);
  doc.roundedRect(margin, y, contentWidth, bannerHeight, 3, 3, 'D');

  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(splitTitle, margin + 5, y + 6);

  if (splitSubtitle.length > 0) {
    doc.setTextColor(primaryOrange[0], primaryOrange[1], primaryOrange[2]);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(splitSubtitle, margin + 5, y + 6 + splitTitle.length * 5);
  }

  y += bannerHeight + 6;

  // Sections
  for (const section of data.sections) {
    // Check page overflow
    if (y > pageHeight - 35) {
      doc.addPage();
      renderHeader();
    }

    const headingText = section.heading || '';
    const splitHeading = doc.splitTextToSize(headingText, contentWidth - 10);

    // Section Heading Accent Bar
    doc.setFillColor(primaryOrange[0], primaryOrange[1], primaryOrange[2]);
    doc.rect(margin, y, 3, Math.max(8, splitHeading.length * 5), 'F');

    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(splitHeading, margin + 6, y + 5);
    y += Math.max(10, splitHeading.length * 5 + 4);

    // Paragraph Content
    doc.setTextColor(60, 60, 60);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(9);

    for (const para of section.content) {
      if (!para) continue;
      const splitText = doc.splitTextToSize(para, contentWidth);
      if (y + splitText.length * 4.5 > pageHeight - 20) {
        doc.addPage();
        renderHeader();
      }
      doc.text(splitText, margin, y);
      y += splitText.length * 4.5 + 2;
    }

    // Bullets if present
    if (section.bullets && section.bullets.length > 0) {
      for (const bullet of section.bullets) {
        if (!bullet) continue;
        const splitBullet = doc.splitTextToSize(`• ${bullet}`, contentWidth - 4);
        if (y + splitBullet.length * 4.5 > pageHeight - 20) {
          doc.addPage();
          renderHeader();
        }
        doc.text(splitBullet, margin + 4, y);
        y += splitBullet.length * 4.5 + 2.5;
      }
    }

    // Table if present
    if (section.table) {
      y += 2;
      const headers = section.table.headers;
      const rows = section.table.rows;
      const colWidth = contentWidth / headers.length;

      // Table Header Row
      if (y + 10 > pageHeight - 20) {
        doc.addPage();
        renderHeader();
      }

      doc.setFillColor(darkBg[0], darkBg[1], darkBg[2]);
      doc.rect(margin, y, contentWidth, 7, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('Helvetica', 'bold');
      doc.setFontSize(8);

      headers.forEach((h, idx) => {
        const headerText = h ? String(h) : '';
        const truncatedHeader = headerText.length > 25 ? headerText.substring(0, 22) + '...' : headerText;
        doc.text(truncatedHeader, margin + idx * colWidth + 3, y + 5);
      });
      y += 7;

      // Table Data Rows
      doc.setFont('Helvetica', 'normal');
      doc.setFontSize(8);

      rows.forEach((row, rowIdx) => {
        if (y + 7 > pageHeight - 20) {
          doc.addPage();
          renderHeader();
        }

        if (rowIdx % 2 === 0) {
          doc.setFillColor(245, 245, 245);
          doc.rect(margin, y, contentWidth, 7, 'F');
        } else {
          doc.setFillColor(255, 255, 255);
          doc.rect(margin, y, contentWidth, 7, 'F');
        }

        doc.setDrawColor(230, 230, 230);
        doc.rect(margin, y, contentWidth, 7, 'D');

        doc.setTextColor(40, 40, 40);
        row.forEach((cell, colIdx) => {
          const cellStr = cell != null ? String(cell) : '';
          const truncated = cellStr.length > 35 ? cellStr.substring(0, 32) + '...' : cellStr;
          doc.text(truncated, margin + colIdx * colWidth + 3, y + 5);
        });
        y += 7;
      });

      y += 4;
    }

    y += 4; // spacing between sections
  }

  // Footer for all pages
  const totalPages = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    renderFooter(i, totalPages);
  }

  // Save PDF file
  const filename = type === 'proposal' && proposalKey
    ? `Crave_${proposalKey.toUpperCase()}_Partnership_Proposal.pdf`
    : (planType === 'master' 
        ? `Crave_Master_Enterprise_Business_Plan_40Page.pdf` 
        : `Crave_Admin_Business_Plan_And_Model.pdf`);

  doc.save(filename);
};

// Generate DOCX Document for Admin Business Plan & Business Model
export const generateDocxBusinessPlan = async (planType?: 'executive' | 'master') => {
  const data = planType === 'master' ? COMPREHENSIVE_MASTER_BUSINESS_PLAN : ADMIN_BUSINESS_PLAN;

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [
          // Title
          new Paragraph({
            text: ('title' in data ? (data as any).title : (data as any).documentTitle) || "THE CRAVE - BUSINESS PLAN & MARKETPLACE BUSINESS MODEL",
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.CENTER,
            spacing: { after: 100 }
          }),
          new Paragraph({
            text: data.subtitle || "Strategic Blueprint, Unit Economics, Algorithmic Logistics & Financial Model",
            heading: HeadingLevel.HEADING_3,
            alignment: AlignmentType.CENTER,
            spacing: { after: 300 }
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: `${data.version || 'Official Document'} | South Africa © 2026`,
                italics: true,
                size: 18,
                color: "888888"
              })
            ],
            alignment: AlignmentType.CENTER,
            spacing: { after: 400 }
          }),

          // Content Sections
          ...data.sections.flatMap((section) => {
            const elements: any[] = [];

            // Section Heading
            elements.push(
              new Paragraph({
                text: section.heading,
                heading: HeadingLevel.HEADING_2,
                spacing: { before: 300, after: 150 }
              })
            );

            // Content Paragraphs
            section.content.forEach((p) => {
              elements.push(
                new Paragraph({
                  children: [new TextRun({ text: p, size: 22 })],
                  spacing: { after: 120 }
                })
              );
            });

            // Bullets
            if (section.bullets) {
              section.bullets.forEach((b) => {
                elements.push(
                  new Paragraph({
                    children: [
                      new TextRun({ text: "• ", bold: true, color: "F58220" }),
                      new TextRun({ text: b, size: 20 })
                    ],
                    spacing: { after: 80 },
                    indent: { left: 360 }
                  })
                );
              });
            }

            // Table
            if (section.table) {
              const tableRows = [
                // Header Row
                new TableRow({
                  children: section.table.headers.map(
                    (h) =>
                      new TableCell({
                        children: [
                          new Paragraph({
                            children: [new TextRun({ text: h, bold: true, color: "FFFFFF", size: 20 })],
                            alignment: AlignmentType.LEFT
                          })
                        ],
                        shading: { fill: "2F2F2F" },
                        width: { size: 100 / section.table!.headers.length, type: WidthType.PERCENTAGE }
                      })
                  )
                }),
                // Data Rows
                ...section.table.rows.map(
                  (r, rIdx) =>
                    new TableRow({
                      children: r.map(
                        (cell) =>
                          new TableCell({
                            children: [
                              new Paragraph({
                                children: [new TextRun({ text: cell, size: 18 })]
                              })
                            ],
                            shading: { fill: rIdx % 2 === 0 ? "F8F9FA" : "FFFFFF" },
                            borders: {
                              top: { style: BorderStyle.SINGLE, size: 1, color: "E0E0E0" },
                              bottom: { style: BorderStyle.SINGLE, size: 1, color: "E0E0E0" },
                              left: { style: BorderStyle.SINGLE, size: 1, color: "E0E0E0" },
                              right: { style: BorderStyle.SINGLE, size: 1, color: "E0E0E0" }
                            }
                          })
                      )
                    })
                )
              ];

              elements.push(
                new Table({
                  rows: tableRows,
                  width: { size: 100, type: WidthType.PERCENTAGE }
                })
              );
            }

            return elements;
          })
        ]
      }
    ]
  });

  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = planType === 'master' 
    ? `Crave_Master_Enterprise_Business_Plan_40Page.docx` 
    : `Crave_Admin_Business_Plan_And_Model.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};
