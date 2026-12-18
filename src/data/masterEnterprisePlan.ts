export interface BusinessPlanData {
  companyName: string;
  documentTitle: string;
  subtitle: string;
  version: string;
  targetAudience: string;
  date: string;
  sections: {
    chapterNumber: string;
    heading: string;
    content: string[];
    bullets?: string[];
    table?: { headers: string[]; rows: string[][] };
  }[];
}

export const COMPREHENSIVE_MASTER_BUSINESS_PLAN: BusinessPlanData = {
  companyName: "The Crave Logistics & Marketplace (Pty) Ltd",
  documentTitle: "FULL-LENGTH MASTER ENTERPRISE BUSINESS PLAN & INVESTMENT PROSPECTUS (40-PAGE EDITION)",
  subtitle: "Comprehensive 5-Year Strategic Blueprint, Algorithmic Logistics Architecture, Fee-Only Unit Economics & SARS Agency Framework",
  version: "v2026.5 - Master Investor & Regulatory Edition",
  targetAudience: "Venture Capital Investors, Franchise Directors, Banking Institutions & Strategic Partners",
  date: "July 2026",
  sections: [
    {
      chapterNumber: "01",
      heading: "1. Executive Summary & Investment Opportunity",
      content: [
        "The Crave Logistics & Marketplace (Pty) Ltd ('The Crave') is an advanced, algorithmically powered food delivery marketplace and hyper-local logistics infrastructure engineered specifically for the South African commercial food sector. Operating across metropolitan hubs and growing township/suburban nodes, The Crave bridges restaurant profitability with consumer affordability.",
        "Traditional food delivery platforms in South Africa have historically imposed unsustainably high commissions (25% to 35%) on restaurant partners while burdening couriers with opaque deductions. The Crave solves these structural inefficiencies through a unified fee-only agency model: transparent merchant commissions added on top of original menu prices (7% Basic, 8% Silver, 9% Gold, 5%–6.9% Owner Special, plus 10% on menu Extras/Add-ons), unified R2.70 (<R50) / R3.00 (>=R50) customer service fees, 100% platform-absorbed Paystack processing fees (0% deducted from merchants or drivers), 95% delivery fee retention (5% platform logistics fee) and 85% tip retention (15% platform tip fee) for independent contractor couriers.",
        "Under strict Principal vs. Agency accounting, merchant subaccount settlements and independent contractor driver pass-throughs are excluded from Platform SARS Turnover, yielding exceptional capital efficiency and clean statutory tax governance as The Crave scales across South Africa."
      ],
      bullets: [
        "Core Market Opportunity: ZAR 18.5 Billion addressable food delivery market in South Africa with 18.4% projected CAGR through 2030.",
        "Differentiated Value Proposition: Merchants keep 100% of original menu food value (0% Paystack fee deduction); contractors keep 95% of delivery fees & 85% of tips with 0% Paystack fees.",
        "5-Year Platform Fee Revenue Target: Projected Gross Merchandise Value (GMV) of ZAR 480 Million+ with high-margin net platform fee earnings exceeding ZAR 52 Million by Year 5.",
        "Resilient FinTech Stack: Direct Paystack subaccount splits, automatic 60-second late payment webhook verification, and duplicate multi-charge merchant ledger reconciliation."
      ],
      table: {
        headers: ["Strategic Milestone", "Target Timeline", "Key Performance Indicator (KPI)", "Capital Allocated (ZAR)"],
        rows: [
          ["Phase I: Metropolitan Optimization", "Months 01 - 06", "50 Active Merchants, 200 Drivers, 12,000 Monthly Orders", "R 2,500,000"],
          ["Phase II: Franchise & Chain Expansion", "Months 07 - 18", "180 Active Outlets, 600 Drivers, 45,000 Monthly Orders", "R 6,000,000"],
          ["Phase III: National Coverage", "Months 19 - 36", "450 Active Outlets, 1,800 Drivers, 150,000 Monthly Orders", "R 12,500,000"],
          ["Phase IV: SADC Regional Rollout", "Months 37 - 60", "1,200 Active Outlets, 4,500 Drivers, 400,000 Monthly Orders", "R 25,000,000"]
        ]
      }
    },
    {
      chapterNumber: "02",
      heading: "2. Macroeconomic Context & South African Market Analysis",
      content: [
        "South Africa presents a unique macroeconomic landscape characterized by high urban density in key economic corridors (Gauteng, Cape Metropole, eThekwini), evolving consumer dining habits, and rapid smartphone adoption among middle-income households.",
        "Despite macroeconomic headwinds, consumer demand for delivered meals and dark kitchen options has surged. Traditional global platforms fail to adapt to local market realities such as load-shedding kitchen disruptions, bank approval latency during mobile checkout, fuel price volatility, and complex food safety regulations.",
        "The Crave's infrastructure is engineered for South African operating realities: offline-resilient order queues, automatic 60-second late Paystack webhook verification with Expo push alerts, localized radius protections, and hybrid online + Cash-on-Delivery (COD) settlement."
      ],
      bullets: [
        "Urban Population Concentration: 67.5% of South Africa's population resides in urban zones, generating concentrated demand clusters.",
        "Mobile Penetration: Smartphone penetration exceeds 82% in urban centers, making mobile app ordering and instant EFT/Capitec Pay primary checkout drivers.",
        "Dark Kitchen Growth: Virtual kitchen brands and delivery-only formats have expanded by 34% YoY, requiring scalable platform dispatch.",
        "Contractor Empowerment Impact: Independent contractor courier partnerships (SARS Code 3616) create direct flexible income opportunities without employment friction."
      ]
    },
    {
      chapterNumber: "03",
      heading: "3. Competitive Intelligence & Market Positioning",
      content: [
        "The South African quick-service food delivery sector is currently contested by international aggregators and legacy logistics operators whose high commissions squeeze restaurant profitability.",
        "Uber Eats and Mr D Food impose legacy 25–30% commissions deducted directly from merchant menu prices, forcing inflated menu markups. Legacy dispatch models also deduct hidden charges or delay settlements.",
        "The Crave positions itself as the 'Transparent Fee-Only & Agency Marketplace'—adding unified 7% Basic, 8% Silver, 9% Gold, or 5%–6.9% Owner Special commissions (+10% Extras) on top of original menu prices, charging R2.70 (<R50) / R3.00 (>=R50) customer service fees, absorbing 100% of Paystack gateway costs at the platform level, and routing 95% of delivery fees & 85% of tips to independent contractor drivers."
      ],
      table: {
        headers: ["Platform Attribute", "The Crave Marketplace", "Uber Eats", "Mr D Food", "Bolt Food"],
        rows: [
          ["Merchant Commission", "5.0%–9.0% Added On Top (+10% Extras)", "28% - 32% Deducted", "25% - 30% Deducted", "22% - 28% Deducted"],
          ["Customer Service Fee", "R2.70 (<R50) / R3.00 (>=R50)", "10%–15% Variable", "Variable Service Fee", "Variable Service Fee"],
          ["Smart Batching Window", "Silent 5-Min Background Window", "Ad-hoc / Manual", "Limited Batching", "Ad-hoc Dispatch"],
          ["Driver Pay & Tips", "95% Delivery Fee & 85% Tips (0% Paystack)", "Algorithmic Variable", "Algorithmic Variable", "Algorithmic Variable"],
          ["Handover PIN Security", "Mandatory 4-Digit PIN", "Optional / Inconsistent", "Inconsistent", "Inconsistent"],
          ["Paystack Settlement", "Direct Subaccounts (100% Platform Fee Coverage)", "Delayed Weekly Batch", "Delayed Weekly Batch", "Weekly Payout"]
        ]
      }
    },
    {
      chapterNumber: "04",
      heading: "4. Marketplace Fee-Only Business Model & Revenue Mechanics",
      content: [
        "The Crave operates a clean, auditable 4-stream fee-only monetization model aligned with Principal vs. Agency accounting standards.",
        "Food revenue settles directly to merchants via Paystack Subaccounts (or COD collection) and courier fees pass directly to independent contractors (#2010 / SARS 3616), leaving The Crave with pure, high-margin platform fee revenue:"
      ],
      bullets: [
        "1. Unified Merchant Commission Tiers (Added On Top of Original Menu Prices): 7% Basic (2 free ad banners/mo), 8% Silver (4 banners/mo), 9% Gold (10 banners/mo), and 5.0%–6.9% Owner Special (2 banners/mo), plus 10% on menu Extras & Add-ons. Paystack fees (2.0% + VAT on Ozow/Capitec) are 100% absorbed by the platform (0% charged to Restaurants).",
        "2. Unified Customer Service Fee & Full Delivery Pricing: R2.70 on baskets under R50.00 or R3.00 on baskets R50.00+ (plus any configured small-order fee), applied uniformly across all restaurants and collection orders, alongside full Owner-configured delivery fees with zero customer discounts.",
        "3. Logistics Fee Cuts & Batched Base Share: 5% platform logistics fee on single-order platform-fleet delivery fees; on batched runs, drivers earn a R20.00 base fee per order (less 5%) while the R5.00 base difference goes directly to the platform (offset alongside the 5% fee on COD Thursday EFT payouts). In-house delivery fees carry a 5% platform fee only above R10.00 (0% if <= R10.00).",
        "4. Tip Processing Fee (15%): 15% platform fee on digital customer tips, with 85% remitted directly to the independent contractor driver."
      ],
      table: {
        headers: ["Platform Revenue Stream", "Rate / Calculation Mechanism", "Agency Pass-Through Excluded", "Target % Platform Revenue"],
        rows: [
          ["Merchant Commission & Extras", "5%–9% On Top + 10% Extras", "100% Original Menu to Merchant Subaccount", "68.0%"],
          ["Customer Service Fee", "R2.70 (<R50) / R3.00 (>=R50)", "None (100% Platform Earned)", "17.0%"],
          ["Delivery & Tip Logistics Cuts", "5% Delivery + R5/order Batched Base + 15% Tips", "95% Delivery (R20 Base on Batched) + 85% Tips to Drivers (#2010)", "9.0%"],
          ["Featured Ad Placements", "Merchant Sponsored Banner Slots", "None (100% Platform Earned)", "6.0%"]
        ]
      }
    },
    {
      chapterNumber: "05",
      heading: "5. Algorithmic Logistics & Batching Engine Architecture",
      content: [
        "At the technological heart of The Crave is its Algorithmic Batch Dispatch Engine (ABDE). Traditional dispatch models evaluate order routing sequentially, leading to courier fragmentation and wasted kilometers.",
        "When the first diner places an order from a restaurant, a silent 5-minute background batch timer runs (hidden from customers, zero discounts; disabled for slow-cooking kitchens). Subsequent orders from nearby customers to the same kitchen group automatically into a consolidated delivery run, capping the driver's batched base fee at R20.00 per order and routing the R5.00 base difference to the platform.",
        "The batching engine enforces five non-negotiable operational invariants:"
      ],
      bullets: [
        "1. Silent 5-Minute Background Timer: Batch eligibility closes silently in the background 300 seconds after the anchor order is created.",
        "2. 1.0 km Perimeter Limit & Bicycle Escalation: Only couriers within 1.0 km of the pickup store qualify for add-ons; bicycle-only orders exceeding 3.0 km automatically escalate to motorized platform couriers.",
        "3. 2.5 km Drop Separation Constraint: Customer drop-off locations within a batch must be within 2.5 km of each other.",
        "4. Vehicle Capacity Escalation: 2-order batches assign to Motorbikes/Scooters; 3-order batches prioritize enclosed Car couriers.",
        "5. 4-Digit Handover PIN Verification: Completion requires the customer's unique 4-digit PIN, eliminating non-delivery disputes."
      ]
    },
    {
      chapterNumber: "06",
      heading: "6. Merchant Value Proposition & Franchise Multi-Outlet Architecture",
      content: [
        "Restaurants are the cornerstone of the food delivery ecosystem. The Crave restores restaurant profitability by adding commissions transparently on top of original menu prices rather than eating into kitchen food margins.",
        "Online food revenue routes directly to each kitchen's verified Paystack Subaccount, while weekly reconciliation handles any COD adjustments or duplicate refund offsets seamlessly.",
        "Multi-outlet franchise groups gain a centralized Headquarters Master Portal paired with autonomous store-level portals and 1-click simulation inspection."
      ],
      bullets: [
        "Central HQ Master Portal: Broadcast global menu updates, promotional pricing, and brand standards across 50+ stores simultaneously.",
        "Direct Paystack Subaccounts: Each branch receives its original food value automatically upon online payment settlement.",
        "Franchise Simulation Mode: Authorized franchise admins inspect live metrics, kitchen queues, and order compliance across any branch.",
        "Unified Corporate Tiers: 5.0%–6.9% Owner Special or 7%–9% Standard Tiers (+10% Extras) paired with 100% platform-absorbed Paystack fees."
      ]
    },
    {
      chapterNumber: "07",
      heading: "7. Independent Contractor Courier Framework (SARS 3616)",
      content: [
        "Couriers partner with The Crave strictly as independent logistics contractors (#2010 / SARS Code 3616)—never employees. No PAYE, UIF, or SDL payroll taxes are deducted from contractor payouts.",
        "Onboarding documents—including South African ID/Passport, Driver's License, PrDP permit, vehicle license disc, proof of bank account, and SARS tax number—are archived securely in Google Drive partner repositories.",
        "Drivers retain 95% of Owner-configured single-order delivery fees—or 95% of a R20.00/order base fee plus extra distance pay on batched runs (with the R5.00/order base difference retained by the platform)—and 85% of customer tips with 0% Paystack fee deductions, settled every Friday via Capitec EFT for trips finalized through the Thursday 23:59 CAT cutoff (net of COD platform fee offsets)."
      ],
      table: {
        headers: ["Driver Compensation Element", "Payout Rate / Value", "Tax & Settlement Rule"],
        rows: [
          ["Platform Delivery Fee Share", "95% Single / 95% of R20 Base on Batched", "Excluded from Platform SARS Turnover (#2010); R5 batched base diff to Platform"],
          ["Extra Distance Rate", "Owner Base (<=3km) + Per-KM (>3km)", "95% passes directly to Contractor Driver"],
          ["Cash-on-Delivery (COD) Trips", "100% Delivery Collected at Door", "5% Logistics Cut + R5/order Batched Base offset on Thursday CSV"],
          ["Digital Customer Tips", "85% Direct Payout (15% Tip Fee)", "0% Paystack fee deducted from driver"],
          ["Weekly Payout Schedule", "Thursday 23:59 CAT / Friday Capitec EFT", "Zero PAYE/UIF/SDL withholding (Independent Contractor)"]
        ]
      }
    },
    {
      chapterNumber: "08",
      heading: "8. Technology Architecture, Payment Recovery & Duplicate Ledger Control",
      content: [
        "The Crave runs on high-availability Cloud Run Node/Express containers, Firebase Firestore real-time databases, Expo Push Notifications, and Paystack enterprise split gateways.",
        "To eliminate bank-latency friction during checkout, The Crave implements an automated 60-second Paystack Webhook Recovery Pipeline and Multi-Charge Duplicate Refund Ledger.",
        "If a payment popup reports failure due to delayed bank authorization, customers see a transparent 60-second wait confirmation ('Okay' permanent dismissal), while our webhook verifies late approvals, places qualifying orders automatically, and dispatches Expo push alerts."
      ],
      bullets: [
        "Automatic 60s Late Webhook Recovery: Verifies delayed bank authorizations server-side (`charge.success`), prevents missed meals, and notifies customers via Expo push notifications.",
        "Multi-Charge Duplicate Detection & `pendingRefundDebt`: Detects unintentional duplicate charges on the same checkout intent, prompts the customer to request a duplicate refund, and recovers merchant subaccount splits via ledger debt offsets so neither merchant nor platform loses funds.",
        "Automated Paystack Split Payments: Routes original food value to merchant subaccounts while collecting platform fees cleanly.",
        "Google Drive & Accounting/SARS Engine: Automated ledger exports, 8-tab Google Sheets sync, and live SARS VAT/Income Tax/EMP201 reconciliation."
      ]
    },
    {
      chapterNumber: "09",
      heading: "9. Fee-Only Unit Economics & Order Margin Breakdown (ZAR 150 Order)",
      content: [
        "Unlike legacy models that artificially inflate platform revenue by counting pass-through food GMV, The Crave evaluates exact fee-only unit economics across a representative ZAR 150.00 original menu order (8% Silver Tier, R25.00 delivery fee, R10.00 tip, Ozow/Capitec 2.0% + 15% VAT):"
      ],
      table: {
        headers: ["Financial Line Item", "Single Online Order (ZAR)", "2-Order Batched Run (ZAR / order)", "Accounting Classification"],
        rows: [
          ["Original Menu Food Value", "R 150.00", "R 150.00", "Pass-Through to Merchant Subaccount (Excluded)"],
          ["Merchant Commission (8% Silver On Top)", "R 12.00", "R 12.00", "Platform Earned Revenue"],
          ["Customer Service Fee (>= R50)", "R 3.00", "R 3.00", "Platform Earned Revenue"],
          ["Platform Delivery Share (Full R25 Customer Fee)", "R 1.25 (5% cut; Driver R23.75)", "R 6.00 (R5 base diff + R1.00 5% cut; Driver R19.00)", "Platform Earned Revenue (Driver keeps 95% of R20 base)"],
          ["15% Platform Cut on R10 Tip", "R 1.50", "R 1.50", "Platform Earned Revenue (85% to Driver)"],
          ["Total Platform Earned Revenue", "R 17.75", "R 22.50", "100% Basis for SARS R1M VAT Threshold"],
          ["Platform 100% Paystack Gateway Cost", "-R 4.60", "-R 4.60", "Deductible OpEx (0% Merchant / 0% Driver)"],
          ["Net Platform Fee Profit / Order", "R 13.15 (74.1%)", "R 17.90 (79.6%)", "Clean Fee-Only Platform Contribution"]
        ]
      }
    },
    {
      chapterNumber: "10",
      heading: "10. 5-Year Financial Projections (Platform Fee-Only Revenue Basis)",
      content: [
        "Financial modeling strictly reflects The Crave's Principal vs. Agency platform fee revenue (excluding merchant food pass-throughs and driver contractor settlements) across South Africa's top 10 metropolitan municipalities:"
      ],
      table: {
        headers: ["Financial Metric (ZAR)", "Year 1 (2026)", "Year 2 (2027)", "Year 3 (2028)", "Year 4 (2029)", "Year 5 (2030)"],
        rows: [
          ["Monthly Orders (Year-End)", "15,000", "45,000", "120,000", "250,000", "450,000"],
          ["Annual Gross GMV Facilitated", "R 22,500,000", "R 74,250,000", "R 216,000,000", "R 480,000,000", "R 945,000,000"],
          ["Platform Earned Fee Revenue (~12%)", "R 2,700,000", "R 8,910,000", "R 25,920,000", "R 57,600,000", "R 113,400,000"],
          ["Paystack Gateway Cost (100% Platform)", "R 830,000", "R 2,630,000", "R 7,460,000", "R 16,310,000", "R 31,380,000"],
          ["Gross Platform Fee Profit", "R 1,870,000", "R 6,280,000", "R 18,460,000", "R 41,290,000", "R 82,020,000"],
          ["Operating Expenses & Salaried Staff (#2020)", "R 1,550,000", "R 4,100,000", "R 10,500,000", "R 21,200,000", "R 38,500,000"],
          ["EBITDA Margin (on Fee Revenue)", "R 320,000 (11.9%)", "R 2,180,000 (24.5%)", "R 7,960,000 (30.7%)", "R 20,090,000 (34.9%)", "R 43,520,000 (38.4%)"]
        ]
      }
    },
    {
      chapterNumber: "11",
      heading: "11. Risk Management, SARS & Regulatory Compliance Framework",
      content: [
        "Operating a multi-sided marketplace in South Africa requires strict alignment between live ledger accounting and SARS statutory reporting. The Crave enforces complete separation across five governance pillars:"
      ],
      bullets: [
        "1. SARS Principal vs. Agency Tax Separation: The Crave declares strictly Platform Earned Revenue (commissions, service fees, 5% delivery cuts + R5/order batched base retention, and 15% tip fees) for the R1,000,000 VAT registration threshold, Output VAT (15%), and Corporate Income Tax (27%). Restaurant food revenue and #2010 contractor driver payouts are strictly excluded.",
        "2. EMP201 Payroll Segregation (#2020 vs. #2010): PAYE, UIF (1%+1%), and SDL (1%) apply exclusively to internal salaried platform employees (#2020), never independent contractor couriers (#2010 / SARS Code 3616).",
        "3. Municipal Health & Food Safety: Every merchant submits a valid Certificate of Acceptability (COA) under Regulation R638 prior to store activation.",
        "4. POPIA & Paystack PCI-DSS Compliance: Delivery addresses & contact records follow strict POPIA privacy controls; card/EFT flows execute via Paystack Level 1 infrastructure.",
        "5. Transport & PrDP Driver Vetting: Mandatory verification of PrDP permits, licenses, and roadworthy vehicle discs for motorized couriers."
      ]
    },
    {
      chapterNumber: "12",
      heading: "12. Marketing, Growth & Hyper-Local Customer Acquisition",
      content: [
        "Customer acquisition is centered around high-converting hyper-local campaigns, direct co-marketing with restaurant partners, and transparent R2.70/R3.00 service fee positioning.",
        "Because The Crave adds only 5%–9% commission on top of original menu prices instead of cutting 30% from kitchen margins, partner restaurants actively promote The Crave in-store via QR table talkers and packaging stickers without confusing discount rules."
      ],
      bullets: [
        "Transparent Full-Fee Checkout: Customers see clean, predictable R2.70/R3.00 service fees and full Owner-configured delivery fees with zero discount gimmicks or checkout timers.",
        "Hyper-Local Social Geo-Targeting: Meta and Google ads pinpointed within 5km radiuses of active restaurant clusters during peak lunch & dinner windows.",
        "Corporate Meal Account Programs: Dedicated corporate billing tools allowing offices to sponsor team lunch orders with consolidated monthly invoicing."
      ]
    },
    {
      chapterNumber: "13",
      heading: "13. Regional Expansion Playbook & Phased Rollout Schedule",
      content: [
        "Expansion follows a disciplined hub-and-spoke geographic rollout model. Expansion into new municipal zones occurs only when restaurant density reaches a critical mass of 15 active outlets within a 4km radius.",
        "The rollout sequence targets high-density economic corridors in Gauteng first, followed by Western Cape coastal hubs and KwaZulu-Natal metropolitan areas."
      ],
      table: {
        headers: ["Expansion Phase", "Target Metro Corridor", "Key Municipalities Included", "Target Merchant Count"],
        rows: [
          ["Phase I (Months 1 - 6)", "Gauteng North & Central", "Sandton, Rosebank, Midrand, Centurion, Pretoria East", "75 Active Stores"],
          ["Phase II (Months 7 - 12)", "Gauteng South & West", "Johannesburg South, Randburg, Roodepoort, Bedfordview", "150 Active Stores"],
          ["Phase III (Months 13 - 24)", "Western Cape Metro", "Cape Town CBD, Sea Point, Claremont, Bellville, Stellenbosch", "300 Active Stores"],
          ["Phase IV (Months 25 - 36)", "KwaZulu-Natal & Eastern Cape", "Durban Central, Umhlanga, Ballito, Gqeberha", "550 Active Stores"]
        ]
      }
    },
    {
      chapterNumber: "14",
      heading: "14. Environmental, Social & Governance (ESG) Impact",
      content: [
        "The Crave is committed to sustainable logistics practices and social upliftment across Southern Africa.",
        "Key ESG initiatives include supporting bicycle & e-bike couriers on <= 3.0 km runs, automatic motorized escalation past 3.0 km, reducing redundant mileage via 5-minute batching, and creating dignified independent contractor income pathways."
      ]
    },
    {
      chapterNumber: "15",
      heading: "15. Exit Horizon & Investor Return Strategy",
      content: [
        "The Crave provides strategic investors with a clear 5-year liquidity horizon. Given the platform's high-margin fee-only revenue base and zero balance-sheet inventory risk, benchmarked valuations reflect pure fintech-logistics SaaS multiples.",
        "Target exit valuations are benchmarked at 5.0x to 8.0x annual Platform Fee Revenue or 15x EBITDA by Year 5."
      ],
      bullets: [
        "Trade Sale to Global Delivery Group: Strategic acquisition by international platforms seeking high-margin South African fee-only unit economics.",
        "Logistics & Quick-Commerce Consolidation: Acquisition by major retail or grocery chains seeking instant last-mile delivery infrastructure.",
        "JSE / Secondary Market Public Listing: Initial Public Offering upon reaching ZAR 500M+ GMV and ZAR 60M+ annualized Platform Fee Revenue."
      ]
    }
  ]
};
