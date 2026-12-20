import { Completions } from 'groq-sdk/resources/chat/completions';
import axios from 'axios';
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { config } from '../config/environment.js';
import {
  STAFF_2FA_AUTH_LEVEL,
  requiresStaffTwoFactor,
} from '../constants/roles.js';
import {
  handleSocketMessage,
  handleSocketStreamingMessage,
} from '../controllers/chatbot.controller.js';
import errorHandler from '../middleware/errorHandler.middleware.js';
import ChatConversation from '../models/chatConversation.model.js';
import ChatMessage from '../models/chatMessage.model.js';
import ChatSession from '../models/chatSession.model.js';
import Notification from '../models/notification.model.js';
import User from '../models/user.model.js';
import chatRoutes from '../routes/chatbot.routes.js';

let mongo;
let server;
let baseUrl;

const jsonRequest = async (path, options = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
};

const tokenFor = (user) =>
  jwt.sign(
    {
      id: user._id.toString(),
      role: user.role,
      email: user.email,
      name: user.name,
      ...(requiresStaffTwoFactor(user.role)
        ? { authLevel: STAFF_2FA_AUTH_LEVEL }
        : {}),
      ...(user.role === 'customer' ? { otpVerified: true } : {}),
    },
    config.jwtSecret,
    { expiresIn: '1h' },
  );

const seedGuestConversation = async ({
  conversationId = 'guest-conversation',
  guestKey = 'guest-secret',
  withContact = true,
} = {}) => {
  await ChatConversation.create({
    conversationId,
    guestKey,
    status: 'ai_handling',
    source: 'web',
    lastMessagePreview: 'Can I talk to sales?',
  });
  await ChatSession.create({
    sessionId: conversationId,
    ...(withContact
      ? {
          leadName: 'Guest Customer',
          leadPhone: '09171234567',
        }
      : {}),
    lastVehicleLabel: '2024 Toyota Fortuner',
    lastServiceInterest: 'Ceramic coating',
  });
  await ChatMessage.create({
    sessionId: conversationId,
    conversationId,
    sender: 'user',
    message: 'Can I talk to sales?',
  });
  return { conversationId, guestKey };
};

before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: {
      downloadDir: `${process.cwd()}/.mongodb-binaries`,
      version: '7.0.14',
    },
  });
  await mongoose.connect(mongo.getUri('autospf-chat-sales-test'));

  const app = express();
  app.use(express.json());
  app.use('/api/chat', chatRoutes);
  app.use(errorHandler);
  server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

beforeEach(async () => {
  await mongoose.connection.db.dropDatabase();
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('guest handoff and messages require the exact guest key', async () => {
  const { conversationId, guestKey } = await seedGuestConversation();

  const missing = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages`,
  );
  assert.equal(missing.response.status, 400);
  assert.equal(missing.body.code, 'GUEST_KEY_REQUIRED');

  const wrong = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages?guestKey=wrong-key`,
  );
  assert.equal(wrong.response.status, 404);

  const handoffWrong = await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({
      conversationId,
      guestKey: 'wrong-key',
      lastMessage: 'Can I talk to sales?',
    }),
  });
  assert.equal(handoffWrong.response.status, 404);

  const handoff = await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({
      conversationId,
      guestKey,
      lastMessage: 'Can I talk to sales?',
    }),
  });
  assert.equal(handoff.response.status, 201);
  assert.equal(handoff.body.conversation.status, 'needs_sales');
  assert.equal(handoff.body.conversation.customerPhone, '+639171234567');
  assert.equal(
    handoff.body.messages.find(
      (message) => message.metadata?.type === 'sales_handoff',
    )?.message,
    'Chat was escalated from AutoSPF+ AI to Sales.',
  );

  const stored = await ChatConversation.findOne({ conversationId }).lean();
  assert.notEqual(stored.customerPhone, '09171234567');
  assert.match(stored.customerPhone, /^[0-9a-f]{32}:/i);

  const retry = await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({
      conversationId,
      guestKey,
      lastMessage: 'Can I talk to sales?',
    }),
  });
  assert.equal(retry.response.status, 200);
  const handoffMessages = await ChatMessage.countDocuments({
    conversationId,
    'metadata.type': 'sales_handoff',
  });
  assert.equal(handoffMessages, 1);

  const spoofed = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        guestKey,
        senderType: 'sales',
        message: 'Spoofed reply',
      }),
    },
  );
  assert.equal(spoofed.response.status, 400);
  assert.equal(spoofed.body.code, 'INVALID_CHAT_SENDER');

  const customerMessage = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        guestKey,
        senderType: 'customer',
        message: 'My preferred date is Friday.',
      }),
    },
  );
  assert.equal(customerMessage.response.status, 201);
  assert.equal(customerMessage.body.message.senderType, 'customer');

  const wrongWrite = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        guestKey: 'wrong-key',
        message: 'This must not be saved.',
      }),
    },
  );
  assert.equal(wrongWrite.response.status, 404);
});

test('guest handoff requires valid contact details and saves them to the session', async () => {
  const { conversationId, guestKey } = await seedGuestConversation({
    conversationId: 'guest-contact-required',
    withContact: false,
  });

  const missing = await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({ conversationId, guestKey }),
  });
  assert.equal(missing.response.status, 422);
  assert.equal(missing.body.code, 'SALES_CONTACT_REQUIRED');
  assert.deepEqual(missing.body.details.fields, ['name', 'phone']);

  const invalid = await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({
      conversationId,
      guestKey,
      customerName: 'Guest Customer',
      customerPhone: '123',
    }),
  });
  assert.equal(invalid.response.status, 422);
  assert.deepEqual(invalid.body.details.fields, ['phone']);

  const connected = await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({
      conversationId,
      guestKey,
      customerName: 'Guest Customer',
      customerPhone: '09171234567',
    }),
  });
  assert.equal(connected.response.status, 201);
  assert.equal(connected.body.conversation.status, 'needs_sales');

  const session = await ChatSession.findOne({
    sessionId: conversationId,
  }).lean();
  assert.equal(session.leadName, 'Guest Customer');
  assert.equal(session.leadPhone, '+639171234567');
});

