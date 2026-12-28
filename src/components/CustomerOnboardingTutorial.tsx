import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { ChevronRight, ChevronLeft, X, ArrowDown, ArrowRight, ArrowLeft } from 'lucide-react';
import { cn } from '../lib/utils';

export type TutorialStage = 'restaurants' | 'menu_categories' | 'menu_dishes' | 'customizer' | 'cart';

type GestureType = 'tap' | 'scroll-down' | 'swipe-horizontal' | 'scroll-and-tap';

interface TutorialStepDef {
  id: string;
  stage: TutorialStage;
  selector: string;
  title: string;
  description: string;
  gesture: GestureType;
}

const ALL_TUTORIAL_STEPS: TutorialStepDef[] = [
  // Stage 1: Restaurant Discovery
  {
    id: 'delivery-location',
    stage: 'restaurants',
    selector: '[data-tutorial="delivery-location"]',
    title: 'Set your delivery pin first',
    description:
      'Tap Use current location or Confirm on map so we calculate accurate delivery fees and show kitchens in range.',
    gesture: 'tap',
  },
  {
    id: 'cuisine-strip',
    stage: 'restaurants',
    selector: '[data-tutorial="cuisine-strip"]',
    title: 'Scroll sideways to filter cuisines',
    description:
      'Swipe left or right across categories, or search any dish name (like ribs, pizza, or kota) right below.',
    gesture: 'swipe-horizontal',
  },
  {
    id: 'restaurant-card',
    stage: 'restaurants',
    selector: '[data-tutorial="restaurant-card-first"]',
    title: 'Choose any open restaurant',
    description:
      'Scroll down to check ratings and km distance, then tap an open kitchen to browse its menu and specials.',
    gesture: 'scroll-and-tap',
  },

  // Stage 2A: Inside a Restaurant's Category Tiles
  {
    id: 'menu-categories',
    stage: 'menu_categories',
    selector: '[data-tutorial="menu-categories"]',
    title: 'Pick a menu category',
    description:
      'Kitchens organize dishes into timed menus or combos. Tap any menu tile to browse its dishes.',
    gesture: 'tap',
  },

  // Stage 2B: Inside Dish List
  {
    id: 'product-add',
    stage: 'menu_dishes',
    selector: '[data-tutorial="product-add-btn"]',
    title: 'Tap Add to Selection to customize',
    description:
      'Tapping a dish opens its options sheet where you choose flavors, required sauces, and optional paid extras.',
    gesture: 'scroll-and-tap',
  },

  // Stage 3: Inside Dish Customization Modal (Don't miss Paid Extras)
  {
    id: 'addon-section',
    stage: 'customizer',
    selector: '[data-tutorial="addon-section"]',
    title: 'Choose required flavors or sauces',
    description:
      'Pick your options (or None of the above) to unlock adding the item. Ordering 2+? Customize each item or tap Copy 1 to All.',
    gesture: 'scroll-and-tap',
  },
  {
    id: 'extras-quick-jump',
    stage: 'customizer',
    selector: '[data-tutorial="extras-quick-jump"]',
    title: 'Shortcut to Paid Extras',
    description:
      'Tap any extra chip right above your subtotal to jump straight to paid sides, cheese, sauces, or drinks.',
    gesture: 'scroll-down',
  },
  {
    id: 'extras-section',
    stage: 'customizer',
    selector: '[data-tutorial="extras-section"]',
    title: "Don't miss Paid Extras & Additions",
    description:
      'Scroll down inside this modal and tap + Add on paid extras to boost your meal. Watch for bonus combo pop-ups too.',
    gesture: 'scroll-and-tap',
  },

  // Stage 4: Cart & Checkout
  {
    id: 'fulfillment-choice',
    stage: 'cart',
    selector: '[data-tutorial="fulfillment-choice"]',
    title: 'Switch between Delivery & Pick Up',
    description:
      'Collecting at the store? Tap Pick Up to pay R0.00 delivery fee and get notified the moment your food is ready.',
    gesture: 'tap',
  },
  {
    id: 'checkout-button',
    stage: 'cart',
    selector: '[data-tutorial="checkout-button"]',
    title: 'Complete secure checkout',
    description:
      'Review your delivery fee and total, then tap Checkout to pay with Card, Instant EFT, or Cash on Delivery where supported.',
    gesture: 'tap',
  },
];

