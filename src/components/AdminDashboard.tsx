import React, { useState, useEffect, useRef } from 'react';
import { useAuth, db, handleFirestoreError, OperationType } from '../firebase';
import { collection, query, onSnapshot, doc, updateDoc, deleteDoc, orderBy, addDoc, setDoc, getDocs, where } from 'firebase/firestore';
import { Order, UserProfile, UserRole, FoodProduct, AuthorizedUser, BusinessSettings, BankDetails, SupportTicket, SupportTicketStatus, Restaurant, CancellationAlert, CuisineOption } from '../types';
import { sendOrderReceipt } from '../services/emailService';
import { formatCurrency, cn, getDistance, toDate, toISODate } from '../lib/utils';
import { calculateDriverDue } from '../lib/payouts';
import { Truck, CheckCircle, Clock, MapPin, Phone, Users, Package, Settings, Search, ArrowLeft, ArrowRight, CreditCard, Navigation, User, Plus, Trash2, Edit2, Save, X, ShieldCheck, Key, Landmark, Bell, Volume2, MessageCircle, Loader2, Maximize2, ChevronDown, RotateCcw, BarChart3, HelpCircle, RefreshCw, Mail, Store, Upload, TriangleAlert, ImagePlus, Utensils, ExternalLink, Check, AlertCircle, Car, Building, FileText, Folder, Crown, Download, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import logo from '../assets/images/the_crave_logo_1779111721398.png';
import { ADMIN_BUSINESS_PLAN, generatePdfDocument, generateDocxBusinessPlan } from '../utils/documentGenerator';
import imageCompression from 'browser-image-compression';
import { MapContainer, TileLayer, Marker, useMap, Circle, Tooltip as LeafletTooltip, Popup } from 'react-leaflet';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, Brush, Cell, Legend } from 'recharts';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Default built-in cuisines representation for matching defaults
const DEFAULT_CUISINES: CuisineOption[] = [
  { id: 'burgers', name: 'Burgers & Grills', emoji: '🍔', keywords: ['burger', 'grill', 'ribs', 'steak', 'meat', 'bbq', 'chicken', 'flame', 't-bone', 'beef', 'patty'] },
  { id: 'pizza', name: 'Pizza & Pasta', emoji: '🍕', keywords: ['pizza', 'pasta', 'italian', 'flatbread', 'cheese', 'mozzarella', 'macaroni'] },
  { id: 'traditional', name: 'Local & Grill', emoji: '🍛', keywords: ['traditional', 'local', 'african', 'shisanyama', 'mogodu', 'stew', 'pap', 'curry', 'chakalaka', 'worst', 'wors'] },
  { id: 'snacks', name: 'Desserts & Sides', emoji: '🍰', keywords: ['snack', 'wings', 'dessert', 'sweet', 'fry', 'chips', 'waffle', 'ice cream', 'cake', 'side', 'extra', 'sauce', 'onion', 'appetizer', 'starter'] },
  { id: 'drinks', name: 'Chilled Drinks', emoji: '🥤', keywords: ['drink', 'beverage', 'soda', 'milkshake', 'juice', 'beer', 'coke', 'fanta', 'water', 'appletiser', 'sprite', 'creme soda'] }
];

// Fix for default marker icons in Leaflet when used with build tools
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// Component to dynamically update map view
function ChangeView({ center, zoom }: { center: [number, number], zoom: number }) {
  const map = useMap();
  useEffect(() => {
    if (center && typeof center[0] === 'number' && typeof center[1] === 'number' && !isNaN(center[0]) && !isNaN(center[1])) {
      map.setView(center, zoom);
    }
  }, [center, zoom, map]);
  return null;
}

interface DriverLocation {
  driverId: string;
  driverName: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  status: 'online' | 'offline';
  lastUpdated: any;
}