test('offering the Sales CTA does not hand off or notify staff before the click', async () => {
  const { conversationId, guestKey } = await seedGuestConversation({
    conversationId: 'offer-only-conversation',
  });

  const response = await jsonRequest('/api/chat/message', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: conversationId,
      guestKey,
      message: 'Can I talk to a human representative?',
    }),
  });
  assert.equal(response.response.status, 200);
  assert.equal(response.body.handoffOffer.reason, 'human_help');

  const conversation = await ChatConversation.findOne({
    conversationId,
  }).lean();
  assert.equal(conversation.status, 'ai_handling');
  assert.equal(conversation.handedOffAt, undefined);
  assert.equal(
    await Notification.countDocuments({ 'metadata.sessionId': conversationId }),
    0,
  );
});

test('chat message retries reuse the client message id without duplicating history', async () => {
  const { conversationId, guestKey } = await seedGuestConversation({
    conversationId: 'idempotent-chat-message',
  });
  const payload = {
    sessionId: conversationId,
    guestKey,
    message: 'Can I talk to a human representative?',
    clientMessageId: 'client-message-retry-001',
  };

  const first = await jsonRequest('/api/chat/message', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const retry = await jsonRequest('/api/chat/message', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  assert.equal(first.response.status, 200);
  assert.equal(retry.response.status, 200);
  assert.equal(retry.body.reply, first.body.reply);

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(
    await ChatMessage.countDocuments({
      sessionId: conversationId,
      sender: 'user',
      clientMessageId: payload.clientMessageId,
    }),
    1,
  );
  assert.equal(
    await ChatMessage.countDocuments({
      sessionId: conversationId,
      sender: 'assistant',
      clientMessageId: payload.clientMessageId,
    }),
    1,
  );
});

test('customer Sales messages cannot implicitly promote an AI conversation', async () => {
  const { conversationId, guestKey } = await seedGuestConversation({
    conversationId: 'explicit-click-required',
  });

  const response = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        guestKey,
        senderType: 'customer',
        message: 'This must stay in the AI flow.',
      }),
    },
  );
  assert.equal(response.response.status, 409);
  assert.equal(response.body.code, 'SALES_HANDOFF_REQUIRED');

  const conversation = await ChatConversation.findOne({
    conversationId,
  }).lean();
  assert.equal(conversation.status, 'ai_handling');
  assert.equal(conversation.handedOffAt, undefined);
});

