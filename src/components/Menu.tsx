import { useState, useEffect } from 'react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { collection, query, orderBy, onSnapshot } from 'firebase/firestore';
import { FoodProduct, Restaurant } from '../types';
import { formatCurrency, isRestaurantOpen, cn } from '../lib/utils';
import { Loader2, ArrowRight, Utensils, Store, Lock } from 'lucide-react';
import { motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';

export default function Menu() {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    const qRest = query(collection(db, 'restaurants'), orderBy('createdAt', 'desc'));
    const unsubRest = onSnapshot(qRest,
      (snapshot) => {
        const fetchedRest = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Restaurant));
        setRestaurants(fetchedRest);
        setLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'restaurants');
        setLoading(false);
      }
    );

    return () => unsubRest();
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="animate-spin text-primary" size={48} />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <div className="text-center mb-10 md:mb-16">
        <h2 className="text-3xl md:text-5xl font-extrabold tracking-tight text-white mb-4">
          Explore Our Restaurants
        </h2>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
        {restaurants.filter(restaurant => {
          if ((restaurant as any).isDeleted || (restaurant as any).status === 'deleted' || (restaurant as any).isActive === false) {
            return false;
          }
          if (restaurant.franchiseId) {
            const parentHq = restaurants.find(r => r.id === restaurant.franchiseId);
            if (!parentHq || (parentHq as any).isDeleted || (parentHq as any).status === 'deleted' || (parentHq as any).isActive === false) {
              return false;
            }
          }
          // Exclude franchise HQs (only show standard independent restaurants and franchise outlets)
          const isFranchiseHQ = (restaurant.isFranchise && !restaurant.franchiseId) || restaurants.some(r => r.franchiseId === restaurant.id);
          return !isFranchiseHQ;
        }).map((restaurant) => {
          const isOpen = isRestaurantOpen(restaurant);
          
          return (
            <motion.div
              key={restaurant.id}
              initial={{ opacity: 0, scale: 0.95 }}
              whileInView={{ opacity: 1, scale: 1 }}
              viewport={{ once: true }}
              whileHover={{ y: -10 }}
              className={cn(
                "group bg-white/5 border border-white/10 rounded-[2.5rem] overflow-hidden transition-all flex flex-col h-[400px] relative hover:bg-white/[0.08] cursor-pointer",
                !isOpen && "opacity-85"
              )}
              onClick={() => navigate(`/order?restaurantId=${restaurant.id}`)}
            >
              <div className={cn(
                "relative h-56 overflow-hidden",
                !isOpen && "grayscale brightness-50"
              )}>
                {restaurant.imageUrl ? (
                  <img 
                    src={restaurant.imageUrl} 
                    alt={restaurant.name} 
                    loading="lazy"
                    decoding="async"
                    className={cn(
                      "w-full h-full object-cover transition-transform duration-700",
                      isOpen && "group-hover:scale-110"
                    )} 
                    referrerPolicy="no-referrer" 
                  />
                ) : (
                  <div className="w-full h-full bg-white/5 flex items-center justify-center text-white/10">
                    <Store size={64} />
                  </div>
                )}
                {!isOpen && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 backdrop-blur-[2px]">
                    <div className="p-3 bg-red-500 rounded-full text-white mb-2 shadow-lg shadow-red-500/50">
                      <Lock size={24} />
                    </div>
                    <span className="text-red-500 font-black uppercase tracking-[0.2em] text-sm drop-shadow-md">Closed For Today</span>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-60" />
              </div>
              <div className="p-8 flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex justify-between items-start mb-4">
                    <h3 className={cn(
                      "text-2xl font-black text-white italic uppercase tracking-tight leading-tight",
                      !isOpen && "text-white/40"
                    )}>{restaurant.name}</h3>
                    <span className={cn(
                      "px-3 py-1 text-[9px] font-black uppercase tracking-widest rounded-full",
                      isOpen ? "bg-primary text-white" : "bg-white/10 text-white/30"
                    )}>
                      {restaurant.deliveryTime || '30 MIN'}
                    </span>
                  </div>
                  <p className="text-white/40 text-[11px] font-medium leading-relaxed line-clamp-2">
                    {restaurant.description || 'Exclusive gourmet experience delivered with precision.'}
                  </p>
                </div>
                <div className="flex items-center justify-between pt-4">
                  <span className={cn(
                    "text-[10px] font-black uppercase tracking-widest",
                    isOpen ? "text-primary" : "text-white/20"
                  )}>{restaurant.category}</span>
                  <div className={cn(
                    "p-3 rounded-2xl transition-all group-hover:bg-primary group-hover:text-white",
                    isOpen ? "bg-white/10 text-white" : "bg-white/5 text-white/40"
                  )}>
                    <ArrowRight size={20} />
                  </div>
                </div>
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
