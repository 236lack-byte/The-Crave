import React, { useState, useEffect, useMemo } from 'react';
import { db, useAuth, handleFirestoreError, OperationType } from '../firebase';
import { collection, query, onSnapshot, doc, updateDoc, where, orderBy, setDoc, serverTimestamp, getDoc } from 'firebase/firestore';
import { Order, Restaurant, UserProfile, BusinessSettings } from '../types';
import { sendOrderReceipt } from '../services/emailService';
import { formatCurrency, cn } from '../lib/utils';
import { playOrderAlarm, stopOrderAlarm } from '../lib/sound';
import { moveToNextDriver, findAndQueueDrivers } from '../utils/assignment';
import { Truck, MapPin, Phone, MessageSquare, ExternalLink, Loader2, CheckCircle, Navigation, Map as MapIcon, List, Route as RouteIcon, Store, Clock, CreditCard, RefreshCw, Award, Info, User, Landmark, Shield, FileText, Check, AlertCircle } from 'lucide-react';
import { calculateDriverDue } from '../lib/payouts';
import { motion, AnimatePresence } from 'motion/react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import L from 'leaflet';

// Custom Default Icon (SVG)
const defaultIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #005f73; color: white; width: 24px; height: 24px; border-radius: 50%; border: 2px solid white; box-shadow: 0 2px 5px rgba(0,0,0,0.2);"></div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 12]
});

L.Marker.prototype.options.icon = defaultIcon;

// Custom Driver Icon
const driverIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #005f73; color: white; padding: 8px; border-radius: 50%; border: 3px solid white; box-shadow: 0 2px 10px rgba(0,0,0,0.2);"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-2.235-2.794a1 1 0 0 0-.78-.332H15V18z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg></div>`,
  iconSize: [40, 40],
  iconAnchor: [20, 20]
});

// Custom Order Icon
const orderIcon = (index: number) => L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #0a9396; color: white; width: 28px; height: 28px; border-radius: 50%; display: flex; items-center; justify-content: center; font-weight: bold; border: 2px solid white; box-shadow: 0 2px 5px rgba(0,0,0,0.2); font-size: 12px;">${index + 1}</div>`,
  iconSize: [28, 28],
  iconAnchor: [14, 14]
});

// Custom Restaurant Pickup Icon
const pickupMarkerIcon = L.divIcon({
  className: 'custom-div-icon',
  html: `<div style="background-color: #bb3e03; color: white; width: 32px; height: 32px; border-radius: 10px; display: flex; items-center; justify-content: center; border: 3px solid white; box-shadow: 0 4px 10px rgba(187, 62, 3, 0.3);"><svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2v0a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12v0a2 2 0 0 1-2-2V7"/></svg></div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16]
});

function ChangeView({ center, zoom }: { center: [number, number], zoom: number }) {
  const map = useMap();
  useEffect(() => {
    if (center && typeof center[0] === 'number' && typeof center[1] === 'number' && !isNaN(center[0]) && !isNaN(center[1])) {
      map.setView(center, zoom);
    }
  }, [center, zoom, map]);
  return null;
}

export default function DriverPortal() {
  const { user, profile } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [restaurantProfiles, setRestaurantProfiles] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  
  // Persist online and tracking state
  const [trackingActive, setTrackingActive] = useState(() => {
    const saved = localStorage.getItem('driver_tracking_active');
    return saved === 'true';
  });
  
  const [isOnline, setIsOnline] = useState(() => {
    const saved = localStorage.getItem('driver_is_online');
    return saved === 'true';
  });

  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [confirmInput, setConfirmInput] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'map' | 'earnings' | 'profile'>('list');
  const [currentPos, setCurrentPos] = useState<[number, number] | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [offerRemainingSeconds, setOfferRemainingSeconds] = useState<number | null>(null);
  const [allDriverCompletedOrders, setAllDriverCompletedOrders] = useState<Order[]>([]);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null);

  // Profile & Banking form state
  const [phoneInput, setPhoneInput] = useState('');
  const [bankNameInput, setBankNameInput] = useState('');
  const [accountHolderInput, setAccountHolderInput] = useState('');
  const [accountNumberInput, setAccountNumberInput] = useState('');
  const [branchCodeInput, setBranchCodeInput] = useState('');
  const [vehicleType, setVehicleType] = useState<'car' | 'motorcycle'>('motorcycle');
  const [prefOption1, setPrefOption1] = useState(false);
  const [prefOption2, setPrefOption2] = useState(false);
  const [prefOption3, setPrefOption3] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Driver Agreement Form State
  const [agreementName, setAgreementName] = useState('');
  const [agreementIdNumber, setAgreementIdNumber] = useState('');
  const [agreementPhone, setAgreementPhone] = useState('');
  const [agreementChecked, setAgreementChecked] = useState(false);
  const [submittingAgreement, setSubmittingAgreement] = useState(false);
  const [agreementError, setAgreementError] = useState('');

  const handleToggleOption1 = (checked: boolean) => {
    if (checked) {
      setPrefOption1(true);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
    }
  };

  const handleToggleOption2 = (checked: boolean) => {
    if (checked) {
      setPrefOption1(false);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
    }
  };

  const handleToggleOption3 = (checked: boolean) => {
    if (checked) {
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
      setPrefOption3(false);
    }
  };

  const handleVehicleTypeChange = (type: 'car' | 'motorcycle') => {
    setVehicleType(type);
    if (type === 'car') {
      setPrefOption1(true);
      setPrefOption2(true);
      setPrefOption3(true);
    } else {
      setPrefOption1(false);
      setPrefOption2(false);
      setPrefOption3(false);
    }
  };

  useEffect(() => {
    if (profile) {
      setPhoneInput(profile.phone || '');
      setBankNameInput(profile.bankName || '');
      setAccountHolderInput(profile.accountHolder || '');
      setAccountNumberInput(profile.accountNumber || '');
      setBranchCodeInput(profile.branchCode || '');
      setVehicleType(profile.vehicleType || 'motorcycle');
      setPrefOption1(profile.prefOption1 || false);
      setPrefOption2(profile.prefOption2 || false);
      setPrefOption3(profile.prefOption3 || false);

      // Prefill Driver Agreement fields
      setAgreementName(prev => prev || `${profile.firstName || ''} ${profile.lastName || ''}`.trim());
      setAgreementPhone(prev => prev || profile.phone || '');
    }
  }, [profile]);

  const handleSubmitAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    
    if (!agreementChecked) {
      setAgreementError('You must check the box to accept the agreement and POPI Act Compliance Policy.');
      return;
    }
    if (!agreementName.trim()) {
      setAgreementError('Driver Full Name is required.');
      return;
    }
    if (!agreementIdNumber.trim()) {
      setAgreementError('South African ID / Passport Number is required.');
      return;
    }
    if (!agreementPhone.trim()) {
      setAgreementError('Cell Phone Number is required.');
      return;
    }

    setSubmittingAgreement(true);
    setAgreementError('');

    try {
      const agreementText = `========================================================================
THE CRAVE — INDEPENDENT LOGISTICS CONTRACTOR SERVICES AGREEMENT
(WITH INTEGRATED POPI ACT COMPLIANCE & PLATFORM STANDARDS)
========================================================================

This Independent Logistics Contractor Services Agreement (the "Agreement") is entered into by and between:

1. THE PLATFORM OPERATOR: The Crave (PTY) LTD, a private company duly incorporated in accordance with the laws of the Republic of South Africa (hereinafter referred to as "The Platform").
2. THE INDEPENDENT CONTRACTOR: The individual executing this Agreement digitally via the onboarding interface of The Crave Driver Portal (hereinafter referred to as "The Driver").

Collectively, the Platform and the Driver shall be referred to as the "Parties," and individually as a "Party."

------------------------------------------------------------------------
1. LEGAL STATUS AND NATURE OF THE RELATIONSHIP
------------------------------------------------------------------------
1.1 INDEPENDENT CONTRACTOR STATUS: The Parties explicitly acknowledge and agree that this Agreement does not create an employer-employee relationship, partnership, joint venture, or agency relationship between The Platform and The Driver. The Driver is engaged strictly as an independent logistics service provider (independent contractor) in terms of South African labor laws, including the Basic Conditions of Employment Act and the Labour Relations Act.
1.2 NO CONTROL OVER HOURS: The Driver has full autonomy and sole discretion to determine their own working hours, shift duration, start/end times, and when they wish to log on or off the Platform. There is no minimum hour requirement or mandatory shift scheduling.
1.3 PROVISION OF VEHICLE & TOOLS: The Driver is solely responsible for providing, operating, and maintaining all tools and equipment necessary to perform the delivery services. This includes, but is not limited to:
    a) A fully licensed, roadworthy, and regularly serviced delivery vehicle (motorcycle, scooter, or car) suitable for the safe transport of cooked food products.
    b) A functional smartphone with active internet connectivity, GPS capabilities, and sufficient mobile data.
    c) A high-quality, insulated thermal food delivery bag.
    d) Fuel, maintenance, tolls, traffic fines, licenses, and operational costs.
1.4 TAX OBLIGATIONS: As an independent contractor, the Driver is solely responsible for their own tax obligations, including registering for and paying personal Income Tax to the South African Revenue Service (SARS). The Platform will not deduct Pay-As-You-Earn (PAYE) tax, Unemployment Insurance Fund (UIF) contributions, or any other statutory employment deductions from the Driver's earnings.

------------------------------------------------------------------------
2. COMPENSATION, PAYOUT STRUCTURE, AND LOGISTICS FEES
------------------------------------------------------------------------
2.1 TRANSPARENT TRIP FEES: The Driver will be compensated per completed delivery based on the platform's transparent dynamic payout tiers. Base delivery fees range from R25.00 to R35.00 based on basket size, food volume, or delivery zone complexity.
2.2 EXTRA DISTANCE SURCHARGE: To compensate for long-distance deliveries fairly, for every kilometer traveled beyond a 3.0-kilometer baseline from the merchant's location to the delivery address, the Driver shall earn an extra distance rate of R${(businessSettings?.deliveryPerKmRate || 6).toFixed(2)} per kilometer (calculated proportionally, e.g., an extra 1.5 km adds R${((businessSettings?.deliveryPerKmRate || 6) * 1.5).toFixed(2)}).
2.3 100% TIPS & ZERO LOGISTICS COMMISSION: The Platform operates on a pro-driver logistics philosophy. The Platform does not charge any commission or service fee on the Driver's delivery earnings. The Driver keeps 100% of the delivery fees charged to the customer and 100% of any digital or cash customer tips.
2.4 WEEKLY PAYOUT FREQUENCY: The Platform processes all completed digital delivery earnings and digital tips once a week on Tuesdays. Payouts will be remitted directly via Electronic Funds Transfer (EFT) into the Driver's verified South African bank account or cellular digital wallet. The Driver warrants that bank details provided are accurate and belong to the Driver.
2.5 CASH ON DELIVERY (COD) PROTOCOLS:
    a) The Driver may opt to accept cash-on-delivery orders, requiring them to collect cash from customers upon physical food hand-off.
    b) The Driver agrees to handle all cash collections with absolute integrity and care.
    c) The Driver must reconcile and settle all collected cash balances owed to the platform or partner restaurants at designated cut-off times.
    d) Any outstanding cash balances exceeding the daily limit of R500.00 will result in temporary suspension of the Driver's portal access until the cash is fully reconciled and deposited.