test('logged-in customer handoff uses account identity without contact capture', async () => {
  const customer = await User.create({
    name: 'Account Customer',
    email: 'account-customer@example.com',
    role: 'customer',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  await ChatConversation.create({
    conversationId: 'account-customer-conversation',
    userId: customer._id,
    status: 'ai_handling',
    source: 'web',
  });
  await ChatSession.create({
    sessionId: 'account-customer-conversation',
    userId: customer._id,
  });

  const response = await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenFor(customer)}` },
    body: JSON.stringify({ conversationId: 'account-customer-conversation' }),
  });
  assert.equal(response.response.status, 201);
  assert.equal(response.body.conversation.customerName, 'Account Customer');
  assert.equal(
    response.body.conversation.customerEmail,
    'account-customer@example.com',
  );
  assert.equal(response.body.conversation.status, 'needs_sales');
});

test('customer conversation list returns a safe default Sales agent without existing threads', async () => {
  const sales = await User.create({
    name: 'Default Sales',
    email: 'default-sales@example.com',
    role: 'sales',
    isVerified: true,
    avatarUrl: 'https://res.cloudinary.com/demo/image/upload/default-sales.jpg',
    status: 'active',
    isActive: true,
  });

  const response = await jsonRequest(
    '/api/chat/conversations?guestKey=fresh-public-guest',
  );
  assert.equal(response.response.status, 200);
  assert.deepEqual(response.body.conversations, []);
  assert.equal(response.body.defaultSalesAgent.name, sales.name);
  assert.equal(response.body.defaultSalesAgent.role, 'sales');
  assert.equal(response.body.defaultSalesAgent.avatarUrl, sales.avatarUrl);
  assert.equal(response.body.defaultSalesAgent.profileImage, sales.avatarUrl);
  assert.equal('email' in response.body.defaultSalesAgent, false);
  assert.equal('password' in response.body.defaultSalesAgent, false);
});

test('Sales routes require a live allowed role and persist replies, assignment, unread, and status', async () => {
  const { conversationId, guestKey } = await seedGuestConversation();
  await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({ conversationId, guestKey }),
  });

  const customer = await User.create({
    name: 'Customer One',
    email: 'customer-one@example.com',
    role: 'customer',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  const sales = await User.create({
    name: 'Sales One',
    email: 'sales-one@example.com',
    role: 'sales',
    isVerified: true,
    avatar: 'https://cdn.example.com/sales-one-avatar.jpg',
    status: 'active',
    isActive: true,
  });
  const customerToken = tokenFor(customer);
  const salesToken = tokenFor(sales);

  const denied = await jsonRequest('/api/chat/sales/conversations', {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(denied.response.status, 403);

  const list = await jsonRequest('/api/chat/sales/conversations?search=0917', {
    headers: { Authorization: `Bearer ${salesToken}` },
  });
  assert.equal(list.response.status, 200);
  assert.equal(list.body.conversations.length, 1);
  assert.equal(list.body.conversations[0].customerPhone, '+639171234567');

  await ChatConversation.create({
    conversationId: 'undecryptable-phone',
    customerName: 'Legacy Customer',
    customerPhone: `${'a'.repeat(32)}:${'b'.repeat(32)}`,
    status: 'needs_sales',
    handedOffAt: new Date(),
  });
  const legacyList = await jsonRequest('/api/chat/sales/conversations', {
    headers: { Authorization: `Bearer ${salesToken}` },
  });
  const legacyConversation = legacyList.body.conversations.find(
    (conversation) => conversation.conversationId === 'undecryptable-phone',
  );
  assert.equal(legacyConversation.customerPhone, '');

  const reply = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({
        senderType: 'sales',
        message: 'A Sales adviser is now reviewing your request.',
      }),
    },
  );
  assert.equal(reply.response.status, 201);
  assert.equal(reply.body.conversation.status, 'in_conversation');
  assert.equal(reply.body.conversation.unreadForCustomer, true);
  assert.equal(reply.body.conversation.assignedSalesName, 'Sales One');
  assert.equal(reply.body.conversation.assignedSalesUser.name, 'Sales One');
  assert.equal(
    reply.body.conversation.assignedSalesUser.profileImage,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );
  assert.equal(
    reply.body.conversation.assignedSalesUser.avatarUrl,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );
  assert.equal(
    reply.body.conversation.assignedSalesUser.avatar,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );
  assert.equal('password' in reply.body.conversation.assignedSalesUser, false);
  assert.equal(reply.body.message.senderType, 'sales');
  assert.equal(
    reply.body.message.senderAvatarUrl,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );

  const otherSales = await User.create({
    name: 'Sales Two',
    email: 'sales-two@example.com',
    role: 'sales',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  const conflictingReply = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(otherSales)}` },
      body: JSON.stringify({
        senderType: 'sales',
        message: 'Conflicting reply',
      }),
    },
  );
  assert.equal(conflictingReply.response.status, 409);
  assert.equal(conflictingReply.body.code, 'CHAT_CONVERSATION_ASSIGNED');

  const customerMessages = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages?guestKey=${guestKey}`,
  );
  assert.equal(customerMessages.response.status, 200);
  assert.equal(
    customerMessages.body.conversation.lastHumanResponder.profileImage,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );
  assert.equal(
    customerMessages.body.messages.find((message) => message.sender === 'sales')
      .senderAvatarUrl,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );

  const customerDetail = await jsonRequest(
    `/api/chat/conversations/${conversationId}?guestKey=${guestKey}`,
  );
  assert.equal(customerDetail.response.status, 200);
  assert.equal(
    customerDetail.body.conversation.assignedSalesUser.profileImage,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );

  const customerList = await jsonRequest(
    `/api/chat/conversations?guestKey=${guestKey}`,
  );
  assert.equal(customerList.response.status, 200);
  assert.equal(
    customerList.body.conversations[0].assignedSalesUser.profileImage,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );
  assert.equal(
    customerList.body.conversations[0].lastHumanResponder.avatarUrl,
    'https://cdn.example.com/sales-one-avatar.jpg',
  );

  const joinedCount = await ChatMessage.countDocuments({
    conversationId,
    'metadata.type': 'sales_joined',
  });
  assert.equal(joinedCount, 1);
  const joinedMessage = await ChatMessage.findOne({
    conversationId,
    'metadata.type': 'sales_joined',
  }).lean();
  assert.equal(joinedMessage.message, 'Sales joined the conversation.');

  const assign = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}/assign`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${salesToken}` },
      body: '{}',
    },
  );
  assert.equal(assign.response.status, 200);
  assert.equal(assign.body.conversation.assignedSalesName, 'Sales One');

  const resolve = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}/status`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ status: 'resolved', reason: 'question_answered' }),
    },
  );
  assert.equal(resolve.response.status, 200);
  assert.equal(resolve.body.conversation.status, 'resolved');
  assert.equal(resolve.body.conversation.resolutionReason, 'question_answered');
  const resolutionActivity = await ChatMessage.findOne({
    conversationId,
    'metadata.type': 'conversation_resolved',
  }).lean();
  assert.equal(resolutionActivity.metadata.reason, 'question_answered');

  const closedCustomerWrite = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        guestKey,
        senderType: 'customer',
        message: 'This must be rejected while resolved.',
      }),
    },
  );
  assert.equal(closedCustomerWrite.response.status, 409);
  assert.equal(closedCustomerWrite.body.code, 'CHAT_CONVERSATION_CLOSED');

  const reopen = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}/status`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ status: 'in_conversation' }),
    },
  );
  assert.equal(reopen.response.status, 200);
  assert.equal(reopen.body.conversation.status, 'in_conversation');

  const reopenedCustomerWrite = await jsonRequest(
    `/api/chat/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        guestKey,
        senderType: 'customer',
        message: 'Thanks for reopening this conversation.',
      }),
    },
  );
  assert.equal(reopenedCustomerWrite.response.status, 201);

  const invalidLegacyWrite = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}/status`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${salesToken}` },
      body: JSON.stringify({ status: 'closed' }),
    },
  );
  assert.equal(invalidLegacyWrite.response.status, 400);
});

test('Sales can permanently delete a conversation and its chat records', async () => {
  const { conversationId, guestKey } = await seedGuestConversation({
    conversationId: 'sales-delete-conversation',
  });
  await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({ conversationId, guestKey }),
  });
  const sales = await User.create({
    name: 'Deleting Sales',
    email: 'deleting-sales@example.com',
    role: 'sales',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  const customer = await User.create({
    name: 'Delete Denied Customer',
    email: 'delete-denied-customer@example.com',
    role: 'customer',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  await ChatMessage.create({
    sessionId: conversationId,
    conversationId,
    sender: 'sales',
    senderId: sales._id,
    senderName: sales.name,
    message: 'This message should be removed with its conversation.',
  });
  await Notification.create({
    title: 'Conversation follow-up',
    message: 'Stale chat notification',
    type: 'chat',
    recipientRole: 'sales',
    metadata: { sessionId: conversationId },
  });

  const denied = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenFor(customer)}` },
    },
  );
  assert.equal(denied.response.status, 403);
  assert.equal(await ChatConversation.countDocuments({ conversationId }), 1);

  const deleted = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenFor(sales)}` },
    },
  );
  assert.equal(deleted.response.status, 200);
  assert.equal(deleted.body.success, true);
  assert.equal(deleted.body.conversationId, conversationId);
  assert.equal(deleted.body.deletedMessages >= 2, true);
  assert.equal(await ChatConversation.countDocuments({ conversationId }), 0);
  assert.equal(
    await ChatMessage.countDocuments({
      $or: [{ conversationId }, { sessionId: conversationId }],
    }),
    0,
  );
  assert.equal(
    await ChatSession.countDocuments({ sessionId: conversationId }),
    0,
  );
  assert.equal(
    await Notification.countDocuments({
      $or: [
        { 'metadata.conversationId': conversationId },
        { 'metadata.sessionId': conversationId },
      ],
    }),
    0,
  );

  const missing = await jsonRequest(
    `/api/chat/sales/conversations/${conversationId}`,
    { headers: { Authorization: `Bearer ${tokenFor(sales)}` } },
  );
  assert.equal(missing.response.status, 404);
});