const STORAGE_DISABLED_KEY = 'crave_tutorial_disabled_v1';
const STORAGE_SEEN_STAGES_KEY = 'crave_tutorial_seen_stages_v1';

function readSeenStages(): Set<TutorialStage> {
  try {
    const raw = localStorage.getItem(STORAGE_SEEN_STAGES_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return new Set(arr as TutorialStage[]);
    }
  } catch {}
  return new Set();
}

function writeSeenStage(stage: TutorialStage) {
  try {
    const current = readSeenStages();
    current.add(stage);
    localStorage.setItem(STORAGE_SEEN_STAGES_KEY, JSON.stringify(Array.from(current)));
  } catch {}
}

function isTutorialGloballyDisabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_DISABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function resetCustomerOnboardingTutorial() {
  try {
    localStorage.removeItem(STORAGE_DISABLED_KEY);
    localStorage.removeItem(STORAGE_SEEN_STAGES_KEY);
  } catch {}
}

interface AnimatedHandPointerProps {
  gesture: GestureType;
  reducedMotion: boolean;
}

const HandCursorSvg = () => (
  <svg
    width="34"
    height="38"
    viewBox="0 0 36 40"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="drop-shadow-[0_6px_12px_rgba(0,0,0,0.65)]"
    aria-hidden="true"
  >
    <path
      d="M14.2 3.5C14.2 2.11929 15.3193 1 16.7 1C18.0807 1 19.2 2.11929 19.2 3.5V15.4C19.8 14.95 20.6 14.7 21.45 14.7C22.65 14.7 23.65 15.3 24.15 16.2C24.8 15.75 25.6 15.5 26.45 15.5C27.7 15.5 28.75 16.15 29.25 17.1C29.85 16.75 30.55 16.55 31.3 16.55C33.15 16.55 34.5 17.95 34.5 19.8V26.4C34.5 32.8 29.7 38 23.2 38H18.4C14.9 38 11.75 36.25 9.85 33.4L4.7 25.65C3.85 24.38 4.22 22.66 5.52 21.86C6.75 21.1 8.36 21.45 9.18 22.64L14.2 29.8V3.5Z"
      fill="#FFFFFF"
      stroke="#1C1917"
      strokeWidth="2.2"
      strokeLinejoin="round"
    />
  </svg>
);

