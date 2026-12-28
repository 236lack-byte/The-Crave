export type UserRole = 'customer' | 'admin_junior' | 'admin_senior' | 'admin' | 'driver' | 'owner' | 'restaurant' | 'franchise' | 'accountant' | 'rental_contractor';

export type VehicleType = 'bicycle' | 'scooter' | 'motorbike' | 'motorcycle' | 'car';

export type DriverPayoutMode = 'thursday_erp_csv';

export interface UserProfile {
  uid: string;
  id?: string;
  firstName: string;
  lastName: string;
  displayName?: string;
  phone: string;
  email: string;
  location: {
    lat: number;
    lng: number;
    address: string;
    postalCode: string;
  };
  role: UserRole;
  restaurantId?: string;
  contractorId?: string;
  accessCodeVerified?: boolean;
  accessCodeVerifiedAt?: string;
  driverAgreementAccepted?: boolean;
  seniorAdminContractSigned?: boolean;
  driverPayoutMode?: DriverPayoutMode;
  paystackSubaccountCode?: string;
  paystackSubaccountVerified?: boolean;
  paystackSubaccountActive?: boolean;
  paystackSubaccountSettlementBank?: string;
  paystackSubaccountAccountNumberMask?: string;
  paystackSubaccountAccountName?: string;
  paystackSubaccountCheckedAt?: string;
  lastOrderDate?: string;
  isUnpaid?: boolean;
  isTestAccount?: boolean;
  createdAt: string;
  bankName?: string;
  accountHolder?: string;
  accountNumber?: string;
  branchCode?: string;
  craveCredits?: number;
  hasClaimedWelcomeCredits?: boolean;
  deviceFingerprint?: string;
  vehicleType?: VehicleType;
  pushToken?: string;
  pushTokens?: string[];
  prefOption1?: boolean;
  prefOption2?: boolean;
  prefOption3?: boolean;
  isDriverHq?: boolean;
  driverHqId?: string;
  driverHqName?: string;
  driverHqEmail?: string;
  driverHqSuspended?: boolean;
  isInHouseDriver?: boolean;
  inHouseRestaurantId?: string | null;
  inHouseRestaurantName?: string | null;
  inHouseDriverEmail?: string | null;
}

export interface AuthorizedUser {
  email: string;
  role: 'admin' | 'admin_junior' | 'admin_senior' | 'driver' | 'restaurant' | 'franchise' | 'accountant' | 'owner' | 'rental_contractor';
  accessCode: string;
  accessCodeVerified?: boolean;
  accessCodeVerifiedAt?: string;
  accessCodeVerifiedUid?: string;
  restaurantId?: string;
  contractorId?: string;
  driverPayoutMode?: DriverPayoutMode;
  isDriverHq?: boolean;
  driverHqId?: string;
  driverHqName?: string;
  driverHqEmail?: string;
  paystackSubaccountCode?: string;
  paystackSubaccountVerified?: boolean;
  paystackSubaccountActive?: boolean;
  paystackSubaccountSettlementBank?: string;
  paystackSubaccountAccountNumberMask?: string;
  paystackSubaccountAccountName?: string;
  paystackSubaccountCheckedAt?: string;
}

