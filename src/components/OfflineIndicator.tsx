import React from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { WifiOff, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  return (
    <AnimatePresence>
      {!isOnline && (
        <motion.div
          initial={{ y: 50, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 50, opacity: 0 }}
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:w-auto z-[9999] bg-stone-900/95 border border-amber-500/40 backdrop-blur-md px-4 py-3 rounded-2xl shadow-2xl flex items-center justify-between sm:justify-start gap-3 text-white text-xs"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
              <WifiOff size={15} />
            </div>
            <div>
              <p className="font-bold text-amber-400 uppercase tracking-wider text-[10px]">Offline Mode Active</p>
              <p className="text-stone-300 font-medium text-[11px]">Browsing locally cached menus and saved orders</p>
            </div>
          </div>
          <span className="flex items-center gap-1 text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full shrink-0">
            <Zap size={10} /> Fast Cache
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default OfflineIndicator;