export default function AdminDashboard() {
  const { isOwner, isAdminSenior, isAdminJunior } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<UserProfile[]>([]);
  const [driverLocations, setDriverLocations] = useState<DriverLocation[]>([]);
  const [cancellationAlerts, setCancellationAlerts] = useState<CancellationAlert[]>([]);
  const [products, setProducts] = useState<FoodProduct[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedUser[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null);
  const [adImages, setAdImages] = useState<any[]>([]);
  const [partnerApplications, setPartnerApplications] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<'orders' | 'customers' | 'settings' | 'menu' | 'team' | 'bank' | 'support' | 'restaurants' | 'pabbly' | 'cuisines' | 'ad_approvals' | 'partner_applications' | 'drive_backup' | 'business_plan'>('orders');
  const [isGeneratingDoc, setIsGeneratingDoc] = useState(false);
  const [ordersTab, setOrdersTab] = useState<'active' | 'history'>('active');
  const [filterPostalCode, setFilterPostalCode] = useState<string>('All');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [deleteProfileId, setDeleteProfileId] = useState<string | null>(null);
  const [deleteRestaurantId, setDeleteRestaurantId] = useState<string | null>(null);
  const [deleteAuthEmail, setDeleteAuthEmail] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [summaryPeriod, setSummaryPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly' | 'specific' | 'range'>('monthly');
  const [specificDate, setSpecificDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [dateRange, setDateRange] = useState<{ from: string; to: string }>({
    from: new Date(new Date().setDate(new Date().getDate() - 7)).toISOString().split('T')[0],
    to: new Date().toISOString().split('T')[0]
  });
  const [isResettingStats, setIsResettingStats] = useState(false);
  const [loadingAlertId, setLoadingAlertId] = useState<string | null>(null);
  const [refundHistoryTab, setRefundHistoryTab] = useState<'pending' | 'resolved'>('pending');

  // Driver Payouts State & Reset Logic
  const [expandedDriverId, setExpandedDriverId] = useState<string | null>(null);
  const [resettingDriverId, setResettingDriverId] = useState<string | null>(null);

  // Partner Applications UI State
  const [partnerSearch, setPartnerSearch] = useState('');
  const [partnerTypeFilter, setPartnerTypeFilter] = useState<'all' | 'driver' | 'merchant'>('all');
  const [partnerStatusFilter, setPartnerStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [expandedPartnerId, setExpandedPartnerId] = useState<string | null>(null);
  const [actionProgressId, setActionProgressId] = useState<string | null>(null);

  const handleResetDriverPayout = async (driverId: string, driverName: string) => {
    if (!window.confirm(`Are you sure you want to reset payouts to R0 for ${driverName}? This will mark all their completed deliveries as paid.`)) {
      return;
    }

    try {
      setResettingDriverId(driverId);

      // Find all unpaid orders for this driver that are delivered
      const unpaidOrders = orders.filter(
        o => o.driverId === driverId && o.status === 'delivered' && (o as any).payoutStatus !== 'paid'
      );

      if (unpaidOrders.length === 0) {
        alert('No unpaid orders to reset.');
        setResettingDriverId(null);
        return;
      }

      // Update in Firestore
      const updatePromises = unpaidOrders.map(order => 
        updateDoc(doc(db, 'orders', order.id), {
          payoutStatus: 'paid',
          payoutPaidAt: new Date().toISOString()
        })
      );

      await Promise.all(updatePromises);
      alert(`Successfully paid and reset compensation for ${driverName}!`);
    } catch (error) {
      console.error('Error resetting driver payouts:', error);
      alert('Failed to reset driver payouts. Please try again.');
    } finally {
      setResettingDriverId(null);
    }
  };

  // Cuisine Editing State
  const [isAddingCuisine, setIsAddingCuisine] = useState(false);
  const [editingCuisine, setEditingCuisine] = useState<CuisineOption | null>(null);
  const [isSavingCuisine, setIsSavingCuisine] = useState(false);
  const [cuisineForm, setCuisineForm] = useState({ name: '', emoji: '', keywordsText: '' });
  const [cuisineIdToDelete, setCuisineIdToDelete] = useState<string | null>(null);
  const [isResetConfirming, setIsResetConfirming] = useState(false);

  // Menu Editing State
  const [editingProduct, setEditingProduct] = useState<Partial<FoodProduct> | null>(null);
  const [isAddingProduct, setIsAddingProduct] = useState(false);
  const [editingRestaurant, setEditingRestaurant] = useState<Partial<Restaurant> | null>(null);
  const [isAddingRestaurant, setIsAddingRestaurant] = useState(false);
  const [isAddingFranchise, setIsAddingFranchise] = useState(false);
  const [addingOutletForFranchiseId, setAddingOutletForFranchiseId] = useState<string | null>(null);
  const [editingOutlet, setEditingOutlet] = useState<Partial<Restaurant> | null>(null);
  const [isAddingTeamMember, setIsAddingTeamMember] = useState(false);
  const [successAccessCode, setSuccessAccessCode] = useState<{ email: string; code: string; restaurantName: string } | null>(null);
  const [newOrderNotify, setNewOrderNotify] = useState<Order | null>(null);
  const [fullscreenMap, setFullscreenMap] = useState<'driver' | 'postal' | 'tracking' | null>(null);
  const [activeDriverId, setActiveDriverId] = useState<string | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [isMounted, setIsMounted] = useState(false);
  const isInitialLoad = useRef(true);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useEffect(() => {
    const qOrders = query(collection(db, 'orders'), orderBy('createdAt', 'desc'));
    const unsubOrders = onSnapshot(qOrders, 
      (snapshot) => {
        const orderList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order));
        setOrders(orderList);

        if (!isInitialLoad.current) {
          snapshot.docChanges().forEach((change) => {
            if (change.type === "added") {
              const newOrder = { id: change.doc.id, ...change.doc.data() } as Order;
              setNewOrderNotify(newOrder);
              
              // Standard notification sound
              try {
                const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
                audio.play().catch(() => {}); // Catch browser blocking autoplay
              } catch (e) {}

              // Clear notification after 10 seconds
              setTimeout(() => setNewOrderNotify(null), 10000);
            }
          });
        }
        isInitialLoad.current = false;
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'orders')
    );

    const qUsers = query(collection(db, 'users'));
    const unsubUsers = onSnapshot(qUsers, 
      (snapshot) => {
        const userList = snapshot.docs.map(doc => doc.data() as UserProfile);
        setCustomers(userList);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'users')
    );

    const qLocations = query(collection(db, 'driver_locations'));
    const unsubLocations = onSnapshot(qLocations, 
      (snapshot) => {
        setDriverLocations(snapshot.docs.map(doc => doc.data() as DriverLocation));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'driver_locations')
    );

    const qProducts = query(collection(db, 'products'), orderBy('order', 'asc'));
    const unsubProducts = onSnapshot(qProducts, 
      (snapshot) => {
        setProducts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as FoodProduct)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'products')
    );

    const qRestaurants = query(collection(db, 'restaurants'));
    const unsubRestaurants = onSnapshot(qRestaurants, 
      (snapshot) => {
        const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Restaurant));
        // Sort by name primarily, then by creation date if available
        setRestaurants(list.sort((a, b) => {
          const nameA = (a.name || '').toLowerCase();
          const nameB = (b.name || '').toLowerCase();
          if (nameA < nameB) return -1;
          if (nameA > nameB) return 1;
          return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        }));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'restaurants')
    );

    const qAuth = query(collection(db, 'authorized_users'));
    const unsubAuth = onSnapshot(qAuth, 
      (snapshot) => {
        setAuthorizedUsers(snapshot.docs.map(doc => doc.data() as AuthorizedUser));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'authorized_users')
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath), 
      (snapshot) => {
        if (snapshot.exists()) {
          setBusinessSettings(snapshot.data() as BusinessSettings);
        }
      },
      (error) => handleFirestoreError(error, OperationType.GET, settingsPath)
    );

    const qTickets = query(collection(db, 'support_tickets'), orderBy('createdAt', 'desc'));
    const unsubTickets = onSnapshot(qTickets,
      (snapshot) => {
        setSupportTickets(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as SupportTicket)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'support_tickets')
    );

    const qAlerts = query(collection(db, 'cancellation_alerts'), orderBy('createdAt', 'desc'));
    const unsubAlerts = onSnapshot(qAlerts,
      (snapshot) => {
        setCancellationAlerts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CancellationAlert)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'cancellation_alerts')
    );

    const qAdImages = query(collection(db, 'ad_images'), orderBy('createdAt', 'desc'));
    const unsubAdImages = onSnapshot(qAdImages,
      (snapshot) => {
        setAdImages(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'ad_images')
    );

    const qApplications = query(collection(db, 'partner_applications'));
    const unsubApplications = onSnapshot(qApplications,
      (snapshot) => {
        setPartnerApplications(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'partner_applications')
    );

    return () => {
      unsubOrders();
      unsubUsers();
      unsubLocations();
      unsubAlerts();
      unsubProducts();
      unsubRestaurants();
      unsubAuth();
      unsubSettings();
      unsubTickets();
      unsubAdImages();
      unsubApplications();
    };
  }, []);

  const handleUpdatePartnerStatus = async (appId: string, status: 'approved' | 'rejected') => {
    try {
      setActionProgressId(appId);
      await updateDoc(doc(db, 'partner_applications', appId), { status });
    } catch (err) {
      console.error('Error updating status:', err);
      alert('Failed to update application status.');
    } finally {
      setActionProgressId(null);
    }
  };

  const handleDeletePartnerApp = async (appId: string, name: string) => {
    if (!window.confirm(`Are you sure you want to permanently delete the application record for ${name}?`)) {
      return;
    }
    try {
      setActionProgressId(appId);
      await deleteDoc(doc(db, 'partner_applications', appId));
    } catch (err) {
      console.error('Error deleting application:', err);
      alert('Failed to delete application.');
    } finally {
      setActionProgressId(null);
    }
  };

  // Stats display
  const handleConfirmDelivery = async (orderId: string) => {
    try {
      const orderToConfirm = orders.find(o => o.id === orderId);
      
      await updateDoc(doc(db, 'orders', orderId), {
        status: 'delivered',
        deliveredAt: new Date().toISOString()
      });
    } catch (error) {
      console.error('Error confirming delivery:', error);
    }
  };

  const handleRoleChange = async (uid: string, newRole: string) => {
    try {
      await updateDoc(doc(db, 'users', uid), { role: newRole });
    } catch (error) {
      console.error('Error updating role:', error);
    }
  };

  const handleToggleUnpaid = async (uid: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, 'users', uid), { isUnpaid: !currentStatus });
    } catch (error) {
      console.error('Error toggling unpaid status:', error);
    }
  };

  const handleDeleteProfile = async () => {
    if (!deleteProfileId) return;
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'users', deleteProfileId));
      setDeleteProfileId(null);
    } catch (error) {
      console.error('Error deleting profile:', error);
      handleFirestoreError(error, OperationType.DELETE, `users/${deleteProfileId}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSaveProduct = async (product: Partial<FoodProduct>) => {
    try {
      if (product.id) {
        await setDoc(doc(db, 'products', product.id), product, { merge: true });
      } else {
        await addDoc(collection(db, 'products'), {
          ...product,
          order: products.length
        });
      }
      setEditingProduct(null);
      setIsAddingProduct(false);
    } catch (error) {
      console.error('Error saving product:', error);
      alert('Failed to save product.');
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!confirm('Are you sure you want to delete this product?')) return;
    try {
      await deleteDoc(doc(db, 'products', productId));
    } catch (error) {
      console.error('Error deleting product:', error);
      alert('Failed to delete product.');
    }
  };

  const handleSaveRestaurant = async (restaurant: Partial<Restaurant>) => {
    try {
      if (restaurant.id) {
        await setDoc(doc(db, 'restaurants', restaurant.id), restaurant, { merge: true });
        
        // If this is a Franchise HQ, propagate shared fields to child outlets
        if (restaurant.isFranchise && !restaurant.franchiseId) {
          const qChild = query(collection(db, 'restaurants'), where('franchiseId', '==', restaurant.id));
          const childSnapshot = await getDocs(qChild);
          const updatePromises = childSnapshot.docs.map(async (docSnapshot) => {
            await updateDoc(docSnapshot.ref, {
              name: restaurant.name || '',
              imageUrl: restaurant.imageUrl || '',
              category: restaurant.category || '',
              description: restaurant.description || ''
            });
          });
          await Promise.all(updatePromises);
        }
      } else {
        await addDoc(collection(db, 'restaurants'), {
          ...restaurant,
          createdAt: new Date().toISOString()
        });
      }
      setEditingRestaurant(null);
      setIsAddingRestaurant(false);
      setIsAddingFranchise(false);
    } catch (error) {
      console.error('Error saving restaurant:', error);
      handleFirestoreError(error, OperationType.WRITE, 'restaurants');
    }
  };

  const handleSaveFranchiseOutlet = async (
    outletData: Partial<Restaurant>,
    assignedEmail: string,
    accessCode: string
  ) => {
    try {
      const parentFranchise = restaurants.find(r => r.id === addingOutletForFranchiseId || r.id === outletData.franchiseId);
      if (!parentFranchise) throw new Error("Parent Franchise not found.");

      // Check if email has profile to sync coordinates from
      let lat = 0;
      let lng = 0;
      let address = '';

      const qProfile = query(collection(db, 'users'), where('email', '==', assignedEmail));
      const profileSnapshot = await getDocs(qProfile);
      if (!profileSnapshot.empty) {
        const profileData = profileSnapshot.docs[0].data() as UserProfile;
        if (profileData.location) {
          lat = profileData.location.lat || 0;
          lng = profileData.location.lng || 0;
          address = profileData.location.address || '';
        }
      }

      let outletId = outletData.id;
      const finalOutlet: Partial<Restaurant> = {
        ...outletData,
        name: parentFranchise.name,
        imageUrl: parentFranchise.imageUrl || '',
        category: parentFranchise.category || '',
        description: parentFranchise.description || '',
        isFranchise: true,
        franchiseId: parentFranchise.id,
        isOpen: outletData.isOpen ?? true,
      };

      if (lat || lng) {
        finalOutlet.lat = lat;
        finalOutlet.lng = lng;
        finalOutlet.address = address;
      }

      if (outletId) {
        await setDoc(doc(db, 'restaurants', outletId), finalOutlet, { merge: true });
      } else {
        const docRef = await addDoc(collection(db, 'restaurants'), {
          ...finalOutlet,
          createdAt: new Date().toISOString()
        });
        outletId = docRef.id;
      }

      // Register / update authorized user
      const authedUser: AuthorizedUser = {
        email: assignedEmail,
        role: 'restaurant',
        accessCode: accessCode,
        restaurantId: outletId
      };
      await setDoc(doc(db, 'authorized_users', assignedEmail), authedUser);

      // Also update profile role if profile exists
      if (!profileSnapshot.empty) {
        const userDocRef = profileSnapshot.docs[0].ref;
        await updateDoc(userDocRef, {
          role: 'restaurant',
          restaurantId: outletId
        });
      }

      setSuccessAccessCode({
        email: assignedEmail,
        code: accessCode,
        restaurantName: `${parentFranchise.name} Outlet`
      });

      setAddingOutletForFranchiseId(null);
      setEditingOutlet(null);
    } catch (err: any) {
      console.error("Failed to save franchise outlet:", err);
      alert("Failed to save franchise outlet: " + err.message);
    }
  };

  const handleDeleteRestaurant = async () => {
    if (!deleteRestaurantId) return;
    setIsDeleting(true);
    try {
      // 1. Delete associated products first
      const q = query(collection(db, 'products'), where('restaurantId', '==', deleteRestaurantId));
      const productSnapshot = await getDocs(q);
      const deleteProductPromises = productSnapshot.docs.map(d => deleteDoc(d.ref));
      await Promise.all(deleteProductPromises);

      // 2. Clear restaurant links in authorized users and user profiles
      const authQ = query(collection(db, 'authorized_users'), where('restaurantId', '==', deleteRestaurantId));
      const authSnapshot = await getDocs(authQ);
      const updateAuthPromises = authSnapshot.docs.map(d => updateDoc(d.ref, { restaurantId: '' }));
      
      const userQ = query(collection(db, 'users'), where('restaurantId', '==', deleteRestaurantId));
      const userSnapshot = await getDocs(userQ);
      const updateUserPromises = userSnapshot.docs.map(d => updateDoc(d.ref, { restaurantId: null }));
      
      await Promise.all([...updateAuthPromises, ...updateUserPromises]);

      // 3. Delete the restaurant itself
      await deleteDoc(doc(db, 'restaurants', deleteRestaurantId));
      
      setDeleteRestaurantId(null);
    } catch (error) {
      console.error('Error deleting restaurant:', error);
      handleFirestoreError(error, OperationType.DELETE, `restaurants/${deleteRestaurantId}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleAddAuthorizedUser = async (user: AuthorizedUser) => {
    try {
      await setDoc(doc(db, 'authorized_users', user.email), user);
      
      // Query the users collection to see if a user has signed in with this email already.
      // If we find them, update their profile with the assigned role, restaurantId,
      // and copy their profile address to the linked restaurant immediately.
      const q = query(collection(db, 'users'), where('email', '==', user.email));
      const userSnapshot = await getDocs(q);
      
      const updatePromises = userSnapshot.docs.map(async (docSnapshot) => {
        const profileData = docSnapshot.data() as UserProfile;
        
        // Update user profile
        await updateDoc(docSnapshot.ref, {
          role: user.role as UserRole,
          restaurantId: user.restaurantId || null
        });
        
        // If they have an address on file and we linked them to a restaurant, copy it directly to the restaurant!
        if (user.restaurantId && profileData.location?.address) {
          try {
            await updateDoc(doc(db, 'restaurants', user.restaurantId), {
              address: profileData.location.address,
              lat: profileData.location.lat || 0,
              lng: profileData.location.lng || 0
            });
            console.log(`Synced restaurant ${user.restaurantId} address with profile of ${user.email}: ${profileData.location.address}`);
          } catch (rErr) {
            console.error('Failed to copy profile location to restaurant doc:', rErr);
          }
        }
      });
      await Promise.all(updatePromises);
    } catch (error) {
      console.error('Error adding authorized user:', error);
      alert('Failed to add authorized user.');
    }
  };

  const handleDeleteAuthorizedUser = async () => {
    if (!deleteAuthEmail) return;
    if (deleteAuthEmail === '236lack@gmail.com' && !isOwner) {
      alert('Cannot remove the primary owner.');
      setDeleteAuthEmail(null);
      return;
    }
    setIsDeleting(true);
    try {
      await deleteDoc(doc(db, 'authorized_users', deleteAuthEmail));
      setDeleteAuthEmail(null);
    } catch (error) {
      console.error('Error deleting authorized user:', error);
      handleFirestoreError(error, OperationType.DELETE, `authorized_users/${deleteAuthEmail}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSaveSettings = async (settings: BusinessSettings) => {
    try {
      await setDoc(doc(db, 'settings', 'business'), settings);
      alert('Settings saved successfully!');
    } catch (error) {
      console.error('Error saving settings:', error);
      alert('Failed to save settings.');
    }
  };

  const handleResetStat = async (statKey: string) => {
    if (!isAdminSenior) return;
    const labels: Record<string, string> = {
      totalRevenue: 'Total Gross Revenue',
      deliveryFees: 'Delivery Revenue',
      foodRevenue: 'Net Food Sales',
      deliveredCount: 'Delivery Score'
    };
    
    let periodLabel = "this Year's";
    if (summaryPeriod === 'monthly') periodLabel = "this Month's";
    if (summaryPeriod === 'weekly') periodLabel = "this Week's";
    if (summaryPeriod === 'daily') periodLabel = "Today's";
    
    if (!confirm(`Are you sure you want to clear ${periodLabel} ${labels[statKey] || statKey}? This will reset the value to zero starting from now. This does not delete order history.`)) return;
    
    setIsResettingStats(true);
    try {
      const resetTime = new Date().toISOString();
      const now = new Date();
      const businessRef = doc(db, 'settings', 'business');
      
      const resetPath = summaryPeriod === 'monthly' ? 'monthlyResets' : 'yearlyResets';
      const periodKey = summaryPeriod === 'monthly' 
        ? `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}`
        : now.getFullYear().toString();

      const currentResets = (businessSettings as any)?.[resetPath] || {};
      const periodResets = currentResets[periodKey] || {};

      await setDoc(businessRef, {
        [resetPath]: {
          ...currentResets,
          [periodKey]: {
            ...periodResets,
            [statKey]: resetTime
          }
        },
        updatedAt: new Date().toISOString()
      }, { merge: true });

      alert(`${labels[statKey] || statKey} reset successfully!`);
    } catch (error) {
      console.error('Error resetting stat:', error);
      alert('Failed to reset stat. Please check your connection.');
    } finally {
      setIsResettingStats(false);
    }
  };

  const handlePurgeAllFinancialData = async () => {
    if (!isAdminSenior) return;
    
    const periodLabel = summaryPeriod === 'monthly' ? "this Month's" : "this Year's";
    if (!confirm(`CAUTION: Are you sure you want to PURGE ALL financial metrics for ${periodLabel}? This will reset all revenue and volume counters to zero starting from now. This is a display reset and does not delete order history.`)) return;
    
    setIsResettingStats(true);
    try {
      const resetTime = new Date().toISOString();
      const now = new Date();
      const businessRef = doc(db, 'settings', 'business');
      
      const resetPath = summaryPeriod === 'monthly' ? 'monthlyResets' : 'yearlyResets';
      const periodKey = summaryPeriod === 'monthly' 
        ? `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}`
        : now.getFullYear().toString();

      const currentResets = (businessSettings as any)?.[resetPath] || {};
      const periodResets = currentResets[periodKey] || {};

      await setDoc(businessRef, {
        [resetPath]: {
          ...currentResets,
          [periodKey]: {
            ...periodResets,
            totalRevenue: resetTime,
            deliveryFees: resetTime,
            foodRevenue: resetTime,
            deliveredCount: resetTime
          }
        },
        updatedAt: new Date().toISOString()
      }, { merge: true });

      alert(`All financial metrics for ${periodLabel} have been reset successfully.`);
    } catch (error) {
      console.error('Error purging financial data:', error);
      alert('Failed to reset financial metrics.');
    } finally {
      setIsResettingStats(false);
    }
  };

  const handleMasterPurge = async () => {
    if (!isOwner) return;
    const confirm1 = confirm("CRITICAL ACTION: This will PERMANENTLY DELETE ALL ORDER HISTORY. This cannot be undone. Are you sure?");
    if (!confirm1) return;
    const confirm2 = confirm("ARE YOU ABSOLUTELY SURE? All database transaction records and financial history will be erased.");
    if (!confirm2) return;

    setIsResettingStats(true);
    try {
      // Delete all documents in orders collection
      const q = query(collection(db, 'orders'));
      const snapshot = await getDocs(q);
      const deletePromises = snapshot.docs.map(doc => deleteDoc(doc.ref));
      await Promise.all(deletePromises);

      // Reset business settings stats
      const businessRef = doc(db, 'settings', 'business');
      await setDoc(businessRef, {
        monthlyResets: {},
        yearlyResets: {},
        updatedAt: new Date().toISOString()
      }, { merge: true });

      alert("System purged successfully. All order history has been removed.");
    } catch (error) {
      console.error("Purge failed:", error);
      alert("Failed to complete system purge. Please try again.");
    } finally {
      setIsResettingStats(false);
    }
  };

  const postalCodes = ['All', ...new Set(customers.map(c => c.location?.postalCode).filter(Boolean))];
  const filteredOrders = orders.filter(o => {
    const matchesPostal = filterPostalCode === 'All' || o.location?.postalCode === filterPostalCode;
    const matchesSearch = orderSearch === '' || 
      (o.id && o.id.toLowerCase().includes(orderSearch.toLowerCase())) || 
      (o.customerName && o.customerName.toLowerCase().includes(orderSearch.toLowerCase())) ||
      (o.customerPhone && o.customerPhone.includes(orderSearch));
    return matchesPostal && matchesSearch;
  });

  const deliveryPerimeters = React.useMemo(() => {
    const result: { postalCode: string, center: [number, number], radius: number, count: number }[] = [];
    const codes = [...new Set(customers.map(c => c.location?.postalCode).filter(Boolean))] as string[];
    
    codes.forEach(code => {
      const areaCustomers = customers.filter(c => c.location?.postalCode === code);
      if (areaCustomers.length > 0) {
        // Simple average for center
        const avgLat = areaCustomers.reduce((sum, c) => sum + (c.location?.lat || 0), 0) / areaCustomers.length;
        const avgLng = areaCustomers.reduce((sum, c) => sum + (c.location?.lng || 0), 0) / areaCustomers.length;
        
        // Find max distance from center to include all customers in the circle
        let maxDist = 0;
        areaCustomers.forEach(c => {
          if (c.location?.lat && c.location?.lng) {
            const d = getDistance(avgLat, avgLng, c.location.lat, c.location.lng);
            if (d > maxDist) maxDist = d;
          }
        });
        
        result.push({
          postalCode: code,
          center: [avgLat, avgLng],
          radius: Math.max(maxDist * 1000, 1000), // meters, minimum 1km for visibility
          count: areaCustomers.length
        });
      }
    });
    return result;
  }, [customers]);

  const trackedPoints = React.useMemo(() => {
    const points: { lat: number, lng: number, name: string, type: 'order' | 'unpaid', details: string }[] = [];
    
    // Unpaid customers
    customers.forEach(c => {
      if (c.isUnpaid && c.location?.lat) {
        points.push({
          lat: c.location.lat,
          lng: c.location.lng,
          name: `${c.firstName} ${c.lastName}`,
          type: 'unpaid',
          details: 'Flagged: Unpaid Balance'
        });
      }
    });

    // Active orders (not delivered or cancelled)
    orders.forEach(o => {
      if (o.status !== 'delivered' && o.status !== 'cancelled' && o.location?.lat) {
        // Avoid duplicate if same user is unpaid
        if (!points.find(p => p.lat === o.location.lat && p.lng === o.location.lng)) {
          points.push({
            lat: o.location.lat,
            lng: o.location.lng,
            name: o.customerName,
            type: 'order',
            details: `Active Order: #${o.id.slice(-6).toUpperCase()}`
          });
        }
      }
    });

    return points;
  }, [customers, orders]);

  // Stats calculation
  const stats = React.useMemo(() => {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    const monthKey = `${currentYear}-${(currentMonth + 1).toString().padStart(2, '0')}`;
    const yearKey = currentYear.toString();

    const getOrdersForMetric = (statKey: string) => {
      return orders.filter(o => {
        if (!o.createdAt || o.status !== 'delivered') return false;
        
        const orderDate = toDate(o.createdAt);
        if (!orderDate) return false;

        const orderTime = orderDate.getTime();
        const orderDateStr = orderDate.toISOString().split('T')[0];

        if (summaryPeriod === 'daily') {
          return orderDateStr === now.toISOString().split('T')[0];
        }

        if (summaryPeriod === 'weekly') {
          const startOfWeek = new Date(now);
          startOfWeek.setHours(0, 0, 0, 0);
          startOfWeek.setDate(now.getDate() - now.getDay()); // Sunday
          return orderTime >= startOfWeek.getTime();
        }

        if (summaryPeriod === 'specific') {
          return orderDateStr === specificDate;
        }

        if (summaryPeriod === 'range') {
          return orderDateStr >= dateRange.from && orderDateStr <= dateRange.to;
        }
        
        if (summaryPeriod === 'monthly') {
          const isThisMonth = orderDate.getMonth() === currentMonth && orderDate.getFullYear() === currentYear;
          if (!isThisMonth) return false;
          
          const resetTimeStr = businessSettings?.monthlyResets?.[monthKey]?.[statKey];
          if (resetTimeStr && orderTime <= new Date(resetTimeStr).getTime()) return false;
          return true;
        } else if (summaryPeriod === 'yearly') {
          const isThisYear = orderDate.getFullYear() === currentYear;
          if (!isThisYear) return false;

          const yearlyResetTimeStr = businessSettings?.yearlyResets?.[yearKey]?.[statKey];
          if (yearlyResetTimeStr && orderTime <= new Date(yearlyResetTimeStr).getTime()) return false;

          const oMonthKey = `${orderDate.getFullYear()}-${(orderDate.getMonth() + 1).toString().padStart(2, '0')}`;
          const monthlyResetTimeStr = businessSettings?.monthlyResets?.[oMonthKey]?.[statKey];
          if (monthlyResetTimeStr && orderTime <= new Date(monthlyResetTimeStr).getTime()) return false;

          return true;
        }
        return true;
      });
    };

    const ordersForTotal = getOrdersForMetric('totalRevenue');
    const ordersForDelivery = getOrdersForMetric('deliveryFees');
    const ordersForFood = getOrdersForMetric('foodRevenue');
    const ordersForCount = getOrdersForMetric('deliveredCount');

    const totalRevenue = ordersForTotal.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
    const deliveryFees = ordersForDelivery.reduce((sum, o) => sum + (o.deliveryFee || 0), 0);
    const foodNetRevenue = ordersForFood.reduce((sum, o) => {
      const foodTotal = o.items?.reduce((iSum, i) => iSum + (i.price * i.quantity), 0) || 0;
      return sum + foodTotal;
    }, 0);

    return {
      totalRevenue,
      deliveryFees,
      foodNetRevenue,
      deliveredCount: ordersForCount.length,
      pendingCount: orders.filter(o => !['delivered', 'cancelled'].includes(o.status)).length,
      customerCount: customers.length,
      unpaidCount: customers.filter(c => c.isUnpaid).length
    };
  }, [orders, customers, summaryPeriod, businessSettings, specificDate, dateRange]);

  const historicalData: any[] = [];

  return (
    <div className="relative min-h-screen bg-[#0a0a0a] text-white owner-portal-dark overflow-x-hidden">
      <div className="relative pb-20">
        {/* Ambient background decoration */}
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-10 mix-blend-overlay pointer-events-none"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        
        <div className="relative z-10 max-w-7xl mx-auto px-4 py-8">
      <AnimatePresence>
        {fullscreenMap && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[2000] bg-black/90 backdrop-blur-xl flex flex-col"
          >
            <div className="p-6 flex justify-between items-center shrink-0">
              <div>
                <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-3">
                  {fullscreenMap === 'driver' ? (
                    <>
                      <Truck className="text-primary" />
                      Live Driver Tracking: {driverLocations.find(d => d.driverId === activeDriverId)?.driverName}
                    </>
                  ) : (
                    <>
                      <MapPin className="text-primary" />
                      Delivery Perimeters Overview
                    </>
                  )}
                </h2>
                <p className="text-white/50 text-xs font-bold uppercase tracking-widest mt-1">
                  {fullscreenMap === 'driver' ? 'Real-time GPS Monitoring' : 'Geographical Customer Distribution'}
                </p>
              </div>
              <button 
                onClick={() => setFullscreenMap(null)}
                className="bg-white/10 hover:bg-white/20 text-white p-4 rounded-2xl transition-all active:scale-95 border border-white/10 flex items-center gap-2 font-bold"
              >
                <X size={24} />
                <span>Close Map</span>
              </button>
            </div>

            <div className="flex-1 m-6 mt-0 rounded-3xl overflow-hidden border border-white/10 relative shadow-2xl z-0">
              {isMounted ? (
                fullscreenMap === 'driver' ? (
                  (() => {
                    const loc = driverLocations.find(d => d.driverId === activeDriverId);
                    if (!loc || typeof loc.lat !== 'number' || isNaN(loc.lat) || typeof loc.lng !== 'number' || isNaN(loc.lng)) {
                      return (
                        <div className="flex flex-col items-center justify-center h-full gap-4 text-white">
                          <Navigation className="animate-pulse" size={48} />
                          <div className="text-xl font-bold">Waiting for Driver GPS...</div>
                          <p className="text-white/50 text-sm">The driver is online but hasn't broadcasted coordinates yet.</p>
                        </div>
                      );
                    }
                    return (
                      <MapContainer 
                        center={[loc.lat, loc.lng]} 
                        zoom={15} 
                        style={{ height: '100%', width: '100%' }}
                      >
                        <TileLayer 
                          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" 
                          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                        />
                        <ChangeView center={[loc.lat, loc.lng]} zoom={15} />
                        <Marker position={[loc.lat, loc.lng]}>
                          <LeafletTooltip permanent direction="top" offset={[0, -10]}>
                            <div className="font-sans font-bold text-primary">{loc.driverName}</div>
                          </LeafletTooltip>
                        </Marker>
                      </MapContainer>
                    );
                  })()
                ) : fullscreenMap === 'postal' ? (
                  <MapContainer 
                    center={deliveryPerimeters[0]?.center || [-26.2041, 28.0473]} 
                    zoom={12} 
                    style={{ height: '100%', width: '100%' }}
                  >
                    <TileLayer 
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" 
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    />
                    {deliveryPerimeters.map(area => (
                      <Circle
                        key={area.postalCode}
                        center={area.center}
                        radius={area.radius}
                        pathOptions={{
                          color: '#005f73',
                          fillColor: '#005f73',
                          fillOpacity: 0.2,
                          weight: 3
                        }}
                      >
                        <LeafletTooltip sticky direction="top">
                          <div className="p-3 font-sans">
                            <div className="font-black text-primary uppercase text-sm mb-1">Postal Code: {area.postalCode}</div>
                            <div className="text-xs text-stone-500 font-bold">{area.count} Active Customers in this Area</div>
                          </div>
                        </LeafletTooltip>
                        <Popup>
                          <div className="p-2 font-sans text-center">
                            <div className="text-[10px] font-bold text-stone-400 uppercase tracking-widest mb-1">Area Identifier</div>
                            <div className="text-lg font-black text-primary leading-tight">Postal Code: {area.postalCode}</div>
                            <div className="text-xs text-stone-600 mt-1 font-medium">{area.count} total customers</div>
                          </div>
                        </Popup>
                      </Circle>
                    ))}
                  </MapContainer>
                ) : fullscreenMap === 'tracking' ? (
                  <MapContainer 
                    center={trackedPoints[0] ? [trackedPoints[0].lat, trackedPoints[0].lng] : [-26.2041, 28.0473]} 
                    zoom={12} 
                    style={{ height: '100%', width: '100%' }}
                  >
                    <TileLayer 
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" 
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    />
                    {trackedPoints.map((point, idx) => (
                      <Marker key={idx} position={[point.lat, point.lng]}>
                        <Popup>
                          <div className="p-3 font-sans text-center">
                            <div className={`text-[10px] font-bold uppercase tracking-widest mb-1 ${point.type === 'unpaid' ? 'text-red-500' : 'text-primary'}`}>
                              {point.type === 'unpaid' ? 'Security Alert: Flagged Unpaid' : 'Precision Tracking: Active Order'}
                            </div>
                            <div className="text-lg font-black text-primary leading-tight">{point.name}</div>
                            <div className="text-sm text-stone-600 mt-1 font-medium italic">{point.details}</div>
                            <div className="mt-3 flex flex-col gap-2">
                               <a 
                                 href={`https://www.openstreetmap.org/?mlat=${point.lat}&mlon=${point.lng}`}
                                 target="_blank"
                                 rel="noopener noreferrer"
                                 className="btn-primary py-2 text-xs flex justify-center gap-2"
                               >
                                 <Navigation size={14} /> Navigate to Location
                               </a>
                            </div>
                          </div>
                        </Popup>
                      </Marker>
                    ))}
                  </MapContainer>
                ) : null
              ) : (
                <div className="flex flex-col items-center justify-center h-full gap-2 text-white/50">
                  <Loader2 className="animate-spin text-white" size={32} />
                  <span className="text-xs font-bold uppercase tracking-widest">Loading Map Engine...</span>
                </div>
              )}
            </div>
          </motion.div>
        )}

        {newOrderNotify && (
          <motion.div 
            initial={{ opacity: 0, y: -20, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: -20, x: '-50%' }}
            className="fixed top-6 left-1/2 z-[100] w-full max-w-sm"
          >
            <div className="bg-primary text-white p-4 rounded-2xl shadow-2xl flex items-center gap-4 border border-white/20">
              <div className="bg-white/20 p-3 rounded-xl animate-pulse">
                <Bell size={24} />
              </div>
              <div className="flex-1">
                <div className="font-bold text-lg mb-0.5">New Order Received!</div>
                <div className="text-xs opacity-90">{newOrderNotify.customerName} ordered {newOrderNotify.items.length} dishes</div>
              </div>
              <button 
                onClick={() => {
                  setNewOrderNotify(null);
                  setActiveTab('orders');
                  setExpandedOrderId(newOrderNotify.id);
                }}
                className="bg-white text-primary px-4 py-2 rounded-xl font-bold text-xs hover:bg-stone-100 transition-colors"
              >
                View
              </button>
              <button 
                onClick={() => setNewOrderNotify(null)}
                className="p-1 opacity-50 hover:opacity-100"
              >
                <X size={16} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-10 gap-4">
        <div>
          <h1 className="text-3xl font-black text-white uppercase italic tracking-tight">Owner Portal</h1>
          <p className="text-white/40 text-xs font-bold uppercase tracking-wider mt-1">Manage your food delivery business operations</p>
        </div>
        <div className="flex bg-white/5 border border-white/10 p-1 rounded-xl">
          <button 
            onClick={() => setActiveTab('orders')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-all ${activeTab === 'orders' ? 'bg-primary text-white' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
          >
            🏠 Dashboard
          </button>
          <button 
            onClick={() => setActiveTab('customers')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-all ${activeTab === 'customers' ? 'bg-primary text-white' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
          >
            👥 Customers
          </button>
          <button 
            onClick={() => setActiveTab('drivers')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-all ${activeTab === 'drivers' ? 'bg-primary text-white' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
          >
            🛵 Drivers
          </button>
          <button 
            onClick={() => setActiveTab('support')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-all ${activeTab === 'support' ? 'bg-primary text-white' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
          >
            💬 Support
            {(supportTickets.filter(t => t.status === 'open').length > 0 || cancellationAlerts.filter(a => a.status === 'pending').length > 0 || adImages.filter(ad => ad.status === 'rejected' && ad.refundStatus !== 'resolved').length > 0) && (
              <span className="ml-2 bg-red-500 text-white text-[10px] px-1.5 py-0.5 rounded-full">
                {supportTickets.filter(t => t.status === 'open').length + cancellationAlerts.filter(a => a.status === 'pending').length + adImages.filter(ad => ad.status === 'rejected' && ad.refundStatus !== 'resolved').length}
              </span>
            )}
          </button>
          <button 
            onClick={() => setActiveTab('partner_applications')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-all ${activeTab === 'partner_applications' ? 'bg-primary text-white' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
          >
            🤝 Partners
            {partnerApplications.filter(app => app.status === 'pending').length > 0 && (
              <span className="ml-2 bg-red-500 text-white text-[10px] px-1.5 py-0.5 rounded-full">
                {partnerApplications.filter(app => app.status === 'pending').length}
              </span>
            )}
          </button>
          <button 
            onClick={() => setActiveTab('business_plan')}
            className={`px-6 py-2 rounded-lg font-bold text-sm transition-all ${activeTab === 'business_plan' ? 'bg-primary text-white' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
          >
            📜 Business Plan & Model
          </button>
          {isAdminSenior && (
            <button 
              onClick={() => setActiveTab('settings')}
              className={`px-6 py-2 rounded-lg font-bold text-sm transition-all ${activeTab === 'settings' || activeTab === 'menu' || activeTab === 'team' || activeTab === 'cuisines' || activeTab === 'restaurants' || activeTab === 'bank' || activeTab === 'pabbly' || activeTab === 'drive_backup' ? 'bg-primary text-white' : 'text-white/60 hover:text-white hover:bg-white/5'}`}
            >
              ⚙️ Settings
            </button>
          )}
          <button 
            onClick={() => window.location.href = '/calculator'}
            className="px-6 py-2 rounded-lg font-bold text-sm transition-all text-white/60 hover:text-white hover:bg-white/5"
          >
            🧮 Calculator
          </button>
        </div>
      </div>

      {activeTab === 'orders' && (
        <div className="space-y-6">
          {/* Operational Stats Dashboard */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white/5 p-4 rounded-2xl border border-white/10 flex items-center justify-between">
              <div>
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-wider mb-0.5">Customer Base</div>
                <div className="text-lg font-black text-white">{stats.customerCount}</div>
              </div>
              <Users size={20} className="text-white/20" />
            </div>

            <div className="bg-white/5 p-4 rounded-2xl border border-white/10 flex items-center justify-between">
              <div>
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-wider mb-0.5">Pending Orders</div>
                <div className="text-lg font-black text-primary">{stats.pendingCount}</div>
              </div>
              <Clock size={20} className="text-white/20" />
            </div>

            <div className="bg-white/5 p-4 rounded-2xl border border-white/10 flex items-center justify-between">
              <div>
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-wider mb-0.5">Unpaid Accounts</div>
                <div className="text-lg font-black text-red-500">{stats.unpaidCount}</div>
              </div>
              <ShieldCheck size={20} className="text-white/20" />
            </div>
          </div>

          {/* Financial Performance Section */}
          <div className="bg-white/5 rounded-[2rem] p-6 border border-white/10">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
              <div>
                <div className="flex items-center gap-3">
                  <h3 className="text-lg font-bold text-white flex items-center gap-2">
                    <BarChart3 size={20} className="text-primary" />
                    Financial Performance
                  </h3>
                  {isAdminSenior && (summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                    <button 
                      onClick={handlePurgeAllFinancialData}
                      disabled={isResettingStats}
                      className="px-3 py-1 bg-red-500/15 text-red-400 border border-red-500/20 rounded-lg text-[10px] font-bold hover:bg-red-500/25 transition-colors flex items-center gap-1.5"
                    >
                      <Trash2 size={12} />
                      {isResettingStats ? 'Purging...' : 'Purge All Data'}
                    </button>
                  )}
                </div>
                <p className="text-xs text-white/40">Summary of earnings across different revenue streams</p>
              </div>
              <div className="flex flex-wrap bg-white/5 border border-white/10 p-1 rounded-xl gap-1">
                <button 
                  onClick={() => setSummaryPeriod('daily')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'daily' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Daily
                </button>
                <button 
                  onClick={() => setSummaryPeriod('weekly')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'weekly' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Weekly
                </button>
                <button 
                  onClick={() => setSummaryPeriod('monthly')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'monthly' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Monthly
                </button>
                <button 
                  onClick={() => setSummaryPeriod('yearly')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'yearly' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Yearly
                </button>
                <button 
                  onClick={() => setSummaryPeriod('specific')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'specific' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Specific
                </button>
                <button 
                  onClick={() => setSummaryPeriod('range')}
                  className={`px-3 py-1.5 rounded-lg text-[10px] font-bold transition-all ${summaryPeriod === 'range' ? 'bg-primary text-white' : 'text-white/60 hover:text-white'}`}
                >
                  Range
                </button>
              </div>
            </div>

            {(summaryPeriod === 'specific' || summaryPeriod === 'range') && (
              <div className="mb-6 p-4 bg-white/5 rounded-2xl border border-white/10 flex flex-wrap items-center gap-4">
                {summaryPeriod === 'specific' ? (
                  <div className="flex flex-col gap-1">
                    <label className="text-[10px] font-bold text-white/40 uppercase">Select Date</label>
                    <input 
                      type="date" 
                      value={specificDate}
                      onChange={(e) => setSpecificDate(e.target.value)}
                      className="px-3 py-1.5 rounded-lg bg-[#0c0c0c] border border-white/10 text-white text-xs font-bold focus:outline-none focus:border-primary"
                    />
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-bold text-white/40 uppercase">From Date</label>
                      <input 
                        type="date" 
                        value={dateRange.from}
                        onChange={(e) => setDateRange(prev => ({ ...prev, from: e.target.value }))}
                        className="px-3 py-1.5 rounded-lg bg-[#0c0c0c] border border-white/10 text-white text-xs font-bold focus:outline-none focus:border-primary"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-bold text-white/40 uppercase">To Date</label>
                      <input 
                        type="date" 
                        value={dateRange.to}
                        onChange={(e) => setDateRange(prev => ({ ...prev, to: e.target.value }))}
                        className="px-3 py-1.5 rounded-lg bg-[#0c0c0c] border border-white/10 text-white text-xs font-bold focus:outline-none focus:border-primary"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 relative group text-white">
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-widest mb-1">Delivery Revenue</div>
                <div className="text-xl font-black text-white">{formatCurrency(stats.deliveryFees)}</div>
                {(summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                  <button 
                    onClick={() => handleResetStat('deliveryFees')}
                    className="absolute top-2 right-2 p-1 text-white/25 hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Reset Counter"
                  >
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 relative group text-white">
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-widest mb-1">Food Sales</div>
                <div className="text-xl font-black text-white">{formatCurrency(stats.foodNetRevenue)}</div>
                {(summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                  <button 
                    onClick={() => handleResetStat('foodRevenue')}
                    className="absolute top-2 right-2 p-1 text-white/25 hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Reset Counter"
                  >
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>



              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 relative group text-white">
                <div className="text-[9px] font-bold text-white/40 uppercase tracking-widest mb-1">Delivery Score</div>
                <div className="text-xl font-black text-white">{stats.deliveredCount}</div>
                {(summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                  <button 
                    onClick={() => handleResetStat('deliveredCount')}
                    className="absolute top-2 right-2 p-1 text-white/25 hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Reset Counter"
                  >
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-primary/5 border border-primary/10 relative group sm:col-span-2 lg:col-span-2">
                <div className="text-[9px] font-bold text-primary/60 uppercase tracking-widest mb-1">Total Gross Revenue</div>
                <div className="text-xl font-black text-primary">{formatCurrency(stats.totalRevenue)}</div>
                {(summaryPeriod === 'monthly' || summaryPeriod === 'yearly') && (
                  <button 
                    onClick={() => handleResetStat('totalRevenue')}
                    className="absolute top-2 right-2 p-1 text-primary/30 hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity"
                    title="Reset Counter"
                  >
                    <RotateCcw size={12} />
                  </button>
                )}
              </div>
            </div>
          </div>



          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <section id="owner-orders-section" className="card">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
                <div className="flex items-center gap-4">
                  <h2 className="text-lg font-bold text-text-main">Orders Management</h2>
                  <div className="flex bg-stone-100 p-1 rounded-xl">
                    <button 
                      onClick={() => setOrdersTab('active')}
                      className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${ordersTab === 'active' ? 'bg-white text-primary shadow-sm' : 'text-text-dim hover:text-text-main'}`}
                    >
                      Active
                    </button>
                    <button 
                      onClick={() => setOrdersTab('history')}
                      className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${ordersTab === 'history' ? 'bg-white text-primary shadow-sm' : 'text-text-dim hover:text-text-main'}`}
                    >
                      History
                    </button>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row items-center gap-4 w-full sm:w-auto">
                  <div className="relative w-full sm:w-64">
                    <input 
                      type="text"
                      placeholder="Search Order ID or Name..."
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      className="w-full bg-bg-light border border-stone-200 px-9 py-2 rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-primary/10 transition-all"
                    />
                    <div className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim">
                      <Search size={14} />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto pb-2 sm:pb-0">
                    {postalCodes.map(pc => (
                    <button
                      key={pc}
                      onClick={() => setFilterPostalCode(pc)}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase transition-all ${
                        filterPostalCode === pc ? 'bg-secondary text-white' : 'bg-bg-light text-text-dim hover:bg-border-custom'
                      }`}
                    >
                      {pc}
                    </button>
                  ))}
                </div>
              </div>
            </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="border-b-2 border-bg-light">
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Customer</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Postal Code</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Items</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Total</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Status</th>
                      <th className="text-left py-3 px-2 text-[11px] uppercase text-text-dim font-bold">Action</th>
                    </tr>
                  </thead>
                  <AnimatePresence>
                    {filteredOrders.filter(o => {
                      const isHistory = o.status === 'delivered' || o.status === 'cancelled';
                      if (ordersTab === 'active') return !isHistory;
                      
                      // History tab logic
                      if (!isHistory) return false;
                      
                      // Apply date filtering to history
                      const orderDateStr = toISODate(o.createdAt);
                      if (!orderDateStr) return ordersTab === 'active';

                      const orderDate = toDate(o.createdAt)!;

                      if (summaryPeriod === 'specific') {
                        return orderDateStr === specificDate;
                      }
                      if (summaryPeriod === 'range') {
                        return orderDateStr >= dateRange.from && orderDateStr <= dateRange.to;
                      }
                      if (summaryPeriod === 'monthly') {
                        const now = new Date();
                        return orderDate.getMonth() === now.getMonth() && orderDate.getFullYear() === now.getFullYear();
                      }
                      if (summaryPeriod === 'yearly') {
                        const now = new Date();
                        return orderDate.getFullYear() === now.getFullYear();
                      }
                      return true;
                    }).map(order => (
                      <tbody key={order.id}>
                          <motion.tr
                            layout
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            onClick={() => setExpandedOrderId(expandedOrderId === order.id ? null : order.id)}
                            className={`border-b border-bg-light hover:bg-bg-light/50 transition-colors cursor-pointer ${expandedOrderId === order.id ? 'bg-bg-light/80' : ''}`}
                          >
                            <td className="py-4 px-2">
                              <div className="flex items-center gap-2">
                                <div className="font-bold text-sm">{order.customerName}</div>
                                {(order as any).receiptSent && (
                                  <div className="text-[8px] bg-green-100 text-green-700 px-1 py-0.5 rounded-md font-black uppercase tracking-tighter flex items-center gap-0.5">
                                    <Mail size={8} /> Receipt Sent
                                  </div>
                                )}
                              </div>
                              <div className="text-[10px] text-text-dim flex items-center gap-1">
                                <span className="font-mono opacity-50">#{order.id.slice(-6).toUpperCase()}</span>
                                <span className="opacity-20">•</span>
                                {order.customerPhone}
                              </div>
                            </td>
                            <td className="py-4 px-2 text-sm">{order.location.postalCode}</td>
                            <td className="py-4 px-2 text-sm">
                              {order.items.map(i => `${i.name} (x${i.quantity})`).join(', ')}
                            </td>
                            <td className="py-4 px-2 font-bold text-sm">{formatCurrency(order.totalAmount)}</td>
                            <td className="py-4 px-2">
                              <span className={`badge ${
                                order.status === 'delivered' ? 'bg-green-100 text-green-700' :
                                order.status === 'cancelled' ? 'bg-red-100 text-red-700' :
                                order.status === 'ready_for_collection' ? 'bg-blue-100 text-blue-700' :
                                order.status === 'out_for_delivery' ? 'bg-amber-100 text-amber-700' :
                                order.status === 'preparing' ? 'bg-purple-100 text-purple-700' : 'badge-paid'
                              }`}>
                                {order.status === 'ready_for_collection' ? 'READY' :
                                 order.status === 'out_for_delivery' ? 'ON WAY' :
                                 order.status === 'preparing' ? 'PREPARING' : 'PAID'}
                              </span>
                            </td>
                            <td className="py-4 px-2">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleConfirmDelivery(order.id);
                                }}
                                className="btn-secondary text-[10px] py-1 px-3"
                              >
                                Confirm
                              </button>
                            </td>
                          </motion.tr>
                          <AnimatePresence>
                            {expandedOrderId === order.id && (
                              <motion.tr
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: 'auto' }}
                                exit={{ opacity: 0, height: 0 }}
                                className="bg-bg-light/30 overflow-hidden"
                              >
                                <td colSpan={6} className="p-0">
                                  <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-8 border-b border-bg-light">
                                    <div className="space-y-4">
                                      <div>
                                        <h4 className="text-[10px] font-bold uppercase tracking-widest text-text-dim mb-2">Delivery Details</h4>
                                        <div className="flex items-start gap-3">
                                          <MapPin size={16} className="text-primary mt-1" />
                                          <div className="text-sm">
                                            <div className="font-bold text-text-main">{order.location.address}</div>
                                            <div className="text-text-dim">{order.location.postalCode}</div>
                                          </div>
                                        </div>
                                      </div>
                                      <div>
                                        <h4 className="text-[10px] font-bold uppercase tracking-widest text-text-dim mb-2">Customer Contact</h4>
                                        <div className="flex items-center gap-3">
                                          <Phone size={16} className="text-primary" />
                                          <div className="text-sm font-bold text-text-main">{order.customerPhone}</div>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="space-y-4">
                                      <div>
                                        <h4 className="text-[10px] font-bold uppercase tracking-widest text-text-dim mb-2">Items Ordered</h4>
                                        <div className="space-y-2">
                                          {order.items.map((item, idx) => (
                                            <div key={idx} className="flex justify-between items-center bg-white p-3 rounded-lg border border-border-custom">
                                              <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 bg-bg-light rounded-full flex items-center justify-center text-primary">
                                                  <Package size={14} />
                                                </div>
                                                <div className="text-sm">
                                                  <div className="font-bold">{item.name}</div>
                                                  <div className="text-[10px] text-text-dim uppercase font-bold">
                                                    Quantity: {item.quantity}
                                                  </div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-bold">{formatCurrency(item.price * item.quantity)}</div>
                                            </div>
                                          ))}
                                          {order.deliveryFee > 0 && (
                                            <div className="flex justify-between items-center bg-secondary/5 p-3 rounded-lg border border-secondary/20">
                                              <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 bg-white rounded-full flex items-center justify-center text-secondary">
                                                  <Truck size={14} />
                                                </div>
                                                <div className="text-sm">
                                                  <div className="font-bold">Delivery Fee</div>
                                                  <div className="text-[10px] text-secondary font-bold uppercase tracking-tighter">Standard Rate</div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-bold text-secondary">
                                                {formatCurrency(order.deliveryFee)}
                                              </div>
                                            </div>
                                          )}
                                          {(order.serviceFee !== undefined || order.createdAt > "2026-07") && (
                                            <div className="flex justify-between items-center bg-primary/5 p-3 rounded-lg border border-primary/20">
                                              <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 bg-white rounded-full flex items-center justify-center text-primary">
                                                  <ShieldCheck size={14} />
                                                </div>
                                                <div className="text-sm">
                                                  <div className="font-bold">Service Fee</div>
                                                  <div className="text-[10px] text-primary font-bold uppercase tracking-tighter">Platform Fee</div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-bold text-primary">
                                                {formatCurrency(order.serviceFee !== undefined ? order.serviceFee : 10)}
                                              </div>
                                            </div>
                                          )}
                                          {order.smallOrderFee !== undefined && order.smallOrderFee > 0 && (
                                            <div className="flex justify-between items-center bg-amber-500/5 p-3 rounded-lg border border-amber-500/20">
                                              <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 bg-white rounded-full flex items-center justify-center text-amber-500">
                                                  <TriangleAlert size={14} />
                                                </div>
                                                <div className="text-sm">
                                                  <div className="font-bold text-amber-700">Small Order Fee</div>
                                                  <div className="text-[10px] text-amber-500 font-bold uppercase tracking-tighter">Under R100 charge</div>
                                                </div>
                                              </div>
                                              <div className="text-sm font-bold text-amber-600">
                                                {formatCurrency(order.smallOrderFee)}
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                      <div className="pt-4 border-t border-border-custom flex justify-between items-center">
                                        <div className="flex flex-col">
                                          <span className="text-sm font-bold text-text-main">Total Amount</span>
                                        </div>
                                        <span className="text-xl font-extrabold text-primary">{formatCurrency(order.totalAmount)}</span>
                                      </div>
                                    </div>
                                  </div>
                                </td>
                              </motion.tr>
                            )}
                          </AnimatePresence>
                      </tbody>
                    ))}
                  </AnimatePresence>
                </table>
              </div>
            </section>
          </div>

          <div className="space-y-6">
            <section id="owner-drivers-section" className="card">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-text-main">Driver Tracking</h2>
                <div className="flex items-center gap-1">
                  <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                  <span className="text-[10px] font-bold text-green-600 uppercase">Live</span>
                </div>
              </div>
              
              <div className="space-y-4">
                {driverLocations.length === 0 ? (
                  <div className="py-8 text-center bg-bg-light rounded-xl border border-dashed border-border-custom">
                    <Navigation size={24} className="mx-auto text-text-dim mb-2 opacity-20" />
                    <p className="text-[11px] text-text-dim font-bold uppercase">No drivers online</p>
                  </div>
                ) : (
                  driverLocations.map(loc => (
                    <div key={loc.driverId} className="p-3 bg-bg-light rounded-xl border border-border-custom">
                      <div className="flex justify-between items-start mb-2">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 bg-primary text-white rounded-full flex items-center justify-center">
                            <Truck size={14} />
                          </div>
                          <div>
                            <div className="text-xs font-bold text-text-main">{loc.driverName}</div>
                            <div className="flex items-center gap-1.5">
                              <div className={`w-1.5 h-1.5 rounded-full ${loc.status === 'online' ? 'bg-green-500 animate-pulse' : 'bg-text-dim'}`} />
                              <div className="text-[9px] text-text-dim uppercase font-bold">
                                {loc.status === 'online' ? (loc.speed > 0 ? `${Math.round(loc.speed * 3.6)} km/h` : 'Online') : 'Offline'}
                              </div>
                            </div>
                          </div>
                        </div>
                        <button className="p-1.5 bg-white rounded-lg border border-border-custom text-primary hover:bg-primary hover:text-white transition-all">
                          <Search size={14} />
                        </button>
                      </div>
                      <div 
                        className="h-40 bg-bg-light rounded-2xl border border-border-custom relative overflow-hidden z-0 cursor-zoom-in group"
                        onClick={() => {
                          setActiveDriverId(loc.driverId);
                          setFullscreenMap('driver');
                        }}
                      >
                        {isMounted && typeof loc.lat === 'number' && typeof loc.lng === 'number' ? (
                          <MapContainer 
                            center={[loc.lat, loc.lng]} 
                            zoom={15} 
                            style={{ height: '100%', width: '100%' }}
                            zoomControl={false}
                          >
                            <TileLayer 
                              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" 
                              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                            />
                            <ChangeView center={[loc.lat, loc.lng]} zoom={15} />
                            <Marker position={[loc.lat, loc.lng]} />
                          </MapContainer>
                        ) : !isMounted ? (
                          <div className="flex flex-col items-center justify-center h-full gap-2 text-text-dim">
                            <Loader2 className="animate-spin text-primary" size={24} />
                            <span className="text-[10px] font-bold uppercase tracking-tighter">Loading Map...</span>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center justify-center h-full gap-2">
                             <Navigation size={24} className="text-text-dim opacity-20 animate-pulse" />
                             <span className="text-[10px] font-bold text-text-dim uppercase">Waiting for GPS...</span>
                          </div>
                        )}
                        
                        {/* Overlay info */}
                        <div className="absolute top-2 left-2 z-[1000] opacity-0 group-hover:opacity-100 transition-opacity">
                          <div className="bg-primary/90 text-white text-[10px] font-bold px-2 py-1 rounded-lg backdrop-blur-sm flex items-center gap-1.5 shadow-lg">
                            <Maximize2 size={10} />
                            Click to Expand
                          </div>
                        </div>

                        <div className="absolute bottom-2 left-2 right-2 bg-white/90 backdrop-blur-sm p-2 rounded-lg border border-border-custom flex justify-between items-center shadow-sm z-[1000]">
                          <div className="flex items-center gap-2">
                              <Navigation 
                                size={12} 
                                className="text-primary" 
                                style={{ transform: `rotate(${Number(loc.heading || 0)}deg)` }}
                              />
                            <span className="text-[9px] font-mono font-bold text-text-main">
                              {typeof loc.lat === 'number' && typeof loc.lng === 'number' 
                                ? `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`
                                : 'Coordinates Unavailable'}
                            </span>
                          </div>
                          <a 
                            href={`https://www.openstreetmap.org/?mlat=${loc.lat}&mlon=${loc.lng}#map=17/${loc.lat}/${loc.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-primary text-white p-1.5 rounded-md hover:scale-105 transition-transform"
                          >
                            <MapPin size={10} />
                          </a>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section id="owner-postal-section" className="card">
              <h2 className="text-lg font-bold text-text-main mb-4">Delivery Postal Codes</h2>
              
              {/* Delivery Perimeter Map */}
              <div 
                className="h-64 bg-bg-light rounded-2xl border border-border-custom relative overflow-hidden z-0 mb-6 font-sans cursor-zoom-in group"
                onClick={() => setFullscreenMap('postal')}
              >
                {!isMounted ? (
                  <div className="flex flex-col items-center justify-center h-full gap-2 text-text-dim">
                     <Loader2 className="animate-spin text-primary" size={24} />
                     <span className="text-[10px] font-bold uppercase tracking-tighter">Loading Map...</span>
                  </div>
                ) : deliveryPerimeters.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full gap-2">
                    <MapPin size={24} className="text-text-dim opacity-20" />
                    <span className="text-[10px] font-bold text-text-dim uppercase">No geographical data yet</span>
                  </div>
                ) : (
                  <MapContainer 
                    center={deliveryPerimeters[0].center} 
                    zoom={11} 
                    style={{ height: '100%', width: '100%' }}
                    zoomControl={false}
                  >
                    <TileLayer 
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" 
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    />
                    {deliveryPerimeters.map(area => (
                      <Circle
                        key={area.postalCode}
                        center={area.center}
                        radius={area.radius}
                        pathOptions={{
                          color: '#005f73',
                          fillColor: '#005f73',
                          fillOpacity: 0.1,
                          weight: 2
                        }}
                      >
                        <LeafletTooltip sticky direction="top">
                          <div className="p-2 font-sans">
                            <div className="font-black text-primary uppercase text-xs">Postal Code: {area.postalCode}</div>
                            <div className="text-[10px] text-stone-500 font-bold">{area.count} Active Customers</div>
                          </div>
                        </LeafletTooltip>
                        <Popup>
                          <div className="p-2 font-sans text-center">
                            <div className="text-[8px] font-bold text-stone-400 uppercase tracking-widest mb-0.5">Area Identifier</div>
                            <div className="text-sm font-black text-primary leading-tight">PC: {area.postalCode}</div>
                            <div className="text-[10px] text-stone-600 mt-0.5 font-medium">{area.count} customers</div>
                          </div>
                        </Popup>
                      </Circle>
                    ))}
                  </MapContainer>
                )}
                
                <div className="absolute top-2 right-2 z-[1000] bg-white/90 backdrop-blur-sm px-2 py-1 rounded-md border border-border-custom shadow-sm pointer-events-none">
                  <span className="text-[9px] font-bold text-primary uppercase tracking-wider">Perimeter View</span>
                </div>

                <div className="absolute inset-0 flex items-center justify-center bg-primary/20 opacity-0 group-hover:opacity-100 transition-all backdrop-blur-[2px] z-[1001]">
                  <div className="bg-white px-4 py-2 rounded-2xl shadow-2xl flex items-center gap-2 font-bold text-primary text-sm translate-y-4 group-hover:translate-y-0 transition-transform">
                    <Maximize2 size={18} />
                    View Fullscreen Map
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                {postalCodes.filter(pc => pc !== 'All').map(pc => {
                  const count = customers.filter(c => c.location?.postalCode === pc).length;
                  return (
                    <div key={pc} className="flex justify-between items-center py-3 border-b border-bg-light last:border-0">
                      <span className="text-sm font-medium">{pc}</span>
                      <span className="bg-bg-light px-3 py-1 rounded-full text-[11px] font-bold text-text-main">
                        {count} Customers
                      </span>
                    </div>
                  );
                })}
              </div>
              <div 
                className="mt-6 h-64 bg-bg-light rounded-2xl border border-border-custom relative overflow-hidden z-0 cursor-zoom-in group"
                onClick={() => setFullscreenMap('tracking')}
              >
                {isMounted ? (
                  <MapContainer 
                    center={trackedPoints[0] ? [trackedPoints[0].lat, trackedPoints[0].lng] : [-26.2041, 28.0473]} 
                    zoom={12} 
                    style={{ height: '100%', width: '100%' }}
                    zoomControl={false}
                  >
                    <TileLayer 
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" 
                      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    />
                    {trackedPoints.map((point, idx) => (
                      <Marker key={idx} position={[point.lat, point.lng]}>
                        <Popup>
                          <div className="p-2 font-sans text-center">
                            <div className={`text-[8px] font-bold uppercase tracking-widest mb-0.5 ${point.type === 'unpaid' ? 'text-red-500' : 'text-primary'}`}>
                              {point.type === 'unpaid' ? 'Precision Tracking: Flagged' : 'Precision Tracking: Active'}
                            </div>
                            <div className="text-sm font-black text-primary leading-tight">{point.name}</div>
                            <div className="text-[10px] text-stone-600 mt-0.5 font-medium">{point.details}</div>
                          </div>
                        </Popup>
                      </Marker>
                    ))}
                  </MapContainer>
                ) : (
                  <div className="flex flex-col items-center justify-center h-full gap-2 text-text-dim">
                    <Loader2 className="animate-spin text-primary" size={24} />
                    <span className="text-[10px] font-bold uppercase tracking-tighter">Loading Map...</span>
                  </div>
                )}
                
                <div className="absolute top-2 left-2 z-[1000] bg-white/90 backdrop-blur-sm px-2 py-1 rounded-md border border-border-custom shadow-sm pointer-events-none">
                  <span className="text-[9px] font-bold text-primary uppercase tracking-wider flex items-center gap-1.5">
                    <div className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                    Live Precision Monitoring
                  </span>
                </div>

                <div className="absolute inset-0 flex items-center justify-center bg-primary/20 opacity-0 group-hover:opacity-100 transition-all backdrop-blur-[2px] z-[1001]">
                   <div className="bg-white px-4 py-2 rounded-2xl shadow-2xl flex items-center gap-2 font-bold text-primary text-sm translate-y-4 group-hover:translate-y-0 transition-transform">
                     <Maximize2 size={18} />
                     View Global Tracking
                   </div>
                 </div>
              </div>
            </section>

            <section className="card">
              <h2 className="text-lg font-bold text-text-main mb-4">Current Pricing (ZAR)</h2>
              <div className="bg-primary text-white p-5 rounded-xl space-y-3">
                {products.length > 0 ? (
                  products.slice(0, 5).map(product => (
                    <div key={product.id} className="flex justify-between text-sm">
                      <span>{product.name}</span>
                      <span className="font-bold">{formatCurrency(product.price)}</span>
                    </div>
                  ))
                ) : (
                  <p className="text-xs opacity-70">No products configured</p>
                )}
              </div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="w-full mt-4 py-2 border border-primary text-primary font-bold text-sm rounded-lg hover:bg-primary hover:text-white transition-all"
              >
                Manage Pricing Menu
              </button>
            </section>
          </div>
        </div>
      </div>
    )}

      {activeTab === 'customers' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-center gap-4 bg-white p-4 rounded-3xl border border-stone-200 shadow-sm">
            <h2 className="text-xl font-extrabold text-text-main flex items-center gap-2">
              <Users size={20} className="text-primary" />
              Customer Management
              <span className="text-xs font-bold bg-bg-light px-2 py-0.5 rounded-full text-text-dim ml-2">{customers.length} Total</span>
            </h2>
            <div className="relative w-full sm:w-80">
              <input 
                type="text"
                placeholder="Search names, phone, or email..."
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                className="w-full bg-bg-light border border-stone-100 px-10 py-2.5 rounded-2xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary/10 transition-all"
              />
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-dim">
                <Search size={18} />
              </div>
              {customerSearch && (
                <button 
                  onClick={() => setCustomerSearch('')}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-300 hover:text-text-main transition-colors"
                >
                  <ArrowLeft size={16} />
                </button>
              )}
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-stone-200 overflow-hidden shadow-sm">
            <table className="w-full text-left">
              <thead className="bg-stone-50 border-b border-stone-200">
                <tr>
                  <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Customer</th>
                  <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Contact</th>
                  <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Status</th>
                  <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Postal Code</th>
                  <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Role</th>
                  <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {customers
                  .filter(c => {
                    const search = customerSearch.toLowerCase();
                    return (
                      c.firstName.toLowerCase().includes(search) ||
                      c.lastName.toLowerCase().includes(search) ||
                      c.email.toLowerCase().includes(search) ||
                      c.phone.toLowerCase().includes(search)
                    );
                  })
                  .map((customer) => (
                    <tr key={customer.uid} className="hover:bg-stone-50 transition-colors">
                      <td className="px-6 py-4">
                        <div className="font-bold">{customer.firstName} {customer.lastName}</div>
                        <div className="text-xs text-stone-400">{customer.email}</div>
                      </td>
                  <td className="px-6 py-4 text-stone-600 font-mono text-xs">{customer.phone}</td>
                  <td className="px-6 py-4">
                    <div className="flex flex-wrap gap-2">
                      {customer.isUnpaid && (
                        <span className="px-2 py-0.5 bg-red-100 text-red-600 rounded text-[9px] font-black uppercase tracking-tighter animate-pulse">
                          Unpaid
                        </span>
                      )}
                      {!customer.isUnpaid && (
                        <span className="px-2 py-0.5 bg-stone-100 text-stone-400 rounded text-[9px] font-black uppercase tracking-tighter">
                          Standard
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span className="px-3 py-1 bg-stone-100 rounded-full text-xs font-medium text-stone-600">
                      {customer.location?.postalCode || 'N/A'}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-4">
                      <select
                        value={customer.role}
                        onChange={(e) => handleRoleChange(customer.uid, e.target.value)}
                        disabled={customer.email === '236lack@gmail.com' && !isOwner}
                        className={`px-3 py-1 rounded-full text-xs font-bold uppercase cursor-pointer outline-none disabled:opacity-50 ${
                          customer.role.startsWith('admin') ? 'bg-purple-100 text-purple-700' : 
                          customer.role === 'driver' ? 'bg-blue-100 text-blue-700' : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        <option value="customer">Customer</option>
                        <option value="driver">Driver</option>
                        <option value="admin_junior">Admin Junior</option>
                        <option value="admin_senior">Admin Senior</option>
                      </select>
                      <button 
                        onClick={() => handleToggleUnpaid(customer.uid, !!customer.isUnpaid)}
                        className={`p-2 rounded-lg transition-all ${customer.isUnpaid ? 'bg-red-50 text-red-600 border border-red-100' : 'text-stone-400 hover:text-red-600'}`}
                        title={customer.isUnpaid ? 'Unflag Unpaid' : 'Flag as Unpaid'}
                      >
                        <ShieldCheck size={16} />
                      </button>
                      <button 
                        onClick={() => setDeleteProfileId(customer.uid)}
                        className="p-2 text-stone-400 hover:text-red-500 transition-colors"
                        title="Delete Profile"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )}

      {activeTab === 'settings' && (
        <div className="max-w-2xl bg-white rounded-3xl p-8 border border-stone-200 shadow-sm">
          <h2 className="text-2xl font-bold mb-6">Business Settings</h2>
          <div className="space-y-6">
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <Users size={18} />
                Team Management
              </h3>
              <p className="text-sm text-stone-500 mb-4">Authorize other personnel as Admins or Drivers to access sensitive data.</p>
              <button 
                onClick={() => setActiveTab('team')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Manage Team
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <Store size={18} />
                Restaurants Management
              </h3>
              <p className="text-sm text-stone-500 mb-4">Add, update or remove restaurants from your platform.</p>
              <button 
                onClick={() => setActiveTab('restaurants')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Manage Restaurants
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <Settings size={18} />
                Pricing & Menu
              </h3>
              <p className="text-sm text-stone-500 mb-4">Update food prices and availability for your customers.</p>
              <button 
                onClick={() => setActiveTab('menu')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Manage Menu
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <Utensils size={18} />
                Cuisine Filtering
              </h3>
              <p className="text-sm text-stone-500 mb-4">Add, remove, and configure cuisine category filters for customers.</p>
              <button 
                onClick={() => setActiveTab('cuisines')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Manage Cuisines
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2">
                <CreditCard size={18} />
                Bank Details
              </h3>
              <p className="text-sm text-stone-500 mb-4">Configure your Paystack integration and bank account.</p>
              <button 
                onClick={() => setActiveTab('bank')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Update Details
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2 text-rose-600">
                <ImagePlus size={18} />
                Promotional Ad Banners
              </h3>
              <p className="text-sm text-stone-500 mb-4">Review and approve or reject promotional ad banners uploaded by restaurants.</p>
              <button 
                onClick={() => setActiveTab('ad_approvals')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-rose-300 text-rose-600 hover:bg-rose-50/50 transition-colors"
              >
                Manage Ads
                {adImages.filter(ad => ad.status === 'pending').length > 0 && (
                  <span className="ml-2 bg-rose-600 text-white text-[10px] px-1.5 py-0.5 rounded-full font-bold">
                    {adImages.filter(ad => ad.status === 'pending').length}
                  </span>
                )}
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2 text-indigo-600">
                <RefreshCw size={18} />
                Pabbly Integration
              </h3>
              <p className="text-sm text-stone-500 mb-4">Automate your business by connecting with Pabbly Connect.</p>
              <button 
                onClick={() => setActiveTab('pabbly')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Setup Automation
              </button>
            </div>
            <div className="p-6 bg-stone-50 rounded-2xl border border-stone-100">
              <h3 className="font-bold mb-4 flex items-center gap-2 text-teal-600">
                <Folder size={18} />
                Google Drive Archive Backup
              </h3>
              <p className="text-sm text-stone-500 mb-4">Store copies of all applicant files and signed contracts inside your own Google Drive folder.</p>
              <button 
                onClick={() => setActiveTab('drive_backup')}
                className="px-4 py-2 bg-white border border-stone-200 rounded-xl text-sm font-bold hover:border-stone-300"
              >
                Configure Backup
              </button>
            </div>
            {isOwner && (
              <div className="p-6 bg-red-50 rounded-2xl border border-red-100">
                <h3 className="font-bold mb-4 flex items-center gap-2 text-red-700">
                  <Trash2 size={18} />
                  System Maintenance
                </h3>
                <p className="text-sm text-red-600/80 mb-4 font-medium italic">Warning: This section contains destructive actions. Use with extreme caution.</p>
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-4 p-4 bg-white rounded-xl border border-red-100">
                    <div>
                      <div className="font-bold text-sm text-red-700">Master Data Purge</div>
                      <div className="text-[10px] text-gray-500 font-medium">Delete all order history and reset all financial summaries.</div>
                    </div>
                    <button 
                      onClick={handleMasterPurge}
                      disabled={isResettingStats}
                      className="px-4 py-2 bg-red-600 text-white rounded-lg text-xs font-bold hover:bg-red-700 disabled:opacity-50 transition-colors shadow-sm"
                    >
                      {isResettingStats ? 'Purging...' : 'Purge All Data'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'cuisines' && (
        <div className="space-y-6 text-left">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-xs text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Cuisine Filtering Options</h2>
              <p className="text-white/40 text-xs font-bold uppercase tracking-wider mt-1">Add, remove, or modify the cuisine category filter buttons on the marketplace.</p>
            </div>
            <button 
              onClick={() => {
                setCuisineForm({ name: '', emoji: '', keywordsText: '' });
                setEditingCuisine(null);
                setIsAddingCuisine(true);
              }}
              className="btn-primary flex items-center gap-2 self-start sm:self-auto"
            >
              <Plus size={18} />
              Add Custom Cuisine
            </button>
          </div>

          {/* Form to Create/Edit Cuisine */}
          {(isAddingCuisine || editingCuisine) && (
            <div className="bg-white text-stone-950 rounded-3xl p-6 border border-stone-200 shadow-md">
              <h3 className="text-base font-black uppercase tracking-wider text-stone-900 mb-4 flex items-center gap-2">
                <Utensils size={18} className="text-primary" />
                {editingCuisine ? 'Edit Cuisine Category' : 'Create New Cuisine Category'}
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
                <div>
                  <label className="block text-[10px] font-black text-stone-500 uppercase tracking-widest mb-1">Cuisine Name</label>
                  <input 
                    type="text"
                    value={cuisineForm.name}
                    onChange={(e) => setCuisineForm({ ...cuisineForm, name: e.target.value })}
                    placeholder="e.g. Sushi & Seafood"
                    className="w-full px-4 py-3 rounded-xl border border-stone-200 text-stone-900 bg-stone-50 text-xs font-medium focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/25 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-stone-500 uppercase tracking-widest mb-1">Cuisine Emoji Accent</label>
                  <input 
                    type="text"
                    value={cuisineForm.emoji}
                    onChange={(e) => setCuisineForm({ ...cuisineForm, emoji: e.target.value })}
                    placeholder="e.g. 🍣"
                    className="w-full px-4 py-3 rounded-xl border border-stone-200 text-stone-900 bg-stone-50 text-center text-lg focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/25 transition-all"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-stone-500 uppercase tracking-widest mb-1">Keywords (Comma separated)</label>
                  <input 
                    type="text"
                    value={cuisineForm.keywordsText}
                    onChange={(e) => setCuisineForm({ ...cuisineForm, keywordsText: e.target.value })}
                    placeholder="e.g. sushi, salmon, prawn, roll, tempura"
                    className="w-full px-4 py-3 rounded-xl border border-stone-200 text-stone-900 bg-stone-50 text-xs font-medium focus:outline-none focus:border-primary/50 focus:ring-1 focus:ring-primary/25 transition-all"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button 
                  onClick={async () => {
                    if (!cuisineForm.name.trim()) {
                      alert('Cuisine name is required.');
                      return;
                    }
                    const generatedId = editingCuisine?.id || cuisineForm.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `cus-${Date.now()}`;
                    const keywords = cuisineForm.keywordsText ? cuisineForm.keywordsText.split(',')
                      .map(k => k.trim())
                      .filter(Boolean) : [];

                    const list = businessSettings?.cuisines || DEFAULT_CUISINES;
                    const updatedCuisines = [...list];
                    const newCuisine: CuisineOption = {
                      id: generatedId,
                      name: cuisineForm.name.trim(),
                      emoji: cuisineForm.emoji.trim() || '🍽️',
                      keywords: keywords.length > 0 ? keywords : [cuisineForm.name.toLowerCase().trim()]
                    };

                    if (editingCuisine) {
                      const idx = updatedCuisines.findIndex(c => c.id === editingCuisine.id);
                      if (idx > -1) {
                        updatedCuisines[idx] = newCuisine;
                      }
                    } else {
                      if (updatedCuisines.some(c => c.id === generatedId)) {
                        alert('A cuisine with this name or ID already exists.');
                        return;
                      }
                      updatedCuisines.push(newCuisine);
                    }

                    setIsSavingCuisine(true);
                    try {
                      await setDoc(doc(db, 'settings', 'business'), {
                        ...businessSettings,
                        cuisines: updatedCuisines,
                        updatedAt: new Date().toISOString()
                      }, { merge: true });
                      alert('Cuisine category saved successfully.');
                      setIsAddingCuisine(false);
                      setEditingCuisine(null);
                    } catch (error) {
                      console.error('Error saving cuisine:', error);
                      alert('Could not save cuisine. Please try again.');
                    } finally {
                      setIsSavingCuisine(false);
                    }
                  }}
                  disabled={isSavingCuisine}
                  className="px-5 py-2.5 bg-primary text-white hover:bg-opacity-90 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSavingCuisine ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Save size={13} />
                  )}
                  Save Cuisine Options
                </button>
                <button 
                  onClick={() => {
                    setIsAddingCuisine(false);
                    setEditingCuisine(null);
                  }}
                  className="px-5 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* List current cuisines */}
          <div className="grid grid-cols-1 gap-3">
            {(businessSettings?.cuisines || DEFAULT_CUISINES).map((cuisine) => (
              <div key={cuisine.id} className="bg-white text-stone-900 px-6 py-4 rounded-3xl border border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm text-left">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary font-bold text-2xl shrink-0">
                    {cuisine.emoji}
                  </div>
                  <div>
                    <h3 className="font-extrabold text-stone-900 text-base">{cuisine.name}</h3>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {cuisine.keywords && cuisine.keywords.length > 0 ? (
                        cuisine.keywords.map((keyword, i) => (
                          <span key={i} className="bg-stone-100 text-stone-600 text-[10px] font-bold px-2.5 py-0.5 rounded-full">
                            {keyword}
                          </span>
                        ))
                      ) : (
                        <span className="text-stone-400 text-xs italic">Matches cuisine name</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 justify-end">
                  <button 
                    onClick={() => {
                      setEditingCuisine(cuisine);
                      setCuisineForm({
                        name: cuisine.name,
                        emoji: cuisine.emoji,
                        keywordsText: (cuisine.keywords || []).join(', ')
                      });
                      setIsAddingCuisine(false);
                    }}
                    className="p-2.5 hover:bg-stone-100 rounded-xl text-stone-500 hover:text-primary transition-colors flex items-center gap-1.5 text-xs font-bold border border-stone-200 bg-white cursor-pointer"
                  >
                    <Edit2 size={13} /> Edit
                  </button>
                  {cuisineIdToDelete === cuisine.id ? (
                    <div className="flex items-center gap-1.5">
                      <button 
                        disabled={isSavingCuisine}
                        onClick={async () => {
                          setIsSavingCuisine(true);
                          const updatedCuisines = (businessSettings?.cuisines || DEFAULT_CUISINES)
                            .filter(c => c.id !== cuisine.id);

                          try {
                            const dataToSave: any = {
                              cuisines: updatedCuisines,
                              updatedAt: new Date().toISOString()
                            };
                            if (businessSettings) {
                              Object.keys(businessSettings).forEach((key) => {
                                if (businessSettings[key] !== undefined) {
                                  dataToSave[key] = businessSettings[key];
                                }
                              });
                            }
                            await setDoc(doc(db, 'settings', 'business'), dataToSave, { merge: true });
                            setCuisineIdToDelete(null);
                          } catch (error) {
                            console.error('Error removing cuisine:', error);
                            alert('Could not remove cuisine category.');
                          } finally {
                            setIsSavingCuisine(false);
                          }
                        }}
                        className="p-2 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 size={12} /> Confirm Delete
                      </button>
                      <button 
                        onClick={() => setCuisineIdToDelete(null)}
                        className="p-2 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-600 rounded-xl text-xs font-bold transition-all cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button 
                      onClick={() => setCuisineIdToDelete(cuisine.id)}
                      className="p-2.5 hover:bg-red-50 rounded-xl text-stone-500 hover:text-red-600 transition-colors flex items-center gap-1.5 text-xs font-bold border border-stone-200 bg-white cursor-pointer"
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Guidelines info card */}
          <div className="bg-white/5 border border-white/10 rounded-3xl p-6 mt-4">
            <h4 className="font-extrabold text-sm mb-2 text-white flex items-center gap-2 justify-start">
              <HelpCircle size={16} className="text-primary" />
              How do Cuisine categories work?
            </h4>
            <p className="text-xs text-white/50 leading-relaxed mb-4 text-left">
              These filters assist users on the main page. When they click a filter, the system scans the product names, descriptions, categories and kitchen categories based on your comma-separated keywords setup.
            </p>
            {isResetConfirming ? (
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <span className="text-xs text-red-400 font-bold">Are you absolutely sure? This will wipe out all custom cuisines.</span>
                <div className="flex gap-2">
                  <button 
                    onClick={async () => {
                      try {
                        const dataToSave: any = {
                          cuisines: DEFAULT_CUISINES,
                          updatedAt: new Date().toISOString()
                        };
                        if (businessSettings) {
                          Object.keys(businessSettings).forEach((key) => {
                            if (businessSettings[key] !== undefined) {
                              dataToSave[key] = businessSettings[key];
                            }
                          });
                        }
                        await setDoc(doc(db, 'settings', 'business'), dataToSave, { merge: true });
                        setIsResetConfirming(false);
                      } catch (error) {
                        console.error('Error resetting cuisines:', error);
                        alert('Could not reset cuisines list.');
                      }
                    }}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-black transition-colors cursor-pointer"
                  >
                    Yes, Reset standard
                  </button>
                  <button 
                    onClick={() => setIsResetConfirming(false)}
                    className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button 
                onClick={() => setIsResetConfirming(true)}
                className="px-4 py-2 bg-white/10 hover:bg-white/15 text-white rounded-xl text-xs font-black border border-white/10 transition-colors cursor-pointer"
              >
                Reset to default standard
              </button>
            )}
          </div>
        </div>
      )}

      {activeTab === 'restaurants' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Restaurants</h2>
            </div>
            <div className="flex gap-2">
              <button 
                onClick={() => {
                  setIsAddingFranchise(false);
                  setIsAddingRestaurant(true);
                }}
                className="btn-primary flex items-center gap-2 cursor-pointer"
              >
                <Plus size={18} />
                Add Restaurant
              </button>
              <button 
                onClick={() => {
                  setIsAddingRestaurant(false);
                  setIsAddingFranchise(true);
                }}
                className="px-4 py-2 rounded-lg font-semibold bg-[#f58220] hover:opacity-90 text-white flex items-center gap-2 transition-all cursor-pointer border-0"
              >
                <Plus size={18} />
                Add franchise
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {(isAddingRestaurant || isAddingFranchise) && (
              <RestaurantEditor 
                onSave={handleSaveRestaurant} 
                onCancel={() => {
                  setIsAddingRestaurant(false);
                  setIsAddingFranchise(false);
                }} 
                defaultFranchise={isAddingFranchise}
              />
            )}

            {/* MODAL FOR SUCCESSFUL ACCESS CODE */}
            {successAccessCode && (
              <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-300">
                <div className="bg-white rounded-3xl p-6 max-w-md w-full border border-stone-200 shadow-2xl space-y-4">
                  <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center text-green-600 mx-auto">
                    <ShieldCheck size={24} />
                  </div>
                  <div className="text-center space-y-1">
                    <h3 className="font-extrabold text-lg text-text-main">Restaurant Saved & Assigned!</h3>
                    <p className="text-xs text-text-dim">The restaurant has been successfully saved under the franchise and assigned to the partner email account.</p>
                  </div>
                  <div className="bg-stone-50 p-4 rounded-2xl border border-stone-100 space-y-3">
                    <div>
                      <span className="block text-[9px] font-bold text-stone-400 uppercase">Assigned Partner Email</span>
                      <span className="text-xs font-bold text-text-main font-mono">{successAccessCode.email}</span>
                    </div>
                    <div>
                      <span className="block text-[9px] font-bold text-stone-400 uppercase">Access Code</span>
                      <span className="text-xl font-black text-[#f58220] tracking-widest font-mono">{successAccessCode.code}</span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(successAccessCode.code);
                        alert('Access Code copied to clipboard!');
                      }}
                      className="flex-1 py-2.5 rounded-xl border border-stone-200 hover:bg-stone-50 font-bold text-xs transition-colors"
                    >
                      Copy Code
                    </button>
                    <button
                      onClick={() => setSuccessAccessCode(null)}
                      className="flex-1 py-2.5 rounded-xl bg-primary text-white font-bold text-xs transition-opacity hover:opacity-95"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-8">
              {/* INLINE EDITORS FOR OUTLETS */}
              {(addingOutletForFranchiseId || editingOutlet) && (
                <FranchiseOutletEditor
                  parentFranchise={restaurants.find(r => r.id === addingOutletForFranchiseId || r.id === editingOutlet?.franchiseId)!}
                  initialData={editingOutlet || undefined}
                  authorizedUsers={authorizedUsers}
                  onCancel={() => {
                    setAddingOutletForFranchiseId(null);
                    setEditingOutlet(null);
                  }}
                  onSave={handleSaveFranchiseOutlet}
                />
              )}

              {/* INDEPENDENT RESTAURANTS SECTION */}
              <div className="space-y-4">
                <h3 className="text-xs font-extrabold text-stone-400 uppercase tracking-widest flex items-center gap-2 border-b border-stone-250 pb-2">
                  <Store size={14} className="text-primary" />
                  Independent Restaurants ({restaurants.filter(r => !r.isFranchise && !r.franchiseId).length})
                </h3>
                
                <div className="grid grid-cols-1 gap-4">
                  {restaurants.filter(r => !r.isFranchise && !r.franchiseId).map(restaurant => (
                    editingRestaurant?.id === restaurant.id ? (
                      <RestaurantEditor 
                        key={restaurant.id}
                        initialData={restaurant}
                        onSave={handleSaveRestaurant}
                        onCancel={() => setEditingRestaurant(null)}
                      />
                    ) : (
                      <div key={restaurant.id} className="card flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div className="flex items-center gap-4">
                          {restaurant.imageUrl ? (
                            <div className="w-12 h-12 rounded-2xl overflow-hidden border border-stone-100 shadow-sm shrink-0">
                              <img 
                                src={restaurant.imageUrl} 
                                alt={restaurant.name} 
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                            </div>
                          ) : (
                            <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary font-bold text-lg shrink-0">
                              <Store size={20} />
                            </div>
                          )}
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-bold text-text-main">{restaurant.name}</h3>
                            </div>
                            <p className="text-xs text-text-dim line-clamp-1">{restaurant.description}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-8">
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Category</div>
                            <div className="text-sm font-bold text-stone-600">{restaurant.category || 'N/A'}</div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Commission</div>
                            <div className="text-sm font-bold text-stone-600">{restaurant.commissionPercentage ?? 13}%</div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase mb-0.5">Visibility Radius</div>
                            <select
                              value={restaurant.visibilityPerimeter ?? 6}
                              onChange={async (e) => {
                                const val = Number(e.target.value);
                                try {
                                  await updateDoc(doc(db, 'restaurants', restaurant.id), { visibilityPerimeter: val });
                                  setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, visibilityPerimeter: val } : r));
                                } catch (err: any) {
                                  alert('Failed to update visibility: ' + err.message);
                                }
                              }}
                              className="text-xs font-bold text-stone-700 bg-stone-50 border border-stone-200 rounded px-1.5 py-0.5 outline-none cursor-pointer hover:border-primary focus:ring-1 focus:ring-primary"
                            >
                              <option value={6}>&lt; or = 6km visibility</option>
                              <option value={4.5}>&lt; or = 4,5 km visibility</option>
                              <option value={3}>&lt; or =3 km visibility</option>
                            </select>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase mb-0.5">Batch Window</div>
                            <button
                              type="button"
                              onClick={async () => {
                                const nextVal = !restaurant.isBatchingDisabled;
                                try {
                                  await updateDoc(doc(db, 'restaurants', restaurant.id), { isBatchingDisabled: nextVal });
                                  setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, isBatchingDisabled: nextVal } : r));
                                } catch (err: any) {
                                  alert('Failed to update batching status: ' + err.message);
                                }
                              }}
                              className={cn(
                                "text-[10px] font-black px-2 py-0.5 rounded border transition-all cursor-pointer",
                                restaurant.isBatchingDisabled
                                  ? "bg-red-50 text-red-600 border-red-200 hover:bg-red-100"
                                  : "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
                              )}
                              title={restaurant.isBatchingDisabled ? "Batch countdown window OFF for customers" : "Batch countdown window ON (5 mins)"}
                            >
                              {restaurant.isBatchingDisabled ? "OFF" : "ON"}
                            </button>
                          </div>
                          {restaurant.pendingTakebackAmount !== undefined && restaurant.pendingTakebackAmount > 0 && (
                            <div className="text-right bg-amber-50 px-2.5 py-1 rounded-xl border border-amber-200">
                              <div className="text-[10px] font-bold text-amber-800 uppercase">Takeback</div>
                              <div className="text-xs font-bold text-amber-900 font-mono font-bold">R{(restaurant.pendingTakebackAmount ?? 0).toFixed(2)}</div>
                            </div>
                          )}
                          {restaurant.penaltyDebt !== undefined && restaurant.penaltyDebt > 0 && (
                            <div className="text-right bg-red-50 px-2.5 py-1 rounded-xl border border-red-200 flex flex-col items-end gap-1">
                              <div className="text-[10px] font-bold text-red-800 uppercase">Penalty & 3% Debt</div>
                              <div className="text-xs font-bold text-red-900 font-mono">R{(restaurant.penaltyDebt ?? 0).toFixed(2)}</div>
                              <button
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  try {
                                    await updateDoc(doc(db, 'restaurants', restaurant.id), { penaltyDebt: 0 });
                                    setRestaurants(prev => prev.map(r => r.id === restaurant.id ? { ...r, penaltyDebt: 0 } : r));
                                    alert('Outstanding penalty cleared!');
                                  } catch (error: any) {
                                    alert('Failed to clear penalty: ' + error.message);
                                  }
                                }}
                                className="px-1.5 py-0.5 bg-red-600 hover:bg-red-700 text-white text-[8px] font-black uppercase rounded cursor-pointer transition-colors"
                              >
                                Clear
                              </button>
                            </div>
                          )}
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Contract</div>
                            {(restaurant as any).contractAccepted ? (
                              <a 
                                href={(restaurant as any).contractDriveFileUrl || '#'} 
                                target="_blank" 
                                rel="noreferrer"
                                className="text-xs font-black text-[#005f73] hover:underline flex items-center gap-1 uppercase"
                                title={`Signed by ${(restaurant as any).contractRepresentativeName} on ${new Date((restaurant as any).contractAcceptedAt).toLocaleDateString()}`}
                              >
                                Signed 
                                <ExternalLink size={10} />
                              </a>
                            ) : (
                              <span className="text-xs font-bold text-stone-400 uppercase">Unsigned</span>
                            )}
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] font-bold text-text-dim uppercase">Status</div>
                            <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase ${restaurant.isOpen ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                              {restaurant.isOpen ? 'Open' : 'Closed'}
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <button 
                              onClick={() => setEditingRestaurant(restaurant)}
                              className="p-2 hover:bg-bg-light rounded-lg text-text-dim hover:text-primary transition-colors"
                            >
                              <Edit2 size={18} />
                            </button>
                            <button 
                              onClick={() => setDeleteRestaurantId(restaurant.id)}
                              className="p-2 hover:bg-red-50 rounded-lg text-text-dim hover:text-red-600 transition-colors"
                            >
                              <Trash2 size={18} />
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  ))}
                </div>
              </div>

              {/* FRANCHISE HEADQUARTERS SECTION */}
              <div className="space-y-4 pt-4">
                <h3 className="text-xs font-extrabold text-[#f58220] uppercase tracking-widest flex items-center gap-2 border-b border-stone-250 pb-2">
                  <Building size={14} />
                  Franchise Headquarters ({restaurants.filter(r => r.isFranchise && !r.franchiseId).length})
                </h3>
                
                <div className="grid grid-cols-1 gap-6">
                  {restaurants.filter(r => r.isFranchise && !r.franchiseId).map(franchise => (
                    editingRestaurant?.id === franchise.id ? (
                      <RestaurantEditor 
                        key={franchise.id}
                        initialData={franchise}
                        onSave={handleSaveRestaurant}
                        onCancel={() => setEditingRestaurant(null)}
                      />
                    ) : (
                      <div key={franchise.id} className="card bg-stone-50/40 border border-stone-200/80 rounded-3xl p-6 space-y-6">
                        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-stone-100 pb-4">
                          <div className="flex items-center gap-4">
                            {franchise.imageUrl ? (
                              <div className="w-14 h-14 rounded-2xl overflow-hidden border border-stone-100 shadow-sm shrink-0">
                                <img 
                                  src={franchise.imageUrl} 
                                  alt={franchise.name} 
                                  className="w-full h-full object-cover"
                                  referrerPolicy="no-referrer"
                                />
                              </div>
                            ) : (
                              <div className="w-14 h-14 bg-[#f58220]/10 rounded-2xl flex items-center justify-center text-[#f58220] font-bold text-lg shrink-0">
                                <Building size={24} />
                              </div>
                            )}
                            <div>
                              <div className="flex items-center gap-2">
                                <h3 className="font-extrabold text-lg text-text-main">{franchise.name}</h3>
                                <span className="px-2 py-0.5 text-[9px] font-black uppercase rounded-md bg-[#f58220]/10 text-[#f58220] border border-[#f58220]/20">
                                  Franchise HQ
                                </span>
                              </div>
                              <p className="text-xs text-text-dim">{franchise.description}</p>
                              <span className="text-[10px] font-bold bg-stone-100 text-stone-600 px-2.5 py-0.5 rounded-full mt-1.5 inline-block uppercase">
                                Category: {franchise.category || 'N/A'}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              onClick={() => {
                                localStorage.setItem('admin_franchise_id', franchise.id);
                                window.open('/franchise', '_blank');
                              }}
                              className="px-3.5 py-2 bg-gradient-to-r from-[#f58220] to-[#f58220]/90 hover:opacity-95 text-white font-black text-[10px] uppercase rounded-xl flex items-center gap-1.5 shadow-sm transition-all"
                            >
                              <ExternalLink size={13} />
                              Franchise Portal
                            </button>

                            <button 
                              onClick={() => setAddingOutletForFranchiseId(franchise.id)}
                              className="px-3.5 py-2 bg-primary hover:bg-primary/95 text-white font-black text-[10px] uppercase rounded-xl flex items-center gap-1.5 transition-colors"
                            >
                              <Plus size={13} />
                              Add Outlet
                            </button>

                            <button 
                              onClick={() => setEditingRestaurant(franchise)}
                              className="p-1.5 hover:bg-stone-100 rounded-lg text-stone-500 hover:text-primary transition-colors"
                              title="Edit HQ Profile"
                            >
                              <Edit2 size={16} />
                            </button>

                            <button 
                              onClick={() => setDeleteRestaurantId(franchise.id)}
                              className="p-1.5 hover:bg-red-50 rounded-lg text-stone-500 hover:text-red-600 transition-colors"
                              title="Delete Franchise"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>

                        {/* OUTLETS SECTION */}
                        <div className="space-y-3">
                          <h4 className="text-[10px] font-extrabold text-stone-400 uppercase tracking-widest flex items-center gap-1.5">
                            <Store size={12} />
                            Active Outlets ({restaurants.filter(r => r.franchiseId === franchise.id).length})
                          </h4>

                          {restaurants.filter(r => r.franchiseId === franchise.id).length === 0 ? (
                            <div className="text-center py-6 border border-dashed border-stone-200 rounded-2xl bg-white/55">
                              <p className="text-xs text-stone-400 italic font-bold">No outlets added yet. Click "Add Outlet" to deploy a branch of this franchise.</p>
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 gap-3">
                              {restaurants.filter(r => r.franchiseId === franchise.id).map(outlet => {
                                const outletAuth = authorizedUsers.find(au => au.restaurantId === outlet.id);
                                return (
                                  <div key={outlet.id} className="bg-white border border-stone-150 rounded-2xl p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover:shadow-sm transition-shadow">
                                    <div className="space-y-1 min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="font-extrabold text-xs bg-[#f58220]/5 border border-[#f58220]/15 text-[#f58220] px-2 py-0.5 rounded uppercase">Outlet</span>
                                        <span className="text-xs text-stone-500 truncate">
                                          {outlet.address || 'Address awaiting partner login location sync'}
                                        </span>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-text-dim">
                                        <span className="font-semibold">Time: <strong className="text-stone-700">{outlet.deliveryTime || 'N/A'}</strong></span>
                                        <div className="flex items-center gap-1">
                                          <span className="font-semibold text-stone-500">Batch Window:</span>
                                          <button
                                            type="button"
                                            onClick={async () => {
                                              const nextVal = !outlet.isBatchingDisabled;
                                              try {
                                                await updateDoc(doc(db, 'restaurants', outlet.id), { isBatchingDisabled: nextVal });
                                                setRestaurants(prev => prev.map(r => r.id === outlet.id ? { ...r, isBatchingDisabled: nextVal } : r));
                                              } catch (err: any) {
                                                alert('Failed to update batching status: ' + err.message);
                                              }
                                            }}
                                            className={cn(
                                              "text-[10px] font-black px-1.5 py-0.5 rounded border transition-all cursor-pointer",
                                              outlet.isBatchingDisabled
                                                ? "bg-red-50 text-red-600 border-red-200 hover:bg-red-100"
                                                : "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
                                            )}
                                          >
                                            {outlet.isBatchingDisabled ? "OFF" : "ON"}
                                          </button>
                                        </div>
                                        <span className="font-semibold">Commission: <strong className="text-stone-700">{outlet.commissionPercentage ?? 13}%</strong></span>
                                        <div className="flex items-center gap-1">
                                          <span className="font-semibold text-stone-500">Visibility:</span>
                                          <select
                                            value={outlet.visibilityPerimeter ?? 6}
                                            onChange={async (e) => {
                                              const val = Number(e.target.value);
                                              try {
                                                await updateDoc(doc(db, 'restaurants', outlet.id), { visibilityPerimeter: val });
                                                setRestaurants(prev => prev.map(r => r.id === outlet.id ? { ...r, visibilityPerimeter: val } : r));
                                              } catch (err: any) {
                                                alert('Failed to update visibility: ' + err.message);
                                              }
                                            }}
                                            className="text-[10px] font-bold text-stone-700 bg-stone-50 border border-stone-200 rounded px-1.5 py-0.5 outline-none cursor-pointer hover:border-primary focus:ring-1 focus:ring-primary"
                                          >
                                            <option value={6}>&lt; or = 6km visibility</option>
                                            <option value={4.5}>&lt; or = 4,5 km visibility</option>
                                            <option value={3}>&lt; or =3 km visibility</option>
                                          </select>
                                        </div>
                                        {outlet.paystackSubaccountCode && (
                                          <span className="font-semibold font-mono">Paystack: <strong className="text-stone-700">{outlet.paystackSubaccountCode}</strong></span>
                                        )}
                                        {outletAuth && (
                                          <span className="font-semibold bg-primary/5 px-2 py-0.5 rounded text-primary flex items-center gap-1">
                                            <Mail size={10} /> {outletAuth.email} (Code: <strong className="font-mono">{outletAuth.accessCode}</strong>)
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase ${outlet.isOpen ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                                        {outlet.isOpen ? 'Open' : 'Closed'}
                                      </span>
                                      <button 
                                        onClick={() => setEditingOutlet(outlet)}
                                        className="p-1.5 hover:bg-stone-50 rounded-lg text-stone-400 hover:text-primary transition-colors"
                                        title="Edit Outlet"
                                      >
                                        <Edit2 size={14} />
                                      </button>
                                      <button 
                                        onClick={() => setDeleteRestaurantId(outlet.id)}
                                        className="p-1.5 hover:bg-red-50 rounded-lg text-stone-400 hover:text-red-600 transition-colors"
                                        title="Delete Outlet"
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'menu' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Pricing & Menu</h2>
            </div>
            <button 
              onClick={() => setIsAddingProduct(true)}
              className="btn-primary flex items-center gap-2"
            >
              <Plus size={18} />
              Add Product
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {isAddingProduct && (
              <ProductEditor 
                restaurants={restaurants}
                onSave={handleSaveProduct} 
                onCancel={() => setIsAddingProduct(false)} 
              />
            )}
            {products.map(product => (
              editingProduct?.id === product.id ? (
                <ProductEditor 
                  key={product.id}
                  restaurants={restaurants}
                  initialData={product}
                  onSave={handleSaveProduct}
                  onCancel={() => setEditingProduct(null)}
                />
              ) : (
                <div key={product.id} className="card flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div className="flex items-center gap-4">
                    {product.imageUrl ? (
                      <div className="w-12 h-12 rounded-2xl overflow-hidden border border-stone-100 shadow-sm shrink-0">
                        <img 
                          src={product.imageUrl} 
                          alt={product.name} 
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    ) : (
                      <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary font-bold text-lg shrink-0">
                        <Package size={20} />
                      </div>
                    )}
                    <div>
                      <h3 className="font-bold text-text-main">{product.name}</h3>
                      <div className="flex items-center gap-2">
                        <p className="text-xs text-text-dim">{product.description}</p>
                        {restaurants.find(r => r.id === product.restaurantId) && (
                          <span className="text-[9px] font-black uppercase text-primary bg-primary/5 px-1.5 py-0.5 rounded tracking-tighter">
                            {restaurants.find(r => r.id === product.restaurantId)?.name}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-8">
                    <div className="text-right">
                      <div className="text-[10px] font-bold text-text-dim uppercase">Price</div>
                      <div className="font-bold text-primary">{formatCurrency(product.price)}</div>
                    </div>
                    {product.category && (
                      <div className="text-right">
                        <div className="text-[10px] font-bold text-text-dim uppercase">Category</div>
                        <div className="text-sm font-bold text-stone-600">{product.category}</div>
                      </div>
                    )}
                    <div className="flex gap-2">
                      <button 
                        onClick={() => setEditingProduct(product)}
                        className="p-2 hover:bg-bg-light rounded-lg text-text-dim hover:text-primary transition-colors"
                      >
                        <Edit2 size={18} />
                      </button>
                      <button 
                        onClick={() => handleDeleteProduct(product.id)}
                        className="p-2 hover:bg-red-50 rounded-lg text-text-dim hover:text-red-600 transition-colors"
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  </div>
                </div>
              )
            ))}
          </div>
        </div>
      )}
      {activeTab === 'team' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Team Management</h2>
            </div>
            <button 
              onClick={() => setIsAddingTeamMember(true)}
              className="btn-primary flex items-center gap-2"
            >
              <Plus size={18} />
              Register Member
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {isAddingTeamMember && (
              <TeamMemberEditor 
                restaurants={restaurants.filter(r => r.id && r.name)}
                onSave={handleAddAuthorizedUser} 
                onCancel={() => setIsAddingTeamMember(false)} 
              />
            )}
            <div className="bg-white rounded-3xl border border-stone-200 overflow-hidden shadow-sm">
              <table className="w-full text-left">
                <thead className="bg-stone-50 border-b border-stone-200">
                  <tr>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Email</th>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Role</th>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Assigned Entity</th>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase">Access Code</th>
                    <th className="px-6 py-4 text-sm font-bold text-stone-500 uppercase text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {authorizedUsers.map((member) => (
                    <tr key={member.email} className="hover:bg-stone-50 transition-colors">
                      <td className="px-6 py-4 font-medium">{member.email}</td>
                      <td className="px-6 py-4">
                        <span className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase ${
                          member.role.startsWith('admin') ? 'bg-purple-100 text-purple-700' : 
                          member.role === 'restaurant' ? 'bg-orange-100 text-orange-700' : 'bg-blue-100 text-blue-700'
                        }`}>
                          {member.role.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        {member.role === 'restaurant' && member.restaurantId ? (
                          <div className="flex items-center gap-2">
                            <Store size={14} className="text-primary" />
                            <span className="text-sm font-bold">
                              {restaurants.find(r => r.id === member.restaurantId)?.name || 'Unknown Restaurant'}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-stone-400 font-medium">Business Wide</span>
                        )}
                      </td>
                      <td className="px-6 py-4 font-mono text-sm">{member.accessCode}</td>
                      <td className="px-6 py-4 text-right">
                        <button 
                          onClick={() => setDeleteAuthEmail(member.email)}
                          className="p-2 hover:bg-red-50 rounded-lg text-text-dim hover:text-red-600 transition-colors"
                        >
                          <Trash2 size={18} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {activeTab === 'bank' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center text-left">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Bank Details & Payments</h2>
              <p className="text-text-dim text-sm">Configure how you receive money from customers</p>
            </div>
          </div>

          <BankDetailsEditor 
            initialData={businessSettings?.bankDetails}
            initialWhatsapp={businessSettings?.whatsappNumber}
            initialDeliveryFee={businessSettings?.deliveryFee}
            initialDeliveryBaseFee={businessSettings?.deliveryBaseFee}
            initialDeliveryPerKmRate={businessSettings?.deliveryPerKmRate}
            onSave={(details, whatsappNum, delFee, delBaseFee, delPerKm) => {
              handleSaveSettings({
                ...businessSettings,
                bankDetails: details as BankDetails,
                whatsappNumber: whatsappNum,
                deliveryFee: delFee,
                deliveryBaseFee: delBaseFee || 0,
                deliveryPerKmRate: delPerKm || 0,
                updatedAt: new Date().toISOString()
              } as BusinessSettings);
            }}
          />
        </div>
      )}

      {activeTab === 'drivers' && (
        <div className="space-y-8 animate-in fade-in duration-300">
          <div>
            <h2 className="text-2xl font-black text-white uppercase italic tracking-tight">Driver Payouts & Deliveries</h2>
            <p className="text-white/45 text-xs font-semibold uppercase tracking-wider mt-1">Manage compensation, view grouped runs, and reset driver balances after wiring payments</p>
          </div>

          {(() => {
            const drivers = customers.filter(c => c.role === 'driver');
            
            // Calculate global stats
            let totalDueAll = 0;
            let totalUnpaidRunsAll = 0;
            let totalUnpaidOrdersAll = 0;
            
            const driverPayoutData = drivers.map(d => {
              const dueInfo = calculateDriverDue(orders, d.uid || d.id || d.email || '', businessSettings?.deliveryPerKmRate);
              totalDueAll += dueInfo.totalDue;
              totalUnpaidRunsAll += dueInfo.unpaidRunsCount;
              totalUnpaidOrdersAll += dueInfo.unpaidOrdersCount;
              return {
                driver: d,
                dueInfo
              };
            });

            return (
              <>
                {/* Stats Summary Banner */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="bg-[#1c1917]/40 border border-amber-500/20 p-6 rounded-[2rem] relative overflow-hidden">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-amber-500/5 rounded-full blur-2xl pointer-events-none" />
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-500 block mb-2">Total Outstanding Due</span>
                    <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                      {formatCurrency(totalDueAll)}
                    </h2>
                    <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                      Pending transfers for {totalUnpaidRunsAll} delivery runs ({totalUnpaidOrdersAll} orders)
                    </p>
                  </div>

                  <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem]">
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">Active Driver Profiles</span>
                    <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                      {drivers.length}
                    </h2>
                    <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                      Registered delivery agent accounts
                    </p>
                  </div>

                  <div className="bg-white/5 border border-white/10 p-6 rounded-[2rem] flex flex-col justify-between">
                    <div>
                      <h3 className="text-xs font-black text-white uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        ⚙️ Compensation Policy
                      </h3>
                      <ul className="space-y-1 text-[11px] font-semibold text-white/50">
                        <li className="flex justify-between">
                          <span>Base fee:</span>
                          <span className="text-white font-bold">R30.00 / delivery run</span>
                        </li>
                        <li className="flex justify-between">
                          <span>Batch extra rate:</span>
                          <span className="text-white font-bold">+R15.00 / order (when N &gt; 1)</span>
                        </li>
                        <li className="flex justify-between flex-col gap-0.5 mt-2 pt-2 border-t border-white/5">
                          <span className="text-white font-bold">Extra Distance Rate (+R{(businessSettings?.deliveryPerKmRate || 6).toFixed(2)}/km):</span>
                          <span className="text-white/40 text-[10px] font-medium leading-normal block">
                            For every kilometer exceeded past the 3.0 km baseline, the driver earns R{(businessSettings?.deliveryPerKmRate || 6).toFixed(2)} per kilometer (calculated proportionally, e.g., an extra 1.5 km adds R{((businessSettings?.deliveryPerKmRate || 6) * 1.5).toFixed(2)}).
                          </span>
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>

                {/* Drivers List */}
                <div className="space-y-6">
                  {drivers.length === 0 ? (
                    <div className="text-center py-20 bg-white/5 border border-dashed border-white/10 rounded-[2rem]">
                      <span className="text-4xl">🛵</span>
                      <h3 className="text-lg font-bold text-white mt-4">No Driver Profiles Found</h3>
                      <p className="text-white/40 text-sm max-w-xs mx-auto mt-1">Assign users the 'Driver' role in the Customers tab to register them here.</p>
                    </div>
                  ) : (
                    driverPayoutData.map(({ driver, dueInfo }) => {
                      const driverUid = driver.uid || driver.id || driver.email || '';
                      const isExpanded = expandedDriverId === driverUid;

                      return (
                        <div key={driverUid} className="bg-white/5 border border-white/10 rounded-[2.5rem] p-6 sm:p-8 hover:border-white/15 transition-all">
                          {/* Driver Info Row */}
                          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6 pb-6 border-b border-white/5">
                            <div className="flex items-center gap-4">
                              <div className="w-16 h-16 bg-primary/20 border border-primary/30 rounded-full flex items-center justify-center text-primary font-black text-2xl italic shadow-md">
                                {driver.displayName?.slice(0, 2).toUpperCase() || 'DR'}
                              </div>
                              <div>
                                <h3 className="text-xl font-black text-white uppercase italic">{driver.displayName || 'Unnamed Driver'}</h3>
                                <p className="text-xs text-white/40 font-bold mt-0.5">{driver.email || 'No Email'} • {driver.phone || 'No Phone'}</p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-6 w-full lg:w-auto justify-between lg:justify-end">
                              <div className="text-left lg:text-right">
                                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">Total Due</span>
                                <span className="text-3xl font-black text-white">{formatCurrency(dueInfo.totalDue)}</span>
                                <span className="text-[10px] text-white/40 font-bold uppercase block mt-0.5">
                                  {dueInfo.unpaidRunsCount} runs ({dueInfo.unpaidOrdersCount} orders) unpaid
                                </span>
                              </div>

                              <div className="flex gap-3">
                                <button
                                  onClick={() => setExpandedDriverId(isExpanded ? null : driverUid)}
                                  className="px-5 py-3 bg-white/5 border border-white/10 text-white rounded-xl font-black text-xs uppercase tracking-wider hover:bg-white/10 transition-all flex items-center gap-2"
                                >
                                  {isExpanded ? 'Hide Details' : 'View Deliveries'}
                                </button>
                                
                                <button
                                  disabled={dueInfo.totalDue === 0 || resettingDriverId === driverUid}
                                  onClick={() => handleResetDriverPayout(driverUid, driver.displayName || 'Driver')}
                                  className="px-5 py-3 bg-red-600 disabled:opacity-40 text-white rounded-xl font-black text-xs uppercase tracking-widest hover:bg-red-500 disabled:hover:bg-red-600 transition-all flex items-center gap-2 shadow-lg shadow-red-900/20"
                                >
                                  {resettingDriverId === driverUid ? (
                                    <>
                                      <RefreshCw className="animate-spin" size={14} />
                                      Resetting...
                                    </>
                                  ) : (
                                    <>
                                      💰 Reset to R0
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Banking & Phone Details Section */}
                          <div className="mt-4 pt-4 border-t border-white/5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                            <div className="bg-[#111] p-4 rounded-2xl border border-white/5 space-y-2">
                              <span className="text-[10px] font-black uppercase tracking-widest text-primary block">
                                📞 Contact & Details
                              </span>
                              <div className="flex flex-col gap-1 text-white/70">
                                <div className="flex justify-between">
                                  <span>Phone (Updated):</span>
                                  <span className="font-bold text-white">{driver.phone || 'Not provided'}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span>Email:</span>
                                  <span className="font-semibold text-white/50">{driver.email || 'N/A'}</span>
                                </div>
                              </div>
                            </div>

                            <div className="bg-[#111] p-4 rounded-2xl border border-white/5 space-y-2">
                              <div className="flex justify-between items-center">
                                <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400 block">
                                  🏦 Banking details for payout
                                </span>
                                {driver.bankName ? (
                                  <span className="px-1.5 py-0.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[8px] font-black uppercase rounded">
                                    Ready
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[8px] font-black uppercase rounded">
                                    Missing
                                  </span>
                                )}
                              </div>
                              {driver.bankName ? (
                                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-white/70">
                                  <div className="flex flex-col">
                                    <span className="text-[9px] text-white/30 uppercase font-bold">Bank Name</span>
                                    <span className="font-bold text-white text-[13px]">{driver.bankName}</span>
                                  </div>
                                  <div className="flex flex-col">
                                    <span className="text-[9px] text-white/30 uppercase font-bold">Account Holder</span>
                                    <span className="font-bold text-white text-[13px]">{driver.accountHolder}</span>
                                  </div>
                                  <div className="flex flex-col mt-1">
                                    <span className="text-[9px] text-white/30 uppercase font-bold">Account Number</span>
                                    <span className="font-mono font-bold text-white text-[13px]">{driver.accountNumber}</span>
                                  </div>
                                  <div className="flex flex-col mt-1">
                                    <span className="text-[9px] text-white/30 uppercase font-bold">Branch Code</span>
                                    <span className="font-mono font-bold text-white text-[13px]">{driver.branchCode || 'N/A'}</span>
                                  </div>
                                </div>
                              ) : (
                                <div className="text-white/40 italic text-center py-2 text-[11px] font-semibold">
                                  No banking details provided by driver yet.
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Expanded Details Section */}
                          {isExpanded && (
                            <div className="pt-6 space-y-6 animate-in slide-in-from-top-3 duration-300">
                              {/* Unpaid Runs Details */}
                              <div>
                                <h4 className="text-sm font-black text-white uppercase tracking-wider mb-4 flex items-center gap-2">
                                  <Clock size={16} className="text-primary" /> Unpaid Deliveries ({dueInfo.unpaidRunsCount})
                                </h4>
                                {dueInfo.unpaidRuns.length === 0 ? (
                                  <div className="p-6 bg-white/5 rounded-2xl text-center border border-dashed border-white/5 text-white/40 text-xs font-semibold">
                                    No unpaid completed deliveries. Balance is clean!
                                  </div>
                                ) : (
                                  <div className="space-y-4">
                                    {dueInfo.unpaidRuns.map((run, index) => (
                                      <div key={run.id} className="bg-white/5 p-5 rounded-2xl border border-white/5 space-y-4">
                                        <div className="flex justify-between items-start border-b border-white/5 pb-3">
                                          <div>
                                            <span className="text-xs font-black text-primary uppercase tracking-widest">Run #{dueInfo.unpaidRuns.length - index}</span>
                                            <span className="text-[10px] text-white/45 block mt-0.5">
                                              Completed: {new Date(run.timeEnd).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' })}
                                            </span>
                                          </div>
                                          <div className="text-right">
                                            <span className="text-lg font-black text-white block">{formatCurrency(run.payout)}</span>
                                            <span className="text-[9px] text-white/40 font-bold uppercase tracking-widest">
                                              Grouped Batch ({run.orders.length} order{run.orders.length > 1 ? 's' : ''})
                                            </span>
                                          </div>
                                        </div>

                                        {/* Detailed Pricing Transparency Breakdown */}
                                        <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 mb-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/70">
                                          <div className="space-y-1.5">
                                            <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Fee Breakdown</span>
                                            <div className="flex justify-between">
                                              <span className="text-white/50">Base fee (First 3km):</span>
                                              <span className="text-white font-bold">{formatCurrency(run.basePayout)}</span>
                                            </div>
                                            {run.smallOrderDeduction > 0 && (
                                              <div className="flex justify-between text-red-400">
                                                <span>Small order deduction (&lt;R150):</span>
                                                <span className="font-bold">-{formatCurrency(run.smallOrderDeduction)}</span>
                                              </div>
                                            )}
                                            {(run as any).smallOrderBonus !== undefined && (run as any).smallOrderBonus > 0 && (
                                              <div className="flex justify-between text-emerald-400">
                                                <span>Small-Order Recovery Bonus:</span>
                                                <span className="font-bold">+{formatCurrency((run as any).smallOrderBonus)}</span>
                                              </div>
                                            )}
                                            {(run as any).premiumBonus !== undefined && (run as any).premiumBonus > 0 && (
                                              <div className="flex justify-between text-emerald-400">
                                                <span>Premium High-Volume Bonus:</span>
                                                <span className="font-bold">+{formatCurrency((run as any).premiumBonus)}</span>
                                              </div>
                                            )}
                                            <div className="flex justify-between">
                                              <span className="text-white/50">Extra distance payout:</span>
                                              <span className="text-emerald-400 font-bold">+{formatCurrency(run.extraDistancePayout)}</span>
                                            </div>
                                          </div>
                                          <div className="space-y-1.5 border-t sm:border-t-0 sm:border-l border-white/5 pt-3 sm:pt-0 sm:pl-4">
                                            <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Route & Paystack Share</span>
                                            <div className="flex justify-between">
                                              <span className="text-white/50">Total OSM route:</span>
                                              <span className="text-white font-bold">{run.totalDistance} km</span>
                                            </div>
                                            {run.paystackFeeTotal > 0 && (
                                              <>
                                                <div className="flex justify-between text-amber-500">
                                                  <span>Total Paystack fee:</span>
                                                  <span className="font-bold">{formatCurrency(run.paystackFeeTotal)}</span>
                                                </div>
                                                <div className="flex justify-between text-emerald-400">
                                                  <span>Driver's share:</span>
                                                  <span className="font-extrabold">R0.00 (Excluded)</span>
                                                </div>
                                              </>
                                            )}
                                          </div>
                                        </div>

                                        <div className="space-y-2">
                                          {run.orders.map(order => (
                                            <div key={order.id} className="p-3 bg-[#111] border border-white/5 rounded-xl flex justify-between items-center text-xs">
                                              <div>
                                                <div className="flex items-center gap-2">
                                                  <span className="font-bold text-white/80">#{order.id.slice(-6).toUpperCase()}</span>
                                                  <span className="px-1.5 py-0.5 bg-primary/10 border border-primary/20 text-primary text-[9px] font-black uppercase rounded">
                                                    {order.restaurantName}
                                                  </span>
                                                </div>
                                                <p className="font-semibold text-white/60 mt-1">Customer: {order.customerName} • {order.location.address}</p>
                                              </div>
                                              <span className="text-[10px] text-white/40">
                                                Delivered: {order.deliveredAt ? new Date(order.deliveredAt).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : 'N/A'}
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>

                              {/* Paid Runs History */}
                              {dueInfo.paidRuns.length > 0 && (
                                <div className="pt-4 border-t border-white/5">
                                  <h4 className="text-sm font-black text-white/70 uppercase tracking-wider mb-4 flex items-center gap-2">
                                    <CheckCircle size={16} className="text-emerald-500" /> Paid History ({dueInfo.paidRuns.length})
                                  </h4>
                                  <div className="grid grid-cols-1 gap-3">
                                    {dueInfo.paidRuns.map((run, index) => (
                                      <div key={run.id} className="p-5 bg-white/5 rounded-2xl border border-white/5 opacity-80 hover:opacity-100 transition-opacity space-y-3">
                                        <div className="flex justify-between items-center">
                                          <div>
                                            <span className="text-xs font-black text-white/70 block">Payout Run #{dueInfo.paidRuns.length - index}</span>
                                            <span className="text-[10px] text-white/45 block mt-0.5">
                                              {run.orders.length} order{run.orders.length > 1 ? 's' : ''} • Paid
                                            </span>
                                          </div>
                                          <div className="text-right">
                                            <span className="text-md font-black text-emerald-400 block">{formatCurrency(run.payout)}</span>
                                          </div>
                                        </div>

                                        {/* Detailed Pricing Transparency Breakdown */}
                                        <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/50">
                                          <div className="space-y-1.5">
                                            <span className="text-[9px] font-black uppercase text-white/30 tracking-widest block mb-1">Fee Breakdown</span>
                                            <div className="flex justify-between">
                                              <span>Base fee (First 3km):</span>
                                              <span className="text-white/70 font-bold">{formatCurrency(run.basePayout)}</span>
                                            </div>
                                            {run.smallOrderDeduction > 0 && (
                                              <div className="flex justify-between text-red-400/80">
                                                <span>Small order deduction (&lt;R150):</span>
                                                <span className="font-bold">-{formatCurrency(run.smallOrderDeduction)}</span>
                                              </div>
                                            )}
                                            {(run as any).smallOrderBonus !== undefined && (run as any).smallOrderBonus > 0 && (
                                              <div className="flex justify-between text-emerald-400/80">
                                                <span>Small-Order Recovery Bonus:</span>
                                                <span className="font-bold">+{formatCurrency((run as any).smallOrderBonus)}</span>
                                              </div>
                                            )}
                                            {(run as any).premiumBonus !== undefined && (run as any).premiumBonus > 0 && (
                                              <div className="flex justify-between text-emerald-400/80">
                                                <span>Premium High-Volume Bonus:</span>
                                                <span className="font-bold">+{formatCurrency((run as any).premiumBonus)}</span>
                                              </div>
                                            )}
                                            <div className="flex justify-between">
                                              <span>Extra distance payout:</span>
                                              <span className="text-emerald-400/80 font-bold">+{formatCurrency(run.extraDistancePayout)}</span>
                                            </div>
                                          </div>
                                          <div className="space-y-1.5 border-t sm:border-t-0 sm:border-l border-white/5 pt-3 sm:pt-0 sm:pl-4">
                                            <span className="text-[9px] font-black uppercase text-white/30 tracking-widest block mb-1">Route & Paystack Share</span>
                                            <div className="flex justify-between">
                                              <span>Total OSM route:</span>
                                              <span className="text-white/70 font-bold">{run.totalDistance} km</span>
                                            </div>
                                            {run.paystackFeeTotal > 0 && (
                                              <>
                                                <div className="flex justify-between text-amber-500/80">
                                                  <span>Total Paystack fee:</span>
                                                  <span className="font-bold">{formatCurrency(run.paystackFeeTotal)}</span>
                                                </div>
                                                <div className="flex justify-between text-emerald-400/80">
                                                  <span>Driver's share:</span>
                                                  <span className="font-extrabold">R0.00 (Excluded)</span>
                                                </div>
                                              </>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            );
          })()}
        </div>
      )}

      {activeTab === 'support' && (() => {
        const pendingAdRefunds = adImages.filter(ad => ad.status === 'rejected' && ad.refundStatus !== 'resolved');
        const resolvedAdRefunds = adImages.filter(ad => ad.status === 'rejected' && ad.refundStatus === 'resolved');
        const pendingOrders = cancellationAlerts.filter(a => a.status === 'pending');
        const resolvedOrders = cancellationAlerts.filter(a => a.status === 'resolved');

        return (
          <div className="space-y-8">
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-stone-100 pb-1">
                <button 
                  onClick={() => setRefundHistoryTab('pending')}
                  className={cn(
                    "px-4 py-2 text-sm font-bold transition-all border-b-2",
                    refundHistoryTab === 'pending' ? "border-red-500 text-red-600" : "border-transparent text-stone-400 hover:text-stone-600"
                  )}
                >
                  Pending Refunds ({pendingOrders.length + pendingAdRefunds.length})
                </button>
                <button 
                  onClick={() => setRefundHistoryTab('resolved')}
                  className={cn(
                    "px-4 py-2 text-sm font-bold transition-all border-b-2",
                    refundHistoryTab === 'resolved' ? "border-green-500 text-green-600" : "border-transparent text-stone-400 hover:text-stone-600"
                  )}
                >
                  Refund History ({resolvedOrders.length + resolvedAdRefunds.length})
                </button>
              </div>

              {refundHistoryTab === 'pending' ? (
                <>
                  {pendingOrders.length === 0 && pendingAdRefunds.length === 0 ? (
                    <div className="text-center py-20 bg-stone-50 rounded-3xl border-2 border-dashed border-stone-200">
                      <p className="text-stone-400 font-bold">No pending refunds!</p>
                    </div>
                  ) : (
                    <div className="space-y-8">
                      {pendingOrders.length > 0 && (
                        <div className="space-y-4">
                          <div className="bg-red-50 p-4 rounded-3xl border border-red-100 flex items-center justify-between">
                            <h2 className="text-xl font-extrabold text-red-700 flex items-center gap-2">
                              <TriangleAlert size={20} />
                              Immediate Action: Cancelled Orders (Refunds Required)
                            </h2>
                          </div>
                          
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {pendingOrders.map(alert => (
                              <div key={alert.id} className="bg-white p-6 rounded-3xl border border-red-200 shadow-sm relative overflow-hidden">
                                <div className="absolute top-0 right-0 p-3 bg-red-50 rounded-bl-2xl text-[10px] font-black text-red-600 uppercase tracking-tighter">
                                  Cancellation Alert
                                </div>
                                <div className="flex items-center gap-4 mb-4">
                                  <div className="w-12 h-12 bg-red-100 text-red-600 rounded-2xl flex items-center justify-center shrink-0">
                                    <RefreshCw size={24} />
                                  </div>
                                  <div>
                                    <h3 className="font-bold text-text-main">Refund Order #{alert.orderId.slice(-6).toUpperCase()}</h3>
                                    <p className="text-xs text-text-dim">Cancelled by: {alert.restaurantName}</p>
                                  </div>
                                </div>
                                
                                <div className="space-y-3 mb-6">
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Customer:</span>
                                    <span className="font-bold">{alert.customerName}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Amount:</span>
                                    <span className="font-bold text-red-600">{formatCurrency(alert.totalAmount)}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Paystack Ref:</span>
                                    <span className="font-mono text-[11px] font-bold bg-stone-100 px-2 rounded">{alert.paystackReference}</span>
                                  </div>
                                </div>

                                <div className="flex gap-2">
                                  <a 
                                    href="https://dashboard.paystack.com/#/transactions" 
                                    target="_blank" 
                                    rel="noopener noreferrer"
                                    className="flex-1 bg-primary text-white py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2"
                                  >
                                    <CreditCard size={14} /> Open Paystack
                                  </a>
                                  <button 
                                    disabled={loadingAlertId === alert.id}
                                    onClick={async () => {
                                      console.log('Mark Refunded clicked for alert:', alert.id);
                                      const isAlreadyConfirming = loadingAlertId === `confirm_${alert.id}`;
                                      
                                      if (!isAlreadyConfirming) {
                                        setLoadingAlertId(`confirm_${alert.id}`);
                                        setTimeout(() => {
                                          setLoadingAlertId(current => current === `confirm_${alert.id}` ? null : current);
                                        }, 3000);
                                        return;
                                      }

                                      setLoadingAlertId(alert.id);
                                      try {
                                        await updateDoc(doc(db, 'cancellation_alerts', alert.id), { 
                                          status: 'resolved', 
                                          resolvedAt: new Date().toISOString() 
                                        });
                                        setRefundHistoryTab('resolved');
                                      } catch (error) {
                                        console.error('Error marking as refunded:', error);
                                        handleFirestoreError(error, OperationType.UPDATE, `cancellation_alerts/${alert.id}`);
                                        window.alert('Failed to mark as refunded. Please check console for details.');
                                      } finally {
                                        setLoadingAlertId(null);
                                      }
                                    }}
                                    className={cn(
                                      "flex-1 py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all",
                                      loadingAlertId === `confirm_${alert.id}` 
                                        ? "bg-orange-100 text-orange-700 border border-orange-200"
                                        : "bg-green-50 text-green-700 border border-green-200 hover:bg-green-100",
                                      (loadingAlertId === alert.id) && "opacity-50 cursor-not-allowed"
                                    )}
                                  >
                                    {loadingAlertId === alert.id ? (
                                      <Loader2 size={14} className="animate-spin" />
                                    ) : loadingAlertId === `confirm_${alert.id}` ? (
                                      <TriangleAlert size={14} />
                                    ) : (
                                      <CheckCircle size={14} />
                                    )}
                                    {loadingAlertId === `confirm_${alert.id}` ? "Confirm Refund?" : "Mark Refunded"}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {pendingAdRefunds.length > 0 && (
                        <div className="space-y-4 pt-6 border-t border-stone-100">
                          <div className="bg-amber-50 p-4 rounded-3xl border border-amber-100 flex items-center justify-between">
                            <h2 className="text-xl font-extrabold text-amber-700 flex items-center gap-2">
                              <TriangleAlert size={20} />
                              Disapproved Promotional Ads (Refunds Required)
                            </h2>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {pendingAdRefunds.map(ad => (
                              <div key={ad.id} className="bg-white p-6 rounded-3xl border border-amber-200 shadow-sm relative overflow-hidden flex flex-col justify-between">
                                <div className="absolute top-0 right-0 p-3 bg-amber-50 rounded-bl-2xl text-[10px] font-black text-amber-600 uppercase tracking-tighter">
                                  Ad Banner Refund
                                </div>
                                
                                <div>
                                  <div className="flex items-center gap-4 mb-4">
                                    <div className="w-14 h-10 bg-amber-100 rounded-lg overflow-hidden shrink-0 border border-amber-200">
                                      <img src={ad.imageUrl} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                    </div>
                                    <div>
                                      <h3 className="font-bold text-text-main">Refund Ad for {ad.restaurantName}</h3>
                                      <p className="text-xs text-text-dim">Rejected on: {ad.rejectedAt ? new Date(ad.rejectedAt).toLocaleDateString() : 'Recently'}</p>
                                    </div>
                                  </div>

                                  <div className="space-y-3 mb-6">
                                    <div className="flex justify-between text-sm">
                                      <span className="text-text-dim">Business:</span>
                                      <span className="font-bold">{ad.restaurantName}</span>
                                    </div>
                                    <div className="flex justify-between text-sm">
                                      <span className="text-text-dim">Refund Amount:</span>
                                      <span className="font-bold text-amber-600">{formatCurrency(ad.pricePaid || ad.price || 0)}</span>
                                    </div>
                                    <div className="flex justify-between text-sm">
                                      <span className="text-text-dim">Paystack Ref:</span>
                                      <span className="font-mono text-[11px] font-bold bg-stone-100 px-2 rounded">{ad.paystackReference || 'N/A'}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex gap-2">
                                  {ad.paystackReference ? (
                                    <a 
                                      href="https://dashboard.paystack.com/#/transactions" 
                                      target="_blank" 
                                      rel="noopener noreferrer"
                                      className="flex-1 bg-stone-800 text-white py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 hover:bg-stone-900 transition-colors"
                                    >
                                      <CreditCard size={14} /> Open Paystack
                                    </a>
                                  ) : (
                                    <div className="flex-1 bg-stone-100 text-stone-400 py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2">
                                      <CreditCard size={14} /> No Reference
                                    </div>
                                  )}
                                  <button 
                                    disabled={loadingAlertId === ad.id}
                                    onClick={async () => {
                                      const isAlreadyConfirming = loadingAlertId === `confirm_${ad.id}`;
                                      if (!isAlreadyConfirming) {
                                        setLoadingAlertId(`confirm_${ad.id}`);
                                        setTimeout(() => {
                                          setLoadingAlertId(current => current === `confirm_${ad.id}` ? null : current);
                                        }, 3000);
                                        return;
                                      }

                                      setLoadingAlertId(ad.id);
                                      try {
                                        await updateDoc(doc(db, 'ad_images', ad.id), { 
                                          refundStatus: 'resolved', 
                                          refundedAt: new Date().toISOString(),
                                          updatedAt: new Date().toISOString()
                                        });
                                        setRefundHistoryTab('resolved');
                                      } catch (error) {
                                        console.error('Error marking ad as refunded:', error);
                                        alert('Failed to mark as refunded.');
                                      } finally {
                                        setLoadingAlertId(null);
                                      }
                                    }}
                                    className={cn(
                                      "flex-1 py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all",
                                      loadingAlertId === `confirm_${ad.id}` 
                                        ? "bg-orange-100 text-orange-700 border border-orange-200"
                                        : "bg-green-50 text-green-700 border border-green-200 hover:bg-green-100",
                                      (loadingAlertId === ad.id) && "opacity-50 cursor-not-allowed"
                                    )}
                                  >
                                    {loadingAlertId === ad.id ? (
                                      <Loader2 size={14} className="animate-spin" />
                                    ) : loadingAlertId === `confirm_${ad.id}` ? (
                                      <TriangleAlert size={14} />
                                    ) : (
                                      <CheckCircle size={14} />
                                    )}
                                    {loadingAlertId === `confirm_${ad.id}` ? "Confirm Refund?" : "Mark Refunded"}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-8">
                  {resolvedOrders.length === 0 && resolvedAdRefunds.length === 0 ? (
                    <div className="text-center py-20 bg-stone-50 rounded-3xl border-2 border-dashed border-stone-200">
                      <p className="text-stone-400 font-bold">No refund history yet.</p>
                    </div>
                  ) : (
                    <div className="space-y-8">
                      {resolvedOrders.length > 0 && (
                        <div className="space-y-4">
                          <h3 className="text-lg font-bold text-text-dim">Resolved Order Refunds</h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {resolvedOrders.map(alert => (
                              <div key={alert.id} className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm relative opacity-75 grayscale hover:grayscale-0 transition-all">
                                <div className="absolute top-0 right-0 p-3 bg-green-50 rounded-bl-2xl text-[10px] font-black text-green-600 uppercase tracking-tighter">
                                  Resolved
                                </div>
                                <div className="flex items-center gap-4 mb-4">
                                  <div className="w-12 h-12 bg-green-100 text-green-600 rounded-2xl flex items-center justify-center shrink-0">
                                    <CheckCircle size={24} />
                                  </div>
                                  <div>
                                    <h3 className="font-bold text-text-main line-through decoration-stone-400">Order #{alert.orderId.slice(-6).toUpperCase()}</h3>
                                    <p className="text-xs text-text-dim">Refunded at: {alert.resolvedAt ? toISODate(alert.resolvedAt) : 'Unknown'}</p>
                                  </div>
                                </div>
                                
                                <div className="space-y-3">
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Customer:</span>
                                    <span className="font-bold">{alert.customerName}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Refund Amount:</span>
                                    <span className="font-bold text-stone-600">{formatCurrency(alert.totalAmount)}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Paystack Ref:</span>
                                    <span className="font-mono text-[11px] font-bold bg-stone-100 px-2 rounded">{alert.paystackReference}</span>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {resolvedAdRefunds.length > 0 && (
                        <div className="space-y-4 pt-6 border-t border-stone-100">
                          <h3 className="text-lg font-bold text-text-dim">Resolved Promotional Ad Refunds</h3>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {resolvedAdRefunds.map(ad => (
                              <div key={ad.id} className="bg-white p-6 rounded-3xl border border-stone-200 shadow-sm relative opacity-75 grayscale hover:grayscale-0 transition-all">
                                <div className="absolute top-0 right-0 p-3 bg-green-50 rounded-bl-2xl text-[10px] font-black text-green-600 uppercase tracking-tighter">
                                  Resolved
                                </div>
                                <div className="flex items-center gap-4 mb-4">
                                  <div className="w-12 h-12 bg-green-100 text-green-600 rounded-2xl flex items-center justify-center shrink-0">
                                    <CheckCircle size={24} />
                                  </div>
                                  <div>
                                    <h3 className="font-bold text-text-main line-through decoration-stone-400">Ad for {ad.restaurantName}</h3>
                                    <p className="text-xs text-text-dim">Refunded at: {ad.refundedAt ? new Date(ad.refundedAt).toLocaleDateString() : 'Recently'}</p>
                                  </div>
                                </div>
                                
                                <div className="space-y-3">
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Business:</span>
                                    <span className="font-bold">{ad.restaurantName}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Refund Amount:</span>
                                    <span className="font-bold text-stone-600">{formatCurrency(ad.pricePaid || ad.price || 0)}</span>
                                  </div>
                                  <div className="flex justify-between text-sm">
                                    <span className="text-text-dim">Paystack Ref:</span>
                                    <span className="font-mono text-[11px] font-bold bg-stone-100 px-2 rounded">{ad.paystackReference || 'N/A'}</span>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <SupportTicketManager 
              tickets={supportTickets}
              onUpdateStatus={async (id, status, notes) => {
                try {
                  await updateDoc(doc(db, 'support_tickets', id), { 
                    status, 
                    adminNotes: notes,
                    updatedAt: new Date().toISOString()
                  });
                  alert('Ticket updated successfully!');
                } catch (error) {
                  console.error('Error updating ticket:', error);
                  alert('Failed to update ticket.');
                }
              }}
              onDelete={async (id) => {
                if (!confirm('Are you sure you want to delete this ticket?')) return;
                try {
                  await deleteDoc(doc(db, 'support_tickets', id));
                } catch (error) {
                  console.error('Error deleting ticket:', error);
                }
              }}
            />
          </div>
        );
      })()}

      {activeTab === 'pabbly' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center text-left">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Pabbly Integration</h2>
              <p className="text-text-dim text-sm">Automate your workflows via Pabbly Connect webhooks</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6">
             <div className="card border-2 border-indigo-100 bg-indigo-50/30">
               <h3 className="font-bold mb-4 flex items-center gap-2 text-indigo-700">
                 <ArrowRight size={18} />
                 Incoming (Your App → Pabbly)
               </h3>
               <p className="text-xs text-stone-500 mb-6">
                 Every time an order is completed, the details will be sent to the webhook URL below. 
                 Use this to log orders to Google Sheets, send custom SMS notifications, or update CRM.
               </p>
               <div className="space-y-4">
                 <div>
                   <label className="block text-[10px] font-black text-stone-400 uppercase tracking-widest mb-1">Your Pabbly Webhook URL</label>
                   <input 
                     type="text"
                     value={businessSettings?.pabblyWebhookUrl || ''}
                     onChange={(e) => setBusinessSettings(prev => prev ? ({ ...prev, pabblyWebhookUrl: e.target.value }) : null)}
                     placeholder="https://connect.pabbly.com/workflow/sendwebhookdata/..."
                     className="w-full px-4 py-3 rounded-xl border border-indigo-100 focus:ring-2 focus:ring-indigo-500/20 outline-none font-mono text-sm"
                   />
                 </div>
                 <button
                    onClick={() => handleSaveSettings({
                      ...businessSettings,
                      pabblyWebhookUrl: businessSettings?.pabblyWebhookUrl,
                      updatedAt: new Date().toISOString()
                    } as BusinessSettings)}
                    className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold text-xs hover:bg-indigo-700 transition-all"
                 >
                   Save Outbound Hook
                 </button>
               </div>
             </div>

             <div className="card">
               <h3 className="font-bold mb-4 flex items-center gap-2 text-stone-700">
                 <ArrowLeft size={18} />
                 Outgoing (Pabbly → Your App)
               </h3>
               <p className="text-xs text-stone-500 mb-6">
                 If you want Pabbly to perform actions on your website (e.g. update product prices), use the endpoint below in your Pabbly workflow.
               </p>
               
               <div className="space-y-6">
                 <div>
                   <label className="block text-[10px] font-black text-stone-400 uppercase tracking-widest mb-1">Webhook Endpoint URL</label>
                   <div className="flex gap-2">
                     <input 
                       readOnly
                       value={`${window.location.origin}/api/webhooks/pabbly`}
                       className="w-full px-4 py-3 rounded-xl border border-stone-100 bg-stone-50 font-mono text-[11px] outline-none"
                     />
                     <button 
                       onClick={() => {
                         navigator.clipboard.writeText(`${window.location.origin}/api/webhooks/pabbly`);
                         alert('Copied to clipboard!');
                       }}
                       className="px-4 py-2 bg-stone-100 rounded-xl font-bold text-[10px] uppercase hover:bg-stone-200"
                     >
                       Copy
                     </button>
                   </div>
                 </div>

                 <div className="p-4 bg-amber-50 rounded-2xl border border-amber-100">
                   <div className="flex items-center gap-2 text-amber-800 font-bold text-xs mb-2">
                     <ShieldCheck size={14} />
                     API Security
                   </div>
                   <p className="text-[10px] text-amber-700 mb-4 font-medium italic leading-relaxed">
                     Protect your endpoint by requiring an API Key. If set, Pabbly must include this key in the <strong>'x-api-key'</strong> header or as a <strong>Bearer Token</strong>.
                   </p>
                   <div className="flex gap-2 mb-4">
                     <input 
                       type="text"
                       value={businessSettings?.pabblyApiKey || ''}
                       onChange={(e) => setBusinessSettings(prev => prev ? ({ ...prev, pabblyApiKey: e.target.value }) : null)}
                       placeholder="Enter custom API Key"
                       className="w-full px-4 py-3 rounded-xl border border-amber-200 bg-white focus:ring-2 focus:ring-amber-500/20 outline-none font-mono text-sm"
                     />
                     <button 
                        onClick={() => {
                          const key = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
                          setBusinessSettings(prev => prev ? ({ ...prev, pabblyApiKey: key }) : null);
                        }}
                        className="px-4 py-2 bg-amber-200 text-amber-800 rounded-xl font-bold text-[10px] uppercase hover:bg-amber-300"
                     >
                       Generate
                     </button>
                   </div>
                   <button
                      onClick={() => handleSaveSettings({
                        ...businessSettings,
                        pabblyApiKey: businessSettings?.pabblyApiKey,
                        updatedAt: new Date().toISOString()
                      } as BusinessSettings)}
                      className="px-6 py-2 bg-amber-600 text-white rounded-xl font-bold text-xs hover:bg-amber-700 transition-all"
                   >
                     Save Security Policy
                   </button>
                 </div>
               </div>
             </div>
          </div>
        </div>
      )}

      {activeTab === 'drive_backup' && (
        <div className="space-y-6 text-left text-white">
          <div className="flex justify-between items-center text-left">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                <Folder className="text-teal-400" />
                Google Drive Archive Backup
              </h2>
              <p className="text-text-dim text-sm text-white/50">Configure automatic duplicate storage of all candidate documents & agreements inside your own Google Drive.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6">
            <div className="bg-white text-stone-900 p-6 sm:p-8 rounded-[2rem] border border-stone-200 shadow-xl">
              <h3 className="font-extrabold text-base mb-4 flex items-center gap-2 text-teal-700">
                <Folder size={20} />
                Admin Google Drive Backup Configuration
              </h3>
              
              <div className="space-y-5">
                <div className="text-sm text-stone-600 space-y-3 leading-relaxed">
                  <p>
                    By setting up a backup folder, when drivers or merchant partners sign up and submit files, or complete agreements, 
                    those items are <strong className="text-teal-700">automatically uploaded directly into your own secure Google Drive</strong>. 
                    This ensures you hold permanent copies and prevents candidates from withdrawing their proof or deleting files.
                  </p>
                  
                  <div className="p-5 bg-stone-50 border border-stone-200 rounded-2xl text-xs space-y-3 font-mono shadow-inner text-stone-700">
                    <span className="font-black text-stone-800 uppercase block tracking-wider">
                      💡 COMPLETE STEP-BY-STEP SETUP:
                    </span>
                    <ol className="list-decimal pl-5 space-y-2 text-stone-600">
                      <li>Open your personal or company Google Drive and create a folder (e.g. <strong className="text-stone-700">"Crave Applicant Archives"</strong>).</li>
                      <li>Right-click the folder and select <strong className="text-stone-700">"Share"</strong>.</li>
                      <li>Under <strong className="text-stone-700">General Access</strong>, change the setting from <strong className="text-stone-700">"Restricted"</strong> to <strong className="text-stone-700 font-bold text-teal-600">"Anyone with the link"</strong>.</li>
                      <li>Change the role dropdown on the right from <strong className="text-stone-700">"Viewer"</strong> to <strong className="text-stone-700 font-bold text-red-600">"Editor"</strong>. <span className="text-red-500 font-bold block mt-0.5">(CRITICAL: This allows the portal scripts to write files directly into this designated folder).</span></li>
                      <li>Look at your browser's address bar. Copy the long code of letters and numbers after <strong className="text-stone-700 font-bold">/folders/</strong> (e.g. <em className="text-teal-600">1a2b3c4D_efG-hIjK...</em>) and paste it below.</li>
                    </ol>
                  </div>
                </div>

                <div className="border-t border-stone-200 pt-5 space-y-4">
                  <div>
                    <label className="block text-[10px] font-black text-stone-400 uppercase tracking-widest mb-1.5">Backup Google Drive Folder ID</label>
                    <input 
                      type="text"
                      value={businessSettings?.adminDriveFolderId || ''}
                      onChange={(e) => setBusinessSettings(prev => prev ? ({ ...prev, adminDriveFolderId: e.target.value.trim() }) : null)}
                      placeholder="e.g. 1aBC-dEFghIjKlMnOpQrStUvWxYz12345"
                      className="w-full px-4 py-3.5 rounded-xl border border-stone-200 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 outline-none font-mono text-xs text-stone-800 bg-stone-50"
                    />
                  </div>
                  
                  <div className="flex flex-col sm:flex-row gap-3">
                    <button
                      onClick={async () => {
                        const folderId = businessSettings?.adminDriveFolderId || '';
                        if (!folderId) {
                          alert('Please enter a valid Google Drive Folder ID');
                          return;
                        }
                        const folderUrl = `https://drive.google.com/drive/folders/${folderId}`;
                        await handleSaveSettings({
                          ...businessSettings,
                          adminDriveFolderId: folderId,
                          adminDriveFolderUrl: folderUrl,
                          updatedAt: new Date().toISOString()
                        } as BusinessSettings);
                        alert('Google Drive backup folder saved and connected successfully!');
                      }}
                      className="px-6 py-3 bg-teal-600 hover:bg-teal-700 text-white rounded-xl font-extrabold text-xs transition-all cursor-pointer shadow-md flex items-center justify-center gap-1.5"
                    >
                      Save Configuration
                    </button>

                    {businessSettings?.adminDriveFolderId && (
                      <a
                        href={businessSettings.adminDriveFolderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-6 py-3 bg-stone-100 hover:bg-stone-200 text-stone-600 border border-stone-200 rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 justify-center"
                      >
                        <ExternalLink size={14} /> Open & Test Backup Folder
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'ad_approvals' && (
        <div className="space-y-6 text-left">
          <div className="flex justify-between items-center text-left">
            <div>
              <button 
                onClick={() => setActiveTab('settings')}
                className="text-sm text-primary font-bold hover:underline mb-2 block"
              >
                ← Back to Settings
              </button>
              <h2 className="text-2xl font-bold">Promotional Ad Approvals</h2>
              <p className="text-text-dim text-sm">Review, approve, or reject promotional ad banners uploaded by restaurants</p>
            </div>
          </div>

          <div className="bg-white rounded-3xl p-6 border border-stone-200 shadow-sm space-y-6">
            {adImages.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {adImages.map((ad) => {
                  const associatedRestaurant = restaurants.find(r => r.id === ad.restaurantId);
                  const commPercentage = associatedRestaurant?.commissionPercentage ?? 13;
                  const isBronze = commPercentage >= 13 && commPercentage < 16;
                  const isSilver = commPercentage >= 16 && commPercentage < 18;
                  const isGold = commPercentage >= 18;

                  return (
                    <div key={ad.id} className="border border-stone-200 rounded-2xl overflow-hidden flex flex-col bg-stone-50">
                      <div className="relative aspect-[16/9] w-full bg-stone-200">
                        <img 
                          src={ad.imageUrl} 
                          alt="Promotional Banner" 
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                        {/* Status badge */}
                        <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5">
                          {ad.status === 'pending' && (
                            <span className="px-2.5 py-1 bg-amber-500 text-black text-[10px] font-black uppercase rounded-full shadow">
                              Pending Approval
                            </span>
                          )}
                          {ad.status === 'approved' && (
                            <span className="px-2.5 py-1 bg-green-500 text-white text-[10px] font-black uppercase rounded-full shadow">
                              Approved
                            </span>
                          )}
                          {ad.status === 'rejected' && (
                            <span className="px-2.5 py-1 bg-red-500 text-white text-[10px] font-black uppercase rounded-full shadow">
                              Rejected
                            </span>
                          )}
                        </div>

                        {/* Bronze/Silver/Gold tag badge if restaurant has it */}
                        <div className="absolute bottom-3 left-3 z-10 flex gap-2">
                          {isBronze && (
                            <span className="px-2 py-0.5 bg-amber-800 text-amber-100 border border-amber-600 font-black text-[9px] uppercase rounded-full shadow flex items-center gap-1">
                              Bronze Credits Tag
                            </span>
                          )}
                          {isSilver && (
                            <span className="px-2 py-0.5 bg-slate-200 text-slate-900 border border-slate-300 font-black text-[9px] uppercase rounded-full shadow flex items-center gap-1">
                              Silver Credits Tag
                            </span>
                          )}
                          {isGold && (
                            <span className="px-2 py-0.5 bg-amber-400 text-amber-950 border border-amber-300 font-black text-[9px] uppercase rounded-full shadow flex items-center gap-1 animate-pulse">
                              Gold Credits Tag
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="p-4 flex-1 flex flex-col justify-between">
                        <div>
                          <h4 className="font-bold text-stone-800 text-base">{ad.restaurantName}</h4>
                          <p className="text-xs text-stone-500 font-mono mt-1">
                            Uploaded on: {ad.createdAt ? new Date(ad.createdAt).toLocaleDateString() : ''}
                          </p>
                        </div>

                        <div className="flex gap-2 mt-4 pt-4 border-t border-stone-100">
                          {ad.status === 'pending' && (
                            <>
                              <button
                                onClick={async () => {
                                  try {
                                    await updateDoc(doc(db, 'ad_images', ad.id), { status: 'approved', updatedAt: new Date().toISOString() });
                                    alert('Promotional ad approved successfully!');
                                  } catch (error) {
                                    console.error('Error approving ad:', error);
                                  }
                                }}
                                className="flex-1 px-4 py-2 bg-green-600 hover:bg-green-700 text-white font-bold text-xs uppercase rounded-xl transition-all shadow-sm"
                              >
                                Approve
                              </button>
                              <button
                                onClick={async () => {
                                  try {
                                    await updateDoc(doc(db, 'ad_images', ad.id), { 
                                      status: 'rejected', 
                                      refundStatus: 'pending',
                                      rejectedAt: new Date().toISOString(),
                                      updatedAt: new Date().toISOString() 
                                    });
                                    alert('Promotional ad disapproved. It has been sent to Support & Refunds for payout/refund processing.');
                                  } catch (error) {
                                    console.error('Error rejecting ad:', error);
                                  }
                                }}
                                className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs uppercase rounded-xl transition-all shadow-sm"
                              >
                                Disapprove & Refund
                              </button>
                            </>
                          )}
                          {ad.status !== 'pending' && (
                            <button
                              onClick={async () => {
                                if (confirm('Are you sure you want to reset this ad status to pending? This will remove its refund ticket.')) {
                                  try {
                                    await updateDoc(doc(db, 'ad_images', ad.id), { 
                                      status: 'pending', 
                                      refundStatus: null,
                                      rejectedAt: null,
                                      updatedAt: new Date().toISOString() 
                                    });
                                  } catch (error) {
                                    console.error('Error resetting ad:', error);
                                  }
                                }
                              }}
                              className="w-full px-4 py-2 bg-stone-200 hover:bg-stone-300 text-stone-700 font-bold text-xs uppercase rounded-xl transition-all"
                            >
                              Reset to Pending
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-12 text-stone-400 text-sm italic">
                No promotional ad banners have been uploaded by restaurants.
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'partner_applications' && (() => {
        // Filter and search
        const filteredApps = partnerApplications.filter((app) => {
          const matchesType = partnerTypeFilter === 'all' || app.type === partnerTypeFilter;
          const matchesStatus = partnerStatusFilter === 'all' || app.status === partnerStatusFilter;
          const searchLower = partnerSearch.toLowerCase();
          const matchesSearch = 
            (app.name || '').toLowerCase().includes(searchLower) ||
            (app.email || '').toLowerCase().includes(searchLower) ||
            (app.phone || '').toLowerCase().includes(searchLower);
          return matchesType && matchesStatus && matchesSearch;
        });

        return (
          <div className="space-y-6 text-left text-text-main">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <h2 className="text-2xl font-bold text-white font-sans uppercase italic tracking-tight">Partner Applications</h2>
                <p className="text-white/40 text-xs font-bold uppercase tracking-wider mt-1">Review, manage, approve, or reject Crave Driver and Merchant Partner registration applications.</p>
              </div>
            </div>

            {/* Filter and Search Bar */}
            <div className="bg-[#2f2f2f]/80 backdrop-blur-xl rounded-3xl p-6 border border-white/10 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                {/* Search */}
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-white/40">
                    <Search size={18} />
                  </span>
                  <input
                    type="text"
                    value={partnerSearch}
                    onChange={(e) => setPartnerSearch(e.target.value)}
                    placeholder="Search name, email, phone..."
                    className="w-full pl-10 pr-4 py-3 bg-white/5 border border-white/10 rounded-xl text-white placeholder-white/30 text-sm focus:outline-none focus:border-primary transition-all"
                  />
                </div>

                {/* Type Filter */}
                <div>
                  <select
                    value={partnerTypeFilter}
                    onChange={(e: any) => setPartnerTypeFilter(e.target.value)}
                    className="w-full px-4 py-3 bg-[#232323] border border-white/10 rounded-xl text-white text-sm focus:outline-none focus:border-primary transition-all"
                  >
                    <option value="all">👥 All Programs</option>
                    <option value="driver">🛵 Crave Driver Program</option>
                    <option value="merchant">🏢 Merchant Partner Program</option>
                    <option value="franchise">👑 Franchise Merchant Partner</option>
                  </select>
                </div>

                {/* Status Filter */}
                <div>
                  <select
                    value={partnerStatusFilter}
                    onChange={(e: any) => setPartnerStatusFilter(e.target.value)}
                    className="w-full px-4 py-3 bg-[#232323] border border-white/10 rounded-xl text-white text-sm focus:outline-none focus:border-primary transition-all"
                  >
                    <option value="all">📝 All Statuses</option>
                    <option value="pending">⏳ Pending Review</option>
                    <option value="approved">✅ Approved</option>
                    <option value="rejected">❌ Rejected</option>
                  </select>
                </div>

                {/* Total Stats */}
                <div className="flex items-center justify-end px-2 text-white/60 text-sm font-semibold">
                  Showing {filteredApps.length} of {partnerApplications.length} applications
                </div>
              </div>
            </div>

            {/* Applications List */}
            <div className="space-y-4">
              {filteredApps.length > 0 ? (
                filteredApps.map((app) => {
                  const isExpanded = expandedPartnerId === app.id;
                  const isPending = app.status === 'pending';
                  const isApproved = app.status === 'approved';
                  const isRejected = app.status === 'rejected';

                  return (
                    <div
                      key={app.id}
                      className="bg-[#2f2f2f]/80 backdrop-blur-xl border border-white/10 rounded-3xl overflow-hidden transition-all hover:border-white/20"
                    >
                      {/* Summary Row */}
                      <div
                        onClick={() => setExpandedPartnerId(isExpanded ? null : app.id)}
                        className="p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 cursor-pointer hover:bg-white/5 transition-all"
                      >
                        <div className="flex items-center gap-4">
                          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                            app.type === 'driver' ? 'bg-amber-500/10 text-amber-500' :
                            app.type === 'franchise' ? 'bg-amber-400/20 text-amber-400' : 'bg-green-500/10 text-green-500'
                          }`}>
                            {app.type === 'driver' ? <Car size={24} /> : app.type === 'franchise' ? <Crown size={24} /> : <Building size={24} />}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="font-bold text-lg text-white">{app.name}</h3>
                              <span className={`px-2 py-0.5 text-[10px] font-black uppercase rounded ${
                                app.type === 'driver' ? 'bg-amber-500/20 text-amber-500' :
                                app.type === 'franchise' ? 'bg-amber-400/20 text-amber-400' : 'bg-green-500/20 text-green-500'
                              }`}>
                                {app.type === 'driver' ? 'Driver' : app.type === 'franchise' ? 'Franchise' : 'Merchant'}
                              </span>
                            </div>
                            <div className="text-sm text-white/50 flex flex-wrap gap-x-4 gap-y-1 mt-1">
                              <span>📧 {app.email}</span>
                              <span>📞 {app.phone}</span>
                              <span>📅 {app.createdAt ? new Date(app.createdAt).toLocaleDateString() : 'N/A'}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-end">
                          <span className={`px-3 py-1 rounded-full text-xs font-black uppercase ${
                            isPending ? 'bg-amber-500 text-black' :
                            isApproved ? 'bg-green-500 text-white' : 'bg-red-500 text-white'
                          }`}>
                            {app.status}
                          </span>
                          <span className="text-white/40 font-bold text-xs uppercase">
                            {isExpanded ? 'Collapse ▲' : 'Expand ▼'}
                          </span>
                        </div>
                      </div>

                      {/* Expanded Details */}
                      {isExpanded && (
                        <div className="border-t border-white/10 bg-black/20 p-6 space-y-6">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {/* Applicant Information */}
                            <div className="space-y-4">
                              <h4 className="text-sm font-bold text-white uppercase tracking-wider">Application Details</h4>
                              <div className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-3 text-sm text-white/80">
                                <div className="flex justify-between py-1 border-b border-white/5">
                                  <span className="text-white/40">Full Name</span>
                                  <span className="font-semibold text-white">{app.name}</span>
                                </div>
                                <div className="flex justify-between py-1 border-b border-white/5">
                                  <span className="text-white/40">Email Address</span>
                                  <span className="font-semibold text-white">{app.email}</span>
                                </div>
                                <div className="flex justify-between py-1 border-b border-white/5">
                                  <span className="text-white/40">Phone Number</span>
                                  <span className="font-semibold text-white">{app.phone}</span>
                                </div>
                                {app.type === 'driver' ? (
                                  <>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Vehicle Option</span>
                                      <span className="font-semibold text-white capitalize">{app.vehicleOption || 'N/A'}</span>
                                    </div>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Right to Work Document</span>
                                      <span className="font-semibold text-white capitalize">{app.rightToWorkType || 'N/A'}</span>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Store Name</span>
                                      <span className="font-semibold text-white">{app.storeName || 'N/A'}</span>
                                    </div>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Store Address</span>
                                      <span className="font-semibold text-white">{app.storeAddress || 'N/A'}</span>
                                    </div>
                                    <div className="flex justify-between py-1 border-b border-white/5">
                                      <span className="text-white/40">Cuisine / Business Type</span>
                                      <span className="font-semibold text-white capitalize">{app.cuisineType || 'N/A'}</span>
                                    </div>
                                  </>
                                )}
                              </div>

                              {/* Huru Screening Link */}
                              {app.type === 'driver' && (
                                <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
                                  <div className="flex items-center gap-2 text-sm font-bold text-white mb-2">
                                    <ShieldCheck size={18} className="text-emerald-500" />
                                    HURU background check
                                  </div>
                                  {app.huruLink ? (
                                    <a
                                      href={app.huruLink}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-500 hover:underline"
                                    >
                                      View Applicant HURU Screening Profile <ExternalLink size={12} />
                                    </a>
                                  ) : (
                                    <p className="text-xs text-white/40">No HURU system link provided; document submitted instead.</p>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Verification Documents & Drive Folders */}
                            <div className="space-y-4">
                              <div className="flex justify-between items-center">
                                <h4 className="text-sm font-bold text-white uppercase tracking-wider">Drive Uploads</h4>
                                {app.driveFolderUrl && (
                                  <a
                                    href={app.driveFolderUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-xs text-primary font-bold hover:underline flex items-center gap-1"
                                  >
                                    📂 View Drive Folder <ExternalLink size={12} />
                                  </a>
                                )}
                              </div>

                              <div className="space-y-2">
                                {app.documents && Object.keys(app.documents).length > 0 ? (
                                  Object.entries(app.documents).map(([key, docInfo]: [string, any]) => (
                                    <div
                                      key={key}
                                      className="bg-white/5 border border-white/10 rounded-xl p-3 flex justify-between items-center hover:bg-white/10 transition-all text-sm"
                                    >
                                      <div className="flex items-center gap-3 font-sans">
                                        <div className="p-2 bg-white/5 rounded-lg text-white/60">
                                          <FileText size={16} />
                                        </div>
                                        <div>
                                          <div className="font-semibold text-white capitalize">
                                            {key.replace(/([A-Z])/g, ' $1').trim()}
                                          </div>
                                          <div className="text-xs text-white/40 mt-0.5 truncate max-w-[200px]">
                                            {docInfo.name || 'document.pdf'}
                                          </div>
                                        </div>
                                      </div>
                                      <a
                                        href={docInfo.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-3 py-1.5 bg-primary/20 hover:bg-primary/30 text-primary font-bold text-xs rounded-lg transition-all flex items-center gap-1"
                                      >
                                        Open <ExternalLink size={12} />
                                      </a>
                                    </div>
                                  ))
                                ) : (
                                  <div className="text-center py-6 text-white/30 text-xs italic bg-white/5 border border-white/10 rounded-2xl">
                                    No direct Drive files uploaded or tracked in metadata.
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Action Bar */}
                          <div className="pt-4 border-t border-white/10 flex flex-wrap justify-between items-center gap-4 font-sans">
                            <div className="text-xs text-white/40 font-semibold uppercase">
                              Applicant UID: {app.uid || 'Anonymous'}
                            </div>

                            <div className="flex items-center gap-2">
                              {/* Rejection button */}
                              {!isRejected && (
                                <button
                                  onClick={() => handleUpdatePartnerStatus(app.id, 'rejected')}
                                  disabled={actionProgressId === app.id}
                                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5"
                                >
                                  {actionProgressId === app.id ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
                                  Reject Applicant
                                </button>
                              )}

                              {/* Approval button */}
                              {!isApproved && (
                                <button
                                  onClick={() => handleUpdatePartnerStatus(app.id, 'approved')}
                                  disabled={actionProgressId === app.id}
                                  className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5"
                                >
                                  {actionProgressId === app.id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                                  Approve Applicant
                                </button>
                              )}

                              {/* Delete application completely */}
                              <button
                                onClick={() => handleDeletePartnerApp(app.id, app.name)}
                                disabled={actionProgressId === app.id}
                                className="p-2 bg-white/5 hover:bg-red-500/20 hover:text-red-500 border border-white/10 rounded-lg text-white/60 transition-all"
                                title="Delete Application Record"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="text-center py-16 text-white/40 italic bg-white/5 border border-white/10 rounded-3xl">
                  No partner applications match the selected criteria.
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {activeTab === 'business_plan' && (
        <div className="space-y-8 text-stone-900 font-sans">
          {/* Top Banner / Document Controls */}
          <div className="bg-gradient-to-r from-stone-900 via-stone-800 to-stone-900 border border-stone-800 p-6 md:p-8 rounded-3xl shadow-2xl flex flex-wrap items-center justify-between gap-6 text-white">
            <div className="flex items-center gap-5">
              <div className="bg-white/10 p-3 rounded-2xl border border-white/20 backdrop-blur">
                <img src={logo} alt="The Crave Logo" className="h-12 md:h-14 object-contain" />
              </div>
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-widest text-[#f58220] bg-[#f58220]/20 px-2.5 py-1 rounded-full border border-[#f58220]/30">
                  {ADMIN_BUSINESS_PLAN.companyName}
                </span>
                <h2 className="text-xl md:text-3xl font-black text-white mt-1">
                  {ADMIN_BUSINESS_PLAN.documentTitle}
                </h2>
                <p className="text-xs text-stone-400 mt-1 max-w-xl">
                  Official Strategic Blueprint, Algorithmic Mechanics, Tiered Commission Structure & Financial Unit Economics
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={async () => {
                  setIsGeneratingDoc(true);
                  try {
                    await generatePdfDocument('business_plan');
                  } catch (e) {
                    console.error('Error generating PDF:', e);
                  } finally {
                    setIsGeneratingDoc(false);
                  }
                }}
                disabled={isGeneratingDoc}
                className="px-5 py-3 bg-[#f58220] hover:bg-amber-600 text-white font-extrabold text-xs rounded-xl flex items-center gap-2 shadow-lg hover:shadow-amber-500/20 transition-all disabled:opacity-50 cursor-pointer"
              >
                {isGeneratingDoc ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                <span>Download PDF Plan</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  setIsGeneratingDoc(true);
                  try {
                    await generateDocxBusinessPlan();
                  } catch (e) {
                    console.error('Error generating DOCX:', e);
                  } finally {
                    setIsGeneratingDoc(false);
                  }
                }}
                disabled={isGeneratingDoc}
                className="px-5 py-3 bg-stone-700 hover:bg-stone-600 text-white font-extrabold text-xs rounded-xl flex items-center gap-2 border border-stone-600 shadow transition-all disabled:opacity-50 cursor-pointer"
              >
                {isGeneratingDoc ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
                <span>Download DOCX Plan</span>
              </button>
            </div>
          </div>

          {/* Quick Stats Grid */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-sm">
              <span className="text-[10px] font-bold uppercase text-stone-400 tracking-wider">Default Commission</span>
              <div className="text-2xl font-black text-stone-900 mt-1">18% <span className="text-xs text-stone-500 font-normal">/ order</span></div>
              <p className="text-[11px] text-stone-500 mt-1">Tiered down to 15% (Tier 2) & 12% (Tier 3)</p>
            </div>
            <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-sm">
              <span className="text-[10px] font-bold uppercase text-stone-400 tracking-wider">Batch Window</span>
              <div className="text-2xl font-black text-[#f58220] mt-1">5 Minutes</div>
              <p className="text-[11px] text-stone-500 mt-1">Exact timer calculated from original order timestamp</p>
            </div>
            <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-sm">
              <span className="text-[10px] font-bold uppercase text-stone-400 tracking-wider">Driver Capacity</span>
              <div className="text-2xl font-black text-stone-900 mt-1">2 - 3 Orders</div>
              <p className="text-[11px] text-stone-500 mt-1">Max 2 for Bikes/Scooters, auto-escalate to 3 for Cars</p>
            </div>
            <div className="bg-white p-5 rounded-2xl border border-stone-200/80 shadow-sm">
              <span className="text-[10px] font-bold uppercase text-stone-400 tracking-wider">Verification Security</span>
              <div className="text-2xl font-black text-stone-900 mt-1">4-Digit PIN</div>
              <p className="text-[11px] text-stone-500 mt-1">Mandatory customer PIN for secure handover completion</p>
            </div>
          </div>

          {/* Business Plan Sections */}
          <div className="space-y-6">
            {ADMIN_BUSINESS_PLAN.sections.map((sec, idx) => (
              <div key={idx} className="bg-white rounded-3xl p-6 md:p-8 shadow-sm border border-stone-200/80 space-y-4">
                <div className="flex items-center justify-between border-b border-stone-100 pb-3">
                  <h3 className="text-lg md:text-xl font-black text-stone-900 flex items-center gap-3">
                    <span className="w-8 h-8 rounded-xl bg-amber-500/10 text-[#f58220] font-extrabold text-sm flex items-center justify-center border border-amber-500/20">
                      {idx + 1}
                    </span>
                    {sec.heading}
                  </h3>
                  <span className="text-[10px] font-bold uppercase text-stone-400 tracking-widest">Section {idx + 1} of {ADMIN_BUSINESS_PLAN.sections.length}</span>
                </div>

                {sec.content.map((p, pIdx) => (
                  <p key={pIdx} className="text-xs md:text-sm text-stone-600 leading-relaxed">
                    {p}
                  </p>
                ))}

                {sec.bullets && (
                  <div className="bg-stone-50/80 p-4 md:p-5 rounded-2xl border border-stone-100">
                    <ul className="space-y-2.5">
                      {sec.bullets.map((b, bIdx) => (
                        <li key={bIdx} className="text-xs md:text-sm text-stone-700 flex items-start gap-3">
                          <Check size={16} className="text-[#f58220] flex-shrink-0 mt-0.5" />
                          <span>{b}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {sec.table && (
                  <div className="pt-2 overflow-x-auto">
                    <table className="w-full text-left text-xs md:text-sm border-collapse border border-stone-200 rounded-2xl overflow-hidden shadow-sm">
                      <thead>
                        <tr className="bg-stone-900 text-white font-bold text-xs uppercase tracking-wider">
                          {sec.table.headers.map((h, hIdx) => (
                            <th key={hIdx} className="p-4 border-b border-stone-800">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sec.table.rows.map((row, rIdx) => (
                          <tr key={rIdx} className={rIdx % 2 === 0 ? "bg-stone-50/50 hover:bg-stone-100/50" : "bg-white hover:bg-stone-50/50"}>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} className="p-4 border-t border-stone-200/80 text-stone-700 font-medium">{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Download Action Footer Banner */}
          <div className="bg-stone-900 text-white p-6 md:p-8 rounded-3xl flex flex-wrap items-center justify-between gap-6 shadow-xl border border-stone-800">
            <div>
              <h4 className="text-lg font-extrabold text-white">Need an offline copy for investors or bank presentation?</h4>
              <p className="text-xs text-stone-400 mt-1">Download this comprehensive business plan in PDF or editable DOCX format with embedded Crave logo branding.</p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={async () => {
                  setIsGeneratingDoc(true);
                  try {
                    await generatePdfDocument('business_plan');
                  } catch (e) {
                    console.error('Error generating PDF:', e);
                  } finally {
                    setIsGeneratingDoc(false);
                  }
                }}
                disabled={isGeneratingDoc}
                className="px-6 py-3 bg-[#f58220] hover:bg-amber-600 text-white font-extrabold text-xs rounded-xl flex items-center gap-2 shadow transition-all disabled:opacity-50 cursor-pointer"
              >
                {isGeneratingDoc ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                <span>Download PDF Document</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  setIsGeneratingDoc(true);
                  try {
                    await generateDocxBusinessPlan();
                  } catch (e) {
                    console.error('Error generating DOCX:', e);
                  } finally {
                    setIsGeneratingDoc(false);
                  }
                }}
                disabled={isGeneratingDoc}
                className="px-6 py-3 bg-stone-800 hover:bg-stone-700 text-white font-extrabold text-xs rounded-xl flex items-center gap-2 border border-stone-700 shadow transition-all disabled:opacity-50 cursor-pointer"
              >
                {isGeneratingDoc ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
                <span>Download Word DOCX</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <AnimatePresence>
        {deleteProfileId && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl overflow-hidden relative"
            >
              <div className="absolute top-0 left-0 w-full h-2 bg-red-500"></div>
              <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-extrabold text-text-main text-center mb-2">Delete Profile?</h3>
              <p className="text-text-dim text-center text-sm mb-8">
                This action cannot be undone. All customer information for this account will be permanently removed.
              </p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={handleDeleteProfile}
                  disabled={isDeleting}
                  className="w-full py-4 bg-red-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-700 transition-all shadow-lg shadow-red-100 disabled:opacity-50"
                >
                  {isDeleting ? <Loader2 className="animate-spin" size={20} /> : <Trash2 size={20} />}
                  Confirm Permanent Delete
                </button>
                <button
                  onClick={() => setDeleteProfileId(null)}
                  disabled={isDeleting}
                  className="w-full py-4 bg-stone-100 text-text-dim rounded-xl font-bold hover:bg-stone-200 transition-all"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {deleteRestaurantId && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl overflow-hidden relative"
            >
              <div className="absolute top-0 left-0 w-full h-2 bg-red-500"></div>
              <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Store size={32} />
              </div>
              <h3 className="text-xl font-extrabold text-text-main text-center mb-2">Delete Restaurant?</h3>
              <p className="text-text-dim text-center text-sm mb-8">
                This will permanently remove <span className="text-text-main font-bold">"{restaurants.find(r => r.id === deleteRestaurantId)?.name}"</span> and ALL its menu items. This action cannot be undone.
              </p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={handleDeleteRestaurant}
                  disabled={isDeleting}
                  className="w-full py-4 bg-red-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-700 transition-all shadow-lg shadow-red-100 disabled:opacity-50"
                >
                  {isDeleting ? <Loader2 className="animate-spin" size={20} /> : <Trash2 size={20} />}
                  Confirm Permanent Delete
                </button>
                <button
                  onClick={() => setDeleteRestaurantId(null)}
                  disabled={isDeleting}
                  className="w-full py-4 bg-stone-100 text-text-dim rounded-xl font-bold hover:bg-stone-200 transition-all"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {deleteAuthEmail && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full shadow-2xl overflow-hidden relative"
            >
              <div className="absolute top-0 left-0 w-full h-2 bg-red-500"></div>
              <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Users size={32} />
              </div>
              <h3 className="text-xl font-extrabold text-text-main text-center mb-2">Remove Team Member?</h3>
              <p className="text-text-dim text-center text-sm mb-8">
                This will revoke access for <span className="text-text-main font-bold">"{deleteAuthEmail}"</span>. They will no longer be able to access administrative or partner features.
              </p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={handleDeleteAuthorizedUser}
                  disabled={isDeleting}
                  className="w-full py-4 bg-red-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-700 transition-all shadow-lg shadow-red-100 disabled:opacity-50"
                >
                  {isDeleting ? <Loader2 className="animate-spin" size={20} /> : <Trash2 size={20} />}
                  Confirm Revoke Access
                </button>
                <button
                  onClick={() => setDeleteAuthEmail(null)}
                  disabled={isDeleting}
                  className="w-full py-4 bg-stone-100 text-text-dim rounded-xl font-bold hover:bg-stone-200 transition-all"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
      </div>
    </div>
  );
}

function SupportTicketManager({ 
  tickets, 
  onUpdateStatus, 
  onDelete 
}: { 
  tickets: SupportTicket[]; 
  onUpdateStatus: (id: string, status: SupportTicket['status'], notes: string) => void;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [status, setStatus] = useState<SupportTicket['status']>('open');

  return (
    <div className="space-y-6">
      <div className="bg-white p-4 rounded-3xl border border-stone-200 shadow-sm">
        <h2 className="text-xl font-extrabold text-text-main flex items-center gap-2">
          <HelpCircle size={20} className="text-primary" />
          Support & Refunds
          <span className="text-xs font-bold bg-bg-light px-2 py-0.5 rounded-full text-text-dim ml-2">{tickets.length} Total</span>
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {tickets.length === 0 ? (
          <div className="bg-white p-20 rounded-3xl border border-dashed border-stone-200 text-center">
            <MessageCircle size={40} className="mx-auto text-stone-200 mb-4" />
            <p className="text-text-dim font-bold uppercase tracking-widest text-xs">No support tickets found</p>
          </div>
        ) : (
          tickets.map(ticket => (
            <motion.div 
              key={ticket.id}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className={`bg-white rounded-3xl border ${editingId === ticket.id ? 'border-primary shadow-xl ring-4 ring-primary/5' : 'border-stone-200 shadow-sm'} overflow-hidden transition-all`}
            >
              <div className="p-6">
                <div className="flex flex-col md:flex-row justify-between items-start gap-4 mb-6">
                  <div className="flex gap-4">
                    <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${ticket.type === 'refund' ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600'}`}>
                      {ticket.type === 'refund' ? <RefreshCw size={24} /> : <MessageCircle size={24} />}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${
                          ticket.type === 'refund' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                        }`}>
                          {ticket.type}
                        </span>
                        <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full ${
                          ticket.status === 'open' ? 'bg-blue-100 text-blue-700' :
                          ticket.status === 'in-progress' ? 'bg-amber-100 text-amber-700' :
                          ticket.status === 'resolved' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                        }`}>
                          {ticket.status}
                        </span>
                      </div>
                      <h3 className="text-lg font-bold text-text-main">{ticket.subject}</h3>
                      <div className="text-xs text-text-dim flex items-center gap-2 mt-1">
                        <User size={12} /> {ticket.customerName}
                        <span className="opacity-30">•</span>
                        <Clock size={12} /> {new Date(ticket.createdAt).toLocaleString()}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {editingId !== ticket.id ? (
                      <button 
                        onClick={() => {
                          setEditingId(ticket.id);
                          setAdminNotes(ticket.adminNotes || '');
                          setStatus(ticket.status);
                        }}
                        className="p-3 bg-stone-50 hover:bg-primary hover:text-white rounded-xl text-stone-400 transition-all active:scale-95 border border-stone-100"
                        title="Handle Ticket"
                      >
                        <Edit2 size={20} />
                      </button>
                    ) : (
                      <button 
                        onClick={() => setEditingId(null)}
                        className="p-3 bg-stone-100 hover:bg-stone-200 rounded-xl text-stone-600 transition-all active:scale-95"
                      >
                        <X size={20} />
                      </button>
                    )}
                    <button 
                      onClick={() => onDelete(ticket.id)}
                      className="p-3 bg-red-50 hover:bg-red-600 hover:text-white rounded-xl text-red-600 transition-all active:scale-95 border border-red-100"
                      title="Delete Ticket"
                    >
                      <Trash2 size={20} />
                    </button>
                  </div>
                </div>

                <div className="bg-stone-50 rounded-2xl p-5 border border-stone-100 mb-6">
                  <p className="text-sm text-text-main leading-relaxed italic">"{ticket.message}"</p>
                  
                  {(ticket.customerEmail || ticket.customerPhone) && (
                    <div className="mt-4 pt-4 border-t border-stone-200 grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="flex items-center gap-3 text-xs font-bold text-text-dim">
                        <Mail size={14} className="text-primary" />
                        {ticket.customerEmail}
                      </div>
                      <div className="flex items-center gap-3 text-xs font-bold text-text-dim">
                        <Phone size={14} className="text-primary" />
                        {ticket.customerPhone}
                      </div>
                    </div>
                  )}
                </div>

                {ticket.type === 'refund' && ticket.bankDetails && (
                  <div className="mb-6 p-5 bg-stone-900 rounded-2xl text-white">
                    <h4 className="text-[10px] font-black uppercase tracking-[0.2em] mb-4 text-primary">Refund Bank Destination</h4>
                    <div className="grid grid-cols-2 gap-y-4 gap-x-8">
                      <div>
                        <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Account Holder</div>
                        <div className="text-sm font-bold tracking-tight">{ticket.bankDetails.accountHolder}</div>
                      </div>
                      <div>
                        <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Bank Name</div>
                        <div className="text-sm font-bold tracking-tight">{ticket.bankDetails.bankName}</div>
                      </div>
                      <div>
                        <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Account Number</div>
                        <div className="text-sm font-mono font-bold tracking-tighter">{ticket.bankDetails.accountNumber}</div>
                      </div>
                      <div>
                        <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Branch Code</div>
                        <div className="text-sm font-mono font-bold tracking-tighter">{ticket.bankDetails.branchCode}</div>
                      </div>
                      {ticket.orderId && (
                        <div className="col-span-2 pt-2 border-t border-white/10">
                          <div className="text-[9px] font-bold text-white/40 uppercase mb-1">Order Reference</div>
                          <div className="text-xs font-bold text-primary">{ticket.orderId}</div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {editingId === ticket.id ? (
                  <motion.div 
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    className="p-5 bg-primary/5 rounded-2xl border border-primary/20"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary block mb-2">Update Status</label>
                        <select 
                          value={status}
                          onChange={(e) => setStatus(e.target.value as SupportTicketStatus)}
                          className="w-full bg-white border border-primary/20 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:ring-2 focus:ring-primary/20"
                        >
                          <option value="open">Open (New)</option>
                          <option value="in-progress">In Progress</option>
                          <option value="resolved">Resolved</option>
                          <option value="rejected">Rejected</option>
                        </select>
                      </div>
                      <div className="md:col-span-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary block mb-2">Admin Notes / Response (Sent to customer)</label>
                        <textarea 
                          value={adminNotes}
                          onChange={(e) => setAdminNotes(e.target.value)}
                          placeholder="e.g. Refund processed successfully. Funds will reflect in 48 hours."
                          className="w-full bg-white border border-primary/20 rounded-xl px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary/20 resize-none h-24"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-3">
                      <button 
                        onClick={() => setEditingId(null)}
                        className="px-6 py-3 text-sm font-bold text-text-dim hover:text-text-main"
                      >
                        Cancel
                      </button>
                      <button 
                        onClick={() => {
                          onUpdateStatus(ticket.id, status, adminNotes);
                          setEditingId(null);
                        }}
                        className="bg-primary text-white px-10 py-3 rounded-xl font-black text-sm shadow-xl shadow-primary/20 hover:scale-105 transition-transform"
                      >
                        Update & Save
                      </button>
                    </div>
                  </motion.div>
                ) : ticket.adminNotes && (
                   <div className="p-4 bg-green-50 rounded-2xl border border-green-100 flex gap-3">
                      <CheckCircle className="text-green-600 shrink-0" size={18} />
                      <div>
                        <p className="text-[10px] font-black text-green-700 uppercase tracking-[0.1em] mb-1">Internal Notes / Customer Feedback:</p>
                        <p className="text-sm text-green-800 italic">"{ticket.adminNotes}"</p>
                      </div>
                   </div>
                )}
              </div>
            </motion.div>
          ))
        )}
      </div>
    </div>
  );
}

function TeamMemberEditor({ 
  restaurants,
  onSave, 
  onCancel 
}: { 
  restaurants: Restaurant[];
  onSave: (member: AuthorizedUser) => void; 
  onCancel: () => void;
}) {
  const [formData, setFormData] = useState<AuthorizedUser>({
    email: '',
    role: 'driver',
    accessCode: Math.floor(100000 + Math.random() * 900000).toString(),
    restaurantId: ''
  });

  return (
    <div className="card border-2 border-primary/20 bg-primary/5">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Google Email</label>
          <input 
            type="email"
            placeholder="user@gmail.com"
            value={formData.email}
            onChange={e => setFormData({ ...formData, email: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Role</label>
          <select 
            value={formData.role}
            onChange={e => setFormData({ ...formData, role: e.target.value as any, restaurantId: '' })}
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white font-bold"
          >
            <option value="driver">Driver</option>
            <option value="restaurant">Restaurant Partner</option>
            <option value="franchise">Franchise Partner</option>
            <option value="admin">Admin</option>
            <option value="admin_junior">Admin Junior</option>
            <option value="admin_senior">Admin Senior</option>
          </select>
        </div>
        {formData.role === 'restaurant' && (
          <div className="animate-in slide-in-from-left-2 duration-300">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Link to Restaurant</label>
            <select 
              value={formData.restaurantId || ''}
              onChange={e => setFormData({ ...formData, restaurantId: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-primary/30 focus:ring-2 focus:ring-primary/20 outline-none bg-white font-bold text-primary"
            >
              <option value="">Select Restaurant...</option>
              {restaurants.filter(r => !r.isFranchise || r.franchiseId).map(r => (
                <option key={r.id} value={r.id}>{r.name} {r.franchiseId ? `(Outlet)` : ''}</option>
              ))}
            </select>
          </div>
        )}
        {formData.role === 'franchise' && (
          <div className="animate-in slide-in-from-left-2 duration-300">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Link to Franchise HQ</label>
            <select 
              value={formData.restaurantId || ''}
              onChange={e => setFormData({ ...formData, restaurantId: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-primary/30 focus:ring-2 focus:ring-primary/20 outline-none bg-white font-bold text-primary"
            >
              <option value="">Select Franchise...</option>
              {restaurants.filter(r => r.isFranchise && !r.franchiseId).map(r => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Access Code</label>
          <div className="flex gap-2">
            <input 
              type="text"
              value={formData.accessCode || ''}
              onChange={e => setFormData({ ...formData, accessCode: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom font-mono focus:ring-2 focus:ring-primary/20 outline-none"
            />
            <button 
              onClick={() => setFormData({ ...formData, accessCode: Math.floor(100000 + Math.random() * 900000).toString() })}
              className="p-2 bg-white border border-stone-200 rounded-lg hover:bg-stone-50"
              title="Regenerate"
            >
              <Key size={18} />
            </button>
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <button 
          onClick={onCancel}
          className="px-4 py-2 text-sm font-bold text-text-dim hover:text-text-main"
        >
          Cancel
        </button>
        <button 
          onClick={() => onSave(formData)}
          disabled={!formData.email || !formData.accessCode || (formData.role === 'restaurant' && !formData.restaurantId) || (formData.role === 'franchise' && !formData.restaurantId)}
          className="btn-primary flex items-center gap-2 px-6 disabled:opacity-50"
        >
          <Save size={18} />
          Register Member
        </button>
      </div>
    </div>
  );
}

function ProductEditor({ 
  initialData, 
  restaurants,
  onSave, 
  onCancel 
}: { 
  initialData?: FoodProduct; 
  restaurants: Restaurant[];
  onSave: (p: Partial<FoodProduct>) => void; 
  onCancel: () => void;
  key?: React.Key;
}) {
  const [formData, setFormData] = useState<Partial<FoodProduct>>({
    name: initialData?.name || '',
    price: initialData?.price || 0,
    category: initialData?.category || '',
    description: initialData?.description || '',
    imageUrl: initialData?.imageUrl || '',
    restaurantId: initialData?.restaurantId || ''
  });
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Allow selecting files up to 20MB, but target compression to 0.5MB
    if (file.size > 20 * 1024 * 1024) {
      setError('File is too large. Max size is 20MB.');
      return;
    }

    setIsCompressing(true);
    setError(null);

    try {
      const options = {
        maxSizeMB: 0.5,
        maxWidthOrHeight: 1280,
        useWebWorker: true,
      };

      const compressedFile = await imageCompression(file, options);
      const reader = new FileReader();
      reader.readAsDataURL(compressedFile);
      reader.onloadend = () => {
        const base64data = reader.result as string;
        setFormData(prev => ({ ...prev, imageUrl: base64data }));
        setIsCompressing(false);
      };
    } catch (err) {
      console.error('Compression error:', err);
      setError('Failed to process image.');
      setIsCompressing(false);
    }
  };

  return (
    <div className="card border-2 border-primary/20 bg-primary/5">
      {error && (
        <div className="mb-4 p-3 bg-red-50 text-red-600 rounded-xl flex items-center gap-2 text-xs font-bold">
          <TriangleAlert size={14} />
          {error}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-6 gap-6 mb-6">
        <div className="lg:col-span-2">
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-2">Product Image</label>
          <div 
            onClick={() => fileInputRef.current?.click()}
            className="group relative h-40 bg-white rounded-2xl overflow-hidden cursor-pointer border-2 border-dashed border-stone-200 hover:border-primary transition-all flex flex-col items-center justify-center gap-2"
          >
            {formData.imageUrl ? (
              <>
                <img 
                  src={formData.imageUrl} 
                  alt="Preview" 
                  className="w-full h-full object-cover" 
                  referrerPolicy="no-referrer"
                />
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                  <div className="flex items-center gap-2 text-white font-bold text-xs">
                    <Upload size={16} />
                    Change Image
                  </div>
                </div>
              </>
            ) : (
              <>
                {isCompressing ? (
                  <Loader2 className="animate-spin text-primary" size={24} />
                ) : (
                  <ImagePlus className="text-stone-300" size={24} />
                )}
                <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                  {isCompressing ? 'Compressing...' : 'Upload Image'}
                </span>
                <span className="text-[8px] text-stone-400 text-center px-4 italic">Auto-compressing all images (Up to 20MB selection)</span>
              </>
            )}
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handleImageUpload} 
              className="hidden" 
              accept="image/*"
            />
          </div>
          <div className="mt-2">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Or Image URL</label>
            <input 
              type="text"
              value={formData.imageUrl || ''}
              onChange={e => setFormData({ ...formData, imageUrl: e.target.value })}
              placeholder="https://..."
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none text-xs"
            />
          </div>
        </div>

        <div className="lg:col-span-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Product Name</label>
            <input 
              type="text"
              value={formData.name || ''}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Restaurant</label>
            <select 
              value={formData.restaurantId || ''}
              onChange={e => setFormData({ ...formData, restaurantId: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white"
            >
              <option value="">Select Restaurant</option>
              {restaurants.map(r => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Price (R)</label>
            <input 
              type="number"
              value={formData.price || 0}
              onChange={e => setFormData({ ...formData, price: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Category</label>
            <input 
              type="text"
              value={formData.category || ''}
              onChange={e => setFormData({ ...formData, category: e.target.value })}
              placeholder="e.g. Mains, Sides"
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Description</label>
            <textarea 
              value={formData.description || ''}
              onChange={e => setFormData({ ...formData, description: e.target.value })}
              rows={2}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none resize-none"
            />
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <button 
          onClick={onCancel}
          className="px-4 py-2 text-sm font-bold text-text-dim hover:text-text-main"
        >
          Cancel
        </button>
        <button 
          onClick={() => onSave(formData)}
          className="btn-primary flex items-center gap-2 px-6"
        >
          <Save size={18} />
          Save Product
        </button>
      </div>
    </div>
  );
}

function RestaurantEditor({ 
  initialData, 
  onSave, 
  onCancel,
  defaultFranchise = false
}: { 
  initialData?: Restaurant; 
  onSave: (r: Partial<Restaurant>) => void; 
  onCancel: () => void;
  key?: React.Key;
  defaultFranchise?: boolean;
}) {
  const [formData, setFormData] = useState<Partial<Restaurant>>({
    name: initialData?.name || '',
    description: initialData?.description || '',
    imageUrl: initialData?.imageUrl || '',
    category: initialData?.category || '',
    rating: initialData?.rating || 4.5,
    deliveryTime: initialData?.deliveryTime || '20-30 min',
    address: initialData?.address || '',
    isOpen: initialData?.isOpen ?? true,
    paystackSubaccountCode: initialData?.paystackSubaccountCode || '',
    commissionPercentage: initialData?.commissionPercentage ?? 13,
    visibilityPerimeter: initialData?.visibilityPerimeter ?? 6,
    isBatchingDisabled: initialData?.isBatchingDisabled ?? false,
    pendingTakebackAmount: initialData?.pendingTakebackAmount ?? 0,
    penaltyDebt: initialData?.penaltyDebt ?? 0,
    isFranchise: initialData?.isFranchise ?? defaultFranchise
  });
  const [isCompressing, setIsCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSave = () => {
    const rate = Number(formData.commissionPercentage ?? 13);
    if (isNaN(rate) || rate < 13 || rate > 18) {
      setError('Commission percentage must be between 13% and 18%');
      return;
    }
    onSave({
      ...formData,
      commissionPercentage: rate
    });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Allow selecting files up to 20MB, but target compression to 0.5MB
    if (file.size > 20 * 1024 * 1024) {
      setError('File is too large. Max size is 20MB.');
      return;
    }

    setIsCompressing(true);
    setError(null);

    try {
      const options = {
        maxSizeMB: 0.5,
        maxWidthOrHeight: 1280,
        useWebWorker: true,
      };

      const compressedFile = await imageCompression(file, options);
      const reader = new FileReader();
      reader.readAsDataURL(compressedFile);
      reader.onloadend = () => {
        const base64data = reader.result as string;
        setFormData(prev => ({ ...prev, imageUrl: base64data }));
        setIsCompressing(false);
      };
    } catch (err) {
      console.error('Compression error:', err);
      setError('Failed to process image.');
      setIsCompressing(false);
    }
  };

  return (
    <div className="card border-2 border-primary/20 bg-primary/5">
      {error && (
        <div className="mb-4 p-3 bg-red-50 text-red-600 rounded-xl flex items-center gap-2 text-xs font-bold">
          <TriangleAlert size={14} />
          {error}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-6">
        <div className="lg:col-span-1">
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-2">Restaurant Logo</label>
          <div 
            onClick={() => fileInputRef.current?.click()}
            className="group relative h-40 bg-white rounded-2xl overflow-hidden cursor-pointer border-2 border-dashed border-stone-200 hover:border-primary transition-all flex flex-col items-center justify-center gap-2"
          >
            {formData.imageUrl ? (
              <>
                <img 
                  src={formData.imageUrl} 
                  alt="Preview" 
                  className="w-full h-full object-cover" 
                  referrerPolicy="no-referrer"
                />
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                  <div className="flex items-center gap-2 text-white font-bold text-xs">
                    <Upload size={16} />
                    Change Image
                  </div>
                </div>
              </>
            ) : (
              <>
                {isCompressing ? (
                  <Loader2 className="animate-spin text-primary" size={24} />
                ) : (
                  <ImagePlus className="text-stone-300" size={24} />
                )}
                <span className="text-[10px] font-bold text-stone-400 uppercase tracking-widest">
                  {isCompressing ? 'Compressing...' : 'Upload Image'}
                </span>
                <span className="text-[8px] text-stone-400 text-center px-4 italic">Auto-compressing all images (Up to 20MB selection)</span>
              </>
            )}
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handleImageUpload} 
              className="hidden" 
              accept="image/*"
            />
          </div>
          <div className="mt-2">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Or Image URL</label>
            <input 
              type="text"
              value={formData.imageUrl || ''}
              onChange={e => setFormData({ ...formData, imageUrl: e.target.value })}
              placeholder="https://..."
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none text-xs"
            />
          </div>
        </div>

        <div className="lg:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Restaurant Name</label>
            <input 
              type="text"
              value={formData.name || ''}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Category</label>
            <input 
              type="text"
              value={formData.category || ''}
              onChange={e => setFormData({ ...formData, category: e.target.value })}
              placeholder="e.g. Italian, Burgers"
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Description</label>
            <input 
              type="text"
              value={formData.description || ''}
              onChange={e => setFormData({ ...formData, description: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Delivery Time</label>
            <input 
              type="text"
              value={formData.deliveryTime || ''}
              onChange={e => setFormData({ ...formData, deliveryTime: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div className="flex flex-col justify-center bg-stone-50 border border-stone-200/60 rounded-xl px-4 py-2">
            <span className="text-[10px] font-bold text-text-dim uppercase">Store Address</span>
            <span className="text-xs font-bold text-primary truncate mt-0.5">
              {formData.address || 'Synced automatically from partner account profile'}
            </span>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Paystack Subaccount Code</label>
            <input 
              type="text"
              value={formData.paystackSubaccountCode || ''}
              onChange={e => setFormData({ ...formData, paystackSubaccountCode: e.target.value })}
              placeholder="e.g. ACCT_xxxxxxxxx"
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Commission Percentage (%)</label>
            <input 
              type="number"
              value={formData.commissionPercentage ?? 13}
              onChange={e => setFormData({ ...formData, commissionPercentage: Number(e.target.value) })}
              min="13"
              max="18"
              step="0.1"
              placeholder="13"
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
            />
            <p className="text-[9px] text-text-dim mt-0.5">Default/Min: 13%, Max: 18%</p>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Visibility Perimeter</label>
            <select 
              value={formData.visibilityPerimeter ?? 6}
              onChange={e => setFormData({ ...formData, visibilityPerimeter: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none text-xs font-bold bg-white"
            >
              <option value={6}>&lt; or = 6km visibility</option>
              <option value={4.5}>&lt; or = 4,5 km visibility</option>
              <option value={3}>&lt; or =3 km visibility</option>
            </select>
            <p className="text-[9px] text-text-dim mt-0.5">Limits customer visibility distance to prevent high delivery fees for duplicate items.</p>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Customer Batch Countdown Window</label>
            <button
              type="button"
              onClick={() => setFormData({ ...formData, isBatchingDisabled: !formData.isBatchingDisabled })}
              className={cn(
                "w-full px-3 py-2 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center justify-between",
                formData.isBatchingDisabled
                  ? "bg-red-50 text-red-700 border-red-200"
                  : "bg-emerald-50 text-emerald-800 border-emerald-300"
              )}
            >
              <span>{formData.isBatchingDisabled ? "OFF (No Countdown Window)" : "ON (10m Countdown Window)"}</span>
              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-white border border-stone-200">
                {formData.isBatchingDisabled ? "Disabled" : "Active"}
              </span>
            </button>
            <p className="text-[9px] text-text-dim mt-0.5">Turn OFF for slow-cook menus (e.g. steaks). Portal batching stays active.</p>
          </div>
          {formData.pendingTakebackAmount !== undefined && formData.pendingTakebackAmount > 0 && (
            <div className="flex flex-col justify-center bg-amber-50 border border-amber-200 rounded-xl px-4 py-2">
              <span className="text-[10px] font-bold text-amber-800 uppercase">Pending Batch Takeback</span>
              <span className="text-xs font-bold text-amber-900 mt-0.5">
                R {(formData.pendingTakebackAmount ?? 0).toFixed(2)}
              </span>
              <p className="text-[8px] text-amber-700">To be recovered from next order(s)</p>
            </div>
          )}
          {formData.penaltyDebt !== undefined && formData.penaltyDebt > 0 && (
            <div className="flex flex-col justify-center bg-red-50 border border-red-200 rounded-xl px-4 py-2">
              <span className="text-[10px] font-bold text-red-800 uppercase">Outstanding Penalty & 3% Debt</span>
              <span className="text-xs font-bold text-red-900 mt-0.5">
                R {(formData.penaltyDebt ?? 0).toFixed(2)}
              </span>
              <p className="text-[8px] text-red-700 mb-1.5">Locks future 10% batch discounts.</p>
              <button
                type="button"
                onClick={() => setFormData({ ...formData, penaltyDebt: 0 })}
                className="px-2 py-0.5 bg-red-600 hover:bg-red-700 text-white text-[8px] font-black uppercase rounded cursor-pointer self-start"
              >
                Clear Penalty
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-end pb-2 gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input 
                type="checkbox"
                checked={formData.isOpen || false}
                onChange={e => setFormData({ ...formData, isOpen: e.target.checked })}
                className="accent-primary"
              />
              <span className="text-[10px] font-bold text-text-dim uppercase">Open for Orders</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input 
                type="checkbox"
                checked={formData.isFranchise || false}
                onChange={e => setFormData({ ...formData, isFranchise: e.target.checked })}
                className="accent-primary"
              />
              <span className="text-[10px] font-bold text-text-dim uppercase">Is Franchise</span>
            </label>
          </div>
        </div>
      </div>
      <div className="flex justify-end gap-3">
        <button 
          onClick={onCancel}
          className="px-4 py-2 text-sm font-bold text-text-dim hover:text-text-main"
        >
          Cancel
        </button>
        <button 
          onClick={handleSave}
          className="btn-primary flex items-center gap-2 px-6"
        >
          <Save size={18} />
          Save Restaurant
        </button>
      </div>
    </div>
  );
}

function BankDetailsEditor({ 
  initialData,
  initialWhatsapp,
  initialDeliveryFee,
  initialDeliveryBaseFee,
  initialDeliveryPerKmRate,
  onSave
}: { 
  initialData?: BankDetails;
  initialWhatsapp?: string;
  initialDeliveryFee?: number;
  initialDeliveryBaseFee?: number;
  initialDeliveryPerKmRate?: number;
  onSave: (details: Partial<BankDetails>, whatsapp: string, deliveryFee: number, deliveryBaseFee?: number, deliveryPerKmRate?: number) => void;
}) {
  const [formData, setFormData] = useState<BankDetails>({
    accountHolder: initialData?.accountHolder || '',
    bankName: initialData?.bankName || '',
    accountNumber: initialData?.accountNumber || '',
    branchCode: initialData?.branchCode || '',
    paystackPublicKey: initialData?.paystackPublicKey || ''
  });
  const [whatsapp, setWhatsapp] = useState(initialWhatsapp || '');
  const [deliveryFee, setDeliveryFee] = useState(initialDeliveryFee || 0);
  const [deliveryBaseFee, setDeliveryBaseFee] = useState(initialDeliveryBaseFee || 0);
  const [deliveryPerKmRate, setDeliveryPerKmRate] = useState(initialDeliveryPerKmRate || 0);

  return (
    <div className="space-y-8">
      <div className="card">
        <h3 className="font-bold mb-6 flex items-center gap-2 text-primary">
          <Truck size={20} />
          Delivery & Logistical Pricing Configuration
        </h3>
        <p className="text-sm text-text-dim mb-6">Set up dynamic delivery fee rules using the OpenStreetMap (OSM) optimized routing distance engine to calculate precise routes from your restaurant profile to the customer's address.</p>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-2xl mb-6">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">OSM Base Fee (R)</label>
            <input 
              type="number"
              value={deliveryBaseFee}
              onChange={e => setDeliveryBaseFee(Number(e.target.value))}
              className="w-full px-4 py-2 rounded-xl border border-border-custom bg-white text-stone-950 focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="e.g. 15 (Applied to first 1km or less)"
            />
            <p className="text-[10px] text-text-dim mt-1">Charged for any distance ≤ 1km.</p>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Per KM Rate (R/km)</label>
            <input 
              type="number"
              value={deliveryPerKmRate}
              onChange={e => setDeliveryPerKmRate(Number(e.target.value))}
              className="w-full px-4 py-2 rounded-xl border border-border-custom bg-white text-stone-950 focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="e.g. 8 (For every extra km)"
            />
            <p className="text-[10px] text-text-dim mt-1">Formula: Base Fee + ((Distance - 3) * Rate/KM) for distance &gt; 3km.</p>
          </div>
        </div>

        <div className="max-w-md pt-4 border-t border-stone-100">
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Standard Fallback Flat Fee (R)</label>
          <input 
            type="number"
            value={deliveryFee || 0}
            onChange={e => setDeliveryFee(Number(e.target.value))}
            className="w-full px-4 py-2 rounded-xl border border-border-custom bg-white text-stone-950 focus:ring-2 focus:ring-primary/20 outline-none"
            placeholder="e.g. 50"
          />
          <p className="text-[10px] text-text-dim mt-1">Used as fallback when location or distances cannot be loaded.</p>
        </div>
      </div>

      <div className="card">
        <h3 className="font-bold mb-6 flex items-center gap-2 text-green-600">
          <MessageCircle size={20} />
          WhatsApp Configuration
        </h3>
        <p className="text-sm text-text-dim mb-6">Enter the WhatsApp phone number that customers will use to chat with support. Use international format (e.g. 27821234567).</p>
        <div className="max-w-md">
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">WhatsApp Phone Number</label>
          <input 
            type="text"
            value={whatsapp || ''}
            onChange={e => setWhatsapp(e.target.value)}
            className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-green-500/20 outline-none font-mono"
            placeholder="e.g. 27821234567"
          />
        </div>
      </div>

      <div className="card">
        <h3 className="font-bold mb-6 flex items-center gap-2 text-primary">
          <Landmark size={20} />
          Standard Bank Account (EFT)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Account Holder</label>
            <input 
              type="text"
              value={formData.accountHolder || ''}
              onChange={e => setFormData({ ...formData, accountHolder: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="e.g. The Crave (Pty) Ltd"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Bank Name</label>
            <input 
              type="text"
              value={formData.bankName || ''}
              onChange={e => setFormData({ ...formData, bankName: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none"
              placeholder="e.g. Standard Bank, FNB..."
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Account Number</label>
            <input 
              type="text"
              value={formData.accountNumber || ''}
              onChange={e => setFormData({ ...formData, accountNumber: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none font-mono"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Branch Code</label>
            <input 
              type="text"
              value={formData.branchCode || ''}
              onChange={e => setFormData({ ...formData, branchCode: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none font-mono"
            />
          </div>
        </div>
      </div>

      <div className="card">
        <h3 className="font-bold mb-6 flex items-center gap-2 text-secondary">
          <CreditCard size={20} />
          Payment Gateway (Paystack)
        </h3>
        <p className="text-sm text-text-dim mb-6">Integrate with Paystack to receive payments immediately via Card, EFT, or Mobile Money. Leave blank to disable online payment options.</p>
        <div className="grid grid-cols-1 gap-6">
          <div>
            <label className="block text-[10px] font-bold text-text-dim uppercase mb-1 tracking-wider">Paystack Public Key</label>
            <input 
              type="text"
              value={formData.paystackPublicKey || ''}
              onChange={e => setFormData({ ...formData, paystackPublicKey: e.target.value })}
              className="w-full px-4 py-2 rounded-xl border border-border-custom focus:ring-2 focus:ring-secondary/20 outline-none font-mono"
              placeholder="pk_live_..."
            />
          </div>
        </div>
      </div>

      <div className="flex justify-end p-4">
        <button 
          onClick={() => onSave(formData, whatsapp, deliveryFee, deliveryBaseFee, deliveryPerKmRate)}
          className="btn-primary flex items-center gap-2 px-10 py-4 shadow-xl shadow-primary/20"
        >
          <Save size={20} />
          Save Business Settings
        </button>
      </div>
    </div>
  );
}

export function FranchiseOutletEditor({
  parentFranchise,
  initialData,
  onSave,
  onCancel,
  authorizedUsers = []
}: {
  parentFranchise: Restaurant;
  initialData?: Restaurant;
  onSave: (outlet: Partial<Restaurant>, assignedEmail: string, accessCode: string) => void;
  onCancel: () => void;
  authorizedUsers?: AuthorizedUser[];
}) {
  const [deliveryTime, setDeliveryTime] = useState(initialData?.deliveryTime || '20-30 min');
  const [paystackSubaccount, setPaystackSubaccount] = useState(initialData?.paystackSubaccountCode || '');
  const [commissionPercentage, setCommissionPercentage] = useState(initialData?.commissionPercentage ?? 13);
  const [visibilityPerimeter, setVisibilityPerimeter] = useState<number>(initialData?.visibilityPerimeter ?? 6);
  const [isBatchingDisabled, setIsBatchingDisabled] = useState<boolean>(initialData?.isBatchingDisabled ?? false);
  
  // Find linked email
  const existingLink = initialData ? authorizedUsers.find(au => au.restaurantId === initialData.id) : null;
  const [assignedEmail, setAssignedEmail] = useState(existingLink?.email || '');
  const [accessCode, setAccessCode] = useState(existingLink?.accessCode || Math.floor(100000 + Math.random() * 900000).toString());
  const [error, setError] = useState<string | null>(null);

  const handleSave = () => {
    if (!assignedEmail.trim()) {
      setError('An email account must be assigned to this outlet.');
      return;
    }
    const rate = Number(commissionPercentage);
    if (isNaN(rate) || rate < 13 || rate > 18) {
      setError('Commission percentage must be between 13% and 18%');
      return;
    }
    onSave({
      ...initialData,
      deliveryTime,
      paystackSubaccountCode: paystackSubaccount,
      commissionPercentage: rate,
      visibilityPerimeter: Number(visibilityPerimeter),
      isBatchingDisabled
    }, assignedEmail.trim().toLowerCase(), accessCode);
  };

  return (
    <div className="card border-2 border-primary/20 bg-primary/5 p-6 rounded-3xl space-y-4 animate-in fade-in-50 duration-300">
      <h3 className="font-bold text-text-main text-lg flex items-center gap-2">
        <Store size={20} className="text-[#f58220]" />
        {initialData ? `Edit Restaurant Outlet` : `Add Restaurant to ${parentFranchise.name} Franchise`}
      </h3>
      <p className="text-xs text-text-dim">
        Each restaurant inside this franchise is a separate entity with its own operational settings and portal, sharing the logo, name, category, and description of the <strong>{parentFranchise.name}</strong> franchise.
      </p>

      {error && (
        <div className="p-3 bg-red-50 text-red-600 rounded-xl flex items-center gap-2 text-xs font-bold">
          <TriangleAlert size={14} />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Delivery Time</label>
          <input 
            type="text"
            value={deliveryTime}
            onChange={e => setDeliveryTime(e.target.value)}
            placeholder="e.g. 20-30 min"
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold"
          />
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Commission Percentage (%)</label>
          <input 
            type="number"
            value={commissionPercentage}
            onChange={e => setCommissionPercentage(Number(e.target.value))}
            min="13"
            max="18"
            step="0.1"
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold"
          />
          <p className="text-[9px] text-text-dim mt-0.5 font-bold">Default/Min: 13%, Max: 18%</p>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Visibility Perimeter</label>
          <select 
            value={visibilityPerimeter}
            onChange={e => setVisibilityPerimeter(Number(e.target.value))}
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold"
          >
            <option value={6}>&lt; or = 6km visibility</option>
            <option value={4.5}>&lt; or = 4,5 km visibility</option>
            <option value={3}>&lt; or =3 km visibility</option>
          </select>
          <p className="text-[9px] text-text-dim mt-0.5">Limits customer visibility distance.</p>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Customer Batch Countdown Window</label>
          <button
            type="button"
            onClick={() => setIsBatchingDisabled(!isBatchingDisabled)}
            className={cn(
              "w-full px-3 py-2 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center justify-between",
              isBatchingDisabled
                ? "bg-red-50 text-red-700 border-red-200"
                : "bg-emerald-50 text-emerald-800 border-emerald-300"
            )}
          >
            <span>{isBatchingDisabled ? "OFF (No Countdown Window)" : "ON (10m Countdown Window)"}</span>
            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-white border border-stone-200">
              {isBatchingDisabled ? "Disabled" : "Active"}
            </span>
          </button>
          <p className="text-[9px] text-text-dim mt-0.5">Turn OFF for slow-cook menus (e.g. steaks). Portal batching stays active.</p>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Paystack Subaccount Code</label>
          <input 
            type="text"
            value={paystackSubaccount}
            onChange={e => setPaystackSubaccount(e.target.value)}
            placeholder="e.g. ACCT_xxxxxxxxx"
            className="w-full px-3 py-2 rounded-lg border border-border-custom focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold"
          />
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Assign to Google Email</label>
          <input 
            type="email"
            value={assignedEmail}
            onChange={e => setAssignedEmail(e.target.value)}
            disabled={!!initialData}
            placeholder="branch-manager@gmail.com"
            className="w-full px-3 py-2 rounded-lg border border-primary/30 focus:ring-2 focus:ring-primary/20 outline-none bg-white text-xs font-bold text-primary disabled:opacity-50"
          />
          <p className="text-[9px] text-text-dim mt-0.5">Assigned partner will use their location coordinates from their profile as the store address.</p>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-text-dim uppercase mb-1">Access Code</label>
          <div className="flex gap-2">
            <input 
              type="text"
              value={accessCode}
              onChange={e => setAccessCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border-custom font-mono text-xs focus:ring-2 focus:ring-primary/20 outline-none bg-white font-bold"
            />
            <button 
              type="button"
              onClick={() => setAccessCode(Math.floor(100000 + Math.random() * 900000).toString())}
              className="p-2 bg-white border border-stone-200 rounded-lg hover:bg-stone-50"
              title="Regenerate"
            >
              <Key size={14} />
            </button>
          </div>
          <p className="text-[9px] text-text-dim mt-0.5">Required for the user to log in and authorize access to this outlet portal.</p>
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-4 border-t border-stone-100">
        <button 
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-xs font-bold text-text-dim hover:text-text-main"
        >
          Cancel
        </button>
        <button 
          type="button"
          onClick={handleSave}
          className="btn-primary flex items-center gap-2 px-6 py-2 text-xs font-bold"
        >
          <Save size={16} />
          {initialData ? 'Save Changes' : 'Save Restaurant & Assign'}
        </button>
      </div>
    </div>
  );
}
