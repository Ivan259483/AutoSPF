import {
  conflict,
  displayName,
  lifecycleEvent,
  messagePage,
} from './chatLifecycle.service.js';
import mongoose from 'mongoose';
import ChatConversation from '../models/chatConversation.model.js';
import ChatMessage from '../models/chatMessage.model.js';
import ChatSession from '../models/chatSession.model.js';
import Notification from '../models/notification.model.js';
import User from '../models/user.model.js';
import Vehicle from '../models/vehicle.model.js';
import Order from '../models/order.model.js';
import { salesCopilot, publishedOption } from './salesCopilot.service.js';
import { validateSlotAvailability } from './slot.service.js';
import Service from '../models/service.model.js';
import {
  decrypt,
  encrypt,
  looksLikeEncryptedValue,
} from '../utils/encryption.utils.js';
import {
  validateChatRegistrationPhone,
  validateNamePart,
} from './chatRegistration.service.js';
import {
  adoptLegacySessionAsConversation,
  buildConversationPreview,
  CANONICAL_CHAT_STATUSES,
  createFreshConversation,
  findConversationForAccess,
  normalizeConversationStatus,
  serializeChatMessages,
  serializeConversation,
} from './chatConversation.service.js';

export const SALES_CHAT_ROLES = Object.freeze([
  'sales',
  'administrator',
  'office_admin',
]);
export const SALES_HANDOFF_ACTIVE_STATUSES = Object.freeze([
  'needs_sales',
  'in_conversation',
  'waiting_customer',
  'booking_created',
  'resolved',
  'converted',
]);

export const HANDOFF_SYSTEM_MESSAGE =
  'Chat was escalated from AutoSPF+ AI to Sales.';
const SALES_JOINED_SYSTEM_MESSAGE = 'Sales joined the conversation.';
const CHAT_AGENT_USER_FIELDS =
  '_id name role email avatar avatarUrl photoURL profileImage profilePhoto image photo';
const CHAT_AGENT_IMAGE_FIELDS = Object.freeze([
  'avatarUrl',
  'avatar',
  'profileImage',
  'photoURL',
  'profilePhoto',
  'image',
  'photo',
]);

const clean = (value = '') => String(value || '').trim();
const normalizePhone = (value = '') => clean(value).replace(/[^\d+]/g, '');
const isHttpImage = (value = '') => /^https?:\/\//i.test(clean(value));
const isInlineImage = (value = '') => /^data:image\//i.test(clean(value));

const resolveChatAgentImage = (user = {}) => {
  const candidates = CHAT_AGENT_IMAGE_FIELDS.map((field) =>
    clean(user?.[field]),
  ).filter((value) => value && !value.startsWith('blob:'));

  return (
    candidates.find(isHttpImage) ||
    candidates.find(isInlineImage) ||
    candidates[0] ||
    ''
  );
};

const encryptPhone = (value = '') => {
  const phone = clean(value);
  if (!phone || looksLikeEncryptedValue(phone)) return phone;
  return encrypt(phone);
};

const decryptPhone = (value = '') => {
  const phone = clean(value);
  if (!phone) return '';
  const decrypted = clean(decrypt(phone));
  return decrypted;
};

const escapeRegex = (value = '') =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const createHttpError = (status, code, message, details) => {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  if (details) error.details = details;
  return error;
};

export const createSalesHandoffError = () =>
  createHttpError(
    409,
    'SALES_HANDOFF_ACTIVE',
    'This conversation is currently handled by AutoSPF+ Sales.',
  );

export const assertAiMessageAllowed = async (conversationId) => {
  const id = clean(conversationId);
  if (!id) return null;

  const conversation = await ChatConversation.findOne({ conversationId: id })
    .select('conversationId status handedOffAt')
    .lean();
  if (!conversation) return null;

  const status = normalizeConversationStatus(conversation.status);
  if (status !== 'ai_handling' || conversation.handedOffAt) {
    throw createSalesHandoffError();
  }
  return conversation;
};

const resolveUserPhone = (user = {}, fallback = '') => {
  const candidates = [
    user?.phone,
    user?.phoneNumber,
    user?.contactNumber,
    user?.mobileNumber,
    user?.contactNo,
    fallback,
  ];
  for (const raw of candidates) {
    const value = looksLikeEncryptedValue(clean(raw)) ? decryptPhone(raw) : clean(raw);
    if (!value) continue;
    const validated = validateChatRegistrationPhone(value);
    return validated.ok ? validated.value : value;
  }
  return '';
};

const getCustomerSnapshot = async ({ userId, session, body = {} }) => {
  if (userId) {
    const user = await User.findById(userId)
      .select('name email phone phoneNumber contactNumber mobileNumber contactNo')
      .exec();
    return {
      customerName: clean(user?.name) || 'Customer',
      customerEmail: clean(user?.email || session?.leadEmail),
      customerPhone: resolveUserPhone(user, session?.leadPhone),
    };
  }

  return {
    customerName: clean(body.customerName || session?.leadName),
    customerEmail: clean(body.customerEmail || session?.leadEmail),
    customerPhone: clean(body.customerPhone || session?.leadPhone),
  };
};

const requireGuestContact = (snapshot = {}) => {
  const nameResult = validateNamePart(snapshot.customerName, 'name');
  const phoneResult = validateChatRegistrationPhone(snapshot.customerPhone);
  const missingFields = [];
  if (!nameResult.ok) missingFields.push('name');
  if (!phoneResult.ok) missingFields.push('phone');

  if (missingFields.length) {
    throw createHttpError(
      422,
      'SALES_CONTACT_REQUIRED',
      'Please share your name and valid Philippine mobile number before connecting to Sales.',
      { fields: missingFields },
    );
  }

  return {
    ...snapshot,
    customerName: nameResult.value,
    customerPhone: phoneResult.value,
  };
};

const resolveOwnedVehicle = async ({ vehicleId, userId }) => {
  if (!vehicleId || !userId || !mongoose.isValidObjectId(vehicleId))
    return null;
  return Vehicle.findOne({ _id: vehicleId, customer: userId }).lean();
};

const buildAiSummary = ({ session, latestCustomerMessage = '' }) => {
  const parts = [
    session?.lastVehicleLabel ? `Vehicle: ${session.lastVehicleLabel}` : '',
    session?.lastServiceInterest
      ? `Service: ${session.lastServiceInterest}`
      : '',
    session?.lastPackageInterest
      ? `Package: ${session.lastPackageInterest}`
      : '',
    session?.lastProtectionGoal ? `Goal: ${session.lastProtectionGoal}` : '',
    latestCustomerMessage
      ? `Latest request: ${clean(latestCustomerMessage)}`
      : '',
  ].filter(Boolean);
  return parts.join(' | ').slice(0, 1000);
};

const getLatestCustomerMessage = async (conversationId) =>
  ChatMessage.findOne({
    $or: [{ conversationId }, { sessionId: conversationId }],
    sender: 'user',
  })
    .sort({ createdAt: -1 })
    .lean();