const AnimatedGestureOverlay: React.FC<AnimatedHandPointerProps> = ({ gesture, reducedMotion }) => {
  if (reducedMotion) {
    return (
      <div className="flex items-center gap-2 pointer-events-none select-none">
        <HandCursorSvg />
      </div>
    );
  }

  if (gesture === 'swipe-horizontal') {
    return (
      <div className="flex flex-col items-center gap-1 pointer-events-none select-none">
        <div className="flex items-center gap-1.5 bg-stone-950/90 border border-white/15 px-2.5 py-1 rounded-lg text-[10px] font-bold text-[#f58220] shadow-lg">
          <motion.span
            animate={{ x: [0, -5, 0] }}
            transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut' }}
          >
            <ArrowLeft size={12} />
          </motion.span>
          <span className="whitespace-nowrap">Swipe sideways</span>
          <motion.span
            animate={{ x: [0, 5, 0] }}
            transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut' }}
          >
            <ArrowRight size={12} />
          </motion.span>
        </div>
        <motion.div
          animate={{ x: [-18, 22, -18] }}
          transition={{ repeat: Infinity, duration: 1.8, ease: 'easeInOut' }}
        >
          <HandCursorSvg />
        </motion.div>
      </div>
    );
  }

  if (gesture === 'scroll-down') {
    return (
      <div className="flex flex-col items-center gap-1 pointer-events-none select-none">
        <div className="flex flex-col items-center -space-y-2 text-[#f58220]">
          <motion.div
            animate={{ y: [0, 6, 0], opacity: [0.4, 1, 0.4] }}
            transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut' }}
          >
            <ArrowDown size={18} strokeWidth={2.5} />
          </motion.div>
          <motion.div
            animate={{ y: [0, 6, 0], opacity: [0.85, 0.3, 0.85] }}
            transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut', delay: 0.25 }}
          >
            <ArrowDown size={18} strokeWidth={2.5} />
          </motion.div>
        </div>
        <motion.div
          animate={{ y: [0, 12, 0] }}
          transition={{ repeat: Infinity, duration: 1.4, ease: 'easeInOut' }}
        >
          <HandCursorSvg />
        </motion.div>
      </div>
    );
  }

  if (gesture === 'scroll-and-tap') {
    return (
      <div className="flex flex-col items-center gap-1 pointer-events-none select-none">
        <motion.div
          animate={{ y: [0, 7, 0] }}
          transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut' }}
          className="text-[#f58220]"
        >
          <ArrowDown size={20} strokeWidth={2.75} />
        </motion.div>
        <div className="relative flex items-center justify-center">
          <motion.span
            className="absolute -top-1 left-2.5 w-6 h-6 rounded-full border-2 border-[#f58220]"
            animate={{ scale: [0.7, 1.5], opacity: [0.9, 0] }}
            transition={{ repeat: Infinity, duration: 1.2, ease: 'easeOut' }}
          />
          <motion.div
            animate={{ y: [0, -4, 0], scale: [1, 0.92, 1] }}
            transition={{ repeat: Infinity, duration: 1.2, ease: 'easeInOut' }}
          >
            <HandCursorSvg />
          </motion.div>
        </div>
      </div>
    );
  }

  // Default: 'tap'
  return (
    <div className="relative flex flex-col items-center pointer-events-none select-none">
      <motion.span
        className="w-7 h-7 rounded-full border-2 border-[#f58220]"
        animate={{ scale: [0.65, 1.45], opacity: [0.95, 0] }}
        transition={{ repeat: Infinity, duration: 1.25, ease: 'easeOut' }}
      />
      <motion.div
        className="-mt-3"
        animate={{ y: [0, -5, 0], scale: [1, 0.92, 1] }}
        transition={{ repeat: Infinity, duration: 1.25, ease: 'easeInOut' }}
      >
        <HandCursorSvg />
      </motion.div>
    </div>
  );
};

interface CustomerOnboardingTutorialProps {
  activeStage: TutorialStage;
  enabledForUser: boolean;
  replayNonce: number;
  isReady?: boolean;
}

