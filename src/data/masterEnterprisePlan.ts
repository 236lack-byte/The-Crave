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
  subtitle: "Comprehensive 5-Year Strategic Blueprint, Algorithmic Logistics Architecture, Tiered Unit Economics & Expansion Playbook",
  version: "v2026.4 - Master Investor & Regulatory Edition",
  targetAudience: "Venture Capital Investors, Franchise Directors, Banking Institutions & Strategic Partners",
  date: "July 2026",
  sections: [
    {
      chapterNumber: "01",
      heading: "1. Executive Summary & Investment Opportunity",
      content: [
        "The Crave Logistics & Marketplace (Pty) Ltd ('The Crave') is an advanced, algorithmically powered food delivery marketplace and hyper-local logistics infrastructure engineered specifically for the South African commercial food sector. Operating across primary metropolitan hubs and growing suburban nodes, The Crave bridges the critical gap between restaurant profitability and consumer affordability.",
        "Traditional food delivery platforms in South Africa have historically imposed unsustainably high commission rates (25% to 35%) on restaurant partners while burdening couriers with opaque payouts and exposing consumers to inflated food prices and delivery friction. The Crave solves these structural inefficiencies through a proprietary 5-minute checkout batching engine, a fair merchant commission tier architecture (Franchises 10%-16%, Independent Outlets 13% Basic / 16% Silver / 18% Gold, Informal Kota Spots 8%-12%), 65% platform / 35% restaurant payment gateway fee sharing, 85% tip retention for couriers (15% platform tip fee), and driver protection protocols.",
        "This Master Business Plan sets out the operational, technological, financial, and regulatory framework required to scale The Crave into a dominant multi-national platform handling over 150,000 monthly orders across South Africa within 36 months, delivering superior unit economics and sustainable capital returns."
      ],
      bullets: [
        "Core Market Opportunity: ZAR 18.5 Billion addressable food delivery market in South Africa with 18.4% projected CAGR through 2030.",
        "Differentiated Value Proposition: Lower merchant commissions, 5-minute automated batch dispatching, 85% tip retention for couriers (15% platform fee), and zero hidden platform charges.",
        "5-Year Revenue Target: Projected Gross Merchandise Value (GMV) of ZAR 480 Million with net platform earnings exceeding ZAR 52 Million by Year 5.",
        "Capital Efficiency: Ultra-lean cloud infrastructure paired with automated Paystack payout settlements and real-time merchant portals."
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
        "Despite macroeconomic headwinds, consumer demand for delivered meals and dark kitchen options has surged. However, traditional global platforms fail to adapt to local market realities such as load-shedding kitchen disruptions, fuel price volatility, high driver turnover, and complex municipal food safety regulations.",
        "The Crave's infrastructure is built from the ground up to accommodate South African operating conditions: offline-resilient order queues, low-data mobile interfaces for drivers, multi-channel payment options (Paystack card, EFT, digital wallets), and localized radius protections."
      ],
      bullets: [
        "Urban Population Concentration: 67.5% of South Africa's population resides in urban zones, generating concentrated demand clusters.",
        "Mobile Penetration: Smartphone penetration exceeds 82% in urban centers, making mobile app ordering the primary discovery engine.",
        "Dark Kitchen Growth: Virtual kitchen brands and delivery-only formats have expanded by 34% YoY, requiring scalable platform dispatch.",
        "Economic Empowerment Impact: Courier partnerships create direct flexible income opportunities for youth and independent logistics entrepreneurs."
      ]
    },
    {
      chapterNumber: "03",
      heading: "3. Competitive Intelligence & Market Positioning",
      content: [
        "The South African quick-service food delivery sector is currently contested by international aggregators and legacy logistics operators. However, these incumbents exhibit significant vulnerabilities that create a prime entry opportunity for The Crave.",
        "Uber Eats and Mr D Food impose legacy 25-30% commissions on merchants, squeezing restaurant net margins down to single digits or driving menu price inflation. Furthermore, courier dispatch algorithms on legacy platforms often send drivers on unoptimized, single-order long-distance trips, reducing courier hourly earnings and inflating carbon footprints.",
        "The Crave positions itself as the 'Fair & Efficient Marketplace'—offering merchants commission structures starting as low as 8%-12% for Informal Spots, 10%-16% for Franchises, and 13%-18% for Independent Outlets with 65% platform / 35% restaurant payment gateway fee sharing, while protecting driver earnings through smart multi-order batching within a tight 1km store radius and 2.5km drop separation limit."
      ],
      table: {
        headers: ["Platform Attribute", "The Crave Marketplace", "Uber Eats", "Mr D Food", "Bolt Food"],
        rows: [
          ["Merchant Base Commission", "Franchise 10-16% / Ind. 13-18% / Kota 8-12%", "28% - 32%", "25% - 30%", "22% - 28%"],
          ["Small Order Surcharge", "R0 (No Small Order Fee)", "R15 Flat Fee", "R12 Flat Fee", "R10 Flat Fee"],
          ["Smart Batching Window", "Automated 5-Min Window", "Ad-hoc / Manual", "Limited Batching", "Ad-hoc Dispatch"],
          ["Driver Tip Retention", "85% Direct Payout (15% Platform Fee)", "100%", "100%", "100%"],
          ["Handover PIN Security", "Mandatory 4-Digit PIN", "Optional / Inconsistent", "Inconsistent", "Inconsistent"],
          ["Franchise Master Portal", "Centralized HQ Management", "Restricted", "Restricted", "Basic Multi-Store"]
        ]
      }
    },
    {
      chapterNumber: "04",
      heading: "4. Marketplace Business Model & Revenue Mechanics",
      content: [
        "The Crave operates a robust 3-pillar monetization framework engineered to ensure platform profitability on every single order, regardless of ticket size or delivery distance.",
        "By structuring fees transparently across all stakeholder touchpoints, The Crave eliminates volatile cash-flow dependency on ad revenue alone while maintaining competitive end-consumer prices."
      ],
      bullets: [
        "1. Merchant Operating Models & Commission Tiers: (a) Standard Independent Outlets (Platform Drivers): 13% (Basic), 16% (Silver), and 18% (Gold) commission with standard R10.00 customer service fees; (b) Independent Outlets with In-House Drivers: 5% (Basic equivalent), 7% (Silver equivalent), and 9% (Gold equivalent) commission with custom delivery fees and discounted R5.00 customer service fees; (c) Franchise Outlets: 10% - 16% corporate volume commission with R15 delivery discounts on R280+ baskets and R10.00 service fees; (d) Informal Kota Spots: 8% - 12% commission with in-house couriers and discounted R2.00 customer service fees (R5.00 for orders over 3km). Card payment gateway fees are split 65% platform and 35% restaurant across all tiers.",
        "2. Customer Delivery Fees: Distance-calibrated delivery fees starting at an R15.00 base fee (covering up to 3.0km) with an extra distance rate of R6.00/km for orders beyond 3km.",
        "3. Batch Cost Optimization Margin: Unbatched single orders pay driver payouts of R25.00 (small) or R30.00 (large), yielding positive platform net margins. By batching up to 3 orders onto a single driver run (R30 base + R15 per extra order = R45 for 2 orders, R60 for 3 orders), driver pay per order drops to R20.00 - R22.50, significantly expanding platform profit margins while rewarding batched customers with a R5.00 delivery fee discount."
      ],
      table: {
        headers: ["Revenue Stream", "Calculation Methodology", "Average Contribution / Order", "Target % Total Platform Revenue"],
        rows: [
          ["Merchant Commission", "13% / 16% / 18% Choice Tiering", "R 24.50", "58.0%"],
          ["Customer Delivery Fees", "R15.00 base + R6/km past 3km", "R 20.00", "34.0%"],
          ["Featured Ad Placements", "Merchant sponsored banner slots", "R 3.50 (Weighted Avg)", "8.0%"]
        ]
      }
    },
    {
      chapterNumber: "05",
      heading: "5. Algorithmic Logistics & Batching Engine Architecture",
      content: [
        "At the technological heart of The Crave is its proprietary Algorithmic Batch Dispatch Engine (ABDE). Traditional dispatch models evaluate order routing sequentially, leading to courier fragmentation and high fuel consumption.",
        "The Crave ABDE introduces a synchronized 5-minute checkout window. When the first diner places an order from a restaurant, a 5-minute timer triggers in the background. Subsequent orders from nearby customers to the same kitchen are grouped into a batched delivery candidate pool.",
        "The batching engine enforces five non-negotiable operational invariants to guarantee meal freshness, hot food delivery, and courier safety:"
      ],
      bullets: [
        "1. 5-Minute Checkout Timer: Batch eligibility closes exactly 300 seconds after the anchor order is created.",
        "2. 1.0 km Perimeter Limit: Only couriers located within 1.0 km of the pickup store are assigned batch add-ons, ensuring swift pickup without waiting delays.",
        "3. 2.5 km Drop Separation Constraint: All customer drop-off locations within a batch must be within a 2.5 km radius of each other to avoid wide detour delays.",
        "4. Vehicle Capacity Escalation: 2-order batches are assigned to Motorbikes and Scooters; 3-order batches automatically trigger Car courier dispatch to ensure bag space and temperature maintenance.",
        "5. 4-Digit Handover PIN Verification: Handover completion requires the customer to provide a unique 4-digit PIN generated by the system, eliminating non-delivery fraud."
      ]
    },
    {
      chapterNumber: "06",
      heading: "6. Merchant Value Proposition & Franchise Multi-Outlet Architecture",
      content: [
        "Restaurants are the cornerstone of the food delivery ecosystem. The Crave delivers a merchant-first experience designed to restore restaurant profitability and eliminate administrative complexity.",
        "For independent restaurants, The Crave provides an intuitive tablet-friendly order portal featuring real-time kitchen queue management, custom preparation time controls, menu item stock toggles, and direct weekly bank payouts.",
        "For multi-outlet franchise groups and master brand owners, The Crave provides a specialized Multi-Outlet Franchise Architecture. Franchise headquarters retain total control over central menu templates, pricing, and brand assets, while individual store outlets operate autonomous kitchen portals."
      ],
      bullets: [
        "Central HQ Master Portal: Single dashboard for franchise directors to broadcast global menu updates, promotional pricing, and brand standards across 50+ stores simultaneously.",
        "Autonomous Outlet Portals: Branch managers manage store-level kitchen preparation queues, local staff accounts, and daily store status.",
        "Franchise Simulation Mode: Authorized franchise admins can switch into any outlet's portal in 1 click to inspect live metrics, order backlogs, and customer feedback.",
        "Custom Corporate Rates: Negotiated enterprise commission tiers (10% - 16%) for multi-location brand partners based on aggregate chain volume."
      ]
    },
    {
      chapterNumber: "07",
      heading: "7. Courier Partner Onboarding, Safety & Welfare Framework",
      content: [
        "Couriers are essential logistics partners who represent The Crave brand on the doorstep. The Crave's driver model prioritizes financial security, operational flexibility, and physical safety.",
        "Every driver candidate undergoes rigorous background screening prior to activation. Onboarding documents—including South African ID/Passport, Driver's License, PrDP permit, vehicle licensing, proof of bank account, and SARS tax numbers—are automatically archived in dedicated Google Drive partner folders.",
        "Driver compensation is structured around absolute transparency: 85% of customer tips are passed directly to couriers (subject to a 15% platform fee), and payouts are automatically disbursed every week to any South African bank account."
      ],
      table: {
        headers: ["Driver Compensation Element", "Payout Rate / Value", "Operational Purpose"],
        rows: [
          ["Base Trip Pay", "R 25.00 - R 35.00 / trip", "Guarantees floor earnings per delivery run"],
          ["Kilometer Distance Rate", "R 5.00 - R 7.50 / km after 3km", "Fair fuel and vehicle wear-and-tear compensation"],
          ["Batch Add-On Pay", "R 15.00 per extra order", "Maximizes driver earnings per hour (up to R120/hr)"],
          ["Digital Customer Tips", "85% Direct Payout", "15% platform tip processing fee retained"],
          ["Peak Demand Multiplier", "1.2x - 1.5x Base Surge", "Incentivizes driver availability during lunch & dinner peaks"]
        ]
      }
    },
    {
      chapterNumber: "08",
      heading: "8. Technology Architecture, Data Security & Cloud Stack",
      content: [
        "The Crave platform is built on a resilient, modern multi-tier cloud infrastructure hosted across high-availability Cloud Run containers, Firebase Firestore real-time databases, and Paystack enterprise payment gateways.",
        "The frontend is constructed using React 18, TypeScript, Tailwind CSS, and Framer Motion, delivering lightning-fast 60fps user interactions across web, mobile viewports, and PWA installations.",
        "The backend server manages real-time order state machines, automated batch timers, distance calculations, Paystack subaccount split settlements, and Google Drive applicant document syncing."
      ],
      bullets: [
        "Real-Time Document Database: Firebase Firestore with strict sub-second security rules governing data access by role (Customer, Merchant, Driver, Admin).",
        "Automated Paystack Split Payments: Instant split accounting routes merchant funds, driver payouts, and platform commission automatically upon transaction completion.",
        "Google Drive API Integration: Onboarding applicant documents are ingested and archived directly into structured Google Drive cloud repositories.",
        "PWA & Mobile First: Offline-resilient client caching ensures order tickets remain visible to kitchen staff even during transient connectivity loss."
      ]
    },
    {
      chapterNumber: "09",
      heading: "9. Detailed Unit Economics & Order Margin Breakdown",
      content: [
        "A rigorous analysis of unit economics demonstrates how The Crave achieves industry-leading gross margins per order through its algorithmic batching engine.",
        "The following detailed schedule compares the unit financial performance of a standard single-order delivery run against a 2-order batched run based on a ZAR 150 average basket size:"
      ],
      table: {
        headers: ["Financial Line Item", "Single Order Run (ZAR)", "2-Order Batched Run (ZAR / order)", "3-Order Batched Run (ZAR / order)"],
        rows: [
          ["Gross Basket Value (GMV)", "R 150.00", "R 150.00", "R 150.00"],
          ["Merchant Commission (16% Silver Tier)", "R 24.00", "R 24.00", "R 24.00"],
          ["Customer Delivery Fee", "R 25.00", "R 20.00 (R5 Batch Discount)", "R 18.00 (R7 Batch Discount)"],
          ["Platform Service Fee", "R 10.00", "R 10.00", "R 10.00"],
          ["Total Gross Revenue Collected", "R 52.00", "R 47.00", "R 45.00"],
          ["Driver Dispatch Pay", "R 35.00", "R 22.50 (R45 Total / 2)", "R 20.00 (R60 Total / 3)"],
          ["Paystack Gateway Fee (2.5%)", "R 4.38", "R 4.25", "R 4.20"],
          ["SMS / WhatsApp Notifications", "R 0.50", "R 0.50", "R 0.50"],
          ["Net Platform Profit / Order", "R 12.12 (8.1% GMV)", "R 19.75 (13.2% GMV)", "R 20.30 (13.5% GMV)"]
        ]
      }
    },
    {
      chapterNumber: "10",
      heading: "10. 5-Year Financial Projections & Cash Flow Model",
      content: [
        "Financial modeling for The Crave is built on conservative market penetration assumptions across South Africa's top 10 metropolitan municipalities.",
        "The financial model assumes an initial 6-month ramp phase followed by steady compounding growth as network density increases merchant and driver liquidity."
      ],
      table: {
        headers: ["Financial Metric (ZAR)", "Year 1 (2026)", "Year 2 (2027)", "Year 3 (2028)", "Year 4 (2029)", "Year 5 (2030)"],
        rows: [
          ["Monthly Orders (Year-End)", "15,000", "45,000", "120,000", "250,000", "450,000"],
          ["Annual Gross Merchandise Value (GMV)", "R 22,500,000", "R 74,250,000", "R 216,000,000", "R 480,000,000", "R 945,000,000"],
          ["Gross Platform Revenue", "R 6,825,000", "R 22,500,000", "R 65,400,000", "R 145,200,000", "R 286,000,000"],
          ["Driver & Gateway Direct Costs", "R 4,200,000", "R 13,800,000", "R 39,600,000", "R 86,400,000", "R 168,000,000"],
          ["Gross Operating Profit", "R 2,625,000", "R 8,700,000", "R 25,800,000", "R 58,800,000", "R 118,000,000"],
          ["Operating Expenses (OpEx)", "R 2,100,000", "R 5,400,000", "R 14,200,000", "R 28,500,000", "R 52,000,000"],
          ["EBITDA Margin", "R 525,000 (7.7%)", "R 3,300,000 (14.6%)", "R 11,600,000 (17.7%)", "R 30,300,000 (20.8%)", "R 66,000,000 (23.0%)"]
        ]
      }
    },
    {
      chapterNumber: "11",
      heading: "11. Risk Management & Regulatory Compliance Framework",
      content: [
        "Operating a multi-sided marketplace in South Africa requires strict adherence to statutory, municipal, and financial regulations. The Crave maintains a dedicated risk management architecture across four primary domains:"
      ],
      bullets: [
        "1. Municipal Health & Food Safety: Every merchant must submit a valid Certificate of Acceptability (COA) issued under Regulation R638 prior to store activation.",
        "2. Protection of Personal Information Act (POPIA): Full compliance with South African data privacy legislation; customer delivery phone numbers are masked and delivery addresses deleted after 30 days.",
        "3. Financial Sector Conduct Authority (FSCA) & Paystack Compliance: Merchant and driver settlements are processed strictly through Paystack's PCI-DSS Level 1 compliant gateway.",
        "4. Transport & PrDP Driver Vetting: Mandatory verification of Professional Driving Permits (PrDP) and roadworthy vehicle discs for all motor vehicle couriers."
      ]
    },
    {
      chapterNumber: "12",
      heading: "12. Marketing, Growth & Hyper-Local Customer Acquisition",
      content: [
        "Customer acquisition strategy is centered around high-converting hyper-local digital campaigns, localized radio/influencer partnerships, and direct co-marketing with restaurant partners.",
        "Because The Crave offers restaurants lower commission rates, partner restaurants actively promote The Crave in-store via table talkers, QR code packaging stickers, and social media announcements to convert their existing customer base to online ordering."
      ],
      bullets: [
        "In-Store QR Packaging Campaigns: Co-branded packaging stickers offering diners R30 off their first Crave order.",
        "Hyper-Local Social Geo-Targeting: Meta and Google ads pinpointed within 5km radiuses of active restaurant clusters during 11:00-14:00 and 17:00-21:00 peak ordering windows.",
        "Corporate Meal Account Programs: Dedicated corporate billing tools allowing offices to sponsor team lunch orders with consolidated monthly invoicing."
      ]
    },
    {
      chapterNumber: "13",
      heading: "13. Regional Expansion Playbook & Phased Rollout Schedule",
      content: [
        "Expansion follows a disciplined hub-and-spoke geographic rollout model. Expansion into new municipal zones occurs only when restaurant density reaches a critical mass of 15 premium outlets within a 4km radius.",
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
        "Key ESG initiatives include promoting electric scooter (e-bike) adoption among courier partners, implementing zero-single-use plastic packaging guidelines with merchants, and creating formal income pathways for underemployed youth."
      ]
    },
    {
      chapterNumber: "15",
      heading: "15. Exit Horizon & Investor Return Strategy",
      content: [
        "The Crave provides strategic investors with a clear 5-year liquidity horizon. Given the rapid consolidation in global quick-commerce and logistics platforms, several high-value exit routes exist.",
        "Target exit valuations are benchmarked at 3.5x to 5.0x annual platform revenue or 15x EBITDA by Year 5."
      ],
      bullets: [
        "Trade Sale to Global Delivery Group: Strategic acquisition by international platforms seeking South African footprint.",
        "Logistics & Quick-Commerce Consolidation: Acquisition by major retail or grocery chains seeking instant last-mile delivery infrastructure.",
        "JSE / Secondary Market Public Listing: Initial Public Offering on the Johannesburg Stock Exchange main board upon reaching ZAR 500M+ GMV."
      ]
    }
  ]
};
