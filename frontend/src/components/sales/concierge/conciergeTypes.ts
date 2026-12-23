export type ConversationStatus =
  | 'Needs Sales'
  | 'In Conversation'
  | 'Waiting for Customer'
  | 'Booking Created'
  | 'Resolved';

export type ResolutionReason =
  | 'booking_created'
  | 'question_answered'
  | 'customer_declined'
  | 'no_response'
  | 'duplicate_spam'
  | 'other';

export type ConciergeMessageContext = {
  quotedPrice?: number;
  selectedServiceId?: string;
  selectedVehicleType?: string;
  offeredSchedule?: { date: string; time: string }[];
};

export type MessageSender = 'customer' | 'ai' | 'sales' | 'system';

export type ConciergeMessage = {
  photo?: boolean;
  id: string;
  sender: MessageSender;
  text: string;
  sentAt: string;
  senderName?: string;
  createdAt?: string;
  receipt?: string;
};

export type ConciergeNote = {
  id: string;
  author: string;
  time: string;
  text: string;
};

export type ConciergeConversation = {
  id: string;
  customerId: string;
  customerName: string;
  initials: string;
  phone: string;
  email: string;
  vehicle: string;
  plate: string;
  serviceInterest: string;
  selectedServiceId?: string;
  selectedServiceName?: string;
  selectedVehicleType?: string;
  offeredSchedule?: { date: string; time: string }[];
  status: ConversationStatus;
  source: string;
  copilot?: SalesCopilot;
  vehicleId?: string;
  lastMessagePreview: string;
  time: string;
  lastActivityLabel: string;
  lastCustomerActivityLabel: string;
  handoffTimeLabel: string;
  salesJoinedTimeLabel: string;
  lastMessageAt?: string;
  lastCustomerMessageAt?: string;
  handedOffAt?: string;
  salesJoinedAt?: string;
  firstSalesReplyAt?: string | null;
  lastSalesMessageAt?: string | null;
  hasHumanReply?: boolean;
  reviewStartedAt?: string;
  recentBookings?: {
    bookingReference?: string;
    invoiceId?: string;
    status?: string;
    paymentStatus?: string;
    bookingDate?: string;
  }[];
  generatedSummary?: string;
  unreadCount?: number;
  feedback?: { rating?: number; comment?: string };
  customerReadAt?: string;
  customerDeliveredAt?: string;
  hasOlder?: boolean;
  unread: boolean;
  handoffNote: string;
  aiSummary: string;
  bookingNotes: string;
  internalNotes: ConciergeNote[];
  messages: ConciergeMessage[];
  assignedSalesId?: string | null;
  assignedSalesName?: string;
  linkedBookingId?: string | null;
  linkedBookingReference?: string;
  resolutionReason?: ResolutionReason | '';
  resolvedAt?: string;
};

export type BookingFromChatDraft = {
  customerName: string;
  phone: string;
  vehicleYear: string;
  vehicleMake: string;
  vehicleModel: string;
  vehicleColor: string;
  plate: string;
  vehicleType: string;
  serviceId: string;
  bookingDate: string;
  bookingTime: string;
  notes: string;
};

export type QuoteOption = {
  id:string;
  code:string;
  name:string;
  price:number;
  fits:boolean|null;
  belowRange:boolean;
  changed:boolean;
  inclusions:string[];
  warranty:string|null;
  duration:string|null;
};

export type CopilotAction = 'accept'|'pricing'|'schedule'|'booking'|'introduce'|'vehicle'|'clarify'|'view'|'history'|'warranty';
export type SalesCopilot = {
  revision:string;
  lastMessageAt?:string;
  updatedAt:string;
  summary:string;
  vehicle?:{year?:string;make?:string;model?:string;category?:string};
  vehicleLabel:string;
  plate?:string;
  category?:string;
  multiple:boolean;
  language:string;
  budgetText:string;
  services:string[];
  selectedPackage?:string;
  packages:{code:string;quote?:{price:number;sender:string;id:string}}[];
  options:QuoteOption[];
  unanswered:string[];
  questions:{topic:string;id:string;answeredBy?:string}[];
  missing:string[];
  schedule?:{date?:string;time?:string;part?:string;originalText:string;approximate:boolean};
  actions:CopilotAction[];
  suggestion?:string;
};