------------------------------------------------------------------------
3. POPIA COMPLIANCE & STRICT CUSTOMER DATA PROTECTION RULES
------------------------------------------------------------------------
3.1 ACCESS TO PERSONAL INFORMATION: The Driver acknowledges that in the course of performing delivery services, they will be provided with temporary, highly sensitive personal data of customers, including the customer's full name, precise delivery address, GPS coordinates, delivery landmark notes, and phone number.
3.2 COMPLIANCE WITH THE POPI ACT: In terms of the Protection of Personal Information Act (POPI Act) No. 4 of 2013, the Driver is designated as an "Operator" processing personal information on behalf of the Platform ("Responsible Party"). The Driver strictly agrees to the following statutory and platform rules:
    a) SINGLE-USE ACCESS ONLY: The customer's personal information may ONLY be processed and used for the sole, exclusive purpose of navigating to the delivery address and communicating with the customer regarding their active, live delivery order.
    b) NO RECORD-KEEPING OR RETENTION: The Driver is strictly prohibited from storing, recording, writing down, saving, or keeping any records of customer names, phone numbers, or addresses. The Driver MUST NOT save customer contact numbers to their personal phone contacts, nor are they allowed to take screenshots of customer details.
    c) NO PRIVATE OR AFTER-HOURS CONTACT: Contacting a customer via telephone call, SMS, WhatsApp, social media, or in-person in a personal capacity—whether during the delivery or after the delivery has been successfully completed—is strictly prohibited and illegal under South African privacy laws.
3.3 ZERO-TOLERANCE AND LEGAL CONSEQUENCES: Any breach of customer privacy or violation of this Section 3 will result in immediate, severe, and irreversible consequences, including:
    a) Immediate and permanent deactivation of the Driver's platform account and portal access.
    b) Full forfeiture of any outstanding platform bonuses, rewards, or incentives.
    c) Immediate referral of the incident, including the Driver's verified identity, ID number, and GPS log history, to the South African Police Service (SAPS) and the POPI Information Regulator for criminal prosecution and statutory civil liability.

------------------------------------------------------------------------
4. PROFESSIONAL CONDUCT, HYGIENE, AND ROAD SAFETY
------------------------------------------------------------------------
4.1 VEHICLE AND ROAD SAFETY: The Driver warrants that they hold a valid South African driver's license or professional driving permit (PrDP) appropriate for their vehicle type. The Driver agrees to operate their vehicle safely, wear a helmet and protective gear (if riding a motorcycle or scooter), and strictly obey all national and local traffic regulations, including speed limits, across Soshanguve blocks.
4.2 FOOD HYGIENE AND INTEGRITY: The Driver agrees to maintain a high standard of personal hygiene and present themselves professionally. Cooked food must be kept securely inside a clean, closed, insulated thermal bag at all times during transit to prevent contamination or temperature loss. Food seals and tamper-evident packaging applied by the restaurant must remain completely unbroken.
4.3 BRAND REPRESENTATION: The Driver must conduct themselves with utmost professionalism, courtesy, and integrity when interacting with customers, restaurant staff, and platform support personnel.

------------------------------------------------------------------------
5. INDEMNIFICATION, LIMITATION OF LIABILITY, AND INSURANCE
------------------------------------------------------------------------
5.1 ASSUMPTION OF RISK: The Driver acknowledges that operating a delivery vehicle involves inherent risks of road accidents, personal injury, theft, highjacking, and property damage. The Driver accepts all risks associated with performing delivery services.
5.2 INDEMNIFICATION: The Driver hereby agrees to indemnify, defend, and hold harmless The Platform, its affiliates, directors, employees, and agents from and against any and all claims, losses, civil lawsuits, damages, traffic fines, liabilities, or legal costs (including attorney fees) arising from:
    a) Any road traffic accident, collision, or property damage caused by the Driver's vehicle.
    b) Any personal injury or death of the Driver or any third party occurring during delivery services.
    c) Any criminal act, negligence, or willful misconduct by the Driver.
5.3 THIRD-PARTY INSURANCE: The Driver must maintain, at their own cost, adequate third-party liability insurance covering their vehicle, as well as any other insurance required by South African law.
5.4 LIMITATION OF LIABILITY: To the maximum extent permitted by applicable law, The Platform shall not be liable to the Driver for any indirect, incidental, special, exemplary, punitive, or consequential damages, including lost profits, lost data, personal injury, or property damage related to or arising out of the use of the platform.

------------------------------------------------------------------------
6. TERMINATION AND SUSPENSION
------------------------------------------------------------------------
6.1 TERMINATION FOR CONVENIENCE: Either Party may terminate this Agreement for convenience at any time, with or without cause, by providing written notice or by simply deactivating/deleting the driver account.
6.2 IMMEDIATE SUSPENSION FOR BREACH: The Platform reserves the right to suspend or block the Driver's access to the Driver Portal instantly and without notice if the Driver is suspected of:
    a) Misusing customer data or violating POPI Act rules.
    b) Fraudulent activities, including using multiple accounts, spoofing GPS location, or marking orders completed without physical delivery.
    c) Receiving excessive customer or merchant complaints regarding unprofessional conduct, late deliveries, or damaged food.
    d) Failing to reconcile cash-on-delivery balances.

------------------------------------------------------------------------
7. GOVERNING LAW AND RESOLUTION OF DISPUTES
------------------------------------------------------------------------
7.1 GOVERNING LAW: This Agreement shall be governed by, interpreted, and construed in accordance with the laws of the Republic of South Africa.
7.2 DISPUTE RESOLUTION: Any dispute arising out of or in connection with this Agreement shall first be referred to amicable mediation. If mediation fails, the dispute shall be referred to and finally resolved by arbitration in accordance with the Rules of the Arbitration Foundation of Southern Africa (AFSA).

------------------------------------------------------------------------
8. CLICK-WRAP ACCEPTANCE AND ELECTRONIC SIGNATURES
------------------------------------------------------------------------
8.1 ELECTRONIC CONTRACTING: The Parties agree that this Agreement is executed electronically in terms of the Electronic Communications and Transactions Act (ECT Act) No. 25 of 2002.
8.2 VALIDITY OF ACCEPTANCE: By checking the digital box labeled "I agree to the Independent Contractor Agreement and POPI Act Compliance Policy" and submitting their legal details, the Driver:
    a) Confirms they have read, understood, and agreed to be legally bound by all terms of this Agreement.
    b) Certifies that they are at least 18 years of age and hold the legal capacity to enter into binding contracts.
    c) Acknowledges that checking the box constitutes a valid, enforceable digital signature having the same legal standing as a handwritten signature.

