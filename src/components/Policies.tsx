import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { ChevronLeft, Shield, FileText, Truck, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

interface PolicyPageProps {
  type: 'terms' | 'privacy' | 'shipping' | 'refund';
}

const Policies: React.FC<PolicyPageProps> = ({ type }) => {
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [type]);

  const content = {
    terms: {
      title: 'Terms of Use',
      icon: <FileText className="text-primary" size={32} />,
      lastUpdated: 'May 20, 2026',
      sections: [
        {
          title: '1. Bound by Agreement',
          body: 'By accessing and order-placing through The Crave Delivery platform, you unconditionally accept and agree to follow these Terms of Use. If you do not agree to these terms, you may not use our premium delivery services.'
        },
        {
          title: '2. Soshanguve & Pretoria Service Area',
          body: 'The Crave operates an online logistics and gourmet delivery platform focused on designated sectors within Soshanguve, Pretoria, South Africa. We reserve the full right to adjust our geographical delivery boundary, set operational hours, and refuse service to any address deemed inaccessible, unsafe, or outside active coverage.'
        },
        {
          title: '3. Customer Account Responsibility',
          body: 'You are solely responsible for ensuring the confidentiality of your credentials and account information. You agree to take full commercial responsibility for all food orders and logistics requests processed via your verified number/email.'
        },
        {
          title: '4. Paystack Payments & Currency',
          body: 'All financial transactions are conducted in South African Rand (ZAR) processed through the secure Paystack portal. Users must guarantee that they are authorized to use the chosen payment card/method.'
        },
        {
          title: '5. Dynamic Pricing & Adjustments',
          body: 'We reserve the right to review and adjust delivery fees, menu prices, and maximum radius options dynamically based on local fuel costs, driver availability, and load-shedding scheduling.'
        },
        {
          title: '6. The Merchant Compliance & Wallet System',
          body: 'Restaurants pay a structured commission based on order basket size: Basic Tier (18% for orders under R140), Silver Tier (15% for orders R140 - R199.99), and Gold Tier (12% for orders R200.00+). Independent restaurants receive monthly free ad banner posts based on their commission tier: Basic Tier (18%) includes 8 free ad banners per month, Silver Tier (15%/16%) includes 4 free ad banners per month, and Gold Tier (12%/13%) includes 2 free ad banners per month. If a restaurant increases its commission rate, any additional free ad banners unlocked by the higher tier become immediately available. When customer orders are batched together within our 5-minute checkout window, qualifying orders receive a R5.00 delivery discount for efficient batch dispatch.'
        }
      ]
    },
    privacy: {
      title: 'Privacy Policy',
      icon: <Shield className="text-primary" size={32} />,
      lastUpdated: 'May 20, 2026',
      sections: [
        {
          title: '1. Personal Information We Collect',
          body: 'To organize your delivery, we process details provided during setup or guest checkout: your full name, responsive contact cell number, active email address, and exact physical street or house address details in Soshanguve/Pretoria.'
        },
        {
          title: '2. GPS Location Data',
          body: 'Our driver system relies on real-time longitude and latitude coordinates. With your explicit browser or system permission, we map coordinates to locate your address precisely. Location details are shared strictly with the assigned driver for safety and efficiency.'
        },
        {
          title: '3. Data Security Measures',
          body: 'Your credentials and order data are hosted in secure Firebase Firestore instances. Financial card information is securely tokenized and processed via Paystack. We do not store raw card numbers on our servers.'
        },
        {
          title: '4. Communication Consent',
          body: 'By creating an account, you consent to receive order transaction alerts, active driver arrival confirmations, and service availability notifications via SMS, WhatsApp, or direct email.'
        }
      ]
    },
    shipping: {
      title: 'Shipping & Delivery Policy',
      icon: <Truck className="text-primary" size={32} />,
      lastUpdated: 'May 20, 2026',
      sections: [
        {
          title: '1. Soshanguve Sectors & Speed',
          body: 'We deliver exclusively within designated zones in Soshanguve and Pretoria, South Africa. Delivery timelines typically average between 45 minutes to 2 hours, subject to order backlog, traffic, and local weather patterns.'
        },
        {
          title: '2. Live Delivery Requirements',
          body: 'An adult must be at the provided address to receive and review the meal packages. Drivers will document order confirmations directly inside our real-time driver portal.'
        },
        {
          title: '3. Double-Check Addresses & 5-Minute Batch Window',
          body: 'Please double-check your map pins and house numbers before placing orders. Orders placed within a 5-minute checkout window are automatically evaluated for batch delivery dispatch to optimize transit times. If our courier reaches the selected pin but cannot connect with you after 10 minutes of active attempts, the order will be logged as completed and cannot be re-delivered without a supplementary radius charge.'
        },
        {
          title: '4. Operational Radius & Visibility Perimeter',
          body: 'Restaurants are strictly hidden from a customer\'s list if the straight-line distance exceeds their configured visibility perimeter (default <=6km, or restricted to <=4.5km or <=3km by platform management to prevent consumers from accidentally choosing distant duplicate options and incurring higher delivery fees), preventing cold food drops.'
        }
      ]
    },
    refund: {
      title: 'Refund Policy',
      icon: <RefreshCw className="text-primary" size={32} />,
      lastUpdated: 'May 20, 2026',
      sections: [
        {
          title: '1. Eligibility for Refunds',
          body: 'Our food preparation partners maintain superior hygiene standards. Refunds are authorized under strict conditions: food packaging arrived damaged, ordered items were missing, or technical payment issues resulted in a double charge via Paystack.'
        },
        {
          title: '2. Timeline for Submissions',
          body: 'Any claims regarding orders must be lodged directly through our Support Portal within 24 hours of delivery. Please provide the unique Order ID, photographic evidence of any incorrect dishes, and details of the complaint.'
        },
        {
          title: '3. South African Banking Processing Times',
          body: 'Approved refunds are directed back to the original funding card or account. It typically takes 3 to 5 business days to clear, governed by South African commercial banks.'
        }
      ]
    }
  };

  const currentPolicy = content[type];

  return (
    <div className="min-h-screen bg-stone-50 font-sans py-16 px-4">
      <div className="max-w-3xl mx-auto">
        <button 
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-text-dim hover:text-primary transition-colors font-bold text-xs uppercase tracking-widest mb-12 group"
        >
          <ChevronLeft size={16} className="group-hover:-translate-x-1 transition-transform" /> Back
        </button>

        <header className="mb-12">
          <div className="w-16 h-16 bg-white rounded-2xl flex items-center justify-center mb-6 shadow-sm border border-stone-200">
            {currentPolicy.icon}
          </div>
          <h1 className="text-3xl md:text-5xl font-black tracking-tight text-text-dark mb-3">{currentPolicy.title}</h1>
          <p className="text-text-dim text-sm italic font-medium">Last Updated: {currentPolicy.lastUpdated}</p>
        </header>

        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white rounded-3xl p-8 md:p-12 border border-stone-200 shadow-sm space-y-12"
        >
          {currentPolicy.sections.map((section, idx) => (
            <section key={idx} className="border-l-4 border-primary pl-6 py-1">
              <h2 className="text-xl font-bold text-text-dark mb-3">{section.title}</h2>
              <p className="text-text-dim leading-relaxed text-[15px]">
                {section.body}
              </p>
            </section>
          ))}
        </motion.div>

        <div className="mt-20 pt-12 border-t border-gray-100 text-center">
          <p className="text-text-dim text-xs font-bold mb-4">Have more questions?</p>
          <button 
            onClick={() => navigate('/support')}
            className="px-8 py-3 bg-primary text-white rounded-xl font-bold text-xs uppercase tracking-widest shadow-lg shadow-primary/20 hover:scale-105 transition-transform active:scale-95"
          >
            Contact Support
          </button>
        </div>
      </div>
    </div>
  );
};

export default Policies;
