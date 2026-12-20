import User from '../models/user.model.js';
import ChatConversation from '../models/chatConversation.model.js';
import ChatMessage from '../models/chatMessage.model.js';
import {
  assist,
  conflict,
  displayName,
  missing,
  notifyChat,
  requireCustomerThread,
  staffFilter,
  transition,
  withChatWrite,
} from '../services/chatLifecycle.service.js';
import {
  assignSalesConversation,
  addSalesConversationNote,
  deleteSalesConversation,
  getCustomerConversationMessages,
  getSalesConversation,
  linkSalesConversationBooking,
  listSalesConversations,
  markCustomerConversationRead,
  markSalesConversationRead,
  promoteConversationToSales,
  sendCustomerConversationMessage,
  sendSalesConversationMessage,
  updateSalesConversationStatus,
} from '../services/chatSalesHandoff.service.js';
import { getIO } from '../utils/socket.utils.js';

const clean = (value = '') => String(value || '').trim();
const isCustomerActor = (user) => !user?.id || user.role === 'customer';

const sendKnownError = (res, error, next) => {
  if (error?.status && error?.code) {
    return res.status(error.status).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }
  return next(error);
};

async function includePresence(result) {
  if (result.conversation?.status !== 'needs_sales') return;
  const {getIO}=await import('../utils/socket.utils.js');
  let io;
  try { io=getIO(); } catch { return; }
  // Connection is not availability. Only a confirmed empty room supports
  // an offline notice. Absence of a socket adapter gives no estimate.
  try {
    const staff=await io.in('support:staff:all').fetchSockets();
    result.conversation.staffConnected=staff.length>0;
  } catch { /* Presence unavailable. The request is still queued. */ }
}

function publish(id, event, key) {
  notifyChat(id, event, key).catch((error) =>
    console.warn('Chat notification failed', error.code || error.name),
  );
}
async function summarize(id, version) {
  const row = await ChatConversation.findOne({
    conversationId: id,
    lifecycleVersion: version,
  }).lean();
  if (!row) return;
  const generatedSummary = await assist(row, 'summary');
  await ChatConversation.updateOne(
    { conversationId: id, handedOffAt: row.handedOffAt },
    { $set: { generatedSummary } },
  );
  publish(id, 'summary');
}
async function acknowledgeDelivery(req, staff) {
  const conversationId = req.params.conversationId;
  const role = staff ? 'sales' : 'customer';
  const field = role + 'DeliveredAt';
  const query = { conversationId, _id: req.body.messageId };
  if (typeof query._id !== 'string' || !/^[a-f0-9]{24}$/i.test(query._id)) throw missing();
  const last = await ChatMessage.findOne(query).select('createdAt').lean();
  if (!last) throw missing();
  const result = await ChatConversation.updateOne(
    {
      conversationId,
      ...(staff ? { assignedSalesId: req.user.id } : {}),
      $or: [{ [field]: null }, { [field]: { $lt: last.createdAt } }],
    },
    { $max: { [field]: last.createdAt } },
    { timestamps: false },
  );
  if (result.modifiedCount) publish(conversationId, 'delivered');
}
async function write(req, work) {
  if (isCustomerActor(req.user))
    await requireCustomerThread(req.params.conversationId, req.user, req.body?.guestKey);
  return withChatWrite(req.params.conversationId, async (row) => {
    if (req.path.endsWith('/read') && req.body?.messageId) {
      const latest = await ChatMessage.findOne({
        conversationId: req.params.conversationId,
      })
        .sort({ createdAt: -1, _id: -1 })
        .select('_id')
        .lean();
      if (String(latest?._id) !== req.body.messageId) throw conflict();
    }
    if (
      req.user &&
      req.user.role !== 'customer' &&
      row.assignedSalesId &&
      String(row.assignedSalesId) !== String(req.user.id)
    ) {
      throw Object.assign(conflict('This conversation belongs to another representative.'), {
        code: 'CHAT_CONVERSATION_ASSIGNED',
      });
    }
    return work(row);
  });
}