test('simultaneous first Sales replies join and assign the conversation exactly once', async () => {
  const { conversationId, guestKey } = await seedGuestConversation({
    conversationId: 'concurrent-sales-join',
  });
  await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({ conversationId, guestKey }),
  });

  const sales = await User.create({
    name: 'Concurrent Sales',
    email: 'concurrent-sales@example.com',
    role: 'sales',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  const salesToken = tokenFor(sales);
  const replies = await Promise.all(
    ['First concurrent reply', 'Second concurrent reply'].map((message) =>
      jsonRequest(`/api/chat/sales/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${salesToken}` },
        body: JSON.stringify({ senderType: 'sales', message }),
      }),
    ),
  );

  assert.deepEqual(
    replies.map(({ response }) => response.status),
    [201, 201],
  );
  assert.deepEqual(replies.map(({ body }) => Boolean(body.joinedNow)).sort(), [
    false,
    true,
  ]);
  assert.equal(
    await ChatMessage.countDocuments({
      conversationId,
      'metadata.type': 'sales_joined',
    }),
    1,
  );
  assert.equal(
    await ChatMessage.countDocuments({ conversationId, sender: 'sales' }),
    2,
  );

  const conversation = await ChatConversation.findOne({
    conversationId,
  }).lean();
  assert.equal(conversation.status, 'in_conversation');
  assert.equal(conversation.assignedSalesId.toString(), sales._id.toString());
  assert.equal(conversation.assignedSalesName, 'Concurrent Sales');
});

test('logged-in customers cannot read another customer conversation', async () => {
  const owner = await User.create({
    name: 'Owner',
    email: 'owner@example.com',
    role: 'customer',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  const other = await User.create({
    name: 'Other',
    email: 'other@example.com',
    role: 'customer',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  await ChatConversation.create({
    conversationId: 'owned-conversation',
    userId: owner._id,
    guestKey: 'owner-guest-key',
    status: 'needs_sales',
    handedOffAt: new Date(),
  });

  const response = await jsonRequest(
    '/api/chat/conversations/owned-conversation/messages?guestKey=owner-guest-key',
    {
      headers: { Authorization: `Bearer ${tokenFor(other)}` },
    },
  );
  assert.equal(response.response.status, 404);

  const list = await jsonRequest(
    '/api/chat/conversations?guestKey=owner-guest-key',
    {
      headers: { Authorization: `Bearer ${tokenFor(other)}` },
    },
  );
  assert.equal(list.response.status, 200);
  assert.equal(list.body.conversations.length, 0);
});

test('only the authenticated owner can hydrate a conversation later linked to a customer account', async () => {
  const owner = await User.create({
    name: 'Owner Guest',
    email: 'owner-guest@example.com',
    role: 'customer',
    isVerified: true,
    status: 'active',
    isActive: true,
  });
  const sales = await User.create({
    name: 'Assigned Sales',
    email: 'assigned-sales@example.com',
    role: 'sales',
    isVerified: true,
    avatar: 'https://res.cloudinary.com/demo/image/upload/profile.jpg',
    status: 'active',
    isActive: true,
  });
  await ChatConversation.create({
    conversationId: 'guest-linked-conversation',
    userId: owner._id,
    guestKey: 'linked-guest-key',
    status: 'in_conversation',
    assignedSalesId: sales._id,
    assignedSalesName: sales.name,
    handedOffAt: new Date(),
  });
  await ChatMessage.create({
    sessionId: 'guest-linked-conversation',
    conversationId: 'guest-linked-conversation',
    sender: 'sales',
    senderId: sales._id,
    senderName: sales.name,
    message: 'I can help from Sales.',
  });

  const ownerOptions = {
    headers: { Authorization: 'Bearer ' + tokenFor(owner) },
  };
  const denied = await jsonRequest(
    '/api/chat/conversations?guestKey=linked-guest-key',
  );
  assert.deepEqual(denied.body.conversations, []);
  for (const path of ['', '/messages']) {
    assert.equal(
      (
        await jsonRequest(
          '/api/chat/conversations/guest-linked-conversation' +
            path +
            '?guestKey=linked-guest-key',
        )
      ).response.status,
      404,
    );
  }
  const list = await jsonRequest(
    '/api/chat/conversations?guestKey=linked-guest-key',
    ownerOptions,
  );
  assert.equal(list.response.status, 200);
  assert.equal(list.body.conversations.length, 1);
  assert.equal(
    list.body.conversations[0].assignedSalesUser.avatarUrl,
    sales.avatar,
  );

  const detail = await jsonRequest(
    '/api/chat/conversations/guest-linked-conversation?guestKey=linked-guest-key',
    ownerOptions,
  );
  assert.equal(detail.response.status, 200);
  assert.equal(
    detail.body.conversation.assignedSalesUser.avatarUrl,
    sales.avatar,
  );

  const messages = await jsonRequest(
    '/api/chat/conversations/guest-linked-conversation/messages?guestKey=linked-guest-key',
    ownerOptions,
  );
  assert.equal(messages.response.status, 200);
  assert.equal(
    messages.body.conversation.assignedSalesUser.avatarUrl,
    sales.avatar,
  );
  assert.equal(messages.body.messages[0].senderAvatarUrl, sales.avatar);
});

test('AI HTTP, SSE, and existing Socket.IO paths are blocked during Sales handoff', async () => {
  const { conversationId, guestKey } = await seedGuestConversation({
    conversationId: 'blocked-ai-conversation',
  });
  await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    body: JSON.stringify({ conversationId, guestKey }),
  });

  const http = await jsonRequest('/api/chat/message', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: conversationId,
      guestKey,
      message: 'AI reply please',
    }),
  });
  assert.equal(http.response.status, 409);
  assert.equal(http.body.code, 'SALES_HANDOFF_ACTIVE');

  const sse = await jsonRequest('/api/chat/message/stream', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: conversationId,
      guestKey,
      message: 'AI stream please',
    }),
  });
  assert.equal(sse.response.status, 409);
  assert.equal(sse.body.code, 'SALES_HANDOFF_ACTIVE');

  const socketEvents = [];
  const socket = {
    id: 'socket-test',
    user: null,
    join() {},
    emit(event, payload) {
      socketEvents.push({ event, payload });
    },
  };
  const io = {
    to() {
      return {
        emit(event, payload) {
          socketEvents.push({ event, payload });
        },
      };
    },
  };

  await handleSocketMessage(io, socket, {
    sessionId: conversationId,
    guestKey,
    message: 'Socket AI please',
  });
  assert.equal(
    socketEvents.find((entry) => entry.event === 'chat:error')?.payload?.code,
    'SALES_HANDOFF_ACTIVE',
  );

  socketEvents.length = 0;
  await handleSocketStreamingMessage(io, socket, {
    sessionId: conversationId,
    guestKey,
    message: 'Socket stream AI please',
    clientMessageId: 'client-message',
  });
  assert.equal(
    socketEvents.find((entry) => entry.event === 'chat:stream:error')?.payload
      ?.code,
    'SALES_HANDOFF_ACTIVE',
  );
});

