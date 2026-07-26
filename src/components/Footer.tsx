import React from 'react';
import { Link } from 'react-router-dom';
import { Flame, Facebook, Instagram, Twitter, Mail, Phone, MapPin } from 'lucide-react';

const Footer: React.FC = () => {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="bg-white border-t border-stone-200 pt-20 pb-10 font-sans">
      <div className="max-w-7xl mx-auto px-6 lg:px-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-12 mb-16">
          {/* Brand Column */}
          <div className="space-y-6">
            <Link to="/" className="flex items-center gap-2 group">
              <span className="text-3xl group-hover:scale-110 transition-transform duration-300">🍔</span>
              <span className="text-xl font-black tracking-tighter text-text-dark group-hover:text-primary transition-colors">THE CRAVE</span>
            </Link>
            <p className="text-text-dim text-sm leading-relaxed max-w-xs font-medium">
              Premium food delivery service. Sourcing the finest local ingredients for fast, fresh, and gourmet meals delivered directly to your doorstep in Pretoria.
            </p>
            <div className="flex gap-3">
              <a href="#" className="w-10 h-10 bg-stone-50 border border-stone-200/60 rounded-xl flex items-center justify-center text-text-dim hover:bg-primary hover:border-primary hover:text-white transition-all duration-300">
                <Facebook size={18} />
              </a>
              <a href="#" className="w-10 h-10 bg-stone-50 border border-stone-200/60 rounded-xl flex items-center justify-center text-text-dim hover:bg-primary hover:border-primary hover:text-white transition-all duration-300">
                <Instagram size={18} />
              </a>
              <a href="#" className="w-10 h-10 bg-stone-50 border border-stone-200/60 rounded-xl flex items-center justify-center text-text-dim hover:bg-primary hover:border-primary hover:text-white transition-all duration-300">
                <Twitter size={18} />
              </a>
            </div>
          </div>

          {/* Quick Links */}
          <div className="space-y-6">
            <h4 className="text-xs font-black uppercase tracking-[0.2em] text-text-dark">Quick Links</h4>
            <ul className="space-y-3.5">
              <li>
                <Link to="/join-us" className="inline-block text-sm font-bold text-[#f58220] hover:text-amber-600 hover:translate-x-1 transition-all duration-200">
                  🤝 Partner With Us & Proposals
                </Link>
              </li>
              <li>
                <Link to="/order" className="inline-block text-sm font-bold text-text-dim hover:text-primary hover:translate-x-1 transition-all duration-200">
                  Order Now
                </Link>
              </li>
              <li>
                <Link to="/support" className="inline-block text-sm font-bold text-text-dim hover:text-primary hover:translate-x-1 transition-all duration-200">
                  Support Portal
                </Link>
              </li>
              <li>
                <Link to="/profile" className="inline-block text-sm font-bold text-text-dim hover:text-primary hover:translate-x-1 transition-all duration-200">
                  My Account
                </Link>
              </li>
              <li>
                <Link to="/login" className="inline-block text-sm font-bold text-text-dim hover:text-primary hover:translate-x-1 transition-all duration-200">
                  Login / Register
                </Link>
              </li>
            </ul>
          </div>

          {/* Policies */}
          <div className="space-y-6">
            <h4 className="text-xs font-black uppercase tracking-[0.2em] text-text-dark">Policies</h4>
            <ul className="space-y-3.5">
              <li>
                <Link to="/terms" className="inline-block text-sm font-bold text-text-dim hover:text-primary hover:translate-x-1 transition-all duration-200">
                  Terms of Use
                </Link>
              </li>
              <li>
                <Link to="/privacy" className="inline-block text-sm font-bold text-text-dim hover:text-primary hover:translate-x-1 transition-all duration-200">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/shipping" className="inline-block text-sm font-bold text-text-dim hover:text-primary hover:translate-x-1 transition-all duration-200">
                  Shipping & Delivery
                </Link>
              </li>
              <li>
                <Link to="/refund-policy" className="inline-block text-sm font-bold text-text-dim hover:text-primary hover:translate-x-1 transition-all duration-200">
                  Refund Policy
                </Link>
              </li>
            </ul>
          </div>

          {/* Contact Info */}
          <div className="space-y-6">
            <h4 className="text-xs font-black uppercase tracking-[0.2em] text-text-dark">Contact Us</h4>
            <ul className="space-y-4">
              <li className="flex items-start gap-3">
                <Mail className="text-primary mt-1 shrink-0" size={16} />
                <a href="mailto:franssibiya18@gmail.com" className="text-sm font-bold text-text-dim hover:text-primary transition-colors break-all">
                  franssibiya18@gmail.com
                </a>
              </li>
              <li className="flex items-start gap-3">
                <Phone className="text-primary mt-1 shrink-0" size={16} />
                <a href="tel:0815096491" className="text-sm font-bold text-text-dim hover:text-primary transition-colors">
                  0815096491
                </a>
              </li>
              <li className="flex items-start gap-4">
                <MapPin className="text-primary mt-1 shrink-0" size={16} />
                <span className="text-sm font-bold text-text-dim leading-relaxed">
                  Soshanguve, Pretoria,<br />South Africa
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-8 border-t border-stone-100 flex flex-col md:flex-row justify-between items-center gap-6">
          <p className="text-[10px] font-bold text-text-dim uppercase tracking-widest text-center md:text-left">
            © {currentYear} The Crave Delivery Service. All rights reserved. Registered in South Africa.
          </p>
          <div className="flex items-center gap-6">
            <img src="https://upload.wikimedia.org/wikipedia/commons/b/b5/PayPal.svg" alt="PayPal" className="h-4 opacity-50 grayscale hover:grayscale-0 transition-all duration-300" />
            <img src="https://upload.wikimedia.org/wikipedia/commons/2/2a/Mastercard-logo.svg" alt="Mastercard" className="h-6 opacity-50 grayscale hover:grayscale-0 transition-all duration-300" />
            <img src="https://upload.wikimedia.org/wikipedia/commons/5/5e/Visa_Inc._logo.svg" alt="Visa" className="h-3 opacity-50 grayscale hover:grayscale-0 transition-all duration-300" />
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