const createCustomerMessageIfMissing = async ({
  conversationId,
  message,
  userId,
  senderName,
}) => {
  const text = clean(message);
  if (!text) return null;
  const latest = await getLatestCustomerMessage(conversationId);
  if (clean(latest?.message) === text) return latest;

  return ChatMessage.create({
    sessionId: conversationId,
    conversationId,
    userId: userId || undefined,
    senderId: userId || undefined,
    senderName,
    sender: 'user',
    message: text,
    metadata: { type: 'sales_handoff_initial_message' },
  });
};

export const serializeSalesConversation = (conversation = {}) => ({
  conversationId: conversation.conversationId,
  generatedSummary: conversation.generatedSummary,
  feedback: conversation.feedback,
  assignmentHistory: conversation.assignmentHistory,
  customerReadAt: conversation.customerReadAt,
  customerDeliveredAt: conversation.customerDeliveredAt,
  customerId: conversation.userId || null,
  customerName: conversation.customerName || 'Guest',
  customerEmail: conversation.customerEmail || '',
  customerPhone: decryptPhone(conversation.customerPhone),
  vehicleId: conversation.vehicleId || null,
  vehicleLabel: conversation.vehicleLabel || '',
  plateNumber: conversation.plateNumber || '',
  serviceInterest: conversation.serviceInterest || '',
  selectedServiceId: conversation.selectedServiceId || null,
  selectedServiceName: conversation.selectedServiceName || '',
  selectedVehicleType: conversation.selectedVehicleType || '',
  offeredSchedule: Array.isArray(conversation.offeredSchedule)
    ? conversation.offeredSchedule.map((slot) => ({
        date: slot.date,
        time: slot.time,
      }))
    : [],
  source: conversation.source || 'ai_chatbot',
  status: normalizeConversationStatus(conversation.status),
  assignedSalesId: conversation.assignedSalesId || null,
  assignedSalesName: conversation.assignedSalesName || '',
  lastMessage:
    conversation.lastMessage || conversation.lastMessagePreview || '',
  lastMessagePreview: conversation.lastMessagePreview || '',
  lastMessageAt: conversation.lastMessageAt,
  lastCustomerMessageAt: conversation.lastCustomerMessageAt || null,
  unreadForSales: Boolean(conversation.unreadForSales),
  unreadCount: conversation.unreadForSales ? conversation.unreadCount || 1 : 0,
  reviewStartedAt: conversation.reviewStartedAt,
  unreadForCustomer: Boolean(conversation.unreadForCustomer),
  aiSummary: conversation.aiSummary || '',
  linkedBookingId: conversation.linkedBookingId || null,
  linkedBookingReference: conversation.linkedBookingReference || '',
  resolutionReason: conversation.resolutionReason || '',
  resolvedAt: conversation.resolvedAt || null,
  internalNotes: Array.isArray(conversation.internalNotes)
    ? conversation.internalNotes.map((note) => ({
        id: note._id,
        authorId: note.authorId,
        authorName: note.authorName || 'Sales Team',
        text: note.text,
        createdAt: note.createdAt,
      }))
    : [],
  handedOffAt: conversation.handedOffAt || null,
  salesJoinedAt: conversation.salesJoinedAt || null,
  firstSalesReplyAt: conversation.firstSalesReplyAt || null,
  lastSalesMessageAt: conversation.lastSalesMessageAt || null,
  hasHumanReply: Boolean(conversation.firstSalesReplyAt || conversation.lastSalesMessageAt),
  createdAt: conversation.createdAt,
  updatedAt: conversation.updatedAt,
});

const serializeChatAgentProfile = (user, fallback = {}) => {
  const id = clean(user?._id || user?.id || fallback.id);
  const name = displayName(clean(user?.name || fallback.name));
  const role = clean(user?.role || fallback.role) || 'sales';

  const profileImage = resolveChatAgentImage(user);

  return {
    ...(id ? { _id: id, id } : {}),
    name,
    fullName: name,
    role,

    ...(profileImage
      ? {
          avatar: profileImage,
          profileImage,
          avatarUrl: profileImage,
          photoURL: profileImage,
        }
      : {}),
  };
};

const getLatestSalesMessage = (messages = []) =>
  [...messages].reverse().find((message) => message?.sender === 'sales') ||
  null;

export const getDefaultSalesAgentProfile = async () => {
  const users = await User.find({
    role: { $in: SALES_CHAT_ROLES },
    isActive: { $ne: false },
    isDeleted: { $ne: true },
    status: { $ne: 'suspended' },
  })
    .select(CHAT_AGENT_USER_FIELDS)
    .sort({ updatedAt: -1, createdAt: -1 })
    .limit(50)
    .lean();

  const ranked = users.sort((a, b) => {
    const aRole = clean(a.role) === 'sales' ? 0 : 1;
    const bRole = clean(b.role) === 'sales' ? 0 : 1;
    if (aRole !== bRole) return aRole - bRole;

    const aImage = resolveChatAgentImage(a) ? 0 : 1;
    const bImage = resolveChatAgentImage(b) ? 0 : 1;
    return aImage - bImage;
  });

  const selected = ranked[0];
  if (!selected) return null;

  const { email: _email, ...profile } = serializeChatAgentProfile(selected);
  return profile;
};