test('atomic claims, transfer, retries, private notes, resolution, feedback and reopen', async () => {
  const { conversationId: id, guestKey } = await seedGuestConversation();
  const users = await Promise.all(
    ['Alpha', 'Bravo', 'Charlie'].map((name) =>
      User.create({
        name,
        email: name + '@example.test',
        role: 'sales',
        isVerified: true,
        status: 'active',
        isActive: true,
      }),
    ),
  );
  const call = (url, body = {}, user, method = 'POST') =>
    jsonRequest('/api/chat/' + url, {
      method,
      body: JSON.stringify(body),
      headers: user ? { Authorization: 'Bearer ' + tokenFor(user) } : {},
    });
  const staff = 'sales/conversations/' + id + '/';
  const customer = 'conversations/' + id + '/';
  const request = () => call('handoff', { conversationId: id, guestKey });
  const requests = await Promise.all([request(), request()]);
  assert.deepEqual(requests.map((r) => r.response.status).sort(), [200, 201]);
  const claims = await Promise.all(
    users.map((user) => call(staff + 'assign', {}, user, 'PATCH')),
  );
  assert.deepEqual(
    claims.map((r) => r.response.status).sort(),
    [200, 409, 409],
  );
  const owner = users[claims.findIndex((r) => r.response.status === 200)];
  const next = users.find((user) => user !== owner);
  assert.equal((await call(staff + 'review', {}, next)).response.status, 409);
  assert.equal((await call(staff + 'review', {}, owner)).response.status, 200);
  assert.equal((await call(staff + 'review', {}, owner)).response.status, 409);
  assert.equal(
    (await call(customer + 'actions/transfer', { guestKey, targetId: next.id }))
      .response.status,
    404,
  );
  assert.equal(
    (await call(customer + 'actions/review', { guestKey })).response.status,
    404,
  );
  assert.equal(
    (await call(staff + 'assist', { tool: 'suggest' }, next)).response.status,
    409,
  );
  assert.equal(
    (await request()).body.conversation.assignedSalesName,
    owner.name,
  );
  assert.equal(
    (await call(customer + 'actions/cancel', { guestKey })).response.status,
    409,
  );
  assert.equal(
    (await call(staff + 'messages', { message: 'not allowed' }, next)).response
      .status,
    409,
  );
  assert.equal(
    (await call(staff + 'notes', { text: 'private note' }, owner)).response
      .status,
    201,
  );
  await ChatConversation.updateOne(
    { conversationId: id },
    { generatedSummary: 'staff summary' },
  );
  for (let i = 0; i < 2; i++)
    assert.equal(
      (
        await call(
          staff + 'messages',
          { message: 'First owner', clientMessageId: 'unique-reply' },
          owner,
        )
      ).response.status,
      201,
    );
  assert.equal(
    (await call(staff + 'transfer', { targetId: next.id }, owner)).response
      .status,
    200,
  );
  assert.equal(
    (await call(staff + 'messages', { message: 'late' }, owner)).response
      .status,
    409,
  );
  const reply = await call(staff + 'messages', { message: 'New owner' }, next);
  assert.equal(reply.response.status, 201);
  const history = (
    await jsonRequest('/api/chat/' + customer + 'messages?guestKey=' + guestKey)
  ).body;
  assert.deepEqual(
    history.messages
      .filter((m) => m.sender === 'sales')
      .map((m) => m.senderName),
    [owner.name, next.name],
  );
  assert.doesNotMatch(
    JSON.stringify(history),
    /private note|staff summary|@example.test|internalNotes|aiSummary/,
  );
  const ack = { messageId: reply.body.message.id, guestKey };
  assert.equal(
    (
      await call(
        customer + 'read',
        { ...ack, deliveredOnly: true },
        null,
        'PATCH',
      )
    ).response.status,
    200,
  );
  const delivered = await ChatConversation.findOne({ conversationId: id });
  assert.ok(delivered.customerDeliveredAt);
  assert.ok(!delivered.customerReadAt);
  assert.equal(
    (await call(customer + 'read', ack, null, 'PATCH')).response.status,
    200,
  );
  assert.equal(
    (
      await call(
        staff + 'status',
        { status: 'resolved', reason: 'question_answered' },
        next,
        'PATCH',
      )
    ).response.status,
    200,
  );
  const feedback = (rating) =>
    call(customer + 'actions/feedback', {
      guestKey,
      rating,
      comment: 'Thanks',
    });
  assert.equal((await feedback(6)).response.status, 400);
  assert.deepEqual(
    (await Promise.all([feedback(4), feedback(5)]))
      .map((r) => r.response.status)
      .sort(),
    [200, 409],
  );
  assert.equal(
    (await call(customer + 'actions/reopen', { guestKey })).response.status,
    200,
  );
  const row = await ChatConversation.findOne({ conversationId: id });
  assert.equal(row.status, 'needs_sales');
  assert.ok(!row.assignedSalesId);
  assert.equal(
    row.assignmentHistory.filter((x) => x.action === 'transfer').length,
    1,
  );
});