export interface DriverHq {
  id: string;
  name: string;
  adminEmail: string;
  adminUid?: string;
  phone?: string;
  bankName?: string;
  accountHolder?: string;
  accountNumber?: string;
  branchCode?: string;
  isActive?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface DriverHqDriver {
  id: string;
  hqId: string;
  hqName?: string;
  hqEmail: string;
  uid?: string;
  email: string;
  firstName: string;
  lastName: string;
  fullName?: string;
  phone?: string;
  vehicleType: VehicleType;
  accessCode: string;
  status: 'active' | 'suspended';
  suspended?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface OperatingHours {
  open: string;
  close: string;
  isClosed?: boolean;
}

export interface OperatingSchedule {
  monday: OperatingHours;
  tuesday: OperatingHours;
  wednesday: OperatingHours;
  thursday: OperatingHours;
  friday: OperatingHours;
  saturday: OperatingHours;
  sunday: OperatingHours;
}

export interface InHouseDriver {
  id: string;
  email: string;
  name?: string;
  phone?: string;
  vehicleType: VehicleType;
  accessCode: string;
  restaurantId?: string;
  restaurantName?: string;
  assignedAt?: string;
  status?: 'active' | 'suspended' | 'inactive';
  createdAt?: string;
}

export type TransportRentalVehicleType = 'bicycle' | 'scooter';

export interface TransportRentalContractor {
  id: string;
  name: string;
  contactName?: string;
  email?: string;
  phone?: string;
  transportType: 'bicycle' | 'scooter' | 'both';
  paystackSubaccountCode: string;
  paystackSubaccountVerified?: boolean;
  paystackSubaccountActive?: boolean;
  paystackSubaccountSettlementBank?: string;
  paystackSubaccountAccountNumberMask?: string;
  paystackSubaccountAccountName?: string;
  paystackSubaccountCheckedAt?: string;
  monthlyRateBicycle: number;
  monthlyRateScooter: number;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface TransportRentalPayment {
  id: string;
  contractorId: string;
  contractorName: string;
  restaurantId: string;
  restaurantName: string;
  billingMonth: string; // Format: YYYY-MM (paid once per month)
  billingMonthLabel?: string;
  vehicleType: TransportRentalVehicleType;
  units: number;
  unitPrice: number;
  amount: number;
  status: 'paid';
  paystackReference: string;
  paystackSubaccountCode: string;
  paymentMode?: 'live' | 'test';
  isTestPayment?: boolean;
  paidByUid?: string;
  paidByEmail?: string;
  paidAt: string;
  createdAt: string;
}

export interface Restaurant {
  id: string;
  name: string;
  description?: string;
  imageUrl?: string;
  category?: string;
  address?: string;
  rating?: number;
  ratingCount?: number;
  totalRatings?: number;
  deliveryTime?: string;
  isOpen?: boolean;
  manualStatus?: 'online' | 'offline';
  operatingSchedule?: OperatingSchedule;
  lat?: number;
  lng?: number;
  createdAt: string;
  paystackSubaccountCode?: string;
  paystackSubaccountVerified?: boolean;
  paystackSubaccountActive?: boolean;
  paystackSubaccountSettlementBank?: string;
  paystackSubaccountAccountNumberMask?: string;
  paystackSubaccountAccountName?: string;
  paystackSubaccountCheckedAt?: string;
  commissionPercentage?: number;
  commissionRate?: number;
  pendingTakebackAmount?: number;
  penaltyDebt?: number;
  pendingRefundDebt?: number;
  contractAccepted?: boolean;
  contractAcceptedAt?: string;
  contractRepresentativeName?: string;
  contractRepresentativeTitle?: string;
  contractIpAddress?: string;
  contractDriveFileId?: string;
  contractDriveFileUrl?: string;
  contractDriveBackupUrl?: string | null;
  contractText?: string;
  contractFileName?: string;
  contractArchiveStatus?: string;
  contractOwnerArchiveTargetEmail?: string;
  contractArchivedToEmail?: string;
  contractArchivedAt?: string;
  isFranchise?: boolean;
  franchiseId?: string;
  visibilityPerimeter?: number;
  isBatchingDisabled?: boolean;
  isInformalSpot?: boolean;
  spotType?: 'standard' | 'kota_spot' | 'franchise_or_independent';
  hasInHouseDrivers?: boolean; // Independent restaurant operates with in-house drivers & custom delivery fee
  inHouseDeliveryFeeMode?: 'fixed' | 'formula' | 'bicycle_vehicle';
  customDeliveryFee?: number;
  inHouseBicycleDeliveryFee?: number;
  inHouseDeliveryBaseFee?: number;
  inHouseDeliveryPerKmRate?: number;
  inHouseDeliveryFallbackFee?: number;
  deliveryFee?: number;
  inHouseDrivers?: InHouseDriver[];
  codEnabled?: boolean;
  codMode?: 'all' | 'selected';
  allowedCodEmails?: string[];
  pendingCodDebt?: number;
  menus?: RestaurantMenu[];
  transportContractorId?: string;
  transportContractorName?: string;
  transportRentalVehicleType?: TransportRentalVehicleType;
  transportRentalUnits?: number;
  weatherEmergencyLockOrders?: boolean;
  weatherEmergencyCarsOnly?: boolean;
  weatherEmergencyDelayWarning?: boolean;
  weatherEmergencyReason?: 'weather' | 'high_volume' | 'both';
  weatherEmergencyUpdatedAt?: string;
  outOfStockProductIds?: string[];
}

export interface RestaurantMenu {
  id: string;
  name: string;
  description?: string;
  emoji?: string;
  imageUrl?: string;
  order?: number;
  availabilityEnabled?: boolean;
  availableFrom?: string;
  availableUntil?: string;
  dayScheduleEnabled?: boolean;
  availableDays?: number[]; // 0 = Sunday .. 6 = Saturday
  createdAt?: string;
}

export interface MenuAddOnGroup {
  id: string;
  restaurantId: string;
  title: string;
  maxChoices: number;
  isRequired?: boolean;
  required?: boolean;
  options: string[];
  appliesToProductIds: string[];
  includeNoneOption?: boolean;
  createdAt?: any;
}

export interface MenuExtraItem {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  appliedCommissionPercentage?: number;
  isAdultOnly?: boolean;
}

export interface MenuExtraGroup {
  id: string;
  restaurantId: string;
  title: string;
  items: MenuExtraItem[];
  appliesToProductIds: string[];
  isAdultOnly?: boolean;
  createdAt?: any;
}

export interface MenuPopUpExtra {
  id: string;
  restaurantId: string;
  productName: string;
  price: number;
  originalPrice?: number;
  appliedCommissionPercentage?: number;
  imageUrl?: string;
  appliesToProductIds: string[];
  isAdultOnly?: boolean;
  isActive?: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export interface FoodProduct {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  appliedCommissionPercentage?: number;
  salePrice?: number;
  saleEndDate?: string;
  description?: string;
  imageUrl?: string;
  category?: string;
  menuId?: string;
  menuName?: string;
  restaurantId: string;
  order?: number;
  isActive?: boolean;
  isOutOfStock?: boolean;
  outOfStockUpdatedAt?: any;
  isAdultOnly?: boolean;
  createdAt?: any; // Using any for compatibility with Firestore serverTimestamp or ISO string
  updatedAt?: any;
}

export interface CartItem {
  cartItemId?: string;
  productId: string;
  name: string;
  price: number;
  originalPrice?: number;
  basePrice?: number;
  quantity: number;
  restaurantId: string;
  restaurantName: string;
  imageUrl?: string;
  selectedAddOns?: string[];
  selectedExtras?: { name: string; price: number; originalPrice?: number; quantity?: number; isAdultOnly?: boolean }[];
  optionsText?: string;
}

export type PaymentMethod = 'online' | 'cash' | 'eft' | 'cod';
export type OrderStatus = 'pending' | 'preparing' | 'ready_for_collection' | 'ready_for_pickup' | 'out_for_delivery' | 'delivered' | 'cancelled' | 'paid';

export interface Order {
  id: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  restaurantId: string;
  restaurantName: string;
  items: {
    productId: string;
    name: string;
    quantity: number;
    price: number;
    originalPrice?: number;
    optionsText?: string;
    selectedAddOns?: string[];
    selectedExtras?: { name: string; price: number; originalPrice?: number; quantity?: number; isAdultOnly?: boolean }[];
  }[];
  totalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: 'pending' | 'completed' | 'pending_cash_collection';
  status: OrderStatus;
  location: {
    lat: number;
    lng: number;
    address: string;
    postalCode: string;
  };
  pickupLocation?: {
    lat: number;
    lng: number;
    address: string;
    postalCode: string;
  };
  specialInstructions?: string;
  allergiesAndSpecialRequests?: string;
  deliveryFee: number;
  serviceFee?: number;
  smallOrderFee?: number;
  tipAmount?: number;
  createdAt: string;
  deliveredAt?: string;
  paystackReference?: string;
  paystackSubaccountCode?: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  driverEmail?: string;
  driverArrivedAt?: string;
  driverArrivedNotified?: boolean;
  driverArrivedCount?: number;
  readyForPickupAt?: string;
  pickupReadyNotified?: boolean;
  pickupReadyNotifiedAt?: string;
  pickupReadyNotificationCount?: number;
  customerPushToken?: string;
  assignmentCandidateId?: string;
  assignmentCandidateEmail?: string;
  assignmentCandidateName?: string;
  assignmentCandidatePhone?: string;
  assignmentCandidateVehicleType?: VehicleType;
  assignmentCandidateHqId?: string | null;
  assignmentCandidateHqName?: string | null;
  assignmentCandidateHqEmail?: string | null;
  assignmentCandidateDistanceKm?: number | null;
  assignmentOfferDurationSeconds?: number;
  assignmentHqReminderSent?: boolean;
  assignmentHqReminderSentAt?: string;
  assignmentHqReminderTargetDriverId?: string | null;
  assignmentHqReminderTargetDriverName?: string | null;
  assignmentHqReminderCheckedNoPeer?: boolean;
  assignmentAcceptedByHq?: boolean;
  assignmentStatus?: 'pending' | 'awaiting_prep_time' | 'scheduled_prep' | 'offered' | 'accepted' | 'rejected' | 'timeout' | 'no_drivers_available';
  assignmentOfferTime?: string;
  assignmentAcceptedAt?: string;
  estimatedPrepMinutes?: number;
  prepAcceptedAt?: string;
  estimatedReadyAt?: string;
  scheduledDispatchAt?: string;
  lastEstimatedDriverEtaSeconds?: number | null;
  candidateDriversQueue?: string[];
  candidateDriversIndex?: number;
  declinedDriverIds?: string[];
  assignmentRetryCount?: number;
  driverHqId?: string | null;
  driverHqName?: string | null;
  deliveryPin?: string;
  isTestOrder?: boolean;
  isTestPayment?: boolean;
  paymentMode?: 'live' | 'test';
  paystackGatewayMode?: 'live' | 'test';
  paystackDomain?: 'live' | 'test';
  paystackPublicKey?: string;
  paystackFeePlatformAbsorbed?: boolean;
  paystackFeePlatformShareRatio?: number;
  paystackFeeRestaurantShareRatio?: number;
  rating?: number;
  ratingComment?: string;
  ratedAt?: string;
  osmDistance?: number;
  driverVehicleType?: VehicleType;
  driverPrefOption1?: boolean;
  driverPrefOption2?: boolean;
  driverPrefOption3?: boolean;
  batchId?: string;
  is_batched?: boolean;
  stackRunId?: string | null;
  stackedFromMultiRestaurant?: boolean;
  stackDetourKm?: number | null;
  stackDetourMinutes?: number | null;
  stackBearingSpreadDeg?: number | null;
  batchStatus?: 'pending' | 'ready';
  batchCreatedAt?: string;
  batchStopOrder?: number;
  smartBatchDismissedIds?: string[];
  appliedCommissionPercentage?: number;
  platformCommissionFee?: number;
  isPotentialBatchOrder?: boolean;
  potentialCommissionPercentage?: number;
  batchAddedOrder?: boolean;
  isFirstInBatch?: boolean;
  splitFromThreeOrderBatchDueToNoCar?: boolean;
  isInformalSpot?: boolean;
  vatAmount?: number;
  isCollection?: boolean;
  orderType?: 'delivery' | 'collection';
  
  // Cash on Delivery (COD) & Handover PIN
  isCod?: boolean;
  codPlatformDebt?: number;
  codDebtAppliedToRestaurant?: boolean;
  codDebtAppliedAt?: string;
  debtRepaidInOrder?: number;
  refundDebtRepaidInOrder?: number;
  codHandoverPin?: string;
  cashHandedOver?: boolean;
  cashHandedOverAt?: string;
  cashHandoverPinVerifiedByDriverId?: string;
  driverType?: 'in_house' | 'platform_fleet';
  dispatchedToPlatformDriver?: boolean;
  driverPayShare?: number;
  platformDeliveryFeeShare?: number;
  netDriverDeliveryShare?: number;
  restaurantCashCollectShare?: number;

  // Paystack Refund & Recovery Audit
  refundStatus?: 'none' | 'pending' | 'processing' | 'processed' | 'failed';
  refundAmount?: number;
  refundReference?: string;
  refundPaystackId?: string | number;
  refundReason?: string;
  refundedAt?: string;
  refundedByEmail?: string;
  refundRestaurantDebtCharged?: number;

  // Restaurant <-> Customer Order Messaging
  hasRestaurantMessage?: boolean;
  restaurantMessageCount?: number;
  customerReplyCount?: number;
  lastOrderMessageText?: string;
  lastOrderMessageSender?: 'restaurant' | 'customer';
  lastOrderMessageSenderName?: string;
  lastOrderMessageAt?: string;
  customerDismissedMessageAt?: string;
  unreadForCustomerCount?: number;
  unreadForRestaurantCount?: number;

  // Driver Package Item Inspection Confirmation
  packageVerifiedByDriver?: boolean;
  packageVerifiedAt?: string;
  packageVerifiedByDriverId?: string;
  packageVerifiedByDriverName?: string;

  // Admin Unresponsive Restaurant Escalation Tracking
  lastAdminUnresponsiveNotifiedAt?: string;
  adminUnresponsiveAlertCount?: number;

  // Mechanical Breakdown Cancel & Roadside Rescue Handoff
  handoffStatus?: 'none' | 'searching' | 'rescue_en_route' | 'handed_over';
  handoffType?: 'mechanical_breakdown';
  handoffGroupId?: string;
  handoffReason?: string;
  handoffRequestedAt?: string;
  handoffFromDriverId?: string;
  handoffFromDriverName?: string;
  handoffFromDriverPhone?: string;
  handoffFromDriverEmail?: string;
  handoffPickupLocation?: {
    lat: number;
    lng: number;
    address: string;
    postalCode?: string;
    capturedAt?: string;
  };
  handoffDriverGoOffline?: boolean;
  handoffNoDriverAlertSentAt?: string;
  rescueDriverId?: string | null;
  rescueDriverName?: string | null;
  rescueDriverPhone?: string | null;
  rescueDriverEmail?: string | null;
  rescueDriverVehicleType?: VehicleType | null;
  rescueDriverLat?: number | null;
  rescueDriverLng?: number | null;
  rescueEtaMinutes?: number | null;
  rescueDistanceKm?: number | null;
  rescueAssignedAt?: string | null;
  handedOverAt?: string | null;
  breakdownOriginalDriverId?: string;
  breakdownFeeTransferredToDriverId?: string;
}

export interface OrderMessage {
  id: string;
  orderId: string;
  restaurantId: string;
  customerId: string;
  senderRole: 'restaurant' | 'customer';
  senderUid: string;
  senderName: string;
  senderEmail?: string;
  text: string;
  createdAt: string;
}

export interface BankDetails {
  accountHolder: string;
  bankName: string;
  accountNumber: string;
  branchCode: string;
  paystackPublicKey?: string;
  paystackLivePublicKey?: string;
  paystackTestPublicKey?: string;
  paystackLiveSecretKey?: string;
  paystackTestSecretKey?: string;
}

export interface CuisineOption {
  id: string;
  name: string;
  emoji: string;
  keywords?: string[];
}

export interface BusinessSettings {
  bankDetails: BankDetails;
  whatsappNumber?: string;
  deliveryFee?: number;
  deliveryBaseFee?: number;
  pabblyWebhookUrl?: string;
  pabblyApiKey?: string;
  adminDriveFolderId?: string;
  adminDriveFolderUrl?: string;
  deliveryPerKmRate?: number;
  monthlyResets?: Record<string, Record<string, string>>; // "YYYY-MM": { statKey: "ISO-Timestamp" }
  yearlyResets?: Record<string, Record<string, string>>; // "YYYY": { statKey: "ISO-Timestamp" }
  cuisines?: CuisineOption[];
  hideCustomerBenefits?: boolean;
  updatedAt: string;
}

export interface CancellationAlert {
  id: string;
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  customerName: string;
  totalAmount: number;
  paystackReference?: string;
  reason?: string;
  status: 'pending' | 'resolved';
  resolvedAt?: string;
  refundStatus?: string;
  refundAmount?: number;
  refundPaystackId?: string | number;
  refundRestaurantDebtCharged?: number;
  createdAt: string;
}

export type DuplicatePaymentStatus =
  | 'pending_customer_choice'
  | 'intentional_confirmed'
  | 'refund_requested'
  | 'refunded'
  | 'resolved_manually';

export interface DuplicatePaymentAlert {
  id: string;
  extraPaystackReference: string;
  extraPaystackTransactionId?: string | number;
  extraAmount: number;
  channel?: string;
  paidAt?: string;
  gatewayMode: 'live' | 'test';
  activeOrderId: string;
  activeOrderReference: string;
  activeOrderAmount: number;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  restaurantId: string;
  restaurantName: string;
  paystackSubaccountCode?: string;
  hasSubaccountSplit: boolean;
  estimatedRestaurantSubaccountShare: number;
  status: DuplicatePaymentStatus;
  customerDecision?: 'refund_requested' | 'intentional';
  customerRespondedAt?: string;
  customerPromptPushSent?: boolean;
  refundStatus?: string;
  refundAmount?: number;
  refundPaystackId?: string | number;
  refundRestaurantDebtCharged?: number;
  refundedAt?: string;
  refundedByEmail?: string;
  actionMode?: 'paystack' | 'manual_ledger_only';
  createdAt: string;
  updatedAt?: string;
}

export interface RestaurantRefundLedgerEntry {
  id: string;
  alertId?: string;
  orderId?: string;
  restaurantId: string;
  restaurantName: string;
  activeOrderId?: string;
  activeOrderReference?: string;
  extraPaystackReference: string;
  refundAmount: number;
  restaurantRecoveryAdded: number;
  previousPendingRefundDebt: number;
  newPendingRefundDebt: number;
  actionMode: 'paystack' | 'manual_ledger_only';
  processedByEmail: string;
  createdAt: string;
}

export type SupportTicketType = 'enquiry' | 'refund';
export type SupportTicketStatus = 'open' | 'in-progress' | 'resolved' | 'rejected';

export interface SupportTicketReply {
  id: string;
  senderRole: 'customer' | 'admin';
  senderName: string;
  senderEmail?: string;
  text: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  type: SupportTicketType;
  subject: string;
  message: string;
  status: SupportTicketStatus;
  
  // Refund specific fields
  orderId?: string;
  bankDetails?: {
    accountHolder: string;
    bankName: string;
    accountNumber: string;
    branchCode: string;
  };
  
  adminNotes?: string;
  replies?: SupportTicketReply[];
  lastActivityAt?: string;
  lastAdminPushSignature?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeamChatParticipant {
  uid?: string;
  email: string;
  name: string;
  role: UserRole;
  joinedAt?: string;
}

export interface TeamChat {
  id: string;
  type: 'direct' | 'group';
  name: string;
  description?: string;
  dmKey?: string;
  participantUids: string[];
  participantEmails: string[];
  participants: Record<string, TeamChatParticipant>;
  createdByUid: string;
  createdByEmail: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  lastMessageText?: string;
  lastMessageSenderEmail?: string;
  lastMessageSenderName?: string;
  lastMessageAt?: string;
  unreadBy?: Record<string, number>;
}

export interface TeamChatMessage {
  id: string;
  chatId: string;
  senderUid: string;
  senderEmail: string;
  senderName: string;
  senderRole: UserRole;
  text: string;
  createdAt: string;
  replyTo?: {
    id: string;
    senderName: string;
    text: string;
  };
  readByEmails?: string[];
  deletedAt?: string;
}

declare global {
  interface Window {
    ReactNativeWebView?: {
      postMessage: (message: string) => void;
    };
    NATIVE_STATUS_BAR_PADDING?: number | string;
    handleNativeGoogleLogin?: (idToken: string | any, accessToken?: string) => void | Promise<any>;
    handleNativeAppleLogin?: (idToken: string | any, rawNonce?: string) => void | Promise<any>;
    __driverSessionState?: {
      isOnline: boolean;
      trackingActive: boolean;
    };
    handleNativeLocationUpdate?: (latitude: number, longitude: number, heading?: number, speed?: number) => void;
    __driverForegroundLocationReady?: boolean;
    receiveExpoToken?: (token: string) => void;
    expoPushToken?: string;
    refreshStoresNearMe?: (lat: number, lng: number) => void;
  }
}