export const serializeChatConversationPayload = async (
  conversation = {},
  messages = [],
  { conversationSerializer = serializeSalesConversation } = {},
) => {
  const isCustomerPayload = conversationSerializer === serializeConversation;
  const normalizedStatus = normalizeConversationStatus(conversation.status);
  const handedOffMs = conversation.handedOffAt ? new Date(conversation.handedOffAt).getTime() : 0;
  const cycleSalesMessages = messages.filter((message) => {
    if (message?.sender !== 'sales') return false;
    if (!handedOffMs || !message.createdAt) return true;
    return new Date(message.createdAt).getTime() >= handedOffMs;
  });
  let latestSalesMessage = cycleSalesMessages[cycleSalesMessages.length - 1] || getLatestSalesMessage(messages);
  let resolvedFirstSalesAt = conversation.firstSalesReplyAt || cycleSalesMessages[0]?.createdAt || null;
  let resolvedLastSalesAt =
    conversation.lastSalesMessageAt || cycleSalesMessages[cycleSalesMessages.length - 1]?.createdAt || null;

  if (
    !resolvedLastSalesAt &&
    conversation.conversationId &&
    !['ai_handling', 'needs_sales'].includes(normalizedStatus)
  ) {
    const fallbackSales = await ChatMessage.findOne({
      $or: [
        { conversationId: conversation.conversationId },
        { sessionId: conversation.conversationId },
      ],
      sender: 'sales',
      ...(conversation.handedOffAt ? { createdAt: { $gte: conversation.handedOffAt } } : {}),
    })
      .sort({ createdAt: -1 })
      .select('createdAt senderId senderName')
      .lean();
    if (fallbackSales) {
      resolvedLastSalesAt = fallbackSales.createdAt || null;
      resolvedFirstSalesAt = resolvedFirstSalesAt || fallbackSales.createdAt || null;
      if (!latestSalesMessage) latestSalesMessage = fallbackSales;
    }
  }

  const assignedSalesId = clean(conversation.assignedSalesId);
  const exposeAssignedAgent =
    !isCustomerPayload ||
    (Boolean(assignedSalesId) && !['ai_handling', 'needs_sales'].includes(normalizedStatus));
  const lastResponderId = clean(latestSalesMessage?.senderId);
  const salesSenderIds = messages
    .filter((message) => message?.sender === 'sales')
    .map((message) => clean(message.senderId));
  const userIds = [
    ...new Set(
      [assignedSalesId, lastResponderId, ...salesSenderIds].filter((id) =>
        mongoose.isValidObjectId(id),
      ),
    ),
  ];
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds } })
        .select(CHAT_AGENT_USER_FIELDS)
        .lean()
    : [];
  const usersById = new Map(users.map((user) => [String(user._id), user]));

  const assignedSalesUser =
    exposeAssignedAgent && (assignedSalesId || clean(conversation.assignedSalesName))
      ? serializeChatAgentProfile(usersById.get(assignedSalesId), {
          id: assignedSalesId,
          name: conversation.assignedSalesName,
        })
      : null;
  const lastHumanResponder =
    latestSalesMessage && (!isCustomerPayload || exposeAssignedAgent)
      ? serializeChatAgentProfile(usersById.get(lastResponderId), {
          id: lastResponderId,
          name: latestSalesMessage.senderName,
        })
      : null;

  const serializedMessages = serializeChatMessages(messages).map((message) => {
    if (isCustomerPayload && message.metadata) {
      const {
        type,
        reason,
        bookingId,
        bookingReference,
        selectedServiceName,
        selectedVehicleType,
        offeredSchedule,
      } = message.metadata;
      message.metadata = {
        type,
        ...(reason ? { reason } : {}),
        ...(bookingId ? { bookingId } : {}),
        ...(bookingReference ? { bookingReference } : {}),
        selectedServiceName,
        selectedVehicleType,
        offeredSchedule,
      };
    }
    if (message.senderName?.includes('@')) message.senderName = '';
    if (message.sender !== 'sales') return message;
    const senderId = clean(message.senderId);
    const senderProfile = serializeChatAgentProfile(usersById.get(senderId), {
      id: senderId,
      name: message.senderName,
    });
    return {
      ...message,
      senderName: displayName(message.senderName || senderProfile.name),
      senderProfile,
      ...(senderProfile.profileImage
        ? {
            senderAvatarUrl: senderProfile.profileImage,
          }
        : {}),
    };
  });

  const hasHumanReply = Boolean(resolvedFirstSalesAt || resolvedLastSalesAt);

  return {
    conversation: {
      ...conversationSerializer(conversation),
      hasHumanReply,
      firstSalesReplyAt: resolvedFirstSalesAt,
      lastSalesMessageAt: resolvedLastSalesAt,
      ...(isCustomerPayload
        ? {
            linkedBookingId: conversation.linkedBookingId || null,
            linkedBookingReference: conversation.linkedBookingReference || '',
            resolutionReason: conversation.resolutionReason || '',
            resolvedAt: conversation.resolvedAt || null,
          }
        : {}),
      ...(exposeAssignedAgent && assignedSalesId
        ? {
            assignedSalesId,
            assignedSalesName: assignedSalesUser?.name || '',
          }
        : {}),
      ...(assignedSalesUser
        ? {
            assignedSalesUser,
            assignedStaff: assignedSalesUser,
          }
        : {}),
      ...(lastHumanResponder ? { lastHumanResponder } : {}),
    },
    messages: serializedMessages,
  };
};

export const serializeChatConversationList = async (
  conversations = [],
  { conversationSerializer = serializeSalesConversation } = {},
) => {
  const conversationIds = conversations
    .map((conversation) => clean(conversation.conversationId))
    .filter(Boolean);
  const latestSalesMessages = conversationIds.length
    ? await ChatMessage.aggregate([
        {
          $match: {
            sender: 'sales',
            $or: [
              { conversationId: { $in: conversationIds } },
              { sessionId: { $in: conversationIds } },
            ],
          },
        },
        {
          $addFields: {
            resolvedConversationId: {
              $ifNull: ['$conversationId', '$sessionId'],
            },
          },
        },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: '$resolvedConversationId',
            message: { $first: '$$ROOT' },
          },
        },
        { $replaceRoot: { newRoot: '$message' } },
        {
          $project: {
            conversationId: 1,
            sessionId: 1,
            senderId: 1,
            senderName: 1,
            createdAt: 1,
          },
        },
      ])
    : [];
  const latestSalesByConversation = new Map();
  for (const message of latestSalesMessages) {
    const conversationId = clean(message.conversationId || message.sessionId);
    if (conversationId && !latestSalesByConversation.has(conversationId)) {
      latestSalesByConversation.set(conversationId, message);
    }
  }

  const userIds = [
    ...new Set(
      [
        ...conversations.map((conversation) =>
          clean(conversation.assignedSalesId),
        ),
        ...latestSalesMessages.map((message) => clean(message.senderId)),
      ].filter((id) => mongoose.isValidObjectId(id)),
    ),
  ];
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds } })
        .select(CHAT_AGENT_USER_FIELDS)
        .lean()
    : [];
  const usersById = new Map(users.map((user) => [String(user._id), user]));

  return conversations.map((conversation) => {
    const isCustomerPayload = conversationSerializer === serializeConversation;
    const normalizedStatus = normalizeConversationStatus(conversation.status);
    const assignedSalesId = clean(conversation.assignedSalesId);
    const exposeAssignedAgent =
      !isCustomerPayload ||
      (Boolean(assignedSalesId) && !['ai_handling', 'needs_sales'].includes(normalizedStatus));
    const latestSalesMessage = latestSalesByConversation.get(
      clean(conversation.conversationId),
    );
    const handedOffMs = conversation.handedOffAt ? new Date(conversation.handedOffAt).getTime() : 0;
    const latestSalesInCycle =
      latestSalesMessage &&
      (!handedOffMs ||
        !latestSalesMessage.createdAt ||
        new Date(latestSalesMessage.createdAt).getTime() >= handedOffMs)
        ? latestSalesMessage
        : null;
    const resolvedLastSalesAt =
      conversation.lastSalesMessageAt || latestSalesInCycle?.createdAt || null;
    const resolvedFirstSalesAt =
      conversation.firstSalesReplyAt || resolvedLastSalesAt || null;
    const lastResponderId = clean(latestSalesMessage?.senderId);
    const assignedSalesUser =
      exposeAssignedAgent && (assignedSalesId || clean(conversation.assignedSalesName))
        ? serializeChatAgentProfile(usersById.get(assignedSalesId), {
            id: assignedSalesId,
            name: conversation.assignedSalesName,
          })
        : null;
    const lastHumanResponder =
      latestSalesMessage && (!isCustomerPayload || exposeAssignedAgent)
        ? serializeChatAgentProfile(usersById.get(lastResponderId), {
            id: lastResponderId,
            name: latestSalesMessage.senderName,
          })
        : null;
    return {
      ...conversationSerializer(conversation),
      hasHumanReply: Boolean(resolvedFirstSalesAt || resolvedLastSalesAt),
      firstSalesReplyAt: resolvedFirstSalesAt,
      lastSalesMessageAt: resolvedLastSalesAt,
      ...(isCustomerPayload
        ? {
            linkedBookingId: conversation.linkedBookingId || null,
            linkedBookingReference: conversation.linkedBookingReference || '',
            resolutionReason: conversation.resolutionReason || '',
            resolvedAt: conversation.resolvedAt || null,
          }
        : {}),
      ...(exposeAssignedAgent && assignedSalesId
        ? {
            assignedSalesId,
            assignedSalesName: assignedSalesUser?.name || '',
          }
        : {}),
      ...(assignedSalesUser
        ? {
            assignedSalesUser,
            assignedStaff: assignedSalesUser,
          }
        : {}),
      ...(lastHumanResponder ? { lastHumanResponder } : {}),
    };
  });
};

