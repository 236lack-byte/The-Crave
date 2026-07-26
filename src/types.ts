export type UserRole = 'customer' | 'admin_junior' | 'admin_senior' | 'admin' | 'driver' | 'owner' | 'restaurant' | 'franchise';

export interface UserProfile {
  uid: string;
  firstName: string;
  lastName: string;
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
  accessCodeVerified?: boolean;
  driverAgreementAccepted?: boolean;
  lastOrderDate?: string;
  isUnpaid?: boolean;
  createdAt: string;
  bankName?: string;
  accountHolder?: string;
  accountNumber?: string;
  branchCode?: string;
  craveCredits?: number;
}

export interface AuthorizedUser {
  email: string;
  role: 'admin' | 'admin_junior' | 'admin_senior' | 'driver' | 'restaurant' | 'franchise';
  accessCode: string;
  restaurantId?: string;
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
  commissionPercentage?: number;
  pendingTakebackAmount?: number;
  penaltyDebt?: number;
  contractAccepted?: boolean;
  contractAcceptedAt?: string;
  contractRepresentativeName?: string;
  contractRepresentativeTitle?: string;
  contractIpAddress?: string;
  contractDriveFileId?: string;
  contractDriveFileUrl?: string;
  isFranchise?: boolean;
  franchiseId?: string;
  visibilityPerimeter?: number;
  isBatchingDisabled?: boolean;
}

export interface MenuAddOnGroup {
  id: string;
  restaurantId: string;
  title: string;
  maxChoices: number;
  isRequired?: boolean;
  options: string[];
  appliesToProductIds: string[];
  includeNoneOption?: boolean;
  createdAt?: any;
}

export interface MenuExtraItem {
  id: string;
  name: string;
  price: number;
}

export interface MenuExtraGroup {
  id: string;
  restaurantId: string;
  title: string;
  items: MenuExtraItem[];
  appliesToProductIds: string[];
  createdAt?: any;
}

export interface FoodProduct {
  id: string;
  name: string;
  price: number;
  salePrice?: number;
  saleEndDate?: string;
  description?: string;
  imageUrl?: string;
  category?: string;
  restaurantId: string;
  order?: number;
  isActive?: boolean;
  createdAt?: any; // Using any for compatibility with Firestore serverTimestamp or ISO string
  updatedAt?: any;
}

export interface CartItem {
  cartItemId?: string;
  productId: string;
  name: string;
  price: number;
  basePrice?: number;
  quantity: number;
  restaurantId: string;
  restaurantName: string;
  imageUrl?: string;
  selectedAddOns?: string[];
  selectedExtras?: { name: string; price: number; quantity?: number }[];
  optionsText?: string;
}

export type PaymentMethod = 'online';
export type OrderStatus = 'pending' | 'preparing' | 'ready_for_collection' | 'out_for_delivery' | 'delivered' | 'cancelled' | 'paid';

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
    optionsText?: string;
    selectedAddOns?: string[];
    selectedExtras?: { name: string; price: number }[];
  }[];
  totalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: 'pending' | 'completed';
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
  createdAt: string;
  deliveredAt?: string;
  paystackReference?: string;
  paystackSubaccountCode?: string;
  driverId?: string;
  assignmentCandidateId?: string;
  assignmentStatus?: 'offered' | 'accepted' | 'rejected' | 'timeout' | 'no_drivers_available';
  assignmentOfferTime?: string;
  candidateDriversQueue?: string[];
  candidateDriversIndex?: number;
  deliveryPin?: string;
  rating?: number;
  ratingComment?: string;
  ratedAt?: string;
  osmDistance?: number;
  driverVehicleType?: 'car' | 'motorcycle';
  driverPrefOption1?: boolean;
  driverPrefOption2?: boolean;
  driverPrefOption3?: boolean;
  batchId?: string;
  batchStatus?: 'pending' | 'ready';
  batchCreatedAt?: string;
  appliedCommissionPercentage?: number;
  isPotentialBatchOrder?: boolean;
  potentialCommissionPercentage?: number;
  batchAddedOrder?: boolean;
  isFirstInBatch?: boolean;
  splitFromThreeOrderBatchDueToNoCar?: boolean;
}

export interface BankDetails {
  accountHolder: string;
  bankName: string;
  accountNumber: string;
  branchCode: string;
  paystackPublicKey?: string;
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
  pabblyWebhookUrl?: string;
  pabblyApiKey?: string;
  adminDriveFolderId?: string;
  adminDriveFolderUrl?: string;
  deliveryPerKmRate?: number;
  monthlyResets?: Record<string, Record<string, string>>; // "YYYY-MM": { statKey: "ISO-Timestamp" }
  yearlyResets?: Record<string, Record<string, string>>; // "YYYY": { statKey: "ISO-Timestamp" }
  cuisines?: CuisineOption[];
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
  createdAt: string;
}

export type SupportTicketType = 'enquiry' | 'refund';
export type SupportTicketStatus = 'open' | 'in-progress' | 'resolved' | 'rejected';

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
  createdAt: string;
  updatedAt: string;
}
