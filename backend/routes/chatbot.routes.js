import {welcomeActions} from '../services/chatCustomerAnswers.service.js';
import { postPhoto, readPhoto, receivePhoto } from '../controllers/chatMedia.controller.js';
import rateLimit from 'express-rate-limit';
import { requireCustomerThread } from '../services/chatLifecycle.service.js';
import {
  agents,
  assistantTool,
  lifecycle,
  vote,
} from '../controllers/chatSales.controller.js';
import express from 'express';
import {
  authenticate,
  authorize,
  optionalAuthenticate,
} from '../middleware/auth.middleware.js';
import { BOOKING_MANAGER_ROLES } from '../constants/roles.js';
import { enforceAnonymousChatOnboarding } from '../middleware/systemLifecycle.middleware.js';
import {
  startSession,
  listConversations,
  createConversation,
  getConversation,
  saveLead,
  sendMessage,
  sendMessageStream,
  stopReply,
  verifyPublicTracker,
  getPublicTracker,
} from '../controllers/chatbot.controller.js';
import {
  assignSalesConversationToCurrentUser,
  getCustomerMessages,
  getSalesConversationDetail,
  getSalesConversations,
  handoffConversation,
  linkSalesBooking,
  patchSalesConversationStatus,
  postCustomerMessage,
  postSalesMessage,
  postSalesNote,
  readCustomerConversation,
  readSalesConversation,
  removeSalesConversation,
} from '../controllers/chatSales.controller.js';

const router = express.Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const key = req.body?.guestKey ?? req.query.guestKey;
  if (key !== undefined && (typeof key !== 'string' || key.length > 256))
    return res
      .status(400)
      .json({ success: false, message: 'Invalid guest key' });
  next();
});

const authenticateIfTokenPresent = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return next();
  return authenticate(req, res, next);
};

router.use((req, res, next) =>
  req.headers.authorization
    ? authenticateIfTokenPresent(req, res, next)
    : optionalAuthenticate(req, res, next),
);
router.use(
  rateLimit({
    windowMs: 60000,
    limit: 240,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);
router.use(
  ['/session', '/lead', '/message', '/tracker/verify'],
  async (req, res, next) => {
    const id = req.body?.conversationId || req.body?.sessionId;
    if (!id) return next();
    try {
      await requireCustomerThread(id, req.user, req.body.guestKey);
      next();
    } catch (error) {
      if (error.status)
        return res
          .status(error.status)
          .json({ success: false, code: error.code, message: error.message });
      next(error);
    }
  },
);

const requireSalesChatAccess = [
  (req, res, next) => (req.user ? next() : authenticate(req, res, next)),
  authorize(...BOOKING_MANAGER_ROLES),
];

router.post('/conversations/:conversationId/photos', rateLimit({windowMs:60000,limit:12}),receivePhoto,postPhoto);
router.post('/conversations/:conversationId/photos/:messageId',readPhoto);
router.post('/sales/conversations/:conversationId/photos/:messageId',...requireSalesChatAccess,readPhoto);
router.post('/message/stop',stopReply);
router.get('/welcome-actions',welcomeActions);

router.get('/sales/agents', ...requireSalesChatAccess, agents);
router.post(
  [
    '/sales/conversations/:conversationId/transfer',
    '/sales/conversations/:conversationId/review',
  ],
  ...requireSalesChatAccess,
  (req, res, next) => lifecycle(req, res, next, true),
);
router.post(
  '/sales/conversations/:conversationId/assist',
  ...requireSalesChatAccess,
  rateLimit({ windowMs: 60000, limit: 15 }),
  assistantTool,
);
router.patch('/conversations/:conversationId/messages/:messageId/vote', vote);
router.post('/conversations/:conversationId/actions/:action', lifecycle);

router.get(
  '/sales/conversations',
  ...requireSalesChatAccess,
  getSalesConversations,
);
router.get(
  '/sales/conversations/:conversationId',
  ...requireSalesChatAccess,
  getSalesConversationDetail,
);
router.delete(
  '/sales/conversations/:conversationId',
  ...requireSalesChatAccess,
  removeSalesConversation,
);
router.post(
  '/sales/conversations/:conversationId/messages',
  ...requireSalesChatAccess,
  postSalesMessage,
);
router.patch(
  '/sales/conversations/:conversationId/status',
  ...requireSalesChatAccess,
  patchSalesConversationStatus,
);
router.patch(
  '/sales/conversations/:conversationId/assign',
  ...requireSalesChatAccess,
  assignSalesConversationToCurrentUser,
);
router.patch(
  '/sales/conversations/:conversationId/read',
  ...requireSalesChatAccess,
  readSalesConversation,
);
router.post(
  '/sales/conversations/:conversationId/booking',
  ...requireSalesChatAccess,
  linkSalesBooking,
);
router.post(
  '/sales/conversations/:conversationId/notes',
  ...requireSalesChatAccess,
  postSalesNote,
);

router.get('/conversations', listConversations);
router.post(
  '/conversations',
  enforceAnonymousChatOnboarding,
  createConversation,
);
router.get('/conversations/:conversationId/messages', getCustomerMessages);
router.post(
  '/conversations/:conversationId/messages',
  enforceAnonymousChatOnboarding,
  postCustomerMessage,
);
router.patch('/conversations/:conversationId/read', readCustomerConversation);
router.get('/conversations/:conversationId', getConversation);
router.post('/session', enforceAnonymousChatOnboarding, startSession);
router.post('/lead', enforceAnonymousChatOnboarding, saveLead);
router.post('/tracker/verify', verifyPublicTracker);
router.get('/tracker/:token', getPublicTracker);
router.post(
  '/message/stream',
  enforceAnonymousChatOnboarding,
  sendMessageStream,
);
router.post('/message', enforceAnonymousChatOnboarding, sendMessage);
router.post('/handoff', handoffConversation);

export default router;
