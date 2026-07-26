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
  AlignmentType 
} from 'docx';
import logoUrl from '../assets/images/the_crave_logo_1779111721398.png';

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
    targetAudience: "Motorcycle, Scooter, and Car Delivery Drivers across South Africa",
    sections: [
      {
        heading: "1. Executive Summary & Value Proposition",
        content: [
          "The Crave provides independent logistics contractors with a flexible, high-earning food delivery platform built specifically for the South African market. As a Crave Driver Partner, you gain full control over your working schedule while benefiting from our algorithmic batch-dispatch system designed to maximize earnings per kilometer.",
          "Our platform eliminates hidden fee deductions, guarantees transparent weekly payouts directly into your bank account, and ensures 100% of customer tips go straight to you."
        ]
      },
      {
        heading: "2. Earning Model & Driver Financial Benefits",
        content: [
          "Driver payouts combine base delivery fees, distance-based kilometer rates, peak time surge bonuses, and batch delivery multipliers:"
        ],
        bullets: [
          "Weekly Bank Payouts: Automated clearing directly to any South African bank every week.",
          "100% Tip Retention: All digital customer tips are paid in full without platform commission.",
          "Batch Order Earnings: Earn R30.00 base pay + R15.00 for every additional order batched on a single run.",
          "Radius Protection: Perimeter algorithms restrict pickup drops within tight regional clusters (2.5 km max separation between drop-offs) so you never waste fuel."
        ],
        table: {
          headers: ["Earning Category", "Rate / Structure", "Benefit / Protection"],
          rows: [
            ["Base Delivery Fee", "R25.00 - R35.00 base per order", "Guaranteed floor payout per trip"],
            ["Distance Rate", "R5.00 - R7.50 / km after base", "Fair fuel & wear-and-tear coverage"],
            ["Batch Multiplier", "R30 base + R15/extra order", "Up to 3 orders per single run"],
            ["Customer Tips", "100% to Driver", "Zero platform deductions"],
            ["Peak Surge", "1.2x - 1.5x multiplier", "Higher earnings during lunch & dinner peaks"]
          ]
        }
      },
      {
        heading: "3. Operating Freedom & Safety Features",
        content: [
          "Crave drivers enjoy top-tier platform safety and operational flexibility:"
        ],
        bullets: [
          "Flexible Working Hours: Log in whenever you want. No mandatory shift locks or minimum hours.",
          "4-Digit Delivery PIN Verification: Every customer receives a 4-digit PIN required at handover, preventing fraudulent non-delivery claims.",
          "In-App Support & Privacy Protection: Dedicated support team with strict customer contact privacy rules during and after delivery runs.",
          "Vehicle Flexibility: Onboard using Motorcycles, Scooters, or Cars with valid roadworthy licenses."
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
    subtitle: "Restaurant & Food Outlet Growth & Delivery Expansion Plan",
    tier: "Independent Merchant & Single Outlet Tier",
    targetAudience: "Restaurants, Cafes, Bakeries, Fast Food Outlets, and Dark Kitchens",
    sections: [
      {
        heading: "1. Executive Summary & Partnership Vision",
        content: [
          "The Crave Merchant Partnership empowers local food businesses to scale online ordering without sacrificing profit margins. By integrating your kitchen into our real-time ordering and delivery marketplace, you tap into thousands of active diners nearby, backed by an efficient courier fleet.",
          "Unlike restrictive delivery marketplaces, The Crave offers transparent commission tiering, customizable kitchen preparation toggles, and direct weekly payouts."
        ]
      },
      {
        heading: "2. Commission Structure & Financial Benefits",
        content: [
          "Our commission tiers reward higher basket sizes with lower marketplace fees, keeping more revenue in your kitchen:"
        ],
        bullets: [
          "Basic Tier (18% Commission): Standard rate covering full fleet dispatch, live portal tools, and customer marketing.",
          "Silver Tier (15% Commission): Applied automatically when basket value reaches R140.00+, saving your business 3% per order.",
          "Gold Tier (12% Commission): Applied automatically on orders of R200.00+, giving top-performing baskets a massive 6% commission reduction.",
          "Small Order Fee Waiver: Small order convenience fees paid by customers on low-value baskets ensure low-margin items remain profitable for your kitchen."
        ],
        table: {
          headers: ["Commission Tier", "Qualifying Basket Size", "Effective Commission", "Partner Savings"],
          rows: [
            ["Basic Tier", "Under R140.00", "18.0%", "Standard Rate"],
            ["Silver Tier", "R140.00 - R199.99", "15.0%", "3.0% Commission Savings"],
            ["Gold Tier", "R200.00+", "12.0%", "6.0% Commission Savings"]
          ]
        }
      },
      {
        heading: "3. Operational Advantages & Smart Batching",
        content: [
          "The Crave platform includes advanced merchant tools built for real-world kitchen workflows:"
        ],
        bullets: [
          "5-Minute Smart Batch Window: Nearby customer orders from your restaurant are batched during a tight 5-minute checkout window, reducing courier congestion outside your store.",
          "Batch Countdown Toggle: Slow-cooking restaurants (e.g. steak houses) can turn off the 5-minute checkout countdown while maintaining batch eligibility for simultaneous orders.",
          "Kitchen Special Request & Allergy Alerts: Prominent allergy note banner highlights customer dietary needs directly on kitchen order tickets.",
          "Delivery PIN Handover: Drivers verify customer 4-digit PINs at drop-off, eliminating chargeback disputes."
        ]
      },
      {
        heading: "4. Onboarding Requirements & Payout Terms",
        content: [
          "Payouts are cleared weekly directly into your business bank account with itemized statements. Onboarding requires:"
        ],
        bullets: [
          "CIPC Business Registration or Owner ID.",
          "Municipal Health & Food Safety Permit (Certificate of Acceptability).",
          "Business Bank Account Confirmation Letter.",
          "SARS Tax Clearance / VAT Registration (if registered).",
          "Menu details with pricing and high-resolution food images."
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
          "We offer customized volume-based commission tiering, dedicated fleet allocation, and consolidated enterprise reporting across all regional branches."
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
          "Customized Enterprise Commission: Reduced corporate commission rates (10% - 14%) negotiated based on aggregate chain order volume across all locations."
        ],
        table: {
          headers: ["Feature Module", "Enterprise Scope", "Operational Impact"],
          rows: [
            ["Master HQ Portal", "All Outlets & Outlets Network", "1-Click menu & price synchronization"],
            ["Branch Portals", "Individual Store Locations", "Autonomous kitchen order execution"],
            ["Volume Commission", "10% - 14% Custom Tiering", "Significant corporate profitability boost"],
            ["Consolidated Financials", "Group-wide Payout Statements", "Simplified multi-entity tax & accounting"]
          ]
        }
      },
      {
        heading: "3. Fleet Dispatch, Batching & Freshness Guarantees",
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
        heading: "4. Onboarding Process & Corporate Agreement",
        content: [
          "Enterprise onboarding includes dedicated account management and technical menu ingestion:"
        ],
        bullets: [
          "Master Franchise Agreement / CIPC Corporate Registration.",
          "Branch Location Directory with addresses and health permits.",
          "Corporate Bank Account Details for group settlements or branch-by-branch payout routing.",
          "SARS Tax Compliance Certificates."
        ]
      }
    ]
  }
};

export const ADMIN_BUSINESS_PLAN = {
  title: "THE CRAVE - COMPREHENSIVE BUSINESS PLAN & MARKETPLACE BUSINESS MODEL",
  subtitle: "Strategic Blueprint, Unit Economics, Algorithmic Logistics & Financial Model",
  version: "v2026.1 - Official Executive Documentation",
  sections: [
    {
      heading: "1. Executive Summary & Company Profile",
      content: [
        "The Crave is a high-efficiency food delivery marketplace and logistics engine operating in South Africa. The platform connects hungry diners with local restaurants, dark kitchens, and franchise chains through an intelligent courier dispatch network.",
        "By combining a tiered merchant commission architecture (18% / 15% / 12%), a 5-minute checkout batching window, small-order convenience fee safeguards, and delivery PIN verification, The Crave solves the margin compression and delivery delay problems that plague traditional food delivery apps."
      ]
    },
    {
      heading: "2. Target Market & Competitive Landscape",
      content: [
        "The South African online food delivery sector is experiencing rapid expansion driven by mobile adoption and urban urbanization. The Crave targets three core stakeholder segments:"
      ],
      bullets: [
        "Consumers (Diners): Urban professionals, families, and students seeking fast meal delivery with lower delivery fees achieved through smart batch discounts.",
        "Merchants (Restaurants & Franchises): Local eateries, fast food outlets, and multi-branch chains looking for fair commission rates and kitchen control.",
        "Couriers (Drivers): Independent drivers, motorbikes, and scooter operators seeking flexible, transparent earnings with 100% tip retention and weekly bank payouts."
      ]
    },
    {
      heading: "3. Marketplace Business & Revenue Model",
      content: [
        "The Crave generates revenue through four diversified, predictable revenue streams:"
      ],
      bullets: [
        "1. Tiered Merchant Commission: 18% base commission on standard orders under R140; 15% on orders R140 - R199; 12% on orders R200+. Rewards higher basket sizes and aligns platform revenue with restaurant growth.",
        "2. Small Order Convenience Fees: Tiered small order fees applied to sub-threshold baskets (e.g., R15 fee on orders under R100; R10 fee on orders under R140) ensuring unit profitability on low-ticket items.",
        "3. Customer Delivery Fees: Distance-based customer delivery fees calibrated to distance bands (0-3km, 3-6km, 6km+).",
        "4. Batch Cost Optimization Margin: The 5-minute smart batching algorithm groups up to 3 nearby orders onto a single driver run (R30 base + R15 increment), reducing driver cost per order from R35 to R20 and generating substantial margin expansion."
      ],
      table: {
        headers: ["Revenue Stream", "Pricing / Rate Mechanism", "Margin Impact"],
        rows: [
          ["Merchant Commission", "18% / 15% / 12% dynamic tiering", "Core platform revenue (12-18% of GMV)"],
          ["Small Order Fee", "R10.00 - R15.00 for sub-R140 baskets", "Protects unit economics on small orders"],
          ["Delivery Fee", "Distance-based (R20 - R45 average)", "Pass-through courier cost offset"],
          ["Batch Optimization", "R30 + R15/extra vs single R35 runs", "Substantial operational cost reduction"]
        ]
      }
    },
    {
      heading: "4. Algorithmic Logistics & Operating Rules",
      content: [
        "The Crave logistics engine operates under strict algorithmic constraints to ensure food temperature, speed, and driver fairness:"
      ],
      bullets: [
        "5-Minute Checkout Batch Window: When a customer places an order, a 5-minute countdown window opens for nearby customers ordering from the same restaurant. Batching ends strictly at 5 minutes after the original order time.",
        "Perimeter Constraint: Drivers are only eligible for a batch add-on if they are within a 1.0 km radius of the restaurant.",
        "Drop-off Separation Limit: Drop-off destinations in a batched run must be within 2.5 km of each other to prevent cold delivery detours.",
        "3-Order Batch Dispatch: High-volume 3-order batches automatically prioritize enclosed car drivers over open motorbikes.",
        "4-Digit Delivery PIN: Every order requires a 4-digit PIN handed from customer to driver at delivery, completely eliminating non-delivery dispute losses."
      ]
    },
    {
      heading: "5. Financial Projections & Unit Economics (per Average ZAR 150 Order)",
      content: [
        "An analysis of unit economics on a representative ZAR 150 average basket size:"
      ],
      table: {
        headers: ["Component", "Single Order Run (ZAR)", "Batched Order Run (ZAR / order)"],
        rows: [
          ["Gross Basket Value (GMV)", "R 150.00", "R 150.00"],
          ["Merchant Commission (15%)", "R 22.50", "R 22.50"],
          ["Customer Delivery Fee", "R 25.00", "R 20.00 (after R5 batch discount)"],
          ["Gross Revenue Collected", "R 47.50", "R 42.50"],
          ["Driver Payout Cost", "R 35.00", "R 22.50 (R45 batch pay / 2 orders)"],
          ["Payment Processing (2.5%)", "R 4.38", "R 4.25"],
          ["Net Platform Profit / Order", "R 8.12 (5.4% of GMV)", "R 15.75 (10.5% of GMV)"]
        ]
      }
    },
    {
      heading: "6. Operational Risk & Regulatory Compliance",
      content: [
        "The Crave enforces strict compliance and backup standards:"
      ],
      bullets: [
        "SARS Tax Clearance & VAT Reconciliation for all merchant and partner settlements.",
        "Municipal Certificate of Acceptability (COA) verification for kitchens.",
        "HURU / PrDP criminal background screening for driver candidates.",
        "Google Drive Applicant Repository: All partner onboarding documents are automatically archived in applicant Drive folders and backed up to an Admin master repository."
      ]
    }
  ]
};

// Generate PDF for Proposal or Business Plan
export const generatePdfDocument = async (type: 'proposal' | 'business_plan', proposalKey?: 'driver' | 'merchant' | 'franchise') => {
  const doc = new jsPDF('p', 'mm', 'a4');
  const logoDataUrl = await getLogoDataUrl();

  const data = type === 'proposal' && proposalKey ? PROPOSALS[proposalKey] : ADMIN_BUSINESS_PLAN;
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
    doc.text('www.thecrave.co.za | South Africa', pageWidth - margin, 18, { align: 'right' });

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
  doc.setFillColor(248, 249, 250);
  doc.roundedRect(margin, y, contentWidth, 22, 3, 3, 'F');
  doc.setDrawColor(230, 230, 230);
  doc.roundedRect(margin, y, contentWidth, 22, 3, 3, 'D');

  doc.setTextColor(textDark[0], textDark[1], textDark[2]);
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(data.title, margin + 5, y + 8);

  doc.setTextColor(primaryOrange[0], primaryOrange[1], primaryOrange[2]);
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(data.subtitle, margin + 5, y + 16);

  y += 28;

  // Sections
  for (const section of data.sections) {
    // Check page overflow
    if (y > pageHeight - 35) {
      doc.addPage();
      renderHeader();
    }

    // Section Heading
    doc.setFillColor(primaryOrange[0], primaryOrange[1], primaryOrange[2]);
    doc.rect(margin, y, 3, 8, 'F');

    doc.setTextColor(textDark[0], textDark[1], textDark[2]);
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(section.heading, margin + 6, y + 6);
    y += 12;

    // Paragraph Content
    doc.setTextColor(60, 60, 60);
    doc.setFont('Helvetica', 'normal');
    doc.setFontSize(9);

    for (const para of section.content) {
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
        doc.text(h, margin + idx * colWidth + 3, y + 5);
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
          const truncated = cell.length > 35 ? cell.substring(0, 32) + '...' : cell;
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
    : `Crave_Admin_Business_Plan_And_Model.pdf`;

  doc.save(filename);
};

// Generate DOCX Document for Admin Business Plan & Business Model
export const generateDocxBusinessPlan = async () => {
  const data = ADMIN_BUSINESS_PLAN;

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [
          // Title
          new Paragraph({
            text: "THE CRAVE - BUSINESS PLAN & MARKETPLACE BUSINESS MODEL",
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.CENTER,
            spacing: { after: 100 }
          }),
          new Paragraph({
            text: "Strategic Blueprint, Unit Economics, Algorithmic Logistics & Financial Model",
            heading: HeadingLevel.HEADING_3,
            alignment: AlignmentType.CENTER,
            spacing: { after: 300 }
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: "Official Platform Executive Documentation | South Africa © 2026",
                italic: true,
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
  a.download = `Crave_Admin_Business_Plan_And_Model.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};
