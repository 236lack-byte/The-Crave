import React, { createContext, useContext, useState, useCallback } from 'react';
import { CartItem } from '../types';

interface CartContextType {
  cart: CartItem[];
  addToCart: (item: CartItem) => void;
  removeFromCart: (key: string) => void;
  updateQuantity: (key: string, quantity: number) => void;
  replaceCart: (items: CartItem[]) => void;
  clearCart: () => void;
  cartTotal: number;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [cart, setCart] = useState<CartItem[]>([]);

  const addToCart = useCallback((item: CartItem) => {
    setCart(prev => {
      // Check if item from different restaurant is added
      if (prev.length > 0 && prev[0].restaurantId !== item.restaurantId) {
        if (!confirm('You already have items from another restaurant. Clear cart and add this item?')) {
          return prev;
        }
        return [item];
      }

      const itemKey = item.cartItemId || item.productId;
      const existingIndex = prev.findIndex(i => (i.cartItemId || i.productId) === itemKey);
      if (existingIndex > -1) {
        const nextCart = [...prev];
        nextCart[existingIndex] = {
          ...nextCart[existingIndex],
          quantity: nextCart[existingIndex].quantity + item.quantity
        };
        return nextCart;
      }
      return [...prev, item];
    });
  }, []);

  const removeFromCart = useCallback((key: string) => {
    setCart(prev => prev.filter(item => (item.cartItemId || item.productId) !== key));
  }, []);

  const updateQuantity = useCallback((key: string, quantity: number) => {
    setCart(prev => {
      if (quantity <= 0) return prev.filter(item => (item.cartItemId || item.productId) !== key);
      return prev.map(item => (item.cartItemId || item.productId) === key ? { ...item, quantity } : item);
    });
  }, []);

  const replaceCart = useCallback((items: CartItem[]) => {
    setCart(Array.isArray(items) ? items : []);
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
  }, []);

  const cartTotal = cart.reduce((total, item) => total + (item.price * item.quantity), 0);

  return (
    <CartContext.Provider value={{ cart, addToCart, removeFromCart, updateQuantity, replaceCart, clearCart, cartTotal }}>
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};
