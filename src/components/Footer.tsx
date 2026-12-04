import React from 'react';
import { Link } from 'react-router-dom';
import { Mail, Phone, MapPin, ShieldCheck, FileCheck, Truck, RefreshCw } from 'lucide-react';
import { MastercardLogo, VisaLogo } from './PaymentLogos';

const FacebookIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
    <path d="M18 2h-3a5 5 0 00-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 011-1h3z"/>
  </svg>
);

const InstagramIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
    <rect x="2" y="2" width="20" height="20" rx="5" ry="5"/>
    <path d="M16 11.37A4 4 0 1112.63 8 4 4 0 0116 11.37z"/>
    <line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/>
  </svg>
);

const TwitterIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
    <path d="M23 3a10.9 10.9 0 01-3.14 1.53 4.48 4.48 0 00-7.86 3v1A10.66 10.66 0 013 4s-4 9 5 13a11.64 11.64 0 01-7 2c9 5 20 0 20-11.5a4.5 4.5 0 00-.08-.83A7.72 7.72 0 0023 3z"/>
  </svg>
);

const Footer: React.FC = () => {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="bg-stone-900 text-white border-t border-stone-800 pt-16 pb-12 font-sans">
      <div className="max-w-7xl mx-auto px-6 lg:px-8">
        
        {/* Compliance Badges Strip */}
        <div className="bg-stone-800/80 border border-stone-700/60 rounded-2xl p-4 md:p-6 mb-16 grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
          <div className="flex items-center justify-center gap-2.5 text-stone-300 text-xs font-bold">
            <ShieldCheck className="text-[#0a9396] shrink-0" size={18} />
            <span>PoPIA Data Protection</span>
          </div>
          <div className="flex items-center justify-center gap-2.5 text-stone-300 text-xs font-bold">
            <FileCheck className="text-[#f58220] shrink-0" size={18} />
            <span>ECTA Electronic Signature</span>
          </div>
          <div className="flex items-center justify-center gap-2.5 text-stone-300 text-xs font-bold">
            <Truck className="text-[#9b5de5] shrink-0" size={18} />
            <span>GPS Pinpoint Logistics</span>
          </div>
          <div className="flex items-center justify-center gap-2.5 text-stone-300 text-xs font-bold">
            <RefreshCw className="text-[#ee9b00] shrink-0" size={18} />
            <span>24-Hour Refund Portal</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-12 mb-16">
          {/* Brand Column */}
          <div className="space-y-6">
            <Link to="/" className="flex items-center gap-2 group">
              <span className="text-3xl group-hover:scale-110 transition-transform duration-300">🍔</span>
              <span className="text-xl font-black tracking-tighter text-white group-hover:text-[#f58220] transition-colors">THE CRAVE</span>
            </Link>
            <p className="text-stone-400 text-sm leading-relaxed max-w-xs font-normal">
              Premium food delivery & marketplace platform. Connecting food lovers with top franchises, independent outlets, and Kota Spots across Soshanguve and Pretoria.
            </p>
            <div className="flex gap-3">
              <a href="#" className="w-10 h-10 bg-stone-800 border border-stone-700 rounded-xl flex items-center justify-center text-stone-400 hover:bg-[#f58220] hover:border-[#f58220] hover:text-white transition-all duration-300">
                <FacebookIcon size={18} />
              </a>
              <a href="#" className="w-10 h-10 bg-stone-800 border border-stone-700 rounded-xl flex items-center justify-center text-stone-400 hover:bg-[#f58220] hover:border-[#f58220] hover:text-white transition-all duration-300">
                <InstagramIcon size={18} />
              </a>
              <a href="#" className="w-10 h-10 bg-stone-800 border border-stone-700 rounded-xl flex items-center justify-center text-stone-400 hover:bg-[#f58220] hover:border-[#f58220] hover:text-white transition-all duration-300">
                <TwitterIcon size={18} />
              </a>
            </div>
          </div>

          {/* Quick Links */}
          <div className="space-y-6">
            <h4 className="text-xs font-black uppercase tracking-[0.2em] text-white">Quick Links</h4>
            <ul className="space-y-3.5">
              <li>
                <Link to="/join-us" className="inline-block text-sm font-bold text-[#f58220] hover:text-amber-400 hover:translate-x-1 transition-all duration-200">
                  🤝 Partner With Us & Proposals
                </Link>
              </li>
              <li>
                <Link to="/order" className="inline-block text-sm font-bold text-stone-300 hover:text-[#f58220] hover:translate-x-1 transition-all duration-200">
                  Order Food Now
                </Link>
              </li>
              <li>
                <Link to="/support" className="inline-block text-sm font-bold text-stone-300 hover:text-[#f58220] hover:translate-x-1 transition-all duration-200">
                  Support & Refund Portal
                </Link>
              </li>
              <li>
                <Link to="/profile" className="inline-block text-sm font-bold text-stone-300 hover:text-[#f58220] hover:translate-x-1 transition-all duration-200">
                  My Account Profile
                </Link>
              </li>
              <li>
                <Link to="/login" className="inline-block text-sm font-bold text-stone-300 hover:text-[#f58220] hover:translate-x-1 transition-all duration-200">
                  Merchant / Courier Login
                </Link>
              </li>
            </ul>
          </div>

          {/* Policies Column */}
          <div className="space-y-6">
            <h4 className="text-xs font-black uppercase tracking-[0.2em] text-white">Legal & Policies</h4>
            <ul className="space-y-3.5">
              <li>
                <Link to="/terms" className="inline-block text-sm font-bold text-stone-300 hover:text-[#f58220] hover:translate-x-1 transition-all duration-200">
                  Terms of Use
                </Link>
              </li>
              <li>
                <Link to="/privacy" className="inline-block text-sm font-bold text-stone-300 hover:text-[#0a9396] hover:translate-x-1 transition-all duration-200">
                  Privacy Policy (PoPIA)
                </Link>
              </li>
              <li>
                <Link to="/shipping" className="inline-block text-sm font-bold text-stone-300 hover:text-[#9b5de5] hover:translate-x-1 transition-all duration-200">
                  Shipping & Delivery Policy
                </Link>
              </li>
              <li>
                <Link to="/refund-policy" className="inline-block text-sm font-bold text-stone-300 hover:text-[#ee9b00] hover:translate-x-1 transition-all duration-200">
                  Refund & Dispute Policy
                </Link>
              </li>
            </ul>
          </div>

          {/* Contact Info */}
          <div className="space-y-6">
            <h4 className="text-xs font-black uppercase tracking-[0.2em] text-white">Contact & Support</h4>
            <ul className="space-y-4">
              <li className="flex items-start gap-3">
                <Mail className="text-[#f58220] mt-1 shrink-0" size={16} />
                <a href="mailto:info@thecrave.co.za" className="text-sm font-bold text-stone-300 hover:text-[#f58220] transition-colors break-all">
                  info@thecrave.co.za
                </a>
              </li>
              <li className="flex items-start gap-3">
                <Phone className="text-[#f58220] mt-1 shrink-0" size={16} />
                <a href="tel:0815096491" className="text-sm font-bold text-stone-300 hover:text-[#f58220] transition-colors">
                  0815096491
                </a>
              </li>
              <li className="flex items-start gap-4">
                <MapPin className="text-[#f58220] mt-1 shrink-0" size={16} />
                <span className="text-sm font-bold text-stone-300 leading-relaxed">
                  Soshanguve, Pretoria,<br />Gauteng, South Africa
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-8 border-t border-stone-800 flex flex-col md:flex-row justify-between items-center gap-6">
          <p className="text-xs font-semibold text-stone-400 text-center md:text-left">
            © {currentYear} The Crave Delivery Service (https://thecrave.co.za). All rights reserved. Registered in South Africa under ECTA, CPA & PoPIA.
          </p>
          <div className="flex items-center gap-6">
            <span className="text-[10px] font-bold text-stone-500 uppercase tracking-widest">Secured by Paystack</span>
            <div className="opacity-70 hover:opacity-100 transition-opacity">
              <MastercardLogo className="h-5" />
            </div>
            <div className="opacity-70 hover:opacity-100 transition-opacity">
              <VisaLogo className="h-3.5" />
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