export const serializeCustomerChatConversationPayload = (
  conversation = {},
  messages = [],
) =>
  serializeChatConversationPayload(conversation, messages, {
    conversationSerializer: serializeConversation,
  });

export const serializeCustomerChatConversationList = (conversations = []) =>
  serializeChatConversationList(conversations, {
    conversationSerializer: serializeConversation,
  });

export const promoteConversationToSales = async ({
  conversationId,
  userId,
  guestKey,
  body = {},
  source = 'web',
}) => {
  let id = clean(conversationId);
  let conversation = id
    ? await findConversationForAccess({ conversationId: id, userId, guestKey })
    : null;

  if (!conversation && id) {
    await adoptLegacySessionAsConversation({
      legacySessionId: id,
      userId,
      guestKey,
      source,
    });
    conversation = await findConversationForAccess({
      conversationId: id,
      userId,
      guestKey,
    });
  }

  if (!conversation && id) {
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }

  if (!conversation) {
    const fresh = await createFreshConversation({
      userId,
      guestKey,
      source,
      language: body.language,
    });
    conversation = fresh.conversation;
    id = conversation.conversationId;
  }

  if (clean(body.initialMessage || body.lastMessage).length > 4000)
    throw createHttpError(400, 'INVALID_MESSAGE', 'Message too long.');
  const currentStatus = normalizeConversationStatus(conversation.status);
  if (['resolved', 'converted'].includes(currentStatus)) {
    throw createHttpError(
      409,
      'CHAT_CONVERSATION_CLOSED',
      'This conversation is closed. Start a new conversation to contact Sales.',
    );
  }

  if (currentStatus === 'unknown') throw conflict();
  if (currentStatus !== 'ai_handling') {
    return {
      ...(await getCustomerConversationMessages({
        conversationId: id,
        userId,
        guestKey,
      })),
      firstHandoff: false,
    };
  }
  const session = await ChatSession.findOne({ sessionId: id }).lean();
  const rawSnapshot = await getCustomerSnapshot({ userId, session, body });
  const snapshot = userId ? rawSnapshot : requireGuestContact(rawSnapshot);
  if (!userId) {
    await ChatSession.findOneAndUpdate(
      { sessionId: id },
      {
        $set: {
          leadName: snapshot.customerName,
          leadPhone: snapshot.customerPhone,
          leadCapturedAt: session?.leadCapturedAt || new Date(),
        },
        $setOnInsert: {
          sessionId: id,
          source,
        },
      },
      { upsert: true, new: true },
    );
  }
  const ownedVehicle = await resolveOwnedVehicle({
    vehicleId: body.vehicleId,
    userId,
  });
  const latestMessage = clean(body.initialMessage || body.lastMessage);
  const customerMessage = await createCustomerMessageIfMissing({
    conversationId: id,
    message: latestMessage,
    userId,
    senderName: snapshot.customerName,
  });
  const latestCustomer =
    customerMessage || (await getLatestCustomerMessage(id));
  const handoffMessage = await lifecycleEvent(
    id,
    'sales_handoff',
    HANDOFF_SYSTEM_MESSAGE,
  );
  const now = new Date();
  const lastMessage = clean(
    latestCustomer?.message ||
      conversation.lastMessage ||
      conversation.lastMessagePreview,
  );
  const firstHandoff = !conversation.handedOffAt;

  const updated = await ChatConversation.findOneAndUpdate(
    { conversationId: id, status: conversation.status },
    {
      $inc: { lifecycleVersion: 1 },
      $push: { assignmentHistory: { action: 'request', by: userId, at: now } },
      $unset: { generatedSummary: 1, firstSalesReplyAt: 1, lastSalesMessageAt: 1 },
      $set: {
        ...(userId ? { userId } : {}),
        ...(!userId && guestKey ? { guestKey } : {}),
        customerName: snapshot.customerName,
        customerEmail: snapshot.customerEmail,
        customerPhone: encryptPhone(snapshot.customerPhone),
        vehicleId: ownedVehicle?._id || conversation.vehicleId || undefined,
        vehicleLabel:
          clean(body.vehicleLabel) ||
          (ownedVehicle
            ? [ownedVehicle.year, ownedVehicle.make, ownedVehicle.model]
                .filter(Boolean)
                .join(' ')
            : clean(session?.lastVehicleLabel || conversation.vehicleLabel)),
        plateNumber: clean(
          body.plateNumber ||
            ownedVehicle?.plateNumber ||
            conversation.plateNumber,
        ),
        serviceInterest: clean(
          body.serviceInterest ||
            session?.lastServiceInterest ||
            conversation.serviceInterest,
        ),
        status: 'needs_sales',
        unreadCount: 1,
        handedOffAt: conversation.handedOffAt || now,
        unreadForSales: true,
        lastMessage,
        lastMessagePreview: buildConversationPreview(
          lastMessage || handoffMessage.message,
        ),
        lastMessageAt: handoffMessage.createdAt || now,
        lastCustomerMessageAt: latestCustomer?.createdAt || now,
        aiSummary: buildAiSummary({
          session,
          latestCustomerMessage: lastMessage,
        }),
      },
    },
    { new: true, runValidators: true },
  ).lean();

  if (!updated) throw conflict();
  const { messages, hasOlder } = await messagePage(id);
  const payload = await serializeCustomerChatConversationPayload(
    updated,
    messages,
  );
  return {
    ...payload,
    hasOlder,
    firstHandoff,
    conversation: { ...payload.conversation, ...snapshot },
  };
};

export const getCustomerConversationMessages = async ({
  before,
  conversationId,
  userId,
  guestKey,
}) => {
  const conversation = await findConversationForAccess({
    conversationId,
    userId,
    guestKey,
  });
  if (!conversation) {
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }

  const { messages, hasOlder } = await messagePage(conversationId, before);
  return {
    ...(await serializeCustomerChatConversationPayload(conversation, messages)),
    hasOlder,
  };
};