export const lifecycle = async (req, res, next, staff = false) => {
  const id = req.params.conversationId;
  const action = staff ? (req.path.endsWith('/review') ? 'review' : 'transfer') : req.params.action;
  const body = req.body || {};
  try {
    if (!staff) {
      if (!['continue', 'cancel', 'reopen', 'feedback'].includes(action)) throw missing();
      await requireCustomerThread(id, req.user, body.guestKey);
    }
    const row = await transition(id, req.user, action, body);
    publish(
      id,
      action,
      ['transfer', 'reopen', 'review'].includes(action) ? row.lifecycleVersion : undefined,
    );
    res.json({ success: true });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const agents = async (req, res, next) => {
  try {
    const users = await User.find(staffFilter()).select('name role').sort({ name: 1 }).lean();
    res.json({
      agents: users.map((user) => ({
        id: user._id,
        name: displayName(user.name),
        role: user.role,
      })),
    });
  } catch (error) {
    next(error);
  }
};

export const assistantTool = async (req, res, next) => {
  try {
    const row = await ChatConversation.findOne({
      conversationId: req.params.conversationId,
      handedOffAt: { $ne: null },
    }).lean();
    if (!row) throw missing();
    if (String(row.assignedSalesId) !== String(req.user.id))
      throw conflict('Accept this conversation first.');
    const text = await assist(row, req.body?.tool, req.body?.draft);
    res.json({ text });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const vote = async (req, res, next) => {
  try {
    const { conversationId, messageId } = req.params;
    await requireCustomerThread(conversationId, req.user, req.body?.guestKey);
    if (typeof req.body?.helpful !== 'boolean' || !/^[a-f0-9]{24}$/i.test(messageId)) throw missing();
    if (
      !(
        await ChatMessage.updateOne(
          { conversationId, _id: messageId, sender: 'assistant' },
          { $set: { helpful: req.body.helpful } },
        )
      ).matchedCount
    )
      throw missing();
    publish(conversationId, 'vote');
    res.json({ success: true });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const handoffConversation = async (req, res, next) => {
  try {
    if (!isCustomerActor(req.user)) {
      return res.status(403).json({
        success: false,
        code: 'CUSTOMER_CHAT_ACCESS_REQUIRED',
        message: 'Use the Sales conversation endpoints for staff messages.',
      });
    }
    const conversationId = clean(req.body?.conversationId || req.body?.sessionId);
    const guestKey = clean(req.body?.guestKey);
    if (!req.user?.id && !guestKey) {
      return res.status(400).json({
        success: false,
        code: 'GUEST_KEY_REQUIRED',
        message: 'Missing guestKey',
      });
    }

    if (conversationId) await requireCustomerThread(conversationId, req.user, guestKey);
    const promote = () =>
      promoteConversationToSales({
        conversationId,
        userId: req.user?.id,
        guestKey,
        body: req.body || {},
        source: clean(req.body?.source) || 'web',
      });

    const result = conversationId ? await withChatWrite(conversationId, promote) : await promote();
    if (result.firstHandoff) {
      const { conversationId: id, lifecycleVersion } = result.conversation;
      publish(id, 'handoff', lifecycleVersion);
      summarize(id, lifecycleVersion).catch((error) => {
        if (error.status !== 409) console.warn('Summary unavailable', error.name);
      });
    }

    await includePresence(result);
    return res.status(result.firstHandoff ? 201 : 200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const getCustomerMessages = async (req, res, next) => {
  try {
    if (!isCustomerActor(req.user)) {
      return res.status(403).json({
        success: false,
        code: 'CUSTOMER_CHAT_ACCESS_REQUIRED',
        message: 'Use the Sales conversation endpoints for staff access.',
      });
    }
    const guestKey = clean(req.query?.guestKey);
    if (!req.user?.id && !guestKey) {
      return res.status(400).json({
        success: false,
        code: 'GUEST_KEY_REQUIRED',
        message: 'Missing guestKey',
      });
    }
    const result = await getCustomerConversationMessages({
      before: req.query.before,
      conversationId: clean(req.params.conversationId),
      userId: req.user?.id,
      guestKey,
    });
    await includePresence(result);
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const postCustomerMessage = async (req, res, next) => {
  try {
    if (!isCustomerActor(req.user)) {
      return res.status(403).json({
        success: false,
        code: 'CUSTOMER_CHAT_ACCESS_REQUIRED',
        message: 'Use the Sales conversation endpoints for staff messages.',
      });
    }
    const guestKey = clean(req.body?.guestKey);
    if (!req.user?.id && !guestKey) {
      return res.status(400).json({
        success: false,
        code: 'GUEST_KEY_REQUIRED',
        message: 'Missing guestKey',
      });
    }
    const result = await write(req, () =>
      sendCustomerConversationMessage({
        clientMessageId: req.body?.clientMessageId,
        conversationId: clean(req.params.conversationId),
        userId: req.user?.id,
        guestKey,
        message: req.body?.message,
        senderType: req.body?.senderType,
        context: req.body?.context,
      }),
    );
    if (!result.duplicate) publish(req.params.conversationId, 'customer', result.message.id);
    return res.status(201).json({ success: true, ...result });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const readCustomerConversation = async (req, res, next) => {
  try {
    if (!isCustomerActor(req.user)) {
      return res.status(403).json({
        success: false,
        code: 'CUSTOMER_CHAT_ACCESS_REQUIRED',
        message: 'Use the Sales conversation endpoints for staff access.',
      });
    }
    const guestKey = clean(req.body?.guestKey);
    if (!req.user?.id && !guestKey) {
      return res.status(400).json({
        success: false,
        code: 'GUEST_KEY_REQUIRED',
        message: 'Missing guestKey',
      });
    }
    if (req.body?.messageId) {
      await requireCustomerThread(req.params.conversationId, req.user, req.body.guestKey);
      if (req.body.deliveredOnly) {
        await acknowledgeDelivery(req, false);
        return res.json({ success: true });
      }
    }
    const conversation = await write(req, () =>
      markCustomerConversationRead({
        conversationId: clean(req.params.conversationId),
        userId: req.user?.id,
        guestKey,
      }),
    );
    publish(req.params.conversationId, 'read');
    return res.json({ success: true, conversation });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const getSalesConversations = async (req, res, next) => {
  try {
    const conversations = await listSalesConversations({
      status: req.query?.status,
      search: req.query?.search,
    });
    return res.json({ success: true, conversations });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const getSalesConversationDetail = async (req, res, next) => {
  try {
    const result = await getSalesConversation(clean(req.params.conversationId), req.query.before);
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const removeSalesConversation = async (req, res, next) => {
  try {
    const result = await write(req, () => deleteSalesConversation(clean(req.params.conversationId)));
    publish(req.params.conversationId, 'delete');
    try {
      getIO()
        .to('realtime:staff')
        .emit('db_change', {
          collection: 'chatconversations',
          operationType: 'delete',
          documentKey: { conversationId: result.conversationId },
        });
    } catch {
      // HTTP deletion remains authoritative when Socket.IO is unavailable.
    }
    return res.json({
      success: true,
      message: 'Conversation deleted successfully.',
      ...result,
    });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const postSalesMessage = async (req, res, next) => {
  try {
    const result = await write(req, () =>
      sendSalesConversationMessage({
        clientMessageId: req.body?.clientMessageId,
        context: req.body?.context,
        conversationId: clean(req.params.conversationId),
        salesUser: req.user,
        message: req.body?.message,
        senderType: req.body?.senderType,
      }),
    );
    if (!result.duplicate) publish(req.params.conversationId, 'sales', result.message.id);
    return res.status(201).json({ success: true, ...result });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const patchSalesConversationStatus = async (req, res, next) => {
  try {
    const conversation = await write(req, () =>
      updateSalesConversationStatus({
        conversationId: clean(req.params.conversationId),
        status: req.body?.status,
        reason: req.body?.reason,
        salesUser: req.user,
      }),
    );
    publish(req.params.conversationId, conversation.status, conversation.updatedAt?.getTime());
    return res.json({ success: true, conversation });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const linkSalesBooking = async (req, res, next) => {
  try {
    const conversation = await write(req, () =>
      linkSalesConversationBooking({
        conversationId: clean(req.params.conversationId),
        bookingId: req.body?.bookingId,
        salesUser: req.user,
      }),
    );
    publish(req.params.conversationId, 'booking_created', conversation.updatedAt?.getTime());
    return res.json({ success: true, conversation });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const assignSalesConversationToCurrentUser = async (req, res, next) => {
  try {
    const conversation = await write(req, () =>
      assignSalesConversation({
        conversationId: clean(req.params.conversationId),
        salesUser: req.user,
      }),
    );
    publish(req.params.conversationId, 'assigned', conversation.updatedAt?.getTime());
    return res.json({ success: true, conversation });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const readSalesConversation = async (req, res, next) => {
  try {
    if (req.body?.messageId) {
      if (req.body.deliveredOnly) {
        await acknowledgeDelivery(req, true);
        return res.json({ success: true });
      }
    }
    const conversation = await write(req, () =>
      markSalesConversationRead(clean(req.params.conversationId), req.user),
    );
    publish(req.params.conversationId, 'read');
    return res.json({ success: true, conversation });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};

export const postSalesNote = async (req, res, next) => {
  try {
    const conversation = await write(req, () =>
      addSalesConversationNote({
        conversationId: clean(req.params.conversationId),
        salesUser: req.user,
        text: req.body?.text,
      }),
    );

    return res.status(201).json({ success: true, conversation });
  } catch (error) {
    return sendKnownError(res, error, next);
  }
};