========================================================================
DIGITAL ACCEPTANCE LOGGING & AUDIT TRAIL
========================================================================
* Driver Full Name: ${agreementName}
* South African ID / Passport Number: ${agreementIdNumber}
* Cell Phone Number: ${agreementPhone}
* Date of Digital Acceptance: ${new Date().toLocaleDateString('en-ZA')}
* Timestamp: ${new Date().toISOString()} (UTC)
* Driver User ID: ${user.uid}
========================================================================`;

      // Save the signed agreement document
      await setDoc(doc(db, 'driver_agreements', user.uid), {
        driverId: user.uid,
        fullName: agreementName,
        saIdNumber: agreementIdNumber,
        phone: agreementPhone,
        acceptedAt: new Date().toISOString(),
        agreementText: agreementText
      });

      // Update user profile
      await updateDoc(doc(db, 'users', user.uid), {
        driverAgreementAccepted: true
      });

    } catch (error) {
      console.error('Error saving agreement:', error);
      setAgreementError('Failed to save agreement. Please try again.');
    } finally {
      setSubmittingAgreement(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsSavingProfile(true);
    setSaveSuccess(false);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        phone: phoneInput,
        bankName: bankNameInput,
        accountHolder: accountHolderInput,
        accountNumber: accountNumberInput,
        branchCode: branchCodeInput,
        vehicleType: vehicleType,
        prefOption1: prefOption1,
        prefOption2: prefOption2,
        prefOption3: prefOption3
      });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 4000);
    } catch (error) {
      console.error('Error saving profile/banking details:', error);
      alert('Failed to save profile details. Please try again.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const earningsInfo = useMemo(() => {
    if (!user?.uid) return { totalDue: 0, unpaidRunsCount: 0, unpaidOrdersCount: 0, allRuns: [], unpaidRuns: [], paidRuns: [] };
    const perKm = businessSettings?.deliveryPerKmRate !== undefined ? businessSettings.deliveryPerKmRate : 6;
    return calculateDriverDue(allDriverCompletedOrders, user.uid, perKm);
  }, [allDriverCompletedOrders, user?.uid, businessSettings?.deliveryPerKmRate]);

  const activeOffer = useMemo(() => {
    return orders.find(o => 
      o.status === 'ready_for_collection' && 
      o.assignmentCandidateId === user?.uid && 
      o.assignmentStatus === 'offered'
    );
  }, [orders, user]);

  useEffect(() => {
    if (activeOffer && (isOnline || trackingActive)) {
      playOrderAlarm("NEW DELIVERY OFFER AVAILABLE!");
    } else {
      stopOrderAlarm();
    }
    return () => {
      stopOrderAlarm();
    };
  }, [activeOffer, isOnline, trackingActive]);

  const handleAcceptOffer = async (orderId: string) => {
    try {
      const orderDoc = orders.find(o => o.id === orderId);
      const vehicleType = profile?.vehicleType || 'motorcycle';
      if (orderDoc && orderDoc.batchId) {
        // It's a batch! Get all active orders in this batch
        const batchOrders = orders.filter(o => o.batchId === orderDoc.batchId && o.status !== 'cancelled' && o.status !== 'delivered');
        
        // Prioritize orders that came in first (oldest first)
        batchOrders.sort((a, b) => {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tA - tB;
        });

        const maxAllowed = vehicleType === 'car' ? 3 : 2;
        const toAccept = batchOrders.slice(0, maxAllowed);
        const toRemove = batchOrders.slice(maxAllowed);

        // Update the accepted ones
        for (let idx = 0; idx < toAccept.length; idx++) {
          const bo = toAccept[idx];
          const isFirst = idx === 0;
          await updateDoc(doc(db, 'orders', bo.id), {
            driverId: user?.uid,
            assignmentStatus: 'accepted',
            driverVehicleType: vehicleType,
            driverPrefOption1: profile?.prefOption1 || false,
            driverPrefOption2: profile?.prefOption2 || false,
            driverPrefOption3: profile?.prefOption3 || false,
            isFirstInBatch: isFirst,
            batchAddedOrder: !isFirst
          });
        }

        // Remove the leftover ones from the batch
        let restaurantData: Restaurant | null = null;
        if (toRemove.length > 0 && orderDoc) {
          try {
            const restDoc = await getDoc(doc(db, 'restaurants', orderDoc.restaurantId));
            if (restDoc.exists()) {
              restaurantData = { id: restDoc.id, ...restDoc.data() } as Restaurant;
            }
          } catch (err) {
            console.error('Error fetching restaurant for auto-reassignment:', err);
          }
        }

        for (const bo of toRemove) {
          await updateDoc(doc(db, 'orders', bo.id), {
            batchId: null,
            batchStatus: null,
            isFirstInBatch: null,
            batchAddedOrder: null,
            appliedCommissionPercentage: null,
            driverId: null,
            assignmentStatus: 'pending', // Send back to pending
            splitFromThreeOrderBatchDueToNoCar: true
          });

          // Automatically send the order's request to another driver
          const boWithUpdates = {
            ...bo,
            batchId: null,
            batchStatus: null,
            isFirstInBatch: null,
            batchAddedOrder: null,
            appliedCommissionPercentage: null,
            driverId: null,
            assignmentStatus: 'pending',
            splitFromThreeOrderBatchDueToNoCar: true
          } as Order;

          await findAndQueueDrivers(db, boWithUpdates, restaurantData);
        }
      } else {
        // Standard single order accept
        await updateDoc(doc(db, 'orders', orderId), {
          driverId: user?.uid,
          assignmentStatus: 'accepted',
          driverVehicleType: vehicleType,
          driverPrefOption1: profile?.prefOption1 || false,
          driverPrefOption2: profile?.prefOption2 || false,
          driverPrefOption3: profile?.prefOption3 || false
        });
      }
    } catch (error) {
      console.error('Error accepting offer:', error);
    }
  };

  const handleRejectOffer = async (orderId: string) => {
    try {
      const orderToReject = orders.find(o => o.id === orderId);
      if (orderToReject) {
        await updateDoc(doc(db, 'orders', orderId), {
          assignmentStatus: 'rejected'
        });
        await moveToNextDriver(db, orderToReject);
      }
    } catch (error) {
      console.error('Error rejecting offer:', error);
    }
  };

  useEffect(() => {
    if (!activeOffer || !activeOffer.assignmentOfferTime) {
      setOfferRemainingSeconds(null);
      return;
    }

    const offerTime = new Date(activeOffer.assignmentOfferTime).getTime();
    const updateCountdown = () => {
      const elapsed = Math.floor((Date.now() - offerTime) / 1000);
      const remaining = Math.max(0, 60 - elapsed);
      setOfferRemainingSeconds(remaining);
      if (remaining <= 0) {
        handleRejectOffer(activeOffer.id);
      }
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [activeOffer, orders]);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Sync state to local storage
  useEffect(() => {
    localStorage.setItem('driver_tracking_active', trackingActive.toString());
    window.dispatchEvent(new Event('driver_online_changed'));
  }, [trackingActive]);

  useEffect(() => {
    localStorage.setItem('driver_is_online', isOnline.toString());
    window.dispatchEvent(new Event('driver_online_changed'));
  }, [isOnline]);

  // Sync availability status and Heartbeat
  useEffect(() => {
    if (!user) return;
    
    const updateStatus = async () => {
      try {
        await setDoc(doc(db, 'driver_locations', user.uid), {
          driverId: user.uid,
          driverName: user.displayName || 'Driver',
          status: isOnline ? 'online' : 'offline',
          lastUpdated: serverTimestamp()
        }, { merge: true });
      } catch (error) {
        console.error('Error updating availability:', error);
      }
    };

    updateStatus();

    // Heartbeat every 2 minutes if online to prevent status from appearing stale
    let heartbeat: any = null;
    if (isOnline) {
      heartbeat = setInterval(updateStatus, 120000);
    }

    return () => {
      if (heartbeat) clearInterval(heartbeat);
    };
  }, [user, isOnline]);

  // Real-time location tracking & Broadcasting
  useEffect(() => {
    if (!user || !isOnline) return;

    let lastUpdate = 0;
    const UPDATE_INTERVAL = 5000; // Update Firestore every 5 seconds

    const watchId = navigator.geolocation.watchPosition(
      async (position) => {
        const { latitude, longitude, heading, speed } = position.coords;
        setCurrentPos([latitude, longitude]);
        
        const now = Date.now();
        if (trackingActive && (now - lastUpdate >= UPDATE_INTERVAL)) {
          try {
            await setDoc(doc(db, 'driver_locations', user.uid), {
              driverId: user.uid,
              driverName: user.displayName || 'Driver',
              lat: latitude,
              lng: longitude,
              heading: heading || 0,
              speed: speed || 0,
              status: 'online',
              lastUpdated: serverTimestamp()
            }, { merge: true });
            lastUpdate = now;
          } catch (error) {
            console.error('Error updating driver location:', error);
          }
        }
      },
      (error) => {
        console.error('Geolocation error:', error);
        // Handle specific errors like permission denied
        if (error.code === error.PERMISSION_DENIED) {
          setTrackingActive(false);
        }
      },
      { 
        enableHighAccuracy: true, 
        timeout: 10000, 
        maximumAge: 0 
      }
    );

    // Optional: Wake Lock to keep tracking active in background
    let wakeLock: any = null;
    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator && trackingActive) {
          wakeLock = await (navigator as any).wakeLock.request('screen');
          console.log('Wake Lock acquired');
        }
      } catch (err: any) {
        if (err.name === 'NotAllowedError') {
          console.warn('Wake Lock disallowed by policy. Ensure screen-wake-lock permission is granted.');
        } else {
          console.error('Wake Lock error:', err);
        }
      }
    };

    if (trackingActive) {
      requestWakeLock();
    }

    // Re-acquire wake lock when page becomes visible again
    const handleVisibilityChange = () => {
      if (wakeLock !== null && document.visibilityState === 'visible' && trackingActive) {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (wakeLock) {
        wakeLock.release();
      }
    };
  }, [user, trackingActive, isOnline]);

  useEffect(() => {
    const q = query(
      collection(db, 'orders'), 
      where('status', 'in', ['preparing', 'ready_for_collection', 'out_for_delivery']),
      orderBy('createdAt', 'desc')
    );
    
    const unsubscribe = onSnapshot(q, 
      (snapshot) => {
        setOrders(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order)));
        setLoading(false);
      },
      (error) => console.error('Orders snapshot error:', error)
    );

    const qRest = query(collection(db, 'restaurants'));
    const unsubRest = onSnapshot(qRest, 
      (snapshot) => {
        setRestaurants(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Restaurant)));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'restaurants')
    );

    const qProfiles = query(collection(db, 'users'), where('restaurantId', '!=', ''));
    const unsubProfiles = onSnapshot(qProfiles, 
      (snapshot) => {
        // Filter out those without a restaurantId just in case '!=' query behavior is tricky
        setRestaurantProfiles(snapshot.docs
          .map(doc => ({ uid: doc.id, ...doc.data() } as UserProfile))
          .filter(p => !!p.restaurantId)
        );
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'users')
    );

    const settingsPath = 'settings/business';
    const unsubSettings = onSnapshot(doc(db, settingsPath), 
      (snapshot) => {
        if (snapshot.exists()) {
          setBusinessSettings(snapshot.data() as BusinessSettings);
        }
      },
      (error) => console.error('Settings snapshot error:', error)
    );

    return () => {
      unsubscribe();
      unsubRest();
      unsubProfiles();
      unsubSettings();
    };
  }, []);

  useEffect(() => {
    if (!user?.uid) return;

    const qCompleted = query(
      collection(db, 'orders'),
      where('driverId', '==', user.uid),
      where('status', '==', 'delivered')
    );

    const unsubscribe = onSnapshot(qCompleted,
      (snapshot) => {
        const completedList = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order));
        setAllDriverCompletedOrders(completedList);
      },
      (error) => console.error('Error fetching driver completed orders:', error)
    );

    return () => unsubscribe();
  }, [user?.uid]);

  // Calculate unique restaurants to visit for pickup
  const pickUpPoints = useMemo(() => {
    const ordersToPickUp = orders.filter(o => 
      (o.status === 'ready_for_collection' || o.status === 'preparing') && 
      o.driverId === user?.uid
    );
    if (ordersToPickUp.length === 0) return [];
    
    const restaurantIds = [...new Set(ordersToPickUp.map(o => o.restaurantId))].filter(Boolean);
    return restaurantIds.map(id => {
      const rest = restaurants.find(r => r.id === id);
      const ordersAtRest = ordersToPickUp.filter(o => o.restaurantId === id);
      const profile = restaurantProfiles.find(p => p.restaurantId === id);
      
      // PRIORITIZE: Profile address first (what was captured during signup), 
      // then pickupLocation from order, then restaurant doc fallback
      const firstOrder = ordersAtRest[0];
      const address = profile?.location?.address || firstOrder?.pickupLocation?.address || rest?.address || 'Address not available';
      const lat = profile?.location?.lat || firstOrder?.pickupLocation?.lat || rest?.lat;
      const lng = profile?.location?.lng || firstOrder?.pickupLocation?.lng || rest?.lng;

      return {
        id,
        name: rest?.name || firstOrder.restaurantName || 'Unknown Restaurant',
        address,
        lat,
        lng,
        orderCount: ordersAtRest.length,
        readyCount: ordersAtRest.filter(o => o.status === 'ready_for_collection').length,
        orders: ordersAtRest
      };
    });
  }, [orders, restaurants, restaurantProfiles, user]);

  // Active deliveries (already picked up)
  const activeDeliveries = useMemo(() => {
    return orders.filter(o => o.status === 'out_for_delivery' && o.driverId === user?.uid);
  }, [orders, user]);

  // Nearest Neighbor Route Optimization
  const optimizedOrders = useMemo(() => {
    if (!currentPos || activeDeliveries.length === 0) return activeDeliveries;

    const unvisited = [...activeDeliveries];
    const optimized: Order[] = [];
    let currentLat = currentPos[0];
    let currentLng = currentPos[1];

    while (unvisited.length > 0) {
      let closestIdx = 0;
      let minDistance = Infinity;

      unvisited.forEach((order, idx) => {
        const d = Math.sqrt(
          Math.pow(order.location.lat - currentLat, 2) + 
          Math.pow(order.location.lng - currentLng, 2)
        );
        if (d < minDistance) {
          minDistance = d;
          closestIdx = idx;
        }
      });

      const nextOrder = unvisited.splice(closestIdx, 1)[0];
      optimized.push(nextOrder);
      currentLat = nextOrder.location.lat;
      currentLng = nextOrder.location.lng;
    }

    return optimized;
  }, [activeDeliveries, currentPos]);

  const mapCenter: [number, number] = useMemo(() => {
    if (currentPos && typeof currentPos[0] === 'number' && !isNaN(currentPos[0])) return currentPos;
    if (orders.length > 0 && orders[0].location && typeof orders[0].location.lat === 'number' && !isNaN(orders[0].location.lat)) {
      return [orders[0].location.lat, orders[0].location.lng];
    }
    return [-25.7479, 28.2293]; // Default to Pretoria/Gauteng region
  }, [currentPos, orders]);

  const handleOpenDirections = () => {
    if (optimizedOrders.length === 0) return;
    
    // Create OSM routing URL
    // Format: https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=lat1,lon1;lat2,lon2;...
    const points = [];
    if (currentPos) {
      points.push(`${currentPos[0]},${currentPos[1]}`);
    }
    
    optimizedOrders.forEach(o => {
      points.push(`${o.location.lat},${o.location.lng}`);
    });

    const route = points.join(';');
    const url = `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${route}`;
    window.open(url, '_blank');
  };

  const handleOpenGoogleMaps = () => {
    if (optimizedOrders.length === 0) return;
    
    const origin = currentPos ? `${currentPos[0]},${currentPos[1]}` : '';
    const lastOrder = optimizedOrders[optimizedOrders.length - 1];
    const waypoints = optimizedOrders.slice(0, -1).map(o => `${o.location.lat},${o.location.lng}`).join('|');
    
    const url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${lastOrder.location.lat},${lastOrder.location.lng}${waypoints ? `&waypoints=${waypoints}` : ''}&travelmode=driving`;
    window.open(url, '_blank');
  };

  const handleOpenSingleDestination = (lat: number, lng: number) => {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
    window.open(url, '_blank');
  };

  const handleMarkAsPickedUp = async (orderId: string) => {
    try {
      const orderToPickUp = orders.find(o => o.id === orderId);
      if (orderToPickUp && orderToPickUp.splitFromThreeOrderBatchDueToNoCar === true && !orderToPickUp.batchId) {
        // Calculate the 3% discount return debt to the restaurant's ledger (no flat R5 clawback penalty)
        const subtotal = orderToPickUp.items.reduce((s, item) => s + (item.price * item.quantity), 0);
        const threePercentDebt = (subtotal * 3) / 100;
        const penaltyAmount = threePercentDebt;

        try {
          const restDoc = await getDoc(doc(db, 'restaurants', orderToPickUp.restaurantId));
          if (restDoc.exists()) {
            const restData = restDoc.data();
            const currentPenaltyDebt = restData.penaltyDebt ?? 0;
            const newPenaltyDebt = currentPenaltyDebt + penaltyAmount;
            
            await updateDoc(doc(db, 'restaurants', orderToPickUp.restaurantId), {
              penaltyDebt: newPenaltyDebt
            });
          }
        } catch (err) {
          console.error('Error updating restaurant penaltyDebt on pickup:', err);
        }

        // Mark as processed so we don't apply it again
        await updateDoc(doc(db, 'orders', orderId), {
          status: 'out_for_delivery',
          splitFromThreeOrderBatchDueToNoCar: false
        });
      } else {
        await updateDoc(doc(db, 'orders', orderId), {
          status: 'out_for_delivery'
        });
      }
    } catch (error) {
      console.error('Error marking as picked up:', error);
    }
  };

  const handleConfirmDelivery = async () => {
    if (!confirmingOrderId) return;

    const orderToConfirm = orders.find(o => o.id === confirmingOrderId);
    const expectedPin = orderToConfirm?.deliveryPin || '1234';

    if (confirmInput.trim() !== expectedPin) {
      alert("Invalid Delivery PIN! Please ask the customer for the correct 4-digit verification PIN.");
      return;
    }

    try {
      await updateDoc(doc(db, 'orders', confirmingOrderId), {
        status: 'delivered',
        deliveredAt: new Date().toISOString()
      });

      setConfirmingOrderId(null);
      setConfirmInput('');
    } catch (error) {
      console.error('Error confirming delivery:', error);
    }
  };

  const openWhatsApp = (phone: string, name: string) => {
    // Clean phone number and ensure it has the SA country code (27)
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '27' + cleanPhone.substring(1);
    } else if (!cleanPhone.startsWith('27') && cleanPhone.length === 9) {
      cleanPhone = '27' + cleanPhone;
    }
    
    const message = encodeURIComponent(`Hi ${name}, I'm from The Crave. I'm on my way with your order!`);
    window.open(`https://wa.me/${cleanPhone}?text=${message}`, '_blank');
  };

  const callCustomer = (phone: string) => {
    window.location.href = `tel:${phone}`;
  };

  if (loading) return <div className="flex justify-center items-center h-screen bg-[#0a0a0a] text-white"><Loader2 className="animate-spin text-primary" size={40} /></div>;

  if (profile && !profile.driverAgreementAccepted) {
    return (
      <div className="relative min-h-screen text-white font-sans overflow-x-hidden bg-[#0a0a0a] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
        {/* Background Layer */}
        <div className="fixed inset-0 z-0 bg-[#0a0a0a]">
          <div 
            className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-20 mix-blend-overlay"
            style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black via-black/95 to-transparent" />
        </div>

        <div className="relative z-10 sm:mx-auto sm:w-full sm:max-w-4xl">
          <div className="text-center mb-8">
            <div className="inline-flex p-3 bg-primary/10 text-primary rounded-2xl border border-primary/20 mb-4">
              <Shield size={36} />
            </div>
            <h2 className="text-3xl font-black uppercase italic tracking-tight text-white">Terms of Service &amp; Data Protection</h2>
            <p className="mt-2 text-sm text-white/50 font-semibold tracking-wider uppercase">
              Action Required: Review &amp; Sign Driver Agreement
            </p>
          </div>

          <motion.div 
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="card bg-white/5 border border-white/10 backdrop-blur-md rounded-2xl shadow-xl overflow-hidden"
          >
            {/* Header */}
            <div className="border-b border-white/10 p-6 bg-white/[0.02] flex items-center gap-3">
              <FileText className="text-primary shrink-0" size={24} />
              <div>
                <h3 className="font-extrabold text-base text-white">Independent Logistics Contractor Agreement</h3>
                <p className="text-xs text-white/40">POPI Act Compliance Policy &amp; Platform Guidelines</p>
              </div>
            </div>

            {/* Scrollable Agreement Text */}
            <div className="p-6 md:p-8 max-h-[420px] overflow-y-auto border-b border-white/10 space-y-6 text-white/70 text-sm leading-relaxed scrollbar-thin scrollbar-thumb-white/10 scrollbar-track-transparent">
              <div className="text-center border-b border-white/5 pb-4">
                <h4 className="font-black text-white text-base tracking-wide">
                  THE CRAVE — INDEPENDENT LOGISTICS CONTRACTOR SERVICES AGREEMENT
                </h4>
                <p className="text-[11px] text-white/40 mt-1 uppercase tracking-widest font-bold">With Integrated POPI Act Compliance &amp; Platform Standards</p>
              </div>

              <div>
                <h5 className="font-bold text-white uppercase tracking-wider text-xs mb-1">PARTIES TO THIS AGREEMENT:</h5>
                <p className="font-medium text-white/90">1. THE PLATFORM OPERATOR: <span className="text-primary font-bold">The Crave (PTY) LTD</span>, a private company duly incorporated in accordance with the laws of the Republic of South Africa <span className="text-white/40">(hereinafter referred to as "The Platform").</span></p>
                <p className="font-medium text-white/90 mt-2">2. THE INDEPENDENT CONTRACTOR: <span className="text-primary font-bold">The Driver</span>, being the individual registering and digitally signing this Agreement <span className="text-white/40">(hereinafter referred to as "The Driver").</span></p>
              </div>

              <div className="space-y-6">
                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">1. LEGAL STATUS AND NATURE OF THE RELATIONSHIP</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Independent Contractor Status:</strong> The Parties explicitly acknowledge and agree that this Agreement does not create an employer-employee relationship, partnership, joint venture, or agency relationship between The Platform and The Driver. The Driver is engaged strictly as an independent logistics service provider (independent contractor) in terms of South African labor laws, including the Basic Conditions of Employment Act and the Labour Relations Act.</li>
                    <li><strong className="text-white">No Control Over Hours:</strong> The Driver has full autonomy and sole discretion to determine their own working hours, shift duration, start/end times, and when they wish to log on or off the Platform. There is no minimum hour requirement or mandatory shift scheduling.</li>
                    <li><strong className="text-white">Provision of Vehicle &amp; Tools:</strong> The Driver is solely responsible for providing, operating, and maintaining all tools and equipment necessary to perform the delivery services. This includes a licensed, roadworthy vehicle (motorcycle, scooter, or car), a functional smartphone with internet connectivity, GPS, sufficient data, and a clean insulated thermal food delivery bag.</li>
                    <li><strong className="text-white">Tax Obligations:</strong> As an independent contractor, the Driver is solely responsible for their own tax obligations, including registering for and paying personal Income Tax to the South African Revenue Service (SARS). The Platform will not deduct PAYE or UIF.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">2. COMPENSATION, PAYOUT STRUCTURE, AND LOGISTICS FEES</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Transparent Trip Fees:</strong> The Driver will be compensated per completed delivery based on the platform's transparent dynamic payout tiers. Base delivery fees range from R25.00 to R35.00 based on basket size, food volume, or delivery zone complexity.</li>
                    <li><strong className="text-white">Extra Distance Surcharge:</strong> To compensate for long-distance deliveries fairly, for every kilometer traveled beyond a 3.0-kilometer baseline from the merchant's location to the delivery address, the Driver shall earn an extra distance rate of <span className="text-primary font-bold">R{(businessSettings?.deliveryPerKmRate || 6).toFixed(2)}/km</span> (calculated proportionally, e.g., an extra 1.5 km adds R{((businessSettings?.deliveryPerKmRate || 6) * 1.5).toFixed(2)}).</li>
                    <li><strong className="text-white">100% Tips &amp; Zero Logistics Commission:</strong> The Platform operates on a pro-driver logistics philosophy. The Platform does not charge any commission or service fee on the Driver's delivery earnings. The Driver keeps 100% of the delivery fees charged to the customer and 100% of any digital or cash customer tips.</li>
                    <li><strong className="text-white">Weekly Payout Frequency:</strong> The Platform processes all completed digital delivery earnings and digital tips once a week on Tuesdays. Payouts will be remitted directly via Electronic Funds Transfer (EFT) into the Driver's verified South African bank account or cellular digital wallet.</li>
                    <li><strong className="text-white">Cash On Delivery (COD) Protocols:</strong> The Driver agrees to handle cash collections with absolute integrity. Collected cash balances owed to the platform or partner restaurants must be settled at designated cut-off times. Any outstanding cash balances exceeding the daily limit of R500.00 will result in temporary suspension of the Driver's portal access.</li>
                  </ul>
                </div>

                <div className="p-4 bg-primary/5 border border-primary/20 rounded-xl space-y-3">
                  <h5 className="font-black text-primary uppercase tracking-widest text-xs flex items-center gap-2">
                    <Shield size={14} /> 3. STRICT POPI ACT COMPLIANCE &amp; CUSTOMER DATA PROTECTION RULES
                  </h5>
                  <p className="text-xs text-white/80 font-medium">
                    The Driver acknowledges that during deliveries, they will have temporary, highly sensitive access to the customer's personal data (including names, precise GPS coordinates, landmark details, and cellular numbers). In terms of the Protection of Personal Information Act (POPI Act) No. 4 of 2013, the Driver strictly agrees to the following statutory conditions:
                  </p>
                  <ul className="list-decimal pl-5 space-y-2 text-xs text-white/80">
                    <li><strong className="text-white">Single-Use Access Only:</strong> Customer phone numbers and addresses may ONLY be used for navigating to and communicating about an active, live delivery order.</li>
                    <li><strong className="text-white">No Record-Keeping or Retention:</strong> The Driver is strictly prohibited from storing, recording, writing down, saving, or keeping any records of customer names, phone numbers, or addresses. The Driver MUST NOT save customer contact numbers to their personal phone contacts, nor are they allowed to take screenshots of customer details.</li>
                    <li><strong className="text-white">No Private or After-Hours Contact:</strong> Contacting a customer via telephone call, SMS, WhatsApp, social media, or in-person in a personal capacity—whether during the delivery or after the delivery has been completed—is completely prohibited.</li>
                  </ul>
                  <div className="pt-2 border-t border-primary/20 mt-2">
                    <p className="text-[11px] text-red-400 font-extrabold uppercase tracking-wider">
                      ⚠️ Zero-Tolerance Privacy Policy:
                    </p>
                    <p className="text-[11px] text-white/70 leading-relaxed mt-1">
                      Any attempt to message, stalk, harass, or contact a customer for non-delivery reasons will result in:
                    </p>
                    <ul className="list-disc pl-5 mt-1 text-[11px] text-white/70 space-y-0.5">
                      <li>Immediate and permanent deactivation from The Crave Platform.</li>
                      <li>Full forfeiture of outstanding platform bonuses and reward tiers.</li>
                      <li>Immediate referral of verified identity, ID number, and GPS log history to the South African Police Service (SAPS) and the POPI Information Regulator for criminal prosecution and civil liability.</li>
                    </ul>
                  </div>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">4. PROFESSIONAL CONDUCT, HYGIENE, AND ROAD SAFETY</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Vehicle and Road Safety:</strong> The Driver warrants that they hold a valid driver's license or professional driving permit (PrDP) appropriate for their vehicle type. The Driver agrees to operate their vehicle safely, wear a helmet and protective gear, and strictly obey all national and local traffic regulations, including speed limits, across Soshanguve blocks.</li>
                    <li><strong className="text-white">Food Hygiene and Integrity:</strong> Cooked food must be kept securely inside a clean, closed, insulated thermal bag at all times during transit. Food seals and tamper-evident packaging applied by the restaurant must remain completely unbroken to ensure food safety and prevent contamination.</li>
                    <li><strong className="text-white">Professional Representation:</strong> The Driver must conduct themselves with utmost professionalism, courtesy, and integrity when interacting with customers, restaurant staff, and platform support personnel.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">5. INDEMNIFICATION, LIABILITY, AND INSURANCE</h5>
                  <ul className="list-disc pl-5 space-y-2">
                    <li><strong className="text-white">Assumption of Risk:</strong> The Driver accepts all risks associated with performing delivery services, including road accidents, personal injury, theft, or property damage.</li>
                    <li><strong className="text-white">Indemnification:</strong> The Driver hereby agrees to indemnify and hold harmless The Platform, its affiliates, directors, and agents from any and all claims, losses, civil lawsuits, damages, traffic fines, liabilities, or legal costs arising from any traffic collision, personal injury, or negligent act caused by the Driver.</li>
                    <li><strong className="text-white">Third-Party Insurance:</strong> The Driver must maintain adequate third-party liability insurance covering their vehicle as required by South African law.</li>
                    <li><strong className="text-white">Limitation of Liability:</strong> To the maximum extent permitted by law, The Platform shall not be liable to the Driver for any indirect, incidental, or consequential damages related to the use of the platform.</li>
                  </ul>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">6. TERMINATION AND SUSPENSION</h5>
                  <p>
                    Either Party may terminate this Agreement for convenience at any time, with or without cause. The Platform reserves the right to suspend or block the Driver's access to the Driver Portal instantly and without notice if the Driver is suspected of violating POPI Act rules, fraudulent activities (such as spoofing GPS location), late deliveries, or failing to reconcile cash-on-delivery balances.
                  </p>
                </div>

                <div>
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-2 border-b border-white/5 pb-1">7. GOVERNING LAW AND DISPUTE RESOLUTION</h5>
                  <p>
                    This Agreement shall be governed by, interpreted, and construed in accordance with the laws of the Republic of South Africa. Any dispute arising out of or in connection with this Agreement shall first be referred to amicable mediation. If mediation fails, the dispute shall be referred to and finally resolved by arbitration in accordance with the Rules of the Arbitration Foundation of Southern Africa (AFSA).
                  </p>
                </div>

                <div className="border-t border-white/5 pt-4">
                  <h5 className="font-black text-white uppercase tracking-wider text-xs mb-1">8. CLICK-WRAP ACCEPTANCE AND ELECTRONIC SIGNATURES</h5>
                  <p className="text-xs text-white/50">
                    By checking the digital acceptance box and submitting this form, the Driver confirms they have read, understood, and agreed to be legally bound by all terms of this Agreement. In terms of the South African Electronic Communications and Transactions Act (ECT Act) No. 25 of 2002, this digital acceptance constitutes a valid, legally binding signature.
                  </p>
                </div>
              </div>
            </div>

            {/* Form Fields for digital acceptance */}
            <form onSubmit={handleSubmitAgreement} className="p-6 md:p-8 space-y-6">
              <h4 className="text-sm font-extrabold uppercase tracking-wider text-white border-b border-white/5 pb-2">
                Fill in the signing fields to complete acceptance
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Driver Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={agreementName}
                    onChange={(e) => setAgreementName(e.target.value)}
                    placeholder="e.g. John Doe"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    South African ID / Passport Number
                  </label>
                  <input
                    type="text"
                    required
                    value={agreementIdNumber}
                    onChange={(e) => setAgreementIdNumber(e.target.value)}
                    placeholder="Enter ID or Passport Number"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Cell Phone Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={agreementPhone}
                    onChange={(e) => setAgreementPhone(e.target.value)}
                    placeholder="e.g. +27 82 123 4567"
                    className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white focus:border-primary focus:outline-none transition-all font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/50 mb-1.5">
                    Date of Digital Acceptance
                  </label>
                  <input
                    type="text"
                    disabled
                    value={new Date().toLocaleDateString('en-ZA')}
                    className="w-full px-4 py-3 rounded-xl bg-white/[0.02] border border-white/5 text-white/50 cursor-not-allowed font-semibold"
                  />
                </div>
              </div>

              {agreementError && (
                <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-xl flex items-center gap-2 text-red-400 text-xs font-bold uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-red-400 shrink-0" />
                  {agreementError}
                </div>
              )}

              <div className="flex flex-col gap-4 pt-2">
                <label className="flex items-start gap-3 cursor-pointer group">
                  <div className="relative flex items-center shrink-0 mt-0.5">
                    <input
                      type="checkbox"
                      required
                      checked={agreementChecked}
                      onChange={(e) => setAgreementChecked(e.target.checked)}
                      className="peer h-5 w-5 rounded border-white/20 bg-white/5 text-primary focus:ring-offset-0 focus:ring-0"
                    />
                  </div>
                  <span className="text-xs text-white/70 font-semibold group-hover:text-white transition-colors">
                    I accept the Driver Agreement and POPI Act Compliance Policy.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={submittingAgreement}
                  className="w-full btn-primary py-4 rounded-xl flex items-center justify-center gap-2 text-white font-extrabold uppercase tracking-widest text-xs hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-50 disabled:pointer-events-none"
                >
                  {submittingAgreement ? (
                    <>
                      <Loader2 className="animate-spin" size={18} />
                      Processing Electronic Sign-Off...
                    </>
                  ) : (
                    <>
                      <Check size={18} />
                      Sign &amp; Accept Agreement
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen text-white font-sans overflow-x-hidden bg-[#0a0a0a]">
      {/* Background Layer */}
      <div className="fixed inset-0 z-0 bg-[#0a0a0a]">
        <div 
          className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-20 mix-blend-overlay"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&q=80&w=2074')` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/95 to-transparent" />
      </div>

      <div className="relative z-10 max-w-6xl mx-auto px-4 py-8">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-10 gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-primary text-white rounded-xl shadow-lg shadow-primary/20">
              <Truck size={32} />
            </div>
            <div>
              <h1 className="text-3xl font-black text-white uppercase italic tracking-tight">Driver Portal</h1>
              <p className="text-white/40 text-[10px] font-bold uppercase tracking-widest mt-0.5">Active deliveries for today</p>
            </div>
          </div>
          
          <div className="flex items-center gap-3">
            <div className="flex bg-white/5 border border-white/10 p-1 rounded-xl shadow-sm mr-2">
              <button 
                onClick={() => setViewMode('list')}
                className={`p-2 rounded-lg transition-all ${viewMode === 'list' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                title="List View"
              >
                <List size={20} />
              </button>
              <button 
                onClick={() => setViewMode('map')}
                className={`p-2 rounded-lg transition-all ${viewMode === 'map' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                title="Map View"
              >
                <MapIcon size={20} />
              </button>
              <button 
                onClick={() => setViewMode('earnings')}
                className={`p-2 rounded-lg transition-all ${viewMode === 'earnings' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                title="Earnings & Payouts"
              >
                <CreditCard size={20} />
              </button>
              <button 
                onClick={() => setViewMode('profile')}
                className={`p-2 rounded-lg transition-all ${viewMode === 'profile' ? 'bg-primary text-white shadow-md' : 'text-white/65 hover:text-white'}`}
                title="Banking & Profile Details"
              >
                <User size={20} />
              </button>
            </div>

            <button
              onClick={() => setIsOnline(!isOnline)}
              className={`flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-sm transition-all shadow-lg ${
                isOnline 
                ? 'bg-green-600 text-white shadow-green-900/40' 
                : 'bg-white/5 border border-white/10 text-white/60 hover:text-white'
              }`}
            >
              <div className={`w-2 h-2 rounded-full ${isOnline ? 'bg-white animate-pulse' : 'bg-white/40'}`} />
              {isOnline ? 'Online' : 'Offline'}
            </button>

            <button
              onClick={() => setTrackingActive(!trackingActive)}
              disabled={!isOnline}
              className={`flex items-center gap-2 px-6 py-3 rounded-xl font-bold text-sm transition-all shadow-lg ${
                trackingActive 
                ? 'bg-secondary text-white shadow-secondary/20' 
                : 'bg-white/5 border border-white/10 text-white/60 hover:text-white'
              } ${!isOnline ? 'opacity-40 cursor-not-allowed' : ''}`}
            >
              <Navigation size={18} className={trackingActive ? 'animate-pulse' : ''} />
              {trackingActive ? 'Tracking Active' : 'Start Tracking'}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {activeOffer && (
            <motion.div
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="mb-10 bg-gradient-to-r from-amber-500/20 via-amber-600/10 to-transparent border-2 border-amber-500/30 rounded-[2.5rem] p-8 shadow-xl relative overflow-hidden"
            >
              {/* Decorative radial background light */}
              <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="flex flex-col md:flex-row gap-6 justify-between items-start md:items-center relative z-10 font-sans w-full">
                {(() => {
                  if (activeOffer.batchId) {
                    const batchOrders = orders
                      .filter(o => o.batchId === activeOffer.batchId && o.status !== 'cancelled' && o.status !== 'delivered')
                      .sort((a, b) => {
                        const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                        const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                        return tA - tB;
                      });
                    const vehicleType = profile?.vehicleType || 'motorcycle';
                    const maxAllowed = vehicleType === 'car' ? 3 : 2;
                    const shownOrders = batchOrders.slice(0, maxAllowed);
                    const overflowCount = Math.max(0, batchOrders.length - maxAllowed);

                    return (
                      <div className="space-y-4 w-full">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-3 py-1 bg-amber-500 text-stone-950 text-[9px] font-black uppercase tracking-widest rounded-full animate-pulse flex items-center gap-1">
                            <Clock size={11} className="animate-spin" /> NEW BATCH REQUEST ({batchOrders.length} Orders)
                          </span>
                          <span className="text-[10px] text-white/40 font-bold uppercase tracking-wider">
                            Expires in {offerRemainingSeconds ?? 60}s
                          </span>
                          <span className="px-2.5 py-0.5 bg-amber-400/20 text-amber-400 border border-amber-400/20 text-[9px] font-black uppercase tracking-wider rounded-md">
                            {vehicleType === 'car' ? 'Car Limit: Max 3' : 'Bike Limit: Max 2'}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 w-full">
                          <div>
                            <h2 className="text-2xl font-black text-white italic uppercase tracking-tight">
                              {activeOffer.restaurantName}
                            </h2>
                            <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider mt-1">
                              Pick up multiple orders at this restaurant
                            </p>
                            <div className="mt-4 space-y-3 bg-white/5 border border-white/10 p-4 rounded-2xl">
                              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">
                                {batchOrders.length === 3 && vehicleType !== 'car' 
                                  ? "Delivery Drop-offs (Bike Limit: Suggesting Later Order for Removal)" 
                                  : "Delivery Drop-offs:"}
                              </span>
                              {batchOrders.map((bo, idx) => {
                                const isOverage = vehicleType !== 'car' && idx >= maxAllowed;
                                const orderTime = bo.createdAt 
                                  ? new Date(bo.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) 
                                  : 'N/A';

                                return (
                                  <div 
                                    key={bo.id} 
                                    className={cn(
                                      "text-xs font-semibold p-3 rounded-xl transition-all",
                                      isOverage 
                                        ? "bg-red-500/10 border border-dashed border-red-500/30 text-white/40" 
                                        : "bg-white/5 border border-white/5 text-white/85"
                                    )}
                                  >
                                    <div className="flex items-start gap-2">
                                      <span className={cn(
                                        "w-5 h-5 rounded-md flex items-center justify-center font-mono text-[10px] shrink-0 mt-0.5",
                                        isOverage 
                                          ? "bg-red-500/20 text-red-400 border border-red-500/25" 
                                          : "bg-amber-500/20 text-amber-400 border border-amber-500/25"
                                      )}>
                                        {idx + 1}
                                      </span>
                                      <div className="flex-1">
                                        <div className="flex items-center justify-between">
                                          <span className={cn("font-bold", isOverage ? "text-red-400/80 line-through" : "text-white")}>
                                            {bo.customerName}
                                          </span>
                                          <span className="text-[9px] font-mono opacity-60">
                                            Time: {orderTime}
                                          </span>
                                        </div>
                                        <div className="text-white/50 text-[10px] mt-0.5">{bo.location?.address || 'Standard Location'}</div>
                                        {isOverage && (
                                          <div className="text-[9px] font-black uppercase tracking-wider text-red-400 mt-1 flex items-center gap-1 bg-red-500/10 p-1 rounded-md border border-red-500/20">
                                            ⚠️ Later order suggestion to be removed (Bike Limit)
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex flex-col justify-between h-full space-y-4">
                            <div className="space-y-2">
                              <span className="text-[9px] font-black uppercase text-white/40 tracking-widest block mb-1">Combined Items list:</span>
                              <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto pr-1">
                                {shownOrders.flatMap(bo => bo.items).map((item, idx) => (
                                  <span key={idx} className="text-[10px] font-bold text-white/80 bg-white/5 border border-white/10 px-2.5 py-1 rounded-lg">
                                    {item.name} (x{item.quantity})
                                  </span>
                                ))}
                              </div>
                              <div className="pt-2">
                                <span className="text-xs font-bold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-3 py-1.5 rounded-xl">
                                  Total Batch Earnings: {formatCurrency(shownOrders.reduce((sum, bo) => sum + bo.totalAmount, 0))}
                                </span>
                              </div>
                            </div>

                            <div className="flex gap-3 w-full">
                              <button
                                onClick={() => handleRejectOffer(activeOffer.id)}
                                className="flex-1 py-4 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-bold text-xs uppercase tracking-widest rounded-2xl transition-all"
                              >
                                Decline
                              </button>
                              <button
                                onClick={() => handleAcceptOffer(activeOffer.id)}
                                className="flex-1 py-4 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-lg shadow-amber-500/20"
                              >
                                {vehicleType === 'car' ? 'Accept Batch' : 'Accept 2 Prioritised Orders'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  // Non-batch standard single order request layout
                  return (
                    <>
                      <div className="space-y-3 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="px-3 py-1 bg-amber-500 text-stone-950 text-[9px] font-black uppercase tracking-widest rounded-full animate-pulse flex items-center gap-1">
                            <Clock size={11} className="animate-spin" /> NEW ORDER REQUEST
                          </span>
                          <span className="text-[10px] text-white/40 font-bold uppercase tracking-wider">
                            Expires in {offerRemainingSeconds ?? 60}s
                          </span>
                        </div>

                        <div>
                          <h2 className="text-2xl font-black text-white italic uppercase tracking-tight">
                            {activeOffer.restaurantName}
                          </h2>
                          <p className="text-white/60 text-xs font-semibold flex items-center gap-1 mt-1">
                            <MapPin size={12} className="text-amber-400" />
                            Delivery to: {activeOffer.location.address}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-3 pt-1">
                          {activeOffer.items.map((item, idx) => (
                            <span key={idx} className="text-[10px] font-bold text-white/80 bg-white/5 border border-white/10 px-2.5 py-1 rounded-lg">
                              {item.name} (x{item.quantity})
                            </span>
                          ))}
                          <span className="text-[10px] font-black text-amber-400 bg-amber-400/10 border border-amber-400/20 px-2.5 py-1 rounded-lg">
                            Value: {formatCurrency(activeOffer.totalAmount)}
                          </span>
                        </div>
                      </div>

                      <div className="flex gap-3 w-full md:w-auto self-end md:self-center">
                        <button
                          onClick={() => handleRejectOffer(activeOffer.id)}
                          className="flex-1 md:px-6 py-4 bg-white/5 border border-white/10 hover:bg-white/10 text-white font-bold text-xs uppercase tracking-widest rounded-2xl transition-all"
                        >
                          Decline
                        </button>
                        <button
                          onClick={() => handleAcceptOffer(activeOffer.id)}
                          className="flex-1 md:px-10 py-4 bg-amber-500 hover:bg-amber-400 text-stone-950 font-black text-xs uppercase tracking-widest rounded-2xl transition-all shadow-lg shadow-amber-500/20"
                        >
                          Accept & Assign
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Progress bar matching countdown */}
              <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-white/5">
                <motion.div 
                  initial={{ width: "100%" }}
                  animate={{ width: `${((offerRemainingSeconds ?? 60) / 60) * 100}%` }}
                  transition={{ duration: 1, ease: "linear" }}
                  className="bg-amber-500 h-full"
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {viewMode === 'map' ? (
          <div className="space-y-6">
            <div className="bg-white/5 border border-white/10 rounded-[2rem] p-0 overflow-hidden relative h-[600px]">
              {isMounted ? (
                <MapContainer center={mapCenter} zoom={13} style={{ height: '100%', width: '100%' }}>
                <TileLayer
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                />
                {currentPos && (
                  <Marker position={currentPos} icon={driverIcon}>
                    <Popup>Your Current Location</Popup>
                  </Marker>
                )}
                
                {/* Pickup Markers */}
                {pickUpPoints.map((point) => (
                  point.lat && point.lng ? (
                    <Marker 
                      key={`pickup-${point.id}`} 
                      position={[point.lat, point.lng]} 
                      icon={pickupMarkerIcon}
                    >
                      <Popup>
                        <div className="p-2 min-w-[150px] text-stone-900">
                          <div className="font-extrabold text-xs text-stone-950 uppercase mb-1">{point.name}</div>
                          <div className="text-[10px] text-stone-500 mb-3">{point.address}</div>
                          <div className="flex flex-col gap-1">
                            <div className="flex justify-between items-center text-[10px] font-bold">
                              <span className="text-stone-500">TOTAL ORDERS:</span>
                              <span className="text-stone-900">{point.orderCount}</span>
                            </div>
                            <div className="flex justify-between items-center text-[10px] font-bold">
                              <span className="text-stone-500">READY:</span>
                              <span className="text-green-600">{point.readyCount}</span>
                            </div>
                          </div>
                          <button 
                            onClick={() => handleOpenSingleDestination(point.lat!, point.lng!)}
                            className="w-full mt-3 py-2 bg-stone-950 text-white rounded-lg text-[9px] font-black uppercase tracking-widest hover:bg-stone-800 transition-all flex items-center justify-center gap-1.5"
                          >
                            <Navigation size={10} />
                            Navigate to Restaurant
                          </button>
                        </div>
                      </Popup>
                    </Marker>
                  ) : null
                ))}

                {optimizedOrders.map((order, idx) => (
                  <Marker 
                    key={order.id} 
                    position={[order.location.lat, order.location.lng]} 
                    icon={orderIcon(idx)}
                  >
                    <Popup>
                      <div className="p-2 text-stone-900">
                        <div className="font-bold text-sm mb-1">{order.customerName}</div>
                        <div className="text-xs text-stone-500 mb-2">{order.location.address}</div>
                        <div className="flex gap-2">
                          <button 
                            onClick={() => openWhatsApp(order.customerPhone, order.customerName)}
                            className="p-2 bg-[#25D366] text-white rounded-lg"
                          >
                            <MessageSquare size={14} />
                          </button>
                          <button 
                            onClick={() => callCustomer(order.customerPhone)}
                            className="p-2 bg-primary text-white rounded-lg"
                          >
                            <Phone size={14} />
                          </button>
                        </div>
                      </div>
                    </Popup>
                  </Marker>
                ))}
                {currentPos && optimizedOrders.length > 0 && (
                  <Polyline 
                    positions={[currentPos, ...optimizedOrders.filter(o => o.location && typeof o.location.lat === 'number' && !isNaN(o.location.lat)).map(o => [o.location.lat, o.location.lng] as [number, number])].filter(p => p && typeof p[0] === 'number' && !isNaN(p[0]))} 
                    color="#005f73"
                    weight={3}
                    dashArray="10, 10"
                    opacity={0.6}
                  />
                )}
                <ChangeView center={mapCenter} zoom={13} />
              </MapContainer>
              ) : (
                <div className="flex flex-col items-center justify-center h-full gap-2 text-white/40">
                  <Loader2 className="animate-spin text-primary" size={40} />
                  <span className="text-[10px] font-bold uppercase tracking-widest">Loading Map...</span>
                </div>
              )}
              
              <div className="absolute bottom-6 right-6 z-[1000] flex flex-col gap-3">
                <button
                  onClick={handleOpenGoogleMaps}
                  disabled={optimizedOrders.length === 0}
                  className="bg-[#141414] border border-white/15 text-white flex items-center justify-center gap-2 px-6 py-4 rounded-2xl font-black text-xs uppercase tracking-wider shadow-2xl hover:bg-white/5 transition-all"
                >
                  <img src="https://www.google.com/s2/favicons?domain=maps.google.com&sz=32" className="w-5 h-5" alt="" />
                  Google Maps Route
                </button>
                <button
                  onClick={handleOpenDirections}
                  disabled={optimizedOrders.length === 0}
                  className="bg-primary text-white flex items-center gap-2 px-6 py-4 rounded-2xl font-black text-xs uppercase tracking-wider shadow-2xl hover:opacity-95 transition-all"
                >
                  <RouteIcon size={20} />
                  OSM Optimized Route
                </button>
              </div>

              <div className="absolute top-6 left-12 z-[1000] bg-[#141414]/90 backdrop-blur-md p-4 rounded-2xl shadow-xl border border-white/10 max-w-xs text-white">
                <h3 className="text-sm font-extrabold text-white mb-3 flex items-center gap-2">
                  <RouteIcon size={16} className="text-primary" />
                  Fuel-Efficient Route
                </h3>
                <div className="space-y-2 max-h-48 overflow-y-auto pr-2 custom-scrollbar">
                  {optimizedOrders.map((order, idx) => (
                    <div key={order.id} className="flex items-center gap-3 p-2 bg-white/5 rounded-lg border border-white/10">
                      <div className="w-5 h-5 bg-primary text-white rounded-full flex items-center justify-center text-[10px] font-bold">
                        {idx + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div id={`driver-seq-name-${order.id}`} className="text-[11px] font-bold text-white truncate">#{order.id.slice(-6).toUpperCase()} - {order.customerName}</div>
                        <div className="text-[9px] text-white/40 truncate">{order.location.postalCode}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-[9px] text-white/30 font-bold uppercase tracking-widest text-center">
                  Sorted by nearest neighbor
                </p>
              </div>
            </div>
          </div>
        ) : viewMode === 'earnings' ? (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8 animate-in duration-300"
          >
            {/* Header / Stats Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-gradient-to-br from-primary/30 to-transparent border border-primary/20 p-8 rounded-[2rem] relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-primary/10 rounded-full blur-2xl pointer-events-none" />
                <span className="text-[10px] font-black uppercase tracking-widest text-primary block mb-2">Total Amount Due</span>
                <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                  {formatCurrency(earningsInfo.totalDue)}
                </h2>
                <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                  Will be wired directly to your banking app
                </p>
              </div>

              <div className="bg-white/5 border border-white/10 p-8 rounded-[2rem] relative overflow-hidden">
                <span className="text-[10px] font-black uppercase tracking-widest text-stone-400 block mb-2">Unpaid Runs / Deliveries</span>
                <h2 className="text-4xl font-black italic tracking-tight text-white mb-1">
                  {earningsInfo.unpaidRunsCount}
                </h2>
                <p className="text-white/40 text-[10px] font-bold uppercase tracking-wider">
                  {earningsInfo.unpaidOrdersCount} orders total
                </p>
              </div>

              <div className="bg-white/5 border border-white/10 p-8 rounded-[2rem] flex flex-col justify-between">
                <div>
                  <h3 className="text-xs font-black text-white uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <Info size={13} className="text-primary" /> Payout Structure
                  </h3>
                  <ul className="space-y-1 text-[11px] font-semibold text-white/60">
                    <li className="flex justify-between">
                      <span>Base Delivery Fee:</span>
                      <span className="text-white font-bold">R30 / delivery</span>
                    </li>
                    <li className="flex justify-between">
                      <span>Multi-order Incentive:</span>
                      <span className="text-white font-bold">+R15 / order (for N &gt; 1)</span>
                    </li>
                  </ul>
                </div>
                <div className="pt-4 border-t border-white/5 text-[9px] text-white/30 font-bold uppercase tracking-wider">
                  Automated batching applies
                </div>
              </div>
            </div>

            {/* Unpaid Runs */}
            <div>
              <div className="flex items-center gap-2 mb-6">
                <div className="p-2 bg-primary text-white rounded-lg shadow-sm">
                  <Clock size={18} />
                </div>
                <div>
                  <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Pending Deliveries</h2>
                  <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Awaiting transfer from owner</p>
                </div>
                <div className="h-px flex-1 bg-white/10 ml-2" />
              </div>

              {earningsInfo.unpaidRuns.length === 0 ? (
                <div className="text-center py-16 bg-white/5 border border-dashed border-white/10 rounded-[2rem]">
                  <div className="w-16 h-16 bg-white/5 border border-white/10 rounded-full flex items-center justify-center mx-auto mb-4">
                    <Award size={32} className="text-white/20" />
                  </div>
                  <h3 className="text-md font-bold text-white mb-1 uppercase tracking-tight">All Caught Up!</h3>
                  <p className="text-white/40 text-xs max-w-xs mx-auto">You have no unpaid completed deliveries right now.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {earningsInfo.unpaidRuns.map((run, runIdx) => (
                    <div key={run.id} className="bg-white/5 border border-white/10 rounded-[2rem] p-6 hover:border-white/15 transition-all">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-white/5 mb-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-primary uppercase tracking-widest">
                              Delivery Run #{earningsInfo.unpaidRuns.length - runIdx}
                            </span>
                            <span className="px-2 py-0.5 bg-amber-500/10 border border-amber-500/20 text-amber-500 text-[8px] font-black uppercase rounded-md">
                              Pending payout
                            </span>
                          </div>
                          <span className="text-[11px] font-semibold text-white/50 block mt-1">
                            Completed: {new Date(run.timeEnd).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' })}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-2xl font-black text-white block">{formatCurrency(run.payout)}</span>
                          <span className="text-[9px] text-white/40 font-bold uppercase tracking-widest block">
                            {run.orders.length} order{run.orders.length > 1 ? 's' : ''} in batch
                          </span>
                          {run.orders.some(o => (o as any).driverVehicleType === 'car') ? (
                            <div className="text-[9px] text-emerald-400 font-extrabold uppercase mt-0.5">
                              🚗 Car Rate • 
                              {run.orders.some(o => (o as any).driverPrefOption1) ? " Option 1 (R25 base + fuel rate)" :
                               run.orders.some(o => (o as any).driverPrefOption2) ? " Option 2 (R30 base + fuel rate)" :
                               run.orders.some(o => (o as any).driverPrefOption3) ? " Option 3 (Batch)" : " Custom Car"}
                            </div>
                          ) : (
                            <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block mt-0.5">
                              🏍️ Motorcycle rate (R30 base)
                            </span>
                          )}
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
                          {run.smallOrderBonus !== undefined && run.smallOrderBonus > 0 && (
                            <div className="flex justify-between text-emerald-400">
                              <span>Small-Order Recovery Bonus:</span>
                              <span className="font-bold">+{formatCurrency(run.smallOrderBonus)}</span>
                            </div>
                          )}
                          {run.premiumBonus !== undefined && run.premiumBonus > 0 && (
                            <div className="flex justify-between text-emerald-400">
                              <span>Premium High-Volume Bonus:</span>
                              <span className="font-bold">+{formatCurrency(run.premiumBonus)}</span>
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
                                <span>Your share of fee:</span>
                                <span className="font-extrabold">R0.00 (Excluded)</span>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="space-y-3">
                        {run.orders.map((order) => (
                          <div key={order.id} className="p-3 bg-white/5 border border-white/5 rounded-xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] font-bold text-white/80">#{order.id.slice(-6).toUpperCase()}</span>
                                <span className="text-[9px] font-black text-primary bg-primary/10 border border-primary/20 px-1.5 py-0.5 rounded">
                                  {order.restaurantName}
                                </span>
                              </div>
                              <p className="text-xs font-bold text-white mt-1">Customer: {order.customerName}</p>
                              <p className="text-[10px] text-white/40 mt-0.5">{order.location.address}</p>
                            </div>
                            <span className="text-[10px] font-bold text-white/60">
                              Delivered at: {order.deliveredAt ? new Date(order.deliveredAt).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : 'N/A'}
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
            {earningsInfo.paidRuns.length > 0 && (
              <div>
                <div className="flex items-center gap-2 mb-6">
                  <div className="p-2 bg-emerald-600 text-white rounded-lg shadow-sm">
                    <CheckCircle size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Payment History</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Wiring complete for these runs</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                </div>

                <div className="space-y-3">
                  {earningsInfo.paidRuns.map((run, runIdx) => (
                    <div key={run.id} className="bg-white/5 border border-white/5 rounded-[2rem] p-5 opacity-60 hover:opacity-100 transition-opacity">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-white/70 uppercase tracking-widest">
                              Payout #{earningsInfo.paidRuns.length - runIdx}
                            </span>
                            <span className="px-2 py-0.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[8px] font-black uppercase rounded-md">
                              Paid
                            </span>
                          </div>
                          <span className="text-[10px] font-semibold text-white/40 block mt-0.5">
                            Transferred: {new Date(run.timeEnd).toLocaleDateString('en-ZA', { dateStyle: 'medium' })}
                          </span>
                        </div>
                        <div className="text-right sm:text-right">
                          <span className="text-lg font-black text-emerald-400 block">{formatCurrency(run.payout)}</span>
                          <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block">
                            {run.orders.length} order{run.orders.length > 1 ? 's' : ''} batched
                          </span>
                          {run.orders.some(o => (o as any).driverVehicleType === 'car') ? (
                            <div className="text-[9px] text-emerald-400 font-extrabold uppercase mt-0.5">
                              🚗 Car Rate • 
                              {run.orders.some(o => (o as any).driverPrefOption1) ? " Option 1 (R25 base + fuel rate)" :
                               run.orders.some(o => (o as any).driverPrefOption2) ? " Option 2 (R30 base + fuel rate)" :
                               run.orders.some(o => (o as any).driverPrefOption3) ? " Option 3 (Batch)" : " Custom Car"}
                            </div>
                          ) : (
                            <span className="text-[9px] text-white/30 font-bold uppercase tracking-widest block mt-0.5">
                              🏍️ Motorcycle rate (R30 base)
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Detailed Pricing Transparency Breakdown */}
                      <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-semibold text-white/50">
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
                          {run.smallOrderBonus !== undefined && run.smallOrderBonus > 0 && (
                            <div className="flex justify-between text-emerald-400/80">
                              <span>Small-Order Recovery Bonus:</span>
                              <span className="font-bold">+{formatCurrency(run.smallOrderBonus)}</span>
                            </div>
                          )}
                          {run.premiumBonus !== undefined && run.premiumBonus > 0 && (
                            <div className="flex justify-between text-emerald-400/80">
                              <span>Premium High-Volume Bonus:</span>
                              <span className="font-bold">+{formatCurrency(run.premiumBonus)}</span>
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
                                <span>Your share of fee:</span>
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
          </motion.div>
        ) : viewMode === 'profile' ? (
          <motion.div
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-8 animate-in duration-300 max-w-2xl mx-auto"
          >
            {/* Header */}
            <div>
              <h2 className="text-2xl font-black text-white uppercase italic tracking-tight">Banking & Profile Settings</h2>
              <p className="text-white/45 text-xs font-semibold uppercase tracking-wider mt-1">
                Keep your phone number and banking details updated so the owner can wire your payouts accurately.
              </p>
            </div>

            <form onSubmit={handleSaveProfile} className="bg-white/5 border border-white/10 rounded-[2rem] p-8 space-y-6">
              {saveSuccess && (
                <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 p-4 rounded-xl flex items-center gap-3 text-sm font-bold animate-pulse">
                  <CheckCircle size={18} />
                  <span>Your details have been saved successfully! Owners can see this immediately.</span>
                </div>
              )}

              {/* Personal details / phone number */}
              <div className="space-y-4">
                <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                  <User size={14} className="text-primary" /> Personal Information
                </h3>
                
                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                    Phone Number (WhatsApp Preferred)
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="e.g. +27 82 123 4567"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                  />
                  <p className="text-[9px] text-white/30 font-semibold mt-1.5 uppercase">
                    Used by restaurants and customers to contact you.
                  </p>
                </div>
              </div>

              {/* Vehicle & Delivery Preferences */}
              <div className="space-y-4 pt-4 border-t border-white/5">
                <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                  <Truck size={14} className="text-primary" /> Vehicle & Delivery Preferences
                </h3>

                <div>
                  <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-3">
                    What type of vehicle do you use for deliveries?
                  </label>
                  <div className="grid grid-cols-2 gap-4">
                    <button
                      type="button"
                      onClick={() => handleVehicleTypeChange('motorcycle')}
                      className={`px-4 py-3.5 rounded-xl border font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        vehicleType === 'motorcycle'
                          ? 'bg-primary/20 border-primary text-primary shadow-lg shadow-primary/5'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      🏍️ Motorcycle
                    </button>
                    <button
                      type="button"
                      onClick={() => handleVehicleTypeChange('car')}
                      className={`px-4 py-3.5 rounded-xl border font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        vehicleType === 'car'
                          ? 'bg-primary/20 border-primary text-primary shadow-lg shadow-primary/5'
                          : 'bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      🚗 Car
                    </button>
                  </div>
                </div>

                {vehicleType === 'car' && (
                  <div className="bg-white/5 border border-white/10 rounded-2xl p-5 space-y-4 mt-3 animate-fadeIn">
                    <div className="flex items-start gap-2.5">
                      <Info size={16} className="text-primary mt-0.5 shrink-0" />
                      <div>
                        <h4 className="text-xs font-bold text-white uppercase tracking-wider">Select Delivery Preference Options</h4>
                        <p className="text-[10px] text-white/50 font-medium mt-0.5">Choose your delivery type preference below. Toggling certain options automatically configures dependent selections as required.</p>
                      </div>
                    </div>

                    <div className="space-y-3.5 pt-2">
                      {/* Option 1 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption1}
                          onChange={(e) => handleToggleOption1(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 1 (Receive All Delivery Types)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I am fine with delivering the small order packages which have a <span className="text-primary font-bold">R25 base fee</span> + km rates, and eligible for <span className="text-emerald-400 font-bold">R5.00 Small-Order Recovery Bonus</span> or <span className="text-emerald-400 font-bold">R5.00 Premium High-Volume Bonus</span> (when any single order in the batch is R242.00 or more).
                          </span>
                        </div>
                      </label>

                      {/* Option 2 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption2}
                          onChange={(e) => handleToggleOption2(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 2 (Normal Delivery Packages)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I am fine with delivering the normal order packages which have a <span className="text-primary font-bold">R30 base fee</span> + km rates to cover my fuel.
                          </span>
                          <span className="text-white/40 text-[9px] font-medium block mt-1">
                            * Note: Only eligible for single orders with subtotal 150+ or batched orders where the orders R150.
                          </span>
                        </div>
                      </label>

                      {/* Option 3 */}
                      <label className="flex items-start gap-3 p-3 bg-white/5 rounded-xl border border-white/5 hover:bg-white/10 transition-colors cursor-pointer">
                        <input
                          type="checkbox"
                          checked={prefOption3}
                          onChange={(e) => handleToggleOption3(e.target.checked)}
                          className="w-4 h-4 rounded border-white/10 text-primary focus:ring-primary focus:ring-offset-0 accent-primary mt-0.5"
                        />
                        <div className="text-xs">
                          <span className="font-extrabold text-white block uppercase tracking-wide text-[10px] text-primary">Option 3 (Batch Deliveries Only)</span>
                          <span className="text-white/70 font-semibold mt-1 block leading-normal">
                            I only prefer batch deliveries that pay a <span className="text-primary font-bold">R30 base fee + R15 per additional batch order</span> + km rates to cover my fuel and heading to the same direction.
                          </span>
                          <span className="text-white/40 text-[9px] font-medium block mt-1">
                            * Note: The drop-off (customer destination) locations of the orders within the batch must be at least a OSM 2.5 km or less away from each other to prevent overlapping drops.
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Banking Details */}
              <div className="space-y-4 pt-4">
                <h3 className="text-xs font-black text-white uppercase tracking-wider border-b border-white/5 pb-2 flex items-center gap-2">
                  <Landmark size={14} className="text-primary" /> Payout Banking Details
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                      Bank Name
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Standard Bank, FNB"
                      value={bankNameInput}
                      onChange={(e) => setBankNameInput(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                      Account Holder Name
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. John Doe"
                      value={accountHolderInput}
                      onChange={(e) => setAccountHolderInput(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                      Account Number
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 123456789"
                      value={accountNumberInput}
                      onChange={(e) => setAccountNumberInput(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black uppercase tracking-widest text-white/40 block mb-2">
                      Branch Code (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 250655"
                      value={branchCodeInput}
                      onChange={(e) => setBranchCodeInput(e.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-sm text-white focus:outline-none focus:border-primary transition-colors font-semibold"
                    />
                  </div>
                </div>
              </div>

              {/* Submit button */}
              <div className="pt-4 border-t border-white/5">
                <button
                  type="submit"
                  disabled={isSavingProfile}
                  className="w-full bg-primary disabled:opacity-50 text-white rounded-xl py-4 font-black text-xs uppercase tracking-widest hover:opacity-95 transition-all flex items-center justify-center gap-2 shadow-lg shadow-primary/20"
                >
                  {isSavingProfile ? (
                    <>
                      <RefreshCw className="animate-spin" size={14} />
                      Saving details...
                    </>
                  ) : (
                    <>
                      Save Details
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        ) : (
          <>
            {trackingActive && isOnline && (
              <div className="mb-8 bg-white/5 border border-white/10 rounded-[2rem] p-6 overflow-hidden">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2 text-primary">
                    <div className="w-2 h-2 bg-primary rounded-full animate-ping" />
                    <span className="text-xs font-bold uppercase tracking-widest">Live GPS Broadcast</span>
                  </div>
                  <div className="flex items-center gap-2">
                     <div className="px-2 py-0.5 bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-[9px] font-black uppercase rounded-md flex items-center gap-1">
                        <CheckCircle size={10} /> Background Active
                     </div>
                     <span className="text-[10px] text-white/40 font-bold uppercase">Admins tracking</span>
                  </div>
                </div>
                <div className="h-40 bg-white/5 rounded-lg flex items-center justify-center relative border border-white/15">
                  <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#ffffff_1px,transparent_1px)] [background-size:24px_24px]"></div>
                  <div className="z-10 flex flex-col items-center gap-2">
                    <div className="p-3 bg-[#111] border border-white/10 rounded-full shadow-md text-primary">
                      <Navigation size={24} className="transform rotate-45" />
                    </div>
                    <span className="text-[11px] font-bold text-white/85">
                      {currentPos && typeof currentPos[0] === 'number' && typeof currentPos[1] === 'number' ? `${currentPos[0].toFixed(4)}, ${currentPos[1].toFixed(4)}` : 'Broadcasting Coordinates...'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {pickUpPoints.length > 0 && (
              <div className="mb-10 animate-in fade-in slide-in-from-top-4 duration-500">
                <div className="flex items-center gap-2 mb-4">
                  <div className="p-2 bg-primary text-white rounded-lg shadow-sm">
                    <Store size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Restaurant Pickups</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Collect these orders first</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                  <span className="text-[10px] font-black text-white bg-primary px-2.5 py-0.5 rounded-full">
                    {pickUpPoints.length} LOCATION{pickUpPoints.length > 1 ? 'S' : ''}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {pickUpPoints.map((point) => (
                    <div key={point.id} className="bg-white/5 border border-white/10 p-5 rounded-[2rem] hover:border-white/20 transition-all flex flex-col justify-between text-white">
                      <div>
                        <div className="flex justify-between items-start mb-3">
                          <h3 className="font-extrabold text-white leading-tight">{point.name}</h3>
                          <div className="flex flex-col items-end gap-1">
                            <span className="bg-primary/20 text-primary px-2 py-0.5 rounded text-[9px] font-black uppercase border border-primary/30">
                              {point.orderCount} Total
                            </span>
                            {point.readyCount > 0 && (
                              <span className="bg-green-500/20 text-green-400 px-2 py-0.5 rounded text-[9px] font-black uppercase border border-green-500/30">
                                {point.readyCount} Ready
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-start gap-2 text-white/60 mb-4">
                          <MapPin size={14} className="mt-0.5 shrink-0 text-primary" />
                          <p className="text-[11px] font-medium leading-relaxed">{point.address}</p>
                        </div>

                        <div className="space-y-2 mb-4">
                          {point.orders.map(order => (
                            <div key={order.id} id={`driver-pickup-order-card-${order.id}`} className="p-2 bg-white/5 border border-white/10 rounded-lg flex items-center justify-between">
                              <div className="min-w-0">
                                 <p id={`driver-pickup-cust-${order.id}`} className="text-[10px] font-bold text-white/80 truncate">#{order.id.slice(-6).toUpperCase()} - {order.customerName}</p>
                                 <p className="text-[8px] text-primary uppercase font-black">{order.status.replace(/_/g, ' ')}</p>
                              </div>
                              {order.status === 'ready_for_collection' && (
                                <button
                                  onClick={() => handleMarkAsPickedUp(order.id)}
                                  className="px-2.5 py-1 bg-primary text-white text-[8px] font-black uppercase rounded hover:opacity-90 transition-colors shadow-sm"
                                >
                                  Pick Up
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          if (point.lat && point.lng) {
                             handleOpenSingleDestination(point.lat, point.lng);
                          } else {
                             window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(point.address)}&travelmode=driving`, '_blank');
                          }
                        }}
                        className="w-full py-2 bg-white/5 border border-white/10 text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-white/10 transition-all flex items-center justify-center gap-2"
                      >
                        <Navigation size={12} />
                        Navigate to Restaurant
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="my-12 flex items-center gap-4">
              <div className="h-px flex-1 bg-gradient-to-r from-transparent to-white/10" />
              <div className="px-4 py-1.5 bg-white/5 border border-white/10 rounded-full text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">
                Delivery Logistics
              </div>
              <div className="h-px flex-1 bg-gradient-to-l from-transparent to-white/10" />
            </div>

            {activeDeliveries.length === 0 ? (
              <div className="text-center py-20 bg-white/5 border border-dashed border-white/10 rounded-[2rem] mb-10">
                <div className="w-20 h-20 bg-white/5 border border-white/10 rounded-full flex items-center justify-center mx-auto mb-6">
                  <CheckCircle size={40} className="text-white/20 animate-pulse" />
                </div>
                <h2 className="text-xl font-bold text-white mb-2 uppercase italic tracking-tight">No active orders to deliver!</h2>
                <p className="text-white/40 text-sm max-w-xs mx-auto">Either you've cleared your route, or you need to pick up items from restaurants first.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6">
                <div className="flex items-center gap-2 mb-2">
                  <div className="p-2 bg-secondary text-white rounded-lg shadow-sm">
                    <Truck size={18} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black text-white uppercase tracking-tight italic">Active Deliveries</h2>
                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Orders currently in your vehicle</p>
                  </div>
                  <div className="h-px flex-1 bg-white/10 ml-2" />
                  <span className="text-[10px] font-black text-white bg-secondary px-2.5 py-0.5 rounded-full">
                    {activeDeliveries.length} PARCEL{activeDeliveries.length > 1 ? 'S' : ''}
                  </span>
                </div>
                <AnimatePresence>
                  {optimizedOrders.map((order) => (
                    <motion.div
                      layout
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      key={order.id}
                      className="bg-white/5 border border-white/10 rounded-[2rem] p-6 flex flex-col md:flex-row gap-6 items-start md:items-center text-white"
                    >
                      <div className="flex-1 space-y-4">
                        <div className="flex items-center justify-between">
                          <div>
                            <span id={`driver-order-no-${order.id}`} className="text-xs font-black text-primary uppercase tracking-wider mb-1 block">
                              Order #{order.id.slice(-6).toUpperCase()}
                            </span>
                            <h3 id={`driver-cust-name-${order.id}`} className="text-xl font-black text-white uppercase italic">{order.customerName}</h3>
                          </div>
                          <span id={`driver-postal-code-${order.id}`} className="bg-white/10 border border-white/15 px-3 py-1 rounded-full text-[11px] font-bold text-white uppercase">
                            {order.location.postalCode}
                          </span>
                        </div>
                        
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="flex items-start gap-3 text-white/60">
                            <MapPin className="mt-1 flex-shrink-0 text-primary" size={16} />
                            <span className="text-xs font-medium">{order.location.address}</span>
                          </div>
                          <div className="flex items-center gap-3 text-white/60">
                            <Phone size={16} className="text-primary" />
                            <span className="text-xs font-medium">{order.customerPhone}</span>
                          </div>
                        </div>

                        {(order.specialInstructions || order.allergiesAndSpecialRequests) && (
                          <div className="bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-xl flex items-center gap-2 text-amber-300 text-xs font-bold my-1">
                            <AlertCircle size={15} className="text-amber-400 shrink-0" />
                            <span>Special Request / Allergy: {order.specialInstructions || order.allergiesAndSpecialRequests}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap gap-4 pt-2">
                          {order.items.map((item, idx) => (
                            <div key={idx} className="flex items-center gap-2">
                               <span className="text-xs font-bold text-primary bg-primary/15 border border-primary/20 px-2 py-0.5 rounded-md">{item.name} (x{item.quantity})</span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-row md:flex-col gap-3 w-full md:w-auto">
                        <div className="grid grid-cols-2 gap-2 flex-1 md:w-48">
                          <button
                            onClick={() => handleOpenSingleDestination(order.location.lat, order.location.lng)}
                            className="flex items-center justify-center gap-1.5 py-3 bg-white/5 border border-white/10 text-white rounded-xl font-bold text-[11px] hover:bg-white/10 transition-all"
                            title="Open in Google Maps"
                          >
                            <img src="https://www.google.com/s2/favicons?domain=maps.google.com&sz=32" className="w-3.5 h-3.5" alt="" />
                            Maps
                          </button>
                          <button
                            onClick={() => openWhatsApp(order.customerPhone, order.customerName)}
                            className="flex items-center justify-center gap-1.5 py-3 bg-[#25D366] text-white rounded-xl font-bold text-[11px] hover:opacity-90 transition-all shadow-sm"
                            title="WhatsApp Chat"
                          >
                            <MessageSquare size={15} />
                            Chat
                          </button>
                          <button
                            onClick={() => callCustomer(order.customerPhone)}
                            className="col-span-2 flex items-center justify-center gap-2 py-3 bg-primary text-white rounded-xl font-bold text-xs hover:opacity-90 transition-all shadow-lg shadow-primary/20"
                            title="Direct Call"
                          >
                            <Phone size={16} />
                            Call Customer
                          </button>
                        </div>
                        <button
                          onClick={() => setConfirmingOrderId(order.id)}
                          className="flex-1 md:w-48 bg-white/5 border-2 border-dashed border-white/15 text-white/80 hover:text-white rounded-xl hover:border-white/30 py-4 text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
                        >
                          <CheckCircle size={18} className="text-primary" />
                          Confirm Delivery
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </>
        )}
      </div>

      <AnimatePresence>
        {confirmingOrderId && (
          <div className="fixed inset-0 z-[2000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="max-w-sm w-full bg-[#141414] border border-white/10 rounded-3xl p-8 shadow-2xl text-white animate-in"
            >
              <div className="w-16 h-16 bg-primary/20 border border-primary/30 text-primary rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle size={32} />
              </div>
              <h3 className="text-xl font-black text-white text-center mb-2 uppercase italic">Confirm Delivery</h3>
              <p className="text-white/40 text-center text-xs mb-6 font-bold uppercase tracking-wider">
                Please enter the customer's <span className="font-bold text-white">4-digit Delivery PIN</span> to confirm and record this delivery.
              </p>
              
              <input
                type="text"
                pattern="[0-9]*"
                maxLength={4}
                value={confirmInput}
                onChange={(e) => setConfirmInput(e.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 1234"
                className="w-full px-4 py-3 bg-[#0c0c0c] border border-white/10 rounded-xl text-center font-mono text-2xl tracking-widest font-black text-white focus:border-primary outline-none focus:ring-2 focus:ring-primary/20 mb-6"
              />

              <div className="flex gap-3">
                <button
                  onClick={() => {
                    setConfirmingOrderId(null);
                    setConfirmInput('');
                  }}
                  className="flex-1 py-3 text-xs font-bold text-white/40 hover:text-white uppercase tracking-wider transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmDelivery}
                  disabled={confirmInput.trim().length !== 4}
                  className="flex-1 py-3 bg-primary text-white rounded-xl font-black text-xs uppercase tracking-widest hover:opacity-90 disabled:opacity-50 transition-all"
                >
                  Complete Order
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