export const sendCustomerConversationMessage = async ({
  photo,
  clientMessageId,
  conversationId,
  userId,
  guestKey,
  message,
  senderType,
}) => {
  if (senderType && senderType !== 'customer') {
    throw createHttpError(
      400,
      'INVALID_CHAT_SENDER',
      'Customer messages must use senderType customer',
    );
  }
  const conversation = await findConversationForAccess({
    conversationId,
    userId,
    guestKey,
  });
  if (!conversation) {
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }

  const text = clean(message);
  if (!text)
    throw createHttpError(400, 'CHAT_MESSAGE_REQUIRED', 'Message is required');
  const status = normalizeConversationStatus(conversation.status);
  if (['resolved', 'converted'].includes(status)) {
    throw createHttpError(
      409,
      'CHAT_CONVERSATION_CLOSED',
      'This conversation is closed',
    );
  }
  if (
    !(photo && status === 'ai_handling') && ![
      'needs_sales',
      'in_conversation',
      'waiting_customer',
      'booking_created',
    ].includes(status)
  ) {
    throw createHttpError(
      409,
      'SALES_HANDOFF_REQUIRED',
      'Connect to Sales before sending a Sales conversation message.',
    );
  }

  if (
    text.length > 4000 ||
    (clientMessageId != null &&
      (typeof clientMessageId !== 'string' ||
        !/^[a-zA-Z0-9_.:-]{1,128}$/.test(clientMessageId)))
  ) {
    throw createHttpError(
      400,
      'INVALID_MESSAGE',
      'Invalid message or client ID.',
    );
  }
  if (clientMessageId) {
    const prior = await ChatMessage.findOne({
      sessionId: conversationId,
      sender: 'user',
      clientMessageId,
    }).select('+photoDigest').lean();
    if (prior) {
      if (
        text !== prior.message || prior.photoDigest !== photo?.digest ||
        String(prior.senderId || '') !== String(userId || '')
      )
        throw conflict();
      const payload = await serializeCustomerChatConversationPayload(
        conversation,
        [prior],
      );
      return {
        conversation: payload.conversation,
        message: payload.messages[0],
        duplicate: true,
      };
    }
  }
  const created = await ChatMessage.create({
    clientMessageId,
    sessionId: conversationId,
    conversationId,
    userId: userId || undefined,
    senderId: userId || undefined,
    senderName: conversation.customerName || 'Customer',
    sender: 'user',
    ...(photo ? {photoBytes:photo.image,photoDigest:photo.digest,metadata:{type:'vehicle_photo'}} : {}),
    message: text,
  });
  const now = created.createdAt || new Date();
  const updated = await ChatConversation.findOneAndUpdate(
    { conversationId },
    {
      ...(status === 'ai_handling' ? {} : { $inc: { unreadCount: 1 } }),
      $set: {
        status: status === 'waiting_customer' ? 'in_conversation' : status,
        unreadForSales: status !== 'ai_handling',
        lastMessage: text,
        lastMessagePreview: buildConversationPreview(text),
        lastMessageAt: now,
        lastCustomerMessageAt: now,
      },
    },
    { new: true, runValidators: true },
  ).lean();

  const payload = await serializeCustomerChatConversationPayload(updated, [
    created.toObject(),
  ]);
  return {
    conversation: payload.conversation,
    message: payload.messages[0],
  };
};

export const markCustomerConversationRead = async ({
  conversationId,
  userId,
  guestKey,
}) => {
  const conversation = await findConversationForAccess({
    conversationId,
    userId,
    guestKey,
  });
  if (!conversation) {
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }

  const updated = await ChatConversation.findOneAndUpdate(
    { conversationId },
    {
      $set: {
        unreadForCustomer: false,
        customerReadAt: new Date(),
        customerDeliveredAt: new Date(),
      },
    },
    { new: true, runValidators: true },
  ).lean();
  const payload = await serializeCustomerChatConversationPayload(updated);
  return payload.conversation;
};

const salesConversationFilter = () => ({
  $or: [
    { handedOffAt: { $exists: true, $ne: null } },
    {
      status: {
        $in: [
          'needs_sales',
          'in_conversation',
          'waiting_customer',
          'booking_created',
          'resolved',
          'converted',
        ],
      },
    },
  ],
});

const salesOwnershipFilter = (salesUser) => ({
  $or: [
    { assignedSalesId: { $exists: false } },
    { assignedSalesId: null },
    { assignedSalesId: salesUser.id },
  ],
});

export const listSalesConversations = async ({ status, search } = {}) => {
  const requestedStatus = clean(status);
  if (requestedStatus && !CANONICAL_CHAT_STATUSES.includes(requestedStatus)) {
    throw createHttpError(
      400,
      'INVALID_CHAT_STATUS',
      'Invalid conversation status',
    );
  }

  const filter = salesConversationFilter();
  if (requestedStatus) {
    const statusValues =
      requestedStatus === 'ai_handling'
        ? ['ai_handling', 'open']
        : requestedStatus === 'resolved'
          ? ['resolved', 'closed']
          : [requestedStatus];
    filter.$and = [{ status: { $in: statusValues } }];
  }

  const query = clean(search).toLowerCase();
  if (!query) {
    const rows = await ChatConversation.find(filter)
      .sort({ lastMessageAt: -1, updatedAt: -1 })
      .limit(200)
      .lean();
    return serializeChatConversationList(rows);
  }

  const allRows = await ChatConversation.find(filter)
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .lean();
  const queryVariants = new Set([query]);
  const compactPhoneQuery = query.replace(/[^\d+]/g, '');
  if (/^09\d*$/.test(compactPhoneQuery)) {
    queryVariants.add(`+63${compactPhoneQuery.slice(1)}`);
  } else if (/^\+639\d*$/.test(compactPhoneQuery)) {
    queryVariants.add(`0${compactPhoneQuery.slice(3)}`);
  }
  const matchers = [...queryVariants].map(
    (value) => new RegExp(escapeRegex(value), 'i'),
  );
  const filteredRows = allRows
    .filter((row) => {
      const displayId = row.userId
        ? `CUS-${String(row.userId).slice(-6)}`
        : `GUEST-${clean(row.conversationId).slice(0, 8)}`;
      return [
        row.customerName,
        row.customerEmail,
        decryptPhone(row.customerPhone),
        row.vehicleLabel,
        row.plateNumber,
        row.serviceInterest,
        row.lastMessage,
        row.lastMessagePreview,
        row.linkedBookingReference,
        row.conversationId,
        displayId,
        row.userId ? String(row.userId) : '',
      ].some((value) => matchers.some((matcher) => matcher.test(clean(value))));
    })
    .slice(0, 200);
  return serializeChatConversationList(filteredRows);
};