export const CustomerOnboardingTutorial: React.FC<CustomerOnboardingTutorialProps> = ({
  activeStage,
  enabledForUser,
  replayNonce,
  isReady = true,
}) => {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [isOpen, setIsOpen] = useState(false);
  const [currentStepIdx, setCurrentStepIdx] = useState(0);
  const [stageSteps, setStageSteps] = useState<TutorialStepDef[]>([]);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 1024,
    h: typeof window !== 'undefined' ? window.innerHeight : 768,
  });

  const lastAutoStageRef = useRef<string>('');
  const prevReplayNonceRef = useRef<number>(replayNonce);

  const resolveAvailableSteps = useCallback((stage: TutorialStage): TutorialStepDef[] => {
    const candidates = ALL_TUTORIAL_STEPS.filter((s) => s.stage === stage);
    return candidates.filter((step) => Boolean(document.querySelector(step.selector)));
  }, []);

  const launchStage = useCallback(
    (stage: TutorialStage, isManualReplay: boolean) => {
      const available = resolveAvailableSteps(stage);
      if (available.length === 0) {
        setIsOpen(false);
        return false;
      }
      setStageSteps(available);
      setCurrentStepIdx(0);
      setIsOpen(true);
      if (!isManualReplay) {
        writeSeenStage(stage);
      }
      return true;
    },
    [resolveAvailableSteps]
  );

  // Manual replay trigger from "Guide" button
  useEffect(() => {
    if (replayNonce === prevReplayNonceRef.current) return;
    prevReplayNonceRef.current = replayNonce;
    resetCustomerOnboardingTutorial();
    lastAutoStageRef.current = '';
    const timer = window.setTimeout(() => {
      launchStage(activeStage, true);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [replayNonce, activeStage, launchStage]);

  // Automatic first-time launch per stage
  useEffect(() => {
    if (!enabledForUser || !isReady) return;
    if (isTutorialGloballyDisabled()) return;

    const seen = readSeenStages();
    if (seen.has(activeStage)) {
      // Close stale overlay from an earlier stage when switching views
      setIsOpen((prev) => {
        if (!prev) return false;
        const activeStep = stageSteps[currentStepIdx];
        return activeStep?.stage === activeStage;
      });
      return;
    }

    const attemptKey = `${activeStage}`;
    if (lastAutoStageRef.current === attemptKey) return;

    const delayMs = activeStage === 'customizer' ? 320 : 650;
    const timer = window.setTimeout(() => {
      const available = resolveAvailableSteps(activeStage);
      if (available.length > 0) {
        lastAutoStageRef.current = attemptKey;
        launchStage(activeStage, false);
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [activeStage, enabledForUser, isReady, launchStage, resolveAvailableSteps, stageSteps, currentStepIdx]);

  // Close tutorial automatically if the user navigated away from the active stage mid-step
  useEffect(() => {
    if (!isOpen) return;
    const activeStep = stageSteps[currentStepIdx];
    if (activeStep && activeStep.stage !== activeStage) {
      setIsOpen(false);
    }
  }, [activeStage, isOpen, stageSteps, currentStepIdx]);

  const activeStep = isOpen ? stageSteps[currentStepIdx] || null : null;

  // Scroll the highlighted element into view smoothly whenever activeStep changes
  useEffect(() => {
    if (!isOpen || !activeStep) return;
    const el = document.querySelector(activeStep.selector) as HTMLElement | null;
    if (!el) return;

    try {
      el.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'center',
        inline: 'center',
      });
    } catch {
      el.scrollIntoView();
    }
  }, [isOpen, activeStep, prefersReducedMotion]);

  // Track exact live position of the highlighted element across scroll, modal scroll, and resize
  useEffect(() => {
    if (!isOpen || !activeStep) {
      setTargetRect(null);
      return;
    }

    let rafId = 0;
    const updatePosition = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      const el = document.querySelector(activeStep.selector) as HTMLElement | null;
      if (!el) {
        setTargetRect(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      setTargetRect(rect);
    };

    updatePosition();
    const interval = window.setInterval(updatePosition, 180);
    const onScrollOrResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(updatePosition);
    };

    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);

    return () => {
      window.clearInterval(interval);
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [isOpen, activeStep]);

  const handleCloseStage = useCallback(() => {
    if (activeStep) {
      writeSeenStage(activeStep.stage);
    }
    setIsOpen(false);
  }, [activeStep]);

  const handleDisableAllTips = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_DISABLED_KEY, '1');
    } catch {}
    setIsOpen(false);
  }, []);

  const handleNext = useCallback(() => {
    if (currentStepIdx + 1 < stageSteps.length) {
      setCurrentStepIdx((prev) => prev + 1);
    } else {
      handleCloseStage();
    }
  }, [currentStepIdx, stageSteps.length, handleCloseStage]);

  const handleBack = useCallback(() => {
    if (currentStepIdx > 0) {
      setCurrentStepIdx((prev) => prev - 1);
    }
  }, [currentStepIdx]);

  // Compute safe coachmark card coordinates & hand/arrow coordinates
  const layout = useMemo(() => {
    if (!targetRect) return null;
    const pad = 8;
    const spotlight = {
      top: Math.max(8, targetRect.top - pad),
      left: Math.max(8, targetRect.left - pad),
      width: Math.min(viewport.w - 16, targetRect.width + pad * 2),
      height: Math.min(viewport.h - 16, targetRect.height + pad * 2),
    };

    const cardWidth = Math.min(350, viewport.w - 32);
    const estimatedCardHeight = 195;
    const centerX = spotlight.left + spotlight.width / 2;
    const cardLeft = Math.max(16, Math.min(viewport.w - cardWidth - 16, centerX - cardWidth / 2));

    const spaceBelow = viewport.h - (spotlight.top + spotlight.height);
    const spaceAbove = spotlight.top;
    const placeAbove = spaceBelow < estimatedCardHeight + 24 && spaceAbove > estimatedCardHeight + 20;

    let cardTop: number;
    if (placeAbove) {
      cardTop = Math.max(16, spotlight.top - estimatedCardHeight - 16);
    } else if (spaceBelow >= estimatedCardHeight + 16) {
      cardTop = Math.min(viewport.h - estimatedCardHeight - 16, spotlight.top + spotlight.height + 16);
    } else {
      // Large container covering most of viewport -> dock cleanly at bottom with margin
      cardTop = Math.max(16, viewport.h - estimatedCardHeight - 18);
    }

    // Place animated hand near the actionable region of the target
    const handLeft = Math.max(
      24,
      Math.min(viewport.w - 72, spotlight.left + Math.min(spotlight.width * 0.72, spotlight.width - 42))
    );
    const handTop = Math.max(
      24,
      Math.min(viewport.h - 90, spotlight.top + Math.min(spotlight.height * 0.45, 72))
    );

    return {
      spotlight,
      cardWidth,
      cardLeft,
      cardTop,
      handLeft,
      handTop,
      placeAbove,
    };
  }, [targetRect, viewport]);

  if (typeof document === 'undefined' || !isOpen || !activeStep || !layout) {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[120] pointer-events-none"
      role="dialog"
      aria-label="Customer ordering guide"
    >
      {/* Spotlight Cutout Frame — pointer-events-none keeps live buttons & scrolling completely interactive */}
      <div
        className="fixed rounded-2xl border-2 border-[#f58220] transition-all duration-200 pointer-events-none"
        style={{
          top: layout.spotlight.top,
          left: layout.spotlight.left,
          width: layout.spotlight.width,
          height: layout.spotlight.height,
          boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.72)',
        }}
      />

      {/* Animated Hand & Scrolling Arrow Indicator */}
      <div
        className="fixed z-[122] pointer-events-none transition-all duration-200"
        style={{
          top: layout.handTop,
          left: layout.handLeft,
        }}
      >
        <AnimatedGestureOverlay gesture={activeStep.gesture} reducedMotion={prefersReducedMotion} />
      </div>

      {/* Coachmark Guidance Card */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeStep.id}
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: layout.placeAbove ? -8 : 8 }}
          animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: layout.placeAbove ? -8 : 8 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="fixed z-[125] pointer-events-auto bg-[#141414] border border-white/15 rounded-2xl p-4 shadow-2xl text-white"
          style={{
            top: layout.cardTop,
            left: layout.cardLeft,
            width: layout.cardWidth,
          }}
        >
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="flex items-center gap-2 text-xs text-stone-400 font-medium">
              <span className="text-[#f58220] font-semibold">Quick Guide</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Step {currentStepIdx + 1} / {stageSteps.length}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCloseStage}
              aria-label="Close guide"
              className="min-h-[40px] min-w-[40px] -mr-2 -mt-1 rounded-xl text-stone-400 hover:text-white hover:bg-white/10 transition-colors flex items-center justify-center cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>

          <h3 className="text-base font-bold text-white leading-snug mb-1.5">
            {activeStep.title}
          </h3>
          <p className="text-xs text-stone-300 leading-relaxed mb-4">
            {activeStep.description}
          </p>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={handleDisableAllTips}
              className="min-h-[44px] px-2 text-xs font-semibold text-stone-400 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Don&apos;t show tips
            </button>

            <div className="flex items-center gap-2 shrink-0">
              {currentStepIdx > 0 && (
                <button
                  type="button"
                  onClick={handleBack}
                  className={cn(
                    'min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer'
                  )}
                >
                  <ChevronLeft size={14} />
                  <span>Back</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleNext}
                className="min-h-[44px] px-4 rounded-xl bg-[#f58220] hover:opacity-95 text-white text-xs font-bold transition-opacity whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
              >
                <span>{currentStepIdx + 1 < stageSteps.length ? 'Next' : 'Got it'}</span>
                {currentStepIdx + 1 < stageSteps.length && <ChevronRight size={14} />}
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>,
    document.body
  );
};

export default CustomerOnboardingTutorial;
