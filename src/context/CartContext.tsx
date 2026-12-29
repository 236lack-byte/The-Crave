import React, { createContext, useContext, useState, useCallback } from 'react';
import { CartItem } from '../types';
import { appConfirm } from './DialogContext';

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
    const hasMismatch = cart.length > 0 && cart[0].restaurantId !== item.restaurantId;
    if (hasMismatch) {
      appConfirm({
        title: 'Start a New Cart?',
        message: 'You already have items from another restaurant. Clear your current cart and add this item?',
        confirmText: 'Clear Cart & Add',
        cancelText: 'Keep Current Cart',
        destructive: true,
      }).then((confirmed) => {
        if (confirmed) {
          setCart([item]);
        }
      });
      return;
    }

    setCart(prev => {
      if (prev.length > 0 && prev[0].restaurantId !== item.restaurantId) {
        return prev;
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
  }, [cart]);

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