export const getSalesConversation = async (conversationId, before) => {
  const conversation = await ChatConversation.findOne({
    conversationId: clean(conversationId),
    ...salesConversationFilter(),
  }).lean();
  if (!conversation) {
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }
  const { messages, hasOlder } = await messagePage(conversationId, before);
  const payload = await serializeChatConversationPayload(
    conversation,
    messages,
  );
  // Enrich only staff detail reads. Public payloads and ordinary writes never wait for AI.
  if (!before) {
    try {
      const copilot = await salesCopilot(conversation);
      if (copilot.cursor?.id === String(messages.at(-1)?._id) || !messages.length) {
        payload.conversation.copilot = copilot;
        payload.conversation.generatedSummary = copilot.summary;
      }
    } catch (error) {
      console.warn('Sales context refresh unavailable', error.name);
    }
  }
  if (!before && conversation.userId) {
    payload.conversation.recentBookings = await Order.find({
      customer: conversation.userId,
    })
      .select('bookingDate bookingReference status invoiceId paymentStatus')
      .sort({ createdAt: -1 })
      .limit(4)
      .lean();
  }
  return {
    ...payload,
    hasOlder,
  };
};

export const deleteSalesConversation = async (conversationId, salesUser = null) => {
  const id = clean(conversationId);
  if (!id) {
    throw createHttpError(
      400,
      'CHAT_CONVERSATION_ID_REQUIRED',
      'Conversation ID is required',
    );
  }

  const enforceOwner = salesUser && salesUser.role !== 'administrator';
  const deleteFilter = enforceOwner
    ? { conversationId: id, $and: [salesConversationFilter(), salesOwnershipFilter(salesUser)] }
    : { conversationId: id, ...salesConversationFilter() };

  // Remove the parent first so no new request can discover the conversation
  // while its dependent chat records are being cleared. Linked Orders are
  // intentionally preserved; deleting an inbox thread must never delete a
  // customer booking created from it.
  const conversation = await ChatConversation.findOneAndDelete(deleteFilter).lean();
  if (!conversation) {
    if (enforceOwner) {
      const existing = await ChatConversation.findOne({
        conversationId: id,
        ...salesConversationFilter(),
      })
        .select('assignedSalesName')
        .lean();
      if (existing) {
        throw createHttpError(
          409,
          'CHAT_CONVERSATION_ASSIGNED',
          `This conversation is assigned to ${existing.assignedSalesName || 'another Sales agent'}.`,
        );
      }
    }
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }

  const [messages, sessions, notifications] = await Promise.all([
    ChatMessage.deleteMany({
      $or: [{ conversationId: id }, { sessionId: id }],
    }),
    ChatSession.deleteMany({ sessionId: id }),
    Notification.deleteMany({
      $or: [{ 'metadata.conversationId': id }, { 'metadata.sessionId': id }],
    }),
  ]);

  return {
    conversationId: id,
    customerName: conversation.customerName || 'Guest',
    linkedBookingId: conversation.linkedBookingId ? String(conversation.linkedBookingId) : null,
    linkedBookingReference: conversation.linkedBookingReference || '',
    linkedBookingPreserved: Boolean(conversation.linkedBookingId),
    deletedMessages: messages.deletedCount || 0,
    deletedSessions: sessions.deletedCount || 0,
    deletedNotifications: notifications.deletedCount || 0,
  };
};

export const sendSalesConversationMessage = async ({
  clientMessageId,
  conversationId,
  salesUser,
  message,
  senderType,
  context,
}) => {
  if (senderType && senderType !== 'sales') {
    throw createHttpError(
      400,
      'INVALID_CHAT_SENDER',
      'Sales messages must use senderType sales',
    );
  }
  const text = clean(message);
  if (!text)
    throw createHttpError(400, 'CHAT_MESSAGE_REQUIRED', 'Message is required');

  let quotedService;
  const structuredContext = {};
  if (context?.selectedServiceId) {
    if (!mongoose.isValidObjectId(context.selectedServiceId)) {
      throw createHttpError(
        400,
        'INVALID_SERVICE_ID',
        'Select a valid service.',
      );
    }
    const selectedService = await Service.findOne({
      _id: context.selectedServiceId,
      status: 'Active',
      isPublished: true,
    })
      .select('_id name packageCode billingGroup basePrice pricing prices catalogCard')
      .lean();
    if (!selectedService) {
      throw createHttpError(
        400,
        'SERVICE_NOT_AVAILABLE',
        'The selected service is not currently published.',
      );
    }
    quotedService=selectedService;
    structuredContext.selectedServiceId = selectedService._id;
    structuredContext.selectedServiceName = selectedService.name;
    structuredContext.serviceInterest = selectedService.name;
    structuredContext.selectedVehicleType = clean(context.selectedVehicleType);
  }
  if (Array.isArray(context?.offeredSchedule)) {
    const schedule = context.offeredSchedule
      .slice(0, 5)
      .map((slot) => ({
        date: clean(slot?.date),
        time: clean(slot?.time),
      }))
      .filter((slot) => /^\d{4}-\d{2}-\d{2}$/.test(slot.date) && slot.time);
    if (!schedule.length) {
      throw createHttpError(
        400,
        'INVALID_OFFERED_SCHEDULE',
        'Select at least one valid appointment time.',
      );
    }
    structuredContext.offeredSchedule = schedule;
  }

  const conversation = await ChatConversation.findOne({
    conversationId,
    ...salesConversationFilter(),
  }).lean();
  if (!conversation) {
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }
  const status = normalizeConversationStatus(conversation.status);
  if (status === 'ai_handling') {
    throw conflict('This conversation returned to AutoSPF+ AI.');
  }
  if (['resolved', 'converted'].includes(status)) {
    throw createHttpError(
      409,
      'CHAT_CONVERSATION_CLOSED',
      'Reopen the conversation before replying',
    );
  }
  const assignedSalesId = clean(conversation.assignedSalesId);
  if (assignedSalesId && assignedSalesId !== clean(salesUser.id)) {
    throw createHttpError(
      409,
      'CHAT_CONVERSATION_ASSIGNED',
      `This conversation is assigned to ${conversation.assignedSalesName || 'another Sales agent'}.`,
    );
  }
  const joinedNow = !assignedSalesId;
  if (
    text.length > 4000 ||
    (clientMessageId != null &&
      (typeof clientMessageId !== 'string' ||
        !/^[a-zA-Z0-9_.:-]{1,128}$/.test(clientMessageId)))
  ) {
    throw createHttpError(
      400,
      'INVALID_MESSAGE',
      'Invalid message or client ID.',
    );
  }
  if (clientMessageId) {
    const prior = await ChatMessage.findOne({
      sessionId: conversationId,
      sender: 'sales',
      clientMessageId,
    }).lean();
    if (prior) {
      if (
        text !== prior.message ||
        String(prior.senderId || '') !== String(salesUser.id)
      )
        throw conflict();
      const payload = await serializeChatConversationPayload(conversation, [
        prior,
      ]);
      return {
        conversation: payload.conversation,
        message: payload.messages[0],
        duplicate: true,
      };
    }
  }
  if (quotedService && context.quotedPrice != null) {
    const spf = quotedService.packageCode || quotedService.billingGroup === 'ceramic_spf' || /\bspf\s*\d/i.test(quotedService.name);
    const price = spf
      ? publishedOption(quotedService, structuredContext.selectedVehicleType, null, [])?.price
      : quotedService.basePrice;
    if (!Number.isFinite(price) || price <= 0 || price !== context.quotedPrice)
      throw conflict('The catalog price changed. Refresh Pricing before sending.');
    structuredContext.quotedPrice = price;
  }
  for (const slot of structuredContext.offeredSchedule || []) {
    if (!(await validateSlotAvailability(slot.date,slot.time)).ok) throw conflict('That time is no longer available. Refresh the schedule.');
  }
  if (joinedNow) await assignSalesConversation({ conversationId, salesUser });
  const created = await ChatMessage.create({
    clientMessageId,
    sessionId: conversationId,
    conversationId,
    sender: 'sales',
    senderId: salesUser.id,
    senderName: displayName(salesUser.name),
    message: text,
    ...(Object.keys(structuredContext).length
      ? { metadata: { type: 'sales_context', ...structuredContext } }
      : {}),
  });
  const now = created.createdAt || new Date();
  const updated = await ChatConversation.findOneAndUpdate(
    {
      conversationId,
      assignedSalesId: salesUser.id,
      status: { $nin: ['resolved', 'closed', 'converted', 'ai_handling', 'open'] },
    },
    {
      $set: {
        status:
          status === 'booking_created' ? 'booking_created' : 'in_conversation',
        unreadForCustomer: true,
        reviewStartedAt: null,
        lastMessage: text,
        lastMessagePreview: buildConversationPreview(text),
        lastMessageAt: now,
        lastSalesMessageAt: now,
        ...(!conversation.firstSalesReplyAt ? { firstSalesReplyAt: now } : {}),
        ...structuredContext,
      },
    },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) {
    await ChatMessage.deleteOne({ _id: created._id });
    throw createHttpError(
      409,
      'CHAT_CONVERSATION_CLOSED',
      'Reopen the conversation before replying',
    );
  }

  const payload = await serializeChatConversationPayload(updated, [
    created.toObject(),
  ]);
  return {
    conversation: payload.conversation,
    message: payload.messages[0],
    joinedNow,
  };
};

