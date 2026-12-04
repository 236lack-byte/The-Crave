import React, { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import { Restaurant } from '../types';
import { 
  QrCode, Copy, Check, Download, ExternalLink, Sparkles, Image as ImageIcon, 
  Share2, ShieldCheck, HelpCircle, Palette, FileText, Smartphone, Printer, Flame 
} from 'lucide-react';
import { cn } from '../lib/utils';

interface Props {
  restaurant: Restaurant;
  fullMenuUrl?: string;
}

export default function RestaurantQrPromotions({ restaurant, fullMenuUrl }: Props) {
  const [useCustomDomain, setUseCustomDomain] = useState(true);
  const [customDomainBase, setCustomDomainBase] = useState('https://thecrave.co.za');

  const activeBase = useCustomDomain 
    ? (customDomainBase.trim() || 'https://thecrave.co.za')
    : (typeof window !== 'undefined' ? window.location.origin : 'https://thecrave.co.za');

  const menuUrl = fullMenuUrl || `${activeBase.replace(/\/$/, '')}/order?restaurantId=${restaurant.id}`;
  
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);
  
  // Customization state
  const [qrFgColor, setQrFgColor] = useState('#f58220');
  const [qrBgColor, setQrBgColor] = useState('#ffffff');
  const [posterTitle, setPosterTitle] = useState(`Scan to order from ${restaurant.name}`);
  const [posterSubtitle, setPosterSubtitle] = useState('Fast local delivery & pickup on The Crave');
  const [cardStyle, setCardStyle] = useState<'dark' | 'white' | 'square' | 'story'>('dark');
  const [includeBranding, setIncludeBranding] = useState(true);

  // QR outputs
  const [pngDataUrl, setPngDataUrl] = useState<string>('');
  const [svgString, setSvgString] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState(true);

  const posterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let isMounted = true;
    setIsGenerating(true);

    async function generateQr() {
      try {
        const darkColor = qrFgColor;
        const lightColor = qrBgColor;

        const pngUrl = await QRCode.toDataURL(menuUrl, {
          width: 1000,
          margin: 2,
          color: {
            dark: darkColor,
            light: lightColor,
          },
          errorCorrectionLevel: 'H',
        });

        const svgStr = await QRCode.toString(menuUrl, {
          type: 'svg',
          margin: 2,
          color: {
            dark: darkColor,
            light: lightColor,
          },
          errorCorrectionLevel: 'H',
        });

        if (isMounted) {
          setPngDataUrl(pngUrl);
          setSvgString(svgStr);
          setIsGenerating(false);
        }
      } catch (err) {
        console.error('Error generating QR code:', err);
        if (isMounted) setIsGenerating(false);
      }
    }

    generateQr();

    return () => {
      isMounted = false;
    };
  }, [menuUrl, qrFgColor, qrBgColor]);

  const handleCopyLink = () => {
    navigator.clipboard.writeText(menuUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleDownloadPng = () => {
    if (!pngDataUrl) return;
    const a = document.createElement('a');
    a.href = pngDataUrl;
    a.download = `${restaurant.name.replace(/[^a-zA-Z0-9]/g, '_')}_Menu_QR.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadSvg = () => {
    if (!svgString) return;
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${restaurant.name.replace(/[^a-zA-Z0-9]/g, '_')}_Menu_QR.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const copyPromptText = (promptKey: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedPrompt(promptKey);
    setTimeout(() => setCopiedPrompt(null), 2500);
  };

  const aiPrompts = [
    {
      id: 'fast_food',
      title: '🍔 Gourmet Food Poster (A4 / Printable Flyer)',
      prompt: `A high-resolution, vibrant promotional poster for ${restaurant.name} featuring signature dishes like burgers, ribs, and wraps on a dark textured background. Bold golden typography saying "SCAN & ORDER ONLINE". Include a clean empty white square frame in the bottom right corner reserved for a QR code.`
    },
    {
      id: 'social_story',
      title: '📱 Social Media Story Graphic (9:16 Instagram/TikTok)',
      prompt: `Modern Instagram Story advertisement graphic for ${restaurant.name} with delicious meal close-ups, warm lighting, orange and dark slate accents, bold headline "ORDER ONLINE - FAST DELIVERY ON THE CRAVE", with a dedicated clear square space at the bottom center for QR code placement.`
    },
    {
      id: 'table_tent',
      title: '🪧 Table Tent / Restaurant Counter Sticker',
      prompt: `Clean, minimalist table tent card design for ${restaurant.name}, top half showing logo and motto "Skip the Queue - Scan to View Menu & Order", bottom half reserved with a prominent square frame for a QR code, professional restaurant branding.`
    }
  ];

  return (
    <div className="space-y-8 font-sans">
      {/* Top Banner */}
      <div className="bg-gradient-to-r from-stone-900 via-stone-800 to-stone-900 border border-white/10 rounded-3xl p-6 md:p-8 shadow-2xl relative overflow-hidden">
        <div className="absolute -right-10 -bottom-10 opacity-10 pointer-events-none">
          <QrCode size={240} className="text-primary" />
        </div>
        <div className="relative z-10 max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/20 border border-primary/30 text-primary text-xs font-black uppercase tracking-wider">
            <Sparkles size={14} />
            Restaurant Growth & Marketing Tools
          </div>
          <h2 className="text-2xl md:text-3xl font-black text-white tracking-tight">
            Direct Menu Link & QR Code Generator
          </h2>
          <p className="text-stone-300 text-sm leading-relaxed font-normal">
            Promote <span className="font-bold text-white">{restaurant.name}</span> across social media, WhatsApp groups, printed flyers, posters, table tents, and AI image generators. Customers who scan or click will land straight on your menu to order!
          </p>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        
        {/* Left Column: Direct Link & Customization (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          
          {/* Card 1: Direct Link */}
          <div className="bg-stone-900 border border-white/10 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white font-bold text-base">
                <Share2 className="text-primary" size={18} />
                <span>Your Direct Menu URL</span>
              </div>
              <span className="text-[10px] uppercase tracking-widest text-emerald-400 font-extrabold bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full">
                Active & Live
              </span>
            </div>

            <p className="text-xs text-stone-400">
              Share this direct link on your Instagram bio, Facebook page, WhatsApp stories, or SMS campaigns.
            </p>

            {/* Domain Selector */}
            <div className="bg-stone-950/60 border border-white/5 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-xs text-stone-300 font-bold">
                <span>Target Domain / Host:</span>
                <span className="text-[10px] text-amber-400 font-mono">thecrave.co.za</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setUseCustomDomain(true);
                    setCustomDomainBase('https://thecrave.co.za');
                  }}
                  className={cn(
                    "px-3 py-2 rounded-lg font-bold transition-all text-left flex items-center justify-between cursor-pointer border",
                    useCustomDomain
                      ? "bg-primary/20 border-primary text-white shadow-sm"
                      : "bg-stone-900 border-white/10 text-stone-400 hover:text-stone-200"
                  )}
                >
                  <span className="truncate">https://thecrave.co.za</span>
                  {useCustomDomain && <Check size={14} className="text-primary shrink-0 ml-1" />}
                </button>

                <button
                  type="button"
                  onClick={() => setUseCustomDomain(false)}
                  className={cn(
                    "px-3 py-2 rounded-lg font-bold transition-all text-left flex items-center justify-between cursor-pointer border",
                    !useCustomDomain
                      ? "bg-amber-500/20 border-amber-500 text-amber-200 shadow-sm"
                      : "bg-stone-900 border-white/10 text-stone-400 hover:text-stone-200"
                  )}
                >
                  <span className="truncate">Preview Host ({typeof window !== 'undefined' ? window.location.hostname.slice(0, 16) : 'Cloud Run'}...)</span>
                  {!useCustomDomain && <Check size={14} className="text-amber-400 shrink-0 ml-1" />}
                </button>
              </div>

              {useCustomDomain && (
                <div className="pt-1">
                  <input
                    type="text"
                    value={customDomainBase}
                    onChange={(e) => setCustomDomainBase(e.target.value)}
                    placeholder="https://thecrave.co.za"
                    className="w-full bg-stone-900 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-amber-300 font-mono focus:outline-none focus:border-primary"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex-1 bg-stone-950 border border-white/10 rounded-xl px-3.5 py-2.5 font-mono text-xs text-amber-300 truncate flex items-center gap-2">
                <ExternalLink size={14} className="text-stone-500 shrink-0" />
                <span className="truncate">{menuUrl}</span>
              </div>
              <button
                onClick={handleCopyLink}
                className={cn(
                  "px-4 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all shrink-0 cursor-pointer",
                  copiedLink
                    ? "bg-emerald-500 text-white shadow-lg"
                    : "bg-primary text-white hover:bg-primary/90 shadow-md"
                )}
              >
                {copiedLink ? (
                  <>
                    <Check size={16} />
                    <span>Link Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy size={16} />
                    <span>Copy Menu Link</span>
                  </>
                )}
              </button>
            </div>

            <div className="pt-2 flex items-center justify-between text-xs text-stone-400 border-t border-white/5">
              <span>Customer experience:</span>
              <a 
                href={menuUrl} 
                target="_blank" 
                rel="noopener noreferrer"
                className="text-primary hover:underline font-bold flex items-center gap-1"
              >
                Test Menu Link in New Tab
                <ExternalLink size={12} />
              </a>
            </div>
          </div>

          {/* Card 2: QR Code Customizer */}
          <div className="bg-stone-900 border border-white/10 rounded-2xl p-6 space-y-5">
            <div className="flex items-center gap-2 text-white font-bold text-base border-b border-white/10 pb-3">
              <Palette className="text-primary" size={18} />
              <span>Customize Your QR Poster & Code</span>
            </div>

            {/* Poster Header Text Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-stone-300">Poster Headline Text</label>
              <input
                type="text"
                value={posterTitle}
                onChange={(e) => setPosterTitle(e.target.value)}
                placeholder={`Scan to order from ${restaurant.name}`}
                className="w-full bg-stone-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-stone-600 focus:outline-none focus:border-primary"
              />
            </div>

            {/* Poster Subtitle Input */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-stone-300">Poster Subtitle / Tagline</label>
              <input
                type="text"
                value={posterSubtitle}
                onChange={(e) => setPosterSubtitle(e.target.value)}
                placeholder="Fast local delivery & pickup on The Crave"
                className="w-full bg-stone-950 border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-stone-600 focus:outline-none focus:border-primary"
              />
            </div>

            {/* QR Code Foreground Color Picker */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-stone-300">QR Code Color</label>
              <div className="flex flex-wrap gap-2.5">
                {[
                  { name: 'Crave Orange', hex: '#f58220' },
                  { name: 'Midnight Dark', hex: '#0f172a' },
                  { name: 'Emerald', hex: '#0a9396' },
                  { name: 'Purple', hex: '#9b5de5' },
                  { name: 'Classic Black', hex: '#000000' }
                ].map((col) => (
                  <button
                    key={col.hex}
                    type="button"
                    onClick={() => setQrFgColor(col.hex)}
                    className={cn(
                      "px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all cursor-pointer",
                      qrFgColor === col.hex
                        ? "border-primary bg-primary/20 text-white"
                        : "border-white/10 bg-white/5 text-stone-400 hover:text-white"
                    )}
                  >
                    <span className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/20" style={{ backgroundColor: col.hex }} />
                    <span>{col.name}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Frame / Poster Format */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-stone-300">Poster Frame Style</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { id: 'dark', label: 'Dark Glow', icon: Sparkles },
                  { id: 'white', label: 'Clean Print', icon: Printer },
                  { id: 'square', label: 'Feed (1:1)', icon: ImageIcon },
                  { id: 'story', label: 'Story (9:16)', icon: Smartphone }
                ].map((st) => {
                  const IconComp = st.icon;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setCardStyle(st.id as any)}
                      className={cn(
                        "p-3 rounded-xl border text-xs font-bold flex flex-col items-center gap-1.5 transition-all cursor-pointer text-center",
                        cardStyle === st.id
                          ? "border-primary bg-primary/20 text-white shadow-lg"
                          : "border-white/10 bg-white/5 text-stone-400 hover:text-white"
                      )}
                    >
                      <IconComp size={16} className={cardStyle === st.id ? "text-primary" : "text-stone-500"} />
                      <span>{st.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Toggle Crave Branding */}
            <div className="flex items-center justify-between pt-2 border-t border-white/10">
              <span className="text-xs font-bold text-stone-300">Include "Delivered by Crave" Logo Badge</span>
              <button
                type="button"
                onClick={() => setIncludeBranding(!includeBranding)}
                className={cn(
                  "w-12 h-6 rounded-full transition-colors relative p-0.5 cursor-pointer",
                  includeBranding ? "bg-primary" : "bg-stone-800"
                )}
              >
                <span 
                  className={cn(
                    "block w-5 h-5 bg-white rounded-full transition-transform shadow-md",
                    includeBranding ? "translate-x-6" : "translate-x-0"
                  )} 
                />
              </button>
            </div>
          </div>

        </div>

        {/* Right Column: Live Poster Preview & Downloads (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-stone-900 border border-white/10 rounded-2xl p-6 space-y-6 sticky top-6">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <span className="text-white font-bold text-sm flex items-center gap-2">
                <QrCode className="text-primary" size={16} />
                Live Poster & QR Preview
              </span>
              <span className="text-[10px] text-stone-400 font-mono">1000x1000 HQ</span>
            </div>

            {/* Visual Poster Frame Container */}
            <div className="flex justify-center">
              <div 
                ref={posterRef}
                className={cn(
                  "w-full rounded-2xl p-6 text-center flex flex-col items-center justify-between transition-all relative overflow-hidden shadow-2xl border",
                  cardStyle === 'dark' && "bg-stone-950 border-stone-800 text-white min-h-[380px]",
                  cardStyle === 'white' && "bg-white border-stone-200 text-stone-900 min-h-[380px]",
                  cardStyle === 'square' && "bg-gradient-to-br from-stone-900 to-stone-950 border-primary/30 text-white aspect-square justify-center gap-4",
                  cardStyle === 'story' && "bg-stone-950 border-amber-500/30 text-white min-h-[440px] justify-between py-8"
                )}
              >
                {/* Header info */}
                <div className="space-y-1.5 max-w-xs">
                  <div className="flex items-center justify-center gap-2 mb-1">
                    {restaurant.imageUrl ? (
                      <img src={restaurant.imageUrl} alt={restaurant.name} className="w-8 h-8 rounded-full object-cover border border-primary" />
                    ) : (
                      <span className="text-2xl">🍔</span>
                    )}
                    <span className={cn(
                      "font-black tracking-tight text-sm uppercase",
                      cardStyle === 'white' ? "text-stone-900" : "text-white"
                    )}>
                      {restaurant.name}
                    </span>
                  </div>
                  
                  <h4 className={cn(
                    "font-black text-sm md:text-base leading-tight",
                    cardStyle === 'white' ? "text-stone-900" : "text-white"
                  )}>
                    {posterTitle}
                  </h4>
                  
                  {posterSubtitle && (
                    <p className={cn(
                      "text-[11px] leading-tight font-medium opacity-80",
                      cardStyle === 'white' ? "text-stone-600" : "text-stone-300"
                    )}>
                      {posterSubtitle}
                    </p>
                  )}
                </div>

                {/* QR Code Container */}
                <div className="my-3 relative">
                  {isGenerating ? (
                    <div className="w-44 h-44 rounded-xl bg-stone-800/50 animate-pulse flex items-center justify-center text-xs text-stone-400">
                      Rendering QR...
                    </div>
                  ) : pngDataUrl ? (
                    <div className="p-3 bg-white rounded-2xl shadow-xl border border-stone-200 inline-block relative group">
                      <img 
                        src={pngDataUrl} 
                        alt="Restaurant QR Code" 
                        className="w-40 h-40 object-contain rounded-lg"
                      />
                    </div>
                  ) : (
                    <div className="text-xs text-red-400">Failed to render QR</div>
                  )}
                </div>

                {/* Branding Footer */}
                {includeBranding && (
                  <div className={cn(
                    "pt-2 border-t w-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-extrabold uppercase tracking-wider",
                    cardStyle === 'white' ? "border-stone-200 text-stone-500" : "border-white/10 text-stone-400"
                  )}>
                    <div className="flex items-center gap-1.5">
                      <span>🍔 Online Ordering via</span>
                      <span className="text-primary font-black">THE CRAVE</span>
                    </div>
                    <span className="text-amber-400/90 font-mono text-[9px] lowercase tracking-normal font-bold">thecrave.co.za</span>
                  </div>
                )}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2.5">
              <button
                onClick={handleDownloadPng}
                disabled={isGenerating || !pngDataUrl}
                className="w-full bg-primary hover:bg-primary/90 text-white font-bold py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-2 transition-all shadow-lg cursor-pointer disabled:opacity-50"
              >
                <Download size={16} />
                Download High-Res PNG (800x800)
              </button>

              <button
                onClick={handleDownloadSvg}
                disabled={isGenerating || !svgString}
                className="w-full bg-stone-800 hover:bg-stone-700 text-white font-bold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 border border-white/10 transition-all cursor-pointer disabled:opacity-50"
              >
                <FileText size={16} className="text-amber-400" />
                Download Vector SVG (For Print Shops)
              </button>
            </div>
          </div>
        </div>

      </div>

      {/* Section 3: AI Poster & Photo Editor Integration Guide */}
      <div className="bg-stone-900 border border-white/10 rounded-2xl p-6 md:p-8 space-y-6">
        <div className="flex items-center gap-3 border-b border-white/10 pb-4">
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
            <Sparkles size={20} />
          </div>
          <div>
            <h3 className="text-base font-black text-white">
              AI Poster Generators & Graphic Design Platforms Guide
            </h3>
            <p className="text-xs text-stone-400">
              Easily generate stunning posters using Canva, Midjourney, Photoshop, DALL-E, or ChatGPT, then paste your QR code.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {aiPrompts.map((item) => (
            <div key={item.id} className="bg-stone-950 border border-white/10 rounded-xl p-5 space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                  {item.title}
                </h4>
                <div className="bg-stone-900 border border-white/5 rounded-lg p-3 text-[11px] font-mono text-stone-300 leading-relaxed max-h-32 overflow-y-auto">
                  "{item.prompt}"
                </div>
              </div>

              <button
                onClick={() => copyPromptText(item.id, item.prompt)}
                className={cn(
                  "w-full py-2 px-3 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer",
                  copiedPrompt === item.id
                    ? "bg-emerald-500 text-white"
                    : "bg-white/5 hover:bg-white/10 text-stone-300 border border-white/10"
                )}
              >
                {copiedPrompt === item.id ? (
                  <>
                    <Check size={14} />
                    <span>Prompt Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} />
                    <span>Copy AI Prompt</span>
                  </>
                )}
              </button>
            </div>
          ))}
        </div>

        {/* Step-by-Step Instructions */}
        <div className="bg-stone-950/60 border border-white/5 rounded-xl p-5 grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
          <div className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-primary/20 text-primary font-black flex items-center justify-center text-xs shrink-0">1</span>
            <div>
              <p className="font-bold text-white">Generate Design</p>
              <p className="text-stone-400 text-[11px]">Use one of the prompts above in Midjourney, ChatGPT, or Canva.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-primary/20 text-primary font-black flex items-center justify-center text-xs shrink-0">2</span>
            <div>
              <p className="font-bold text-white">Download PNG QR</p>
              <p className="text-stone-400 text-[11px]">Click "Download High-Res PNG" from the preview box above.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-primary/20 text-primary font-black flex items-center justify-center text-xs shrink-0">3</span>
            <div>
              <p className="font-bold text-white">Overlay QR Code</p>
              <p className="text-stone-400 text-[11px]">Drop the QR code onto the blank square in your poster design.</p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-primary/20 text-primary font-black flex items-center justify-center text-xs shrink-0">4</span>
            <div>
              <p className="font-bold text-white">Print & Share</p>
              <p className="text-stone-400 text-[11px]">Post on social media or print on stickers, flyers, and table tents.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