test('guest proof required on AI transports, cancellation releases AI and concurrent acceptance wins exclusively', async () => {
  const { conversationId, guestKey } = await seedGuestConversation();
  const post = (path, body) =>
    jsonRequest('/api/chat/' + path, {
      method: 'POST',
      body: JSON.stringify({ conversationId, guestKey, ...body }),
    });
  for (const path of ['session', 'message', 'message/stream', 'lead'])
    assert.equal(
      (await post(path, { guestKey: 'incorrect', message: 'hello' })).response
        .status,
      404,
    );
  for (const message of [
    'Gusto ko ng totoong tao',
    'Puwede ba akong makipag-usap sa tao?',
    'May tao ba diyan?', 'Customer service please', 'Pwede bang actual employee?', 'Tao na lang kausap ko', 'Connect me to a huamn',
    'May manager ba diyan?',
    'Ayoko na kausap yung AI',
    'Hindi mo naiintindihan yung concern ko',
    'Can someone assist me personally?',
  ]) {
    assert.equal(
      (await post('message', { message })).body.handoffOffer.reason,
      'human_help',
    );
  }
  const action = 'conversations/' + conversationId + '/actions/';
  assert.equal((await post(action + 'continue')).response.status, 200);
  await post('handoff');
  assert.equal((await post(action + 'cancel')).response.status, 200);
  assert.equal(
    (await post('message', { message: 'Pwede makausap yung staff?' })).response
      .status,
    200,
  );
  await post('handoff');
  const user = await User.create({
    name: 'Agent',
    role: 'sales',
    email: 'rep@example.test',
    isActive: true,
    isVerified: true,
    status: 'active',
  });
  const both = await Promise.all([
    post(action + 'cancel'),
    jsonRequest('/api/chat/sales/conversations/' + conversationId + '/assign', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + tokenFor(user) },
    }),
  ]);
  assert.equal(both.filter((r) => r.response.status === 200).length, 1);
  const row = await ChatConversation.findOne({ conversationId });
  assert.equal(
    row.status,
    both[0].response.status === 200 ? 'ai_handling' : 'in_conversation',
  );
});

test('newest page, stable cursor and cross-account privacy on every customer action', async () => {
  const { conversationId, guestKey } = await seedGuestConversation();
  const base = '/api/chat/conversations/' + conversationId;
  const docs = await ChatMessage.insertMany(
    Array.from({ length: 112 }, (_, i) => ({
      conversationId,
      sessionId: conversationId,
      sender: 'assistant',
      message: 'Response ' + i,
      metadata: { private: 'not for clients' },
    })),
  );
  const latest = await jsonRequest(base + '/messages?guestKey=' + guestKey);
  assert.equal(latest.body.messages.length, 100);
  assert.equal(latest.body.hasOlder, true);
  assert.equal(latest.body.messages.at(-1).message, 'Response 111');
  const before = latest.body.messages[0].id;
  const earlier = await jsonRequest(
    base + '/messages?guestKey=' + guestKey + '&before=' + before,
  );
  const all = [...earlier.body.messages, ...latest.body.messages];
  assert.equal(new Set(all.map((m) => m.id)).size, 113);
  assert.doesNotMatch(JSON.stringify(all), /not for clients/);
  for (const name of ['cancel', 'reopen', 'continue', 'feedback']) {
    assert.equal(
      (
        await jsonRequest(base + '/actions/' + name, {
          method: 'POST',
          body: JSON.stringify({ guestKey: 'wrong' }),
        })
      ).response.status,
      404,
    );
  }
  const vote = async (key) =>
    jsonRequest(base + '/messages/' + docs[0].id + '/vote', {
      method: 'PATCH',
      body: JSON.stringify({ guestKey: key, helpful: true }),
    });
  assert.equal((await vote('wrong')).response.status, 404);
  assert.equal((await vote(guestKey)).response.status, 200);
  assert.equal((await ChatMessage.findById(docs[0]._id)).helpful, true);
});

test('controlled provider interruption cannot append an old completion after handoff and cancellation', async (t) => {
  const { conversationId, guestKey } = await seedGuestConversation();
  const previous = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'isolated-no-network';
  t.after(() => {
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  });
  t.mock.method(axios, 'post', async () => ({
    data: { choices: [{ message: { content: 'Private fixture summary' } }] },
  }));
  const events = [];
  t.mock.method(Completions.prototype, 'create', async function* () {
    yield { choices: [{ delta: { content: 'Opening' } }] };
    const post = (path) =>
      jsonRequest('/api/chat/' + path, {
        method: 'POST',
        body: JSON.stringify({ conversationId, guestKey }),
      });
    assert.equal((await post('handoff')).response.status, 201);
    assert.equal(
      (await post('conversations/' + conversationId + '/actions/cancel'))
        .response.status,
      200,
    );
    yield { choices: [{ delta: { content: 'stale completion' } }] };
  });
  const socket = { id: 'isolated-stream', user: null };
  await handleSocketStreamingMessage(
    {
      to(room) {
        assert.equal(room, socket.id);
        return {
          emit(event, data) {
            events.push({ event, data });
          },
        };
      },
    },
    socket,
    {
      sessionId: conversationId,
      guestKey,
      clientMessageId: 'interruption',
      message: 'What finish would look best on my vehicle?',
    },
  );
  assert.equal(
    events.find((e) => e.event === 'chat:stream:delta')?.data.text,
    'Opening',
  );
  assert.doesNotMatch(JSON.stringify(events), /stale completion/);
  assert.equal(events.at(-1).data.code, 'SALES_HANDOFF_ACTIVE');
  assert.equal(
    await ChatMessage.countDocuments({ conversationId, sender: 'assistant' }),
    0,
  );
  assert.equal(
    (await ChatConversation.findOne({ conversationId })).status,
    'ai_handling',
  );
});