export const updateSalesConversationStatus = async ({
  conversationId,
  status,
  reason,
  salesUser,
}) => {
  const nextStatus = clean(status);
  if (
    ![
      'needs_sales',
      'in_conversation',
      'waiting_customer',
      'booking_created',
      'resolved',
      'converted',
    ].includes(nextStatus)
  ) {
    throw createHttpError(
      400,
      'INVALID_CHAT_STATUS',
      'Invalid Sales conversation status',
    );
  }
  if (nextStatus === 'needs_sales')
    throw conflict('Use transfer to change representatives.');
  const validReasons = [
    'booking_created',
    'question_answered',
    'customer_declined',
    'no_response',
    'duplicate_spam',
    'other',
  ];
  const resolutionReason = clean(reason);
  if (nextStatus === 'resolved' && !validReasons.includes(resolutionReason)) {
    throw createHttpError(
      400,
      'RESOLUTION_REASON_REQUIRED',
      'Select a valid resolution reason.',
    );
  }
  if (nextStatus === 'waiting_customer') {
    const currentConv = await ChatConversation.findOne({
      conversationId,
      ...salesConversationFilter(),
    })
      .select('handedOffAt firstSalesReplyAt lastSalesMessageAt assignedSalesId assignedSalesName')
      .lean();
    if (!currentConv) {
      throw createHttpError(404, 'CHAT_CONVERSATION_NOT_FOUND', 'Conversation not found');
    }
    if (String(currentConv.assignedSalesId || '') !== String(salesUser?.id || '')) {
      throw createHttpError(
        409,
        'CHAT_CONVERSATION_ASSIGNED',
        `This conversation is assigned to ${currentConv.assignedSalesName || 'another Sales agent'}.`,
      );
    }
    const hasReplied =
      Boolean(currentConv.firstSalesReplyAt || currentConv.lastSalesMessageAt) ||
      Boolean(
        await ChatMessage.exists({
          $or: [{ conversationId }, { sessionId: conversationId }],
          sender: 'sales',
          ...(currentConv.handedOffAt ? { createdAt: { $gte: currentConv.handedOffAt } } : {}),
        }),
      );
    if (!hasReplied) {
      throw conflict('Send a first reply before marking this conversation as waiting for customer.');
    }
  }
  const now = new Date();
  const updated = await ChatConversation.findOneAndUpdate(
    {
      conversationId,
      assignedSalesId: salesUser.id,
      status: {
        $in:
          nextStatus === 'in_conversation'
            ? [
                'in_conversation',
                'waiting_customer',
                'booking_created',
                'resolved',
                'closed',
              ]
            : ['in_conversation', 'waiting_customer', 'booking_created'],
      },
      $and: [salesConversationFilter(), salesOwnershipFilter(salesUser)],
    },
    {
      $set: {
        status: nextStatus,
        reviewStartedAt: null,
        unreadForCustomer: true,
        assignedSalesId: salesUser?.id,
        assignedSalesName: displayName(salesUser?.name),
        ...(nextStatus === 'resolved'
          ? {
              resolutionReason,
              resolvedAt: now,
              resolvedBy: salesUser?.id,
              unreadForSales: false,
              unreadForCustomer: true,
            }
          : {
              resolutionReason: '',
              resolvedAt: null,
              resolvedBy: null,
            }),
      },
    },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) {
    const existing = await ChatConversation.findOne({
      conversationId,
      ...salesConversationFilter(),
    })
      .select('assignedSalesName')
      .lean();
    if (existing) {
      throw createHttpError(
        409,
        'CHAT_CONVERSATION_ASSIGNED',
        `This conversation is assigned to ${existing.assignedSalesName || 'another Sales agent'}.`,
      );
    }
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }
  if (nextStatus === 'resolved') {
    await ChatMessage.create({
      sessionId: conversationId,
      conversationId,
      sender: 'system',
      senderId: salesUser?.id,
      senderName: displayName(salesUser?.name),
      message: `Conversation resolved · ${resolutionReason.replaceAll('_', ' ')}`,
      metadata: { type: 'conversation_resolved', reason: resolutionReason },
    });
  } else {
    const label =
      nextStatus === 'waiting_customer'
        ? ' is waiting for your reply.'
        : nextStatus === 'in_conversation'
          ? ' resumed the conversation.'
          : ' updated the conversation.';
    await lifecycleEvent(
      conversationId,
      nextStatus,
      displayName(salesUser.name) + label,
      salesUser,
    );
  }
  const payload = await serializeChatConversationPayload(updated);
  return payload.conversation;
};

