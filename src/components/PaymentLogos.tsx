import React from 'react';

/**
 * High-fidelity, self-contained SVG payment and trust logos.
 * These require zero external network requests and will never suffer from
 * broken hotlinks, 403 Forbidden errors, or broken image icons.
 */

interface LogoProps {
  className?: string;
}

export function VisaLogo({ className = "h-4" }: LogoProps) {
  return (
    <svg
      viewBox="0 0 50 16"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Visa"
    >
      <path
        d="M19.55 1.15L13.12 15.22H9.06L5.53 4.2C5.32 3.38 5.14 3.08 4.45 2.67C3.39 2.06 1.74 1.5 0.28 1.15L0.38 0.67H7.31C8.25 0.67 9.09 1.34 9.29 2.37L10.97 10.82L15.42 0.67H19.55V1.15ZM36.56 10.45C36.58 6.64 30.98 6.42 31.02 4.74C31.04 4.22 31.57 3.68 32.74 3.52C33.32 3.44 34.93 3.38 36.72 4.16L37.45 0.94C36.45 0.58 35.17 0.25 33.56 0.25C29.6 0.25 26.8 2.25 26.77 5.12C26.74 7.23 28.72 8.4 30.22 9.1C31.76 9.82 32.28 10.28 32.27 10.93C32.25 11.92 31.02 12.35 29.89 12.37C27.97 12.4 26.85 11.87 25.96 11.48L25.2 14.85C26.18 15.28 27.97 15.65 29.83 15.68C34.02 15.68 36.54 13.7 36.56 10.45ZM47.46 15.22H51L47.91 0.67H44.64C43.91 0.67 43.28 1.08 43.01 1.73L36.88 15.22H40.99L41.81 12.94H46.83L47.46 15.22ZM42.94 9.81L45.02 4.09L46.22 9.81H42.94ZM25.75 0.67L22.51 15.22H18.6L21.84 0.67H25.75Z"
        fill="#1434CB"
      />
    </svg>
  );
}

export function MastercardLogo({ className = "h-4" }: LogoProps) {
  return (
    <svg
      viewBox="0 0 38 24"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Mastercard"
    >
      <rect width="38" height="24" rx="4" fill="transparent" />
      <circle cx="14" cy="12" r="10" fill="#EB001B" />
      <circle cx="24" cy="12" r="10" fill="#F79E1B" />
      <path
        d="M19 4.87a9.98 9.98 0 0 0-4 7.13 9.98 9.98 0 0 0 4 7.13 9.98 9.98 0 0 0 4-7.13 9.98 9.98 0 0 0-4-7.13z"
        fill="#FF5F00"
      />
    </svg>
  );
}

export function PaystackLogo({ className = "h-5" }: LogoProps) {
  return (
    <div className={`inline-flex items-center gap-1.5 select-none ${className}`}>
      {/* Official Paystack 3-bar stack icon */}
      <svg
        viewBox="0 0 28 28"
        className="h-full w-auto aspect-square shrink-0"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Paystack icon"
      >
        <rect width="28" height="28" rx="6" fill="#0BA4DB" />
        {/* Layer 1 */}
        <rect x="5.5" y="6" width="17" height="3" rx="1.5" fill="#FFFFFF" />
        {/* Layer 2 */}
        <rect x="5.5" y="11" width="12" height="3" rx="1.5" fill="#FFFFFF" fillOpacity="0.9" />
        {/* Layer 3 */}
        <rect x="5.5" y="16" width="17" height="3" rx="1.5" fill="#FFFFFF" />
        {/* Layer 4 */}
        <rect x="5.5" y="21" width="9" height="3" rx="1.5" fill="#FFFFFF" fillOpacity="0.8" />
      </svg>
      {/* Crisp Paystack Typography */}
      <span className="font-extrabold tracking-tight text-sm text-stone-900 leading-none">
        paystack
      </span>
    </div>
  );
}

export function PciDssBadge({ className = "h-6" }: LogoProps) {
  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 bg-stone-900 text-white rounded-lg border border-stone-800 shadow-sm select-none ${className}`}
      title="PCI-DSS Level 1 Certified Security"
    >
      {/* Shield check icon */}
      <svg
        viewBox="0 0 24 24"
        className="h-4 w-4 shrink-0 text-emerald-400"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="m9 12 2 2 4-4" />
      </svg>
      <div className="flex flex-col leading-none text-left">
        <span className="text-[10px] font-black tracking-wider text-white uppercase">
          PCI DSS
        </span>
        <span className="text-[7px] font-bold text-emerald-400 uppercase tracking-widest">
          Certified Level 1
        </span>
      </div>
    </div>
  );
}