test('customer thread pages keep tied timestamps stable and never adopt another account', async () => {
  const users = await Promise.all(
    ['Alpha', 'Beta'].map((name) =>
      User.create({
        name,
        role: 'customer',
        email: name + '@example.test',
        isActive: true,
        isVerified: true,
        status: 'active',
      }),
    ),
  );
  const lastMessageAt = new Date();
  await ChatConversation.insertMany(
    Array.from({ length: 35 }, (_, i) => ({
      conversationId: 'page-' + i,
      userId: users[i === 10 ? 1 : 0]._id,
      status: 'ai_handling',
      lastMessageAt,
    })),
  );
  const auth = { headers: { Authorization: 'Bearer ' + tokenFor(users[0]) } };
  const first = await jsonRequest('/api/chat/conversations', auth);
  assert.equal(first.body.hasMore, true);
  assert.equal(first.body.conversations.length, 30);
  const last = await jsonRequest(
    '/api/chat/conversations?before=' +
      first.body.conversations.at(-1).conversationId,
    auth,
  );
  assert.equal(last.body.hasMore, false);
  const ids = new Set(
    [...first.body.conversations, ...last.body.conversations].map(
      (row) => row.conversationId,
    ),
  );
  assert.equal(ids.size, 34);
  assert.equal(ids.has('page-10'), false);
  const forged = await jsonRequest(
    '/api/chat/conversations?before=page-10',
    auth,
  );
  assert.deepEqual(forged.body.conversations, []);
});

test('a newly eligible representative can join the queue and three owners handle independent threads', async () => {
  const createAgent = (name) =>
    User.create({
      name,
      email: name + '@example.test',
      role: 'sales',
      isVerified: true,
      status: 'active',
      isActive: true,
    });
  const [first, second] = await Promise.all(['One', 'Two'].map(createAgent));
  const as = (user) => ({ Authorization: 'Bearer ' + tokenFor(user) });
  const list = async () =>
    (await jsonRequest('/api/chat/sales/agents', { headers: as(first) })).body.agents;
  assert.equal((await list()).length, 2);

  const threads = await Promise.all(
    [1, 2, 3, 4].map(async (n) => {
      const proof = await seedGuestConversation({
        conversationId: 'independent-thread-' + n,
        guestKey: 'different-guest-' + n,
      });
      const result = await jsonRequest('/api/chat/handoff', {
        method: 'POST',
        body: JSON.stringify(proof),
      });
      assert.equal(result.response.status, 201);
      return proof;
    }),
  );

  const third = await createAgent('Three');
  assert.deepEqual((await list()).map((a) => a.id).sort(), [first.id, second.id, third.id].sort());
  const owners = [first, second, third, first];
  await Promise.all(
    threads.map(async ({ conversationId, guestKey }, index) => {
      const owner = owners[index];
      const url = '/api/chat/sales/conversations/' + conversationId;
      const claim = await jsonRequest(url + '/assign', {
        headers: as(owner),
        method: 'PATCH',
        body: '{}',
      });
      assert.equal(claim.response.status, 200);
      const message = 'Reply for thread ' + index;
      const reply = await jsonRequest(url + '/messages', {
        headers: as(owner),
        method: 'POST',
        body: JSON.stringify({ message, clientMessageId: 'same-id-across-threads' }),
      });
      assert.equal(reply.response.status, 201);
      const { body } = await jsonRequest(
        '/api/chat/conversations/' + conversationId + '/messages?guestKey=' + guestKey,
      );
      assert.equal(body.conversation.assignedSalesName, owner.name);
      assert.deepEqual(
        body.messages.filter((m) => m.sender === 'sales').map((m) => [m.senderName, m.message]),
        [[owner.name, message]],
      );
    }),
  );
});

test('provider-free premium package follow-up keeps the vehicle from the preceding turn', async (t) => {
  const previous = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => {
    if (previous !== undefined) process.env.GROQ_API_KEY = previous;
  });
  const conversationId = 'vehicle-follow-up';
  const guestKey = 'vehicle-proof';
  await ChatConversation.create({ conversationId, guestKey, status: 'ai_handling', source: 'web' });
  await ChatSession.create({ sessionId: conversationId });
  const ask = async (message) => {
    const { response, body } = await jsonRequest('/api/chat/message', {
      method: 'POST',
      body: JSON.stringify({ sessionId: conversationId, guestKey, message }),
    });
    assert.equal(response.status, 200);
    return body.reply;
  };
  assert.match(await ask('SPF packages & pricing'), /vehicle type/i);
  const quote = await ask('Toyota Vios 2024');
  assert.match(quote, /Toyota Vios/);
  assert.match(quote, /SPF 99[^\n]*₱[\d,]+/);
  assert.doesNotMatch(quote, /Use ONLY|Do not substitute|matches autoservices/i);
  const followUp = await ask('How about yung premium package?');
  assert.match(followUp, /Toyota Vios/);
  assert.match(followUp, /SPF 99/);
  assert.doesNotMatch(followUp, /vehicle type/i);
});