export const assignSalesConversation = async ({
  conversationId,
  salesUser,
}) => {
  const now = new Date();
  const updated = await ChatConversation.findOneAndUpdate(
    { conversationId, status: 'needs_sales', assignedSalesId: null },
    {
      $set: {
        assignedSalesId: salesUser.id,
        assignedSalesName: displayName(salesUser.name),
        status: 'in_conversation',
        salesJoinedAt: now,
        unreadForCustomer: true,
        lastMessageAt: now,
      },
      $push: {
        assignmentHistory: {
          action: 'accept',
          by: salesUser.id,
          to: salesUser.id,
          at: now,
        },
      },
      $inc: { lifecycleVersion: 1 },
    },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) {
    const anyCurrent = await ChatConversation.findOne({ conversationId }).lean();
    if (!anyCurrent)
      throw createHttpError(
        404,
        'CHAT_CONVERSATION_NOT_FOUND',
        'Conversation not found',
      );
    if (normalizeConversationStatus(anyCurrent.status) === 'ai_handling')
      throw createHttpError(
        409,
        'CHAT_HANDOFF_WITHDRAWN',
        'The customer withdrew the Sales request and returned to AI.',
      );
    const current = await ChatConversation.findOne({
      conversationId,
      ...salesConversationFilter(),
    }).lean();
    if (!current)
      throw createHttpError(
        404,
        'CHAT_CONVERSATION_NOT_FOUND',
        'Conversation not found',
      );
    if (
      String(current.assignedSalesId) !== salesUser.id ||
      ['closed', 'resolved', 'converted'].includes(current.status)
    )
      throw createHttpError(
        409,
        'CHAT_CONVERSATION_ASSIGNED',
        'This conversation is no longer available.',
      );
    return (await serializeChatConversationPayload(current)).conversation;
  }
  await lifecycleEvent(
    conversationId,
    'sales_joined',
    SALES_JOINED_SYSTEM_MESSAGE,
    salesUser,
  );
  return (await serializeChatConversationPayload(updated)).conversation;
};

export const linkSalesConversationBooking = async ({
  conversationId,
  bookingId,
  salesUser,
}) => {
  const normalizedBookingId = clean(bookingId);
  if (!mongoose.isValidObjectId(normalizedBookingId)) {
    throw createHttpError(
      400,
      'INVALID_BOOKING_ID',
      'A valid booking ID is required.',
    );
  }
  const conversation = await ChatConversation.findOne({
    conversationId,
    ...salesConversationFilter(),
  }).lean();
  if (!conversation) {
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }
  if (normalizeConversationStatus(conversation.status) === 'ai_handling') {
    throw conflict('This conversation returned to AutoSPF+ AI.');
  }
  if (
    conversation.assignedSalesId &&
    clean(conversation.assignedSalesId) !== clean(salesUser?.id)
  ) {
    throw createHttpError(
      409,
      'CHAT_CONVERSATION_ASSIGNED',
      `This conversation is assigned to ${conversation.assignedSalesName || 'another Sales agent'}.`,
    );
  }
  if (conversation.linkedBookingId) {
    if (clean(conversation.linkedBookingId) !== normalizedBookingId) {
      throw createHttpError(
        409,
        'CHAT_BOOKING_ALREADY_LINKED',
        'A booking is already linked to this conversation.',
      );
    }
    const payload = await serializeChatConversationPayload(conversation);
    return payload.conversation;
  }
  const booking = await Order.findById(normalizedBookingId)
    .select('_id customer bookingReference orderNumber bookingDate bookingTime')
    .lean();
  if (!booking) {
    throw createHttpError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  }
  if (
    conversation.userId &&
    clean(booking.customer) !== clean(conversation.userId)
  ) {
    throw createHttpError(
      403,
      'BOOKING_CUSTOMER_MISMATCH',
      'Booking does not belong to this conversation customer.',
    );
  }
  const reference = clean(booking.bookingReference || booking.orderNumber);
  const bookingMessage = `Booking ${reference || normalizedBookingId} created for ${booking.bookingDate} at ${booking.bookingTime}.`;
  const bookingActivityAt = new Date();
  const updated = await ChatConversation.findOneAndUpdate(
    {
      conversationId,
      $and: [
        salesConversationFilter(),
        salesOwnershipFilter(salesUser),
        {
          $or: [
            { linkedBookingId: { $exists: false } },
            { linkedBookingId: null },
            { linkedBookingId: booking._id },
          ],
        },
      ],
    },
    {
      $set: {
        status: 'booking_created',
        linkedBookingId: booking._id,
        linkedBookingReference: reference,
        assignedSalesId: salesUser?.id,
        assignedSalesName: displayName(salesUser?.name),
        unreadForCustomer: true,
        unreadForSales: false,
        lastMessage: bookingMessage,
        lastMessagePreview: buildConversationPreview(bookingMessage),
        lastMessageAt: bookingActivityAt,
      },
    },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) {
    throw createHttpError(
      409,
      'CHAT_BOOKING_ALREADY_LINKED',
      'A booking is already linked to this conversation.',
    );
  }
  await ChatMessage.create({
    sessionId: conversationId,
    conversationId,
    sender: 'system',
    senderId: salesUser?.id,
    senderName: displayName(salesUser?.name),
    message: bookingMessage,
    metadata: {
      type: 'booking_created',
      bookingId: normalizedBookingId,
      bookingReference: reference,
    },
  });
  const payload = await serializeChatConversationPayload(updated);
  return payload.conversation;
};

export const markSalesConversationRead = async (conversationId, salesUser) => {
  const updated = await ChatConversation.findOneAndUpdate(
    {
      conversationId,
      assignedSalesId: salesUser.id,
      ...salesConversationFilter(),
    },
    {
      $set: {
        unreadForSales: false,
        salesReadAt: new Date(),
        unreadCount: 0,
        salesDeliveredAt: new Date(),
      },
    },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) {
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }
  const payload = await serializeChatConversationPayload(updated);
  return payload.conversation;
};

export const addSalesConversationNote = async ({
  conversationId,
  salesUser,
  text,
}) => {
  const note = clean(text);
  if (!note)
    throw createHttpError(400, 'CHAT_NOTE_REQUIRED', 'Note is required.');
  if (note.length > 2000)
    throw createHttpError(
      400,
      'CHAT_NOTE_TOO_LONG',
      'Note must be 2,000 characters or fewer.',
    );
  const updated = await ChatConversation.findOneAndUpdate(
    {
      conversationId,
      $and: [salesConversationFilter(), salesOwnershipFilter(salesUser)],
    },
    {
      $push: {
        internalNotes: {
          authorId: salesUser.id,
          authorName: salesUser.name || salesUser.email || 'Sales Team',
          text: note,
          createdAt: new Date(),
        },
      },
    },
    { new: true, runValidators: true },
  ).lean();
  if (!updated) {
    const existing = await ChatConversation.findOne({
      conversationId,
      ...salesConversationFilter(),
    })
      .select('assignedSalesName')
      .lean();
    if (existing)
      throw createHttpError(
        409,
        'CHAT_CONVERSATION_ASSIGNED',
        `This conversation is assigned to ${existing.assignedSalesName || 'another Sales agent'}.`,
      );
    throw createHttpError(
      404,
      'CHAT_CONVERSATION_NOT_FOUND',
      'Conversation not found',
    );
  }
  const payload = await serializeChatConversationPayload(updated);
  return payload.conversation;
};
