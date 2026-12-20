import multer from 'multer';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import ChatConversation from '../models/chatConversation.model.js';
import ChatMessage from '../models/chatMessage.model.js';
import {
  requireCustomerThread,
  withChatWrite,
  conflict,
  missing,
  notifyChat,
} from '../services/chatLifecycle.service.js';
import { sendCustomerConversationMessage } from '../services/chatSalesHandoff.service.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 1,
    fileSize: 5 * 1024 * 1024,
    fields: 3,
    fieldSize: 16000,
  },
}).single('photo');
export function receivePhoto(req, res, next) {
  upload(req, res, (error) => {
    if (error)
      return res
        .status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
        .json({ message: 'Choose one JPEG, PNG or WebP photo up to 5 MB.' });
    next();
  });
}
function fail(res, error, next) {
  if (error.status && error.code)
    return res.status(error.status).json({ message: error.message, code: error.code });
  next(error);
}
export async function postPhoto(req, res, next) {
  const id = req.params.conversationId;
  try {
    await requireCustomerThread(id, req.user, req.body.guestKey);
    const { clientMessageId, caption = '' } = req.body;
    if (
      typeof clientMessageId !== 'string' ||
      !/^[\w.:-]{8,128}$/.test(clientMessageId) ||
      typeof caption !== 'string' ||
      caption.length > 4000 ||
      !req.file
    )
      return res.status(400).json({ message: 'Invalid photo message.' });
    let image;
    try {
      const source = sharp(req.file.buffer, { limitInputPixels: 32000000, failOn: 'warning' });
      const meta = await source.metadata();
      if (
        !['jpeg', 'png', 'webp'].includes(meta.format) ||
        meta.pages > 1 ||
        req.file.mimetype !== 'image/' + meta.format
      )
        throw new Error();
      // Re-encode only decoded pixels. Drop GPS, EXIF, filenames and trailing data.
      image = await source
        .rotate()
        .resize(1440, 1440, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
    } catch {
      return res.status(415).json({ message: 'Choose a valid JPEG, PNG or WebP photo up to 32 megapixels.' });
    }
    const digest = createHash('sha256').update(image).digest('hex');
    const result = await withChatWrite(id, async (row) => {
      await requireCustomerThread(id, req.user, req.body.guestKey);
      if (
        ![
          'open',
          'ai_handling',
          'needs_sales',
          'in_conversation',
          'waiting_customer',
          'booking_created',
        ].includes(row.status)
      )
        throw conflict();
      const result = await sendCustomerConversationMessage({
        conversationId: id,
        userId: req.user?.id,
        guestKey: req.body.guestKey,
        clientMessageId,
        message: caption.trim() || 'Vehicle photo',
        photo: { image, digest },
      });
      return { ...result, sales: !!row.handedOffAt };
    });
    if (!result.duplicate)
      notifyChat(id, 'customer', result.sales ? result.message.id : null).catch((e) =>
        console.warn('Photo notification failed', e.name),
      );
    res.status(result.duplicate ? 200 : 201).json({ message: result.message });
  } catch (e) {
    fail(res, e, next);
  }
}

// Use an authenticated request instead of a permanent URL or a query-string secret.
export async function readPhoto(req, res, next) {
  const { conversationId: id, messageId } = req.params;
  try {
    if (!/^[a-f0-9]{24}$/i.test(messageId)) throw missing();
    if (req.path.startsWith('/sales/')) {
      const assigned = await ChatConversation.exists({
        conversationId: id,
        handedOffAt: { $ne: null },
        assignedSalesId: req.user.id,
      });
      if (!assigned) throw missing();
    } else await requireCustomerThread(id, req.user, req.body?.guestKey);
    const message = await ChatMessage.findOne({
      conversationId: id,
      _id: messageId,
      'metadata.type': 'vehicle_photo',
    }).select('+photoBytes');
    if (!message?.photoBytes) throw missing();
    res.json({ image: 'data:image/jpeg;base64,' + message.photoBytes.toString('base64') });
  } catch (e) {
    fail(res, e, next);
  }
}