test('private photos validate actual bytes, deduplicate uploads and follow the current Sales assignment', async () => {
  const {default:sharp}=await import('sharp');
  const {conversationId,guestKey}=await seedGuestConversation();
  const [a,b]=await Promise.all(['Photo A','Photo B'].map((name,n)=>User.create({
    name,email:'photo'+n+'@example.test',isActive:true,isVerified:true,status:'active',role:'sales',
  })));
  const url='/api/chat/conversations/'+conversationId+'/photos';
  const staff='/api/chat/sales/conversations/'+conversationId;
  const post=(path,body,user,method='POST')=>jsonRequest(path,{method,body:JSON.stringify(body),headers:user?{Authorization:'Bearer '+tokenFor(user)}:{}});
  const upload=async(buffer,key=guestKey)=>{
    const form=new FormData();
    form.set('photo',new Blob([buffer],{type:'image/png'}),'car.png');
    form.set('guestKey',key);
    form.set('clientMessageId','upload-photo-123');
    return fetch(baseUrl+url,{method:'POST',body:form});
  };
  const png=await sharp({create:{width:120,height:90,channels:3,background:'orange'}}).png().withMetadata().toBuffer();
  assert.equal((await upload(png,'wrong')).status,404);
  assert.equal((await upload('not a photo')).status,415);
  assert.equal((await upload(Buffer.alloc(5*1024*1024+1))).status,413);
  const uploaded=await upload(png);
  assert.equal(uploaded.status,201);
  const {message}=await uploaded.json();
  assert.equal(message.metadata.type,'vehicle_photo');
  assert.equal((await upload(png)).status,200);
  assert.equal(await ChatMessage.countDocuments({'metadata.type':'vehicle_photo'}),1);
  const read=url+'/'+message.id;
  assert.equal((await post(read,{guestKey:'wrong'})).response.status,404);
  const photo=(await post(read,{guestKey})).body.image;
  const meta=await sharp(Buffer.from(photo.split(',')[1],'base64')).metadata();
  assert.equal(meta.format,'jpeg');
  assert.equal(meta.exif,undefined);
  const view=user=>post(staff+'/photos/'+message.id,{},user);
  assert.equal((await view(a)).response.status,404);
  assert.equal((await post('/api/chat/handoff',{conversationId,guestKey})).response.status,201);
  assert.equal((await view(a)).response.status,404);
  assert.equal((await post(staff+'/assign',{},a,'PATCH')).response.status,200);
  assert.equal((await view(a)).body.image,photo);
  assert.equal((await view(b)).response.status,404);
  assert.equal((await post(staff+'/transfer',{targetId:b.id},a)).response.status,200);
  assert.equal((await view(a)).response.status,404);
  assert.equal((await view(b)).body.image,photo);
  const history=await jsonRequest('/api/chat/conversations/'+conversationId+'/messages?guestKey='+guestKey);
  assert.doesNotMatch(JSON.stringify(history.body),/photoBytes|photoDigest|data:image/);
});

test('authenticated read-only concierge uses scoped garage, service stage and reservation records',async()=>{
  const owner=await User.create({name:'Owner',email:'owner@example.test',role:'customer',isActive:true,isVerified:true,status:'active'});
  const headers={Authorization:'Bearer '+tokenFor(owner)};
  const customer=owner._id;
  const other=new mongoose.Types.ObjectId();
  const conversationId='private-tools-thread';
  await ChatConversation.create({conversationId,userId:customer,status:'ai_handling'});
  await ChatSession.create({sessionId:conversationId,userId:customer});
  const db=mongoose.connection.db;
  for(const id of [customer,other]){
    const mine=id===customer;
    await db.collection('vehicles').insertOne({customer:id,make:mine?'Toyota':'Private',model:mine?'Fortuner':'Hidden',year:2024});
    const {insertedId}=await db.collection('orders').insertOne({customer:id,bookingReference:mine?'ASPF-881022-AABB':'ASPF-881022-XXXX',status:'in_progress',paymentStatus:'partially_paid',serviceTrackingStage:'quality_check',createdAt:new Date()});
    await db.collection('payments').insertOne({customer:id,order:insertedId,transactionType:'reservation_fee',status:mine?'succeeded':'rejected'});
  }
  const before=await db.collection('orders').find({}).toArray();
  const ask=async message=>{
    const {response,body}=await jsonRequest('/api/chat/message',{headers,method:'POST',body:JSON.stringify({sessionId:conversationId,message,customer:other})});
    assert.equal(response.status,200);
    assert.doesNotMatch(body.reply,/XXXX|Private|Hidden|rejected/);
    return body.reply;
  };
  assert.match(await ask('Show my garage'),/Fortuner/);
  assert.match(await ask('Ready na ba yung sasakyan ko?'),/quality check/i);
  assert.match(await ask('Nagbayad na ako ng reservation pero hindi pa confirmed.'),/succeeded/);
  assert.doesNotMatch(await ask('Track ASPF-881022-XXXX'),/quality check/i);
  assert.deepEqual(await db.collection('orders').find({}).toArray(),before);
});

test('Stop generating cancels the matching request without persisting a late completion',async t=>{
  const {conversationId:sessionId,guestKey}=await seedGuestConversation({conversationId:'stop-generation'});
  const clientMessageId='stop-client-message';
  const previous=process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY='isolated-no-network';
  t.after(()=>{if(previous===undefined)delete process.env.GROQ_API_KEY;else process.env.GROQ_API_KEY=previous});
  const stop=key=>jsonRequest('/api/chat/message/stop',{method:'POST',body:JSON.stringify({sessionId,clientMessageId,guestKey:key})});
  assert.equal((await stop('wrong-key')).response.status,404);
  let aborted=false;
  t.mock.method(Completions.prototype,'create',async function*(_,options){
    yield {choices:[{delta:{content:'First'}}]};
    const result=await stop(guestKey);
    aborted=result.body.stopped && options.signal.aborted;
    yield {choices:[{delta:{content:'Late'}}]};
  });
  const events=[];
  await handleSocketStreamingMessage({to:()=>({emit:(name,value)=>events.push([name,value])})},{id:'stop-fixture'}, {sessionId,guestKey,clientMessageId,message:'What finish would look best on my vehicle?'});
  assert.equal(aborted,true);
  assert.doesNotMatch(JSON.stringify(events),/Late|stream:done/);
  assert.equal(await ChatMessage.countDocuments({sessionId,clientMessageId,sender:'assistant'}),0);
  assert.equal(await ChatMessage.countDocuments({sessionId,clientMessageId,sender:'user'}),1);
});


test('immediate human requests include Taglish and common spelling errors', async () => {
  const { detectSalesHandoffOffer } = await import('../utils/chatSalesHandoff.utils.js');
  for (const request of [
    'I want to speak to a human.', 'Connect me to Sales.', 'Can I talk to an agent?',
    'Gusto ko makausap yung staff.', 'May tao ba diyan?', 'Ayoko ng AI.', 'Customer service please.',
    'Pwede bang actual employee?', 'Tao na lang kausap ko.', 'Connect me to a huamn.',
  ]) assert.equal(detectSalesHandoffOffer(request)?.reason, 'human_help', request);
});
