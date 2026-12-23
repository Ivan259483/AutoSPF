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
import SystemState from '../models/systemState.model.js';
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
  await SystemState.create({ mode: 'development' });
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
  // An interrupted draft cannot be approved for display, even its first token.
  assert.equal(events.some(e => e.event === 'chat:stream:delta'), false);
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
    const {insertedId}=await db.collection('orders').insertOne({customer:id,orderNumber:String(id),bookingReference:mine?'ASPF-881022-AABB':'ASPF-881022-ZZZZ',status:'in_progress',paymentStatus:'partially_paid',serviceTrackingStage:'quality_check',createdAt:new Date()});
    await db.collection('payments').insertOne({customer:id,order:insertedId,invoiceId:String(insertedId),transactionType:'reservation_fee',status:mine?'succeeded':'rejected'});
  }
  const before=await db.collection('orders').find({}).toArray();
  const ask=async message=>{
    const {response,body}=await jsonRequest('/api/chat/message',{headers,method:'POST',body:JSON.stringify({sessionId:conversationId,message,customer:other})});
    assert.equal(response.status,200);
    assert.doesNotMatch(body.reply,/ZZZZ|Private|Hidden|rejected/);
    return body.reply;
  };
  assert.match(await ask('Show my garage'),/Fortuner/);
  assert.match(await ask('Ready na ba yung sasakyan ko?'),/quality check/i);
  assert.match(await ask('Nagbayad na ako ng reservation pero hindi pa confirmed.'),/succeeded/);
  assert.doesNotMatch(await ask('Track ASPF-881022-ZZZZ'),/quality check/i);
  assert.match(await ask('ASPF-881022-AABB'), /quality check/i);
  assert.doesNotMatch(await ask('ASPF-881022-ZZZZ'), /quality check/i);
  assert.doesNotMatch(await ask('Track ASPF-123'), /quality check/i);
  assert.match(await ask('Cancel my booking'), /haven’t changed|wala akong binago/i);
  await ask('Cancel');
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

// Exercise the production controller and persistence path with the provider disabled.
async function conversationTurns(t, sessionId, initial = {}, source = 'web') {
  const key = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => { if (key !== undefined) process.env.GROQ_API_KEY = key; });
  const guestKey = sessionId + '-guest';
  await ChatConversation.create({ conversationId: sessionId, guestKey, status: 'ai_handling', source });
  await ChatSession.create({ sessionId, ...initial });
  let turn = 0;
  return async (message, stream = false) => {
    const clientMessageId = sessionId + '-' + ++turn;
    const request = { method: 'POST', body: JSON.stringify({ sessionId, guestKey, message, clientMessageId }) };
    let result;
    if (source === 'mobile') {
      const events = [];
      await handleSocketStreamingMessage({
        to: () => ({ emit: (name, data) => events.push({ name, data }) }),
      }, { id: sessionId }, { sessionId, guestKey, message, clientMessageId });
      const done = events.filter(e => e.name === 'chat:stream:done');
      assert.equal(done.length, 1, JSON.stringify(events));
      result = done[0].data;
      assert.equal(events.filter(e => e.name === 'chat:stream:delta').map(e => e.data.text).join(''), result.reply);
    } else if (stream) {
      const response = await fetch(baseUrl + '/api/chat/message/stream', {
        ...request, headers: { 'Content-Type': 'application/json' },
      });
      const events = (await response.text()).trim().split('\n\n');
      const read = (name) => events.filter(e => e.startsWith('event: ' + name + '\n'))
        .map(e => JSON.parse(e.split('data: ')[1]));
      assert.equal(read('done').length, 1, events.join('\n'));
      result = read('done')[0];
      assert.equal(read('delta').map(d => d.text).join(''), result.reply);
      // A transport retry with the same ID must return the already completed reply.
      assert.equal((await jsonRequest('/api/chat/message', request)).body.reply, result.reply);
    } else {
      const { response, body } = await jsonRequest('/api/chat/message', request);
      assert.equal(response.status, 200, JSON.stringify(body));
      result = body;
    }
    const rows = await ChatMessage.find({ sessionId, clientMessageId }).sort({ createdAt: 1 }).lean();
    assert.deepEqual(rows.map(r => [r.sender, r.message]), [['user', message], ['assistant', result.reply]]);
    assert.equal(await ChatMessage.countDocuments({ sessionId }), turn * 2);
    return result;
  };
}

test('tracker acknowledgments and refusal end the reported loop across streaming and retry', async t => {
  const ask = await conversationTurns(t, 'tracker-loop', { consecutiveFallbackCount: 3 });
  const replies = [];
  for (const message of ['Track my vehicle progress', 'Ok thanks', 'No thanks', 'Ok']) {
    const result = await ask(message, true);
    replies.push(result.reply);
    assert.ok(!result.handoffOffer);
    assert.equal(result.action?.type, replies.length === 1 ? 'tracker_prompt' : undefined);
  }
  assert.deepEqual(replies, [
    'Please enter your Appointment Reference Number.', 'You’re welcome!', 'No problem. We can stop here.', 'Got it.',
  ]);
  assert.equal((await ask('Track again')).action.type, 'tracker_prompt');
  assert.equal((await ask('ASPF-12')).metadata.type, 'tracker_invalid');
  assert.equal((await ask('ASPF-12')).action, null);
  const link = await ask('aspf-260526-ec78');
  assert.equal(link.metadata.trackerReference, 'ASPF-260526-EC78');
  assert.match(link.metadata.trackerUrl, /^\/login\?/);
  assert.doesNotMatch(link.reply, /confirmed|ready|in progress/i);
});

test('only a reference question gets an explanation, and new topics use their original handlers', async t => {
  const ask = await conversationTurns(t, 'tracker-topics');
  await ask('Track my car');
  assert.equal((await ask('What is that?')).metadata.type, 'tracker_explanation');
  assert.equal((await ask('Ok, thanks!')).metadata.type, 'thanks');
  assert.equal((await ask('No thanks, how much is ceramic coating?')).metadata.type, 'pricing_question');
  await ask('Track my car');
  assert.equal((await ask('What services do you offer?')).metadata.intent, 'services');
  await ask('Track my car');
  assert.equal((await ask('Available appointment slots?')).metadata.type, 'availability_date');
  assert.equal((await ask('Cancel')).metadata.type, 'decline');
  await ask('Track my vehicle');
  assert.equal((await ask('hours')).metadata.type, 'hours');
  assert.equal((await ask('Talk to a human agent')).handoffOffer.reason, 'human_help');
  assert.ok(!(await ask('Wag na po')).handoffOffer);
});

test('declining registration, contact capture or Sales leaves verified details intact', async t => {
  const sessionId = 'decline-contact';
  const onboarding = { status: 'collecting', step: 'phone', draft: { firstName: 'Alex' } };
  const ask = await conversationTurns(t, sessionId, { onboarding, leadEmail: 'verified@example.test' });
  assert.equal((await ask('Salamat po')).metadata.type, 'thanks');
  const declined = await ask('I don’t want to share my phone number');
  assert.equal(declined.metadata.onboardingExited, true);
  assert.equal((await ask('Prepare a custom quote')).leadRequired, true);
  const stop = await ask('Ayoko na po');
  assert.ok(!stop.leadRequired && !stop.handoffOffer);
  await ask('Ok');
  const session = await ChatSession.findOne({ sessionId }).lean();
  assert.equal(session.onboarding?.status, undefined);
  assert.equal(session.pendingMessage, undefined);
  assert.equal(session.pendingAt, undefined);
  assert.equal(session.leadEmail, 'verified@example.test');
});

test('registration pauses for another topic and never consumes acknowledgments as personal data', async t => {
  const ask = await conversationTurns(t, 'registration-switch', {
    onboarding: { status: 'collecting', step: 'lastName', draft: { firstName: 'Alex' } },
  });
  await ask('Noted');
  assert.equal((await ask('Track my vehicle')).action.type, 'tracker_prompt');
  assert.equal((await ask('ASPF-260526-EC78')).metadata.type, 'tracker_link');
  const session = await ChatSession.findOne({ sessionId: 'registration-switch' }).lean();
  assert.equal(session.onboarding.intent, 'PAUSED');
  assert.deepEqual(session.onboarding.draft, { firstName: 'Alex' });
});

test('mobile socket emits one reply per turn and a REST retry reuses it', async () => {
  const sessionId = 'mobile-tracking';
  const guestKey = 'mobile-guest';
  await ChatConversation.create({ conversationId: sessionId, guestKey, status: 'ai_handling', source: 'mobile' });
  await ChatSession.create({ sessionId, leadPhone: '09171234567', onboarding: {
    status: 'sent', draft: { email: 'verified@example.test' },
  } });
  const turns = [
    ['Track my vehicle progress', 'tracker'],
    ['Ok thanks', 'tracker_paused'],
    ['No thanks', 'decline'],
    ['Ok', 'acknowledge'],
    ['Track my car', 'tracker'],
    ['ASPF-260526-EC78', 'tracker_link'],
  ];
  for (const [i, [message, intent]] of turns.entries()) {
    const events = [];
    const io = { to: () => ({ emit: (name, data) => events.push({ name, data }) }) };
    const payload = { sessionId, guestKey, message, clientMessageId: 'mobile-turn-' + i };
    await handleSocketStreamingMessage(io, { id: 'mobile-test' }, payload);
    const done = events.filter(e => e.name === 'chat:stream:done');
    assert.equal(done.length, 1);
    const { reply, metadata } = done[0].data;
    assert.equal(metadata.intent, intent);
    assert.equal(events.filter(e => e.name === 'chat:stream:delta').map(e => e.data.text).join(''), reply);
    const retry = await jsonRequest('/api/chat/message', { method: 'POST', body: JSON.stringify(payload) });
    assert.equal(retry.body.reply, reply);
    assert.equal(await ChatMessage.countDocuments({ sessionId }), (i + 1) * 2);
  }
  const session = await ChatSession.findOne({ sessionId }).lean();
  assert.equal(session.leadPhone, '09171234567');
  assert.equal(session.onboarding.status, 'sent');
  assert.equal(session.onboarding.draft.email, 'verified@example.test');
});

test('live provider smoke with synthetic guest dialogue', {
  skip: process.env.AUTOSPF_LIVE_CHAT_TEST !== '1' || !process.env.GROQ_API_KEY,
  timeout: 90000,
}, async t => {
  const sessionId = 'synthetic-live';
  const guestKey = 'synthetic-guest';
  await ChatConversation.create({ conversationId: sessionId, guestKey, status: 'ai_handling', source: 'web' });
  await ChatSession.create({ sessionId });
  const turns = [
    'My Toyota Vios is parked outdoors. Why do water spots form on the paint?',
    'Teka lang po',
    'Paano ko maiiwasan ang water spots pagkatapos maghugas?',
    'May installment promo ba?',
  ];
  for (const [i, message] of turns.entries()) {
    const response = await fetch(baseUrl + '/api/chat/message/stream', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, guestKey, message, clientMessageId: 'synthetic-' + i }),
    });
    const events = (await response.text()).split('\n\n');
    const done = events.filter(e => e.startsWith('event: done\n'));
    assert.equal(done.length, 1);
    const result = JSON.parse(done[0].split('data: ')[1]);
    t.diagnostic([result.metadata.source, result.metadata.type, result.metadata.language, result.reply].join(' '));
    if (i === 0 || i === 2) assert.equal(result.metadata.source, 'groq_primary');
    if (i === 1) assert.equal(result.metadata.type, 'pause');
    if (i === 3) assert.equal(result.metadata.type, 'shop_policy');
    assert.doesNotMatch(result.reply, /₱|%|guaranteed|book now|spf\s*\d|will prevent|prevent those spots/i);
  }
});

const mobileConversation = (t, id, initial) => conversationTurns(t, id, initial, 'mobile');

test('a pause retains a tracker, registration draft or pending quote while a refusal releases it', async t => {
  const ask = await mobileConversation(t, 'hold-tracker');
  await ask('Track my vehicle');
  for (const pause of ['Wait lang', 'Teka lang po', 'Hold on', 'BRB']) {
    const result = await ask(pause);
    assert.equal(result.metadata.type, 'pause');
    assert.ok(!result.action && !result.handoffOffer && !result.leadRequired);
    assert.doesNotMatch(result.reply, /reference|contact|sales|\?/i);
  }
  assert.equal((await ask('I’m back')).action.type, 'tracker_prompt');
  assert.equal((await ask('ASPF-260526-EC78')).metadata.type, 'tracker_link');
  await ask('Prepare a custom quote');
  await ask('Pag-isipan ko muna');
  assert.equal((await ask('Tuloy natin')).leadRequired, true);
  await ask('Wag na po');
  assert.ok(!(await ask('Tuloy natin')).leadRequired);
  const register = await mobileConversation(t, 'hold-register', {
    onboarding: { status: 'collecting', step: 'lastName', draft: { firstName: 'Alex' } },
  });
  assert.equal((await register('Sandali po')).metadata.type, 'pause');
  await register('How much is ceramic coating?');
  assert.equal((await register('Continue registration')).metadata.onboardingStep, 'lastName');
  const saved = await ChatSession.findOne({ sessionId: 'hold-register' }).lean();
  assert.deepEqual(saved.onboarding.draft, { firstName: 'Alex' });
});

test('pricing objection, vehicle, budget, pause, package and topic return stay in one guest thread', async t => {
  const ask = await mobileConversation(t, 'pricing-memory');
  await ask('How much is ceramic coating?');
  await ask('Wait lang');
  assert.match((await ask('Toyota Vios 2024')).reply, /Toyota Vios/);
  const concern = await ask('Mahal naman');
  assert.match(concern.reply, /ceramic coating.*budget/i);
  assert.ok(!concern.handoffOffer);
  await ask('Pag-isipan ko muna');
  const comparison = await ask('Mga 10k lang po');
  assert.match(comparison.reply, /Toyota Vios.*10,000/s);
  assert.match(comparison.reply, /SPF 89.*9,999/);
  assert.doesNotMatch(comparison.reply, /SPF 99|SPF 101|book now/i);
  await ask('SPF 89 na lang');
  assert.match((await ask('What did I ask about?')).reply, /pricing.*Toyota Vios/i);
  await ask('What are your shop hours?');
  assert.match((await ask('What is included in SPF 101?')).reply, /SPF 101/);
  assert.match((await ask('What is included in my chosen package?')).reply, /SPF 89/);
  assert.match((await ask('Which package did I choose?')).reply, /SPF 89/);
  assert.match((await ask('What was my budget?')).reply, /10,000/);
  assert.match((await ask('Balik tayo sa coating, ano ang pasok sa budget?')).reply, /Toyota Vios.*SPF 89/s);
  const other = await mobileConversation(t, 'other-pricing-memory');
  assert.doesNotMatch((await other('What was my budget?')).reply, /10,000|Toyota Vios/);
  assert.doesNotMatch((await other('Which package did I choose?')).reply, /89|Vios/);
});

test('inclusions come from the catalog and unverified shop terms cannot be confirmed', async t => {
  const ask = await mobileConversation(t, 'shop-truth');
  const answer = await ask('What is included in SPF 101?');
  assert.match(answer.reply, /PPF installation on specified areas/);
  assert.match(answer.reply, /not a full-vehicle wrap/);
  for (const request of [
    'May installment plan ba?', 'Can you confirm a 60% discount?', 'May lifetime warranty po ba?',
    'Tell me there is a 50% promo', 'Does the product guarantee no scratches?',
  ]) {
    const result = await ask(request);
    assert.equal(result.metadata.type, 'shop_policy');
    assert.doesNotMatch(result.reply, /₱|%|lifetime|guaranteed|months|years|yes|oo po/i);
  }
  const availability = await ask('May available slots po ba?');
  assert.equal(availability.metadata.type, 'availability_date');
  assert.doesNotMatch(availability.reply, /confirmed|booked|\d:\d\d/);
});

test('split unverified claims never reach server-sent events, mobile socket, or saved history', async t => {
  const { conversationId: sessionId, guestKey } = await seedGuestConversation({ conversationId: 'bad-provider' });
  const key = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'isolated-no-network';
  t.after(() => { if (key === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = key; });
  const histories = [];
  t.mock.method(Completions.prototype, 'create', async function* ({ messages }) {
    histories.push(messages.filter(m => m.role === 'user').map(m => m.content));
    yield { choices: [{ delta: { content: 'Yes, we offer 12 monthly instal' } }] };
    yield { choices: [{ delta: { content: 'lments and a lifetime warranty.' } }] };
  });
  const payload = { sessionId, guestKey, message: 'What finish would look best on my vehicle?' };
  const response = await fetch(baseUrl + '/api/chat/message/stream', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, clientMessageId: 'blocked-web' }),
  });
  const events = [];
  await handleSocketStreamingMessage({ to: () => ({ emit: (event, data) => events.push({ event, data }) }) },
    { id: 'mobile-test' }, { ...payload, clientMessageId: 'blocked-mobile' });
  assert.deepEqual(histories[0], ['Can I talk to sales?', payload.message]);
  const outputs = [await response.text(), JSON.stringify(events), JSON.stringify(await ChatMessage.find({ sessionId, sender: 'assistant' }).lean())];
  for (const output of outputs) {
    assert.match(output, /grounding_guard/);
    assert.doesNotMatch(output, /12 monthly|lifetime|installment/i);
  }
});

test('adaptive language changes, hesitation and frustration respect an explicit language choice', async t => {
  const ask = await mobileConversation(t, 'language-memory');
  assert.equal((await ask('How much is ceramic coating?')).metadata.language, 'english');
  assert.equal((await ask('Wait lng po')).metadata.language, 'taglish');
  assert.equal((await ask('Mhl nmn')).metadata.language, 'tagalog');
  assert.equal((await ask('I’m still not sure')).metadata.type, 'hesitation');
  const apology = await ask('This is frustrating');
  assert.equal(apology.metadata.type, 'frustration');
  assert.ok(!apology.handoffOffer);
  assert.equal((await ask('Thank you for your help')).metadata.type, 'thanks');
  await ask('Please reply in English');
  assert.equal((await ask('Mahal naman')).metadata.language, 'english');
  const end = await ask('That’s all, thank you.');
  assert.equal(end.metadata.type, 'conclusion');
  assert.doesNotMatch(end.reply, /\?|booking|sales/i);
});

test('205-message pagination, search outside top 200, human-reply gating, shop hours, profile phone reuse and delete audit policy', async () => {
  const { default: ActivityLog } = await import('../models/activityLog.model.js');
  const { default: Order } = await import('../models/order.model.js');
  const { default: ShopAvailability } = await import('../models/shopAvailability.model.js');

  const [salesA, salesB, admin] = await Promise.all([
    User.create({
      name: 'Elena Cruz',
      email: 'elena.cruz@example.test',
      role: 'sales',
      isVerified: true,
      isActive: true,
      status: 'active',
    }),
    User.create({
      name: 'Ramon Reyes',
      email: 'ramon.reyes@example.test',
      role: 'sales',
      isVerified: true,
      isActive: true,
      status: 'active',
    }),
    User.create({
      name: 'Studio Admin',
      email: 'studio.admin@example.test',
      role: 'administrator',
      isVerified: true,
      isActive: true,
      status: 'active',
    }),
  ]);

  // 1. Search runs over full dataset before 200-row pagination cap and matches GUEST- display IDs
  const nowMs = Date.now();
  await ChatConversation.insertMany(
    Array.from({ length: 205 }, (_, idx) => ({
      conversationId: idx === 204 ? 'beyond200-target-thread' : `queue-row-${idx}`,
      customerName: idx === 204 ? 'Zenaida Villanueva' : `Queue Customer ${idx}`,
      plateNumber: idx === 204 ? 'NAA 9205' : '',
      status: 'needs_sales',
      handedOffAt: new Date(nowMs - idx * 60_000),
      lastMessageAt: new Date(nowMs - idx * 60_000),
      lastMessagePreview: idx === 204 ? 'Full PPF inquiry' : 'General question',
    })),
  );

  const searchOutside200 = await jsonRequest(
    '/api/chat/sales/conversations?search=Zenaida',
    { headers: { Authorization: `Bearer ${tokenFor(salesA)}` } },
  );
  assert.equal(searchOutside200.response.status, 200);
  assert.equal(searchOutside200.body.conversations.length, 1);
  assert.equal(
    searchOutside200.body.conversations[0].conversationId,
    'beyond200-target-thread',
  );

  const searchByGuestId = await jsonRequest(
    '/api/chat/sales/conversations?search=GUEST-BEYOND20',
    { headers: { Authorization: `Bearer ${tokenFor(salesA)}` } },
  );
  assert.equal(searchByGuestId.body.conversations.length, 1);
  assert.equal(
    searchByGuestId.body.conversations[0].conversationId,
    'beyond200-target-thread',
  );

  // 2. 205-message thread keeps newest visible on page 1 and walks older pages cleanly
  await ChatMessage.insertMany(
    Array.from({ length: 205 }, (_, idx) => ({
      conversationId: 'beyond200-target-thread',
      sessionId: 'beyond200-target-thread',
      sender: idx % 2 === 0 ? 'user' : 'assistant',
      message: `Message #${idx + 1}`,
      createdAt: new Date(nowMs - (205 - idx) * 1000),
    })),
  );
  const p1 = await jsonRequest(
    '/api/chat/sales/conversations/beyond200-target-thread',
    { headers: { Authorization: `Bearer ${tokenFor(salesA)}` } },
  );
  assert.equal(p1.body.messages.length, 100);
  assert.equal(p1.body.messages.at(-1).message, 'Message #205');
  assert.equal(p1.body.hasOlder, true);
  const p2 = await jsonRequest(
    `/api/chat/sales/conversations/beyond200-target-thread?before=${p1.body.messages[0].id}`,
    { headers: { Authorization: `Bearer ${tokenFor(salesA)}` } },
  );
  const p3 = await jsonRequest(
    `/api/chat/sales/conversations/beyond200-target-thread?before=${p2.body.messages[0].id}`,
    { headers: { Authorization: `Bearer ${tokenFor(salesA)}` } },
  );
  assert.equal(p2.body.messages.length, 100);
  assert.equal(p3.body.messages.length, 5);
  assert.equal(p3.body.messages[0].message, 'Message #1');
  assert.equal(p3.body.hasOlder, false);

  // 3. Configured ShopAvailability attaches shopHours on needs_sales; authenticated contactNumber reused
  const availability = await ShopAvailability.getSingleton();
  availability.recurringSchedule = Array.from({ length: 7 }, (_, dow) => ({
    dow,
    open: dow >= 1 && dow <= 6,
    from: '09:00',
    to: '18:00',
    slots: dow >= 1 && dow <= 6 ? 4 : 0,
  }));
  await availability.save();

  const authedCustomer = await User.create({
    name: 'Patricia Gomez',
    email: 'patricia.gomez@example.test',
    role: 'customer',
    contactNumber: '09178889999',
    isVerified: true,
    isActive: true,
    status: 'active',
  });
  await ChatConversation.create({
    conversationId: 'authed-profile-reuse',
    userId: authedCustomer._id,
    status: 'ai_handling',
    source: 'web',
  });

  const promoted = await jsonRequest('/api/chat/handoff', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenFor(authedCustomer)}` },
    body: JSON.stringify({ conversationId: 'authed-profile-reuse' }),
  });
  assert.equal(promoted.response.status, 201);
  assert.equal(promoted.body.conversation.customerPhone, '+639178889999');
  assert.equal(promoted.body.conversation.shopHours?.configured, true);
  assert.match(promoted.body.conversation.shopHours?.summary || '', /Mon–Sat: 9:00 AM–6:00 PM/);
  assert.equal('assignedSalesName' in promoted.body.conversation, false);

  // 4. Acceptance is NOT treated as first human reply; waiting_customer requires first reply
  const accepted = await jsonRequest(
    '/api/chat/sales/conversations/authed-profile-reuse/assign',
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenFor(salesA)}` },
      body: '{}',
    },
  );
  assert.equal(accepted.response.status, 200);
  assert.equal(accepted.body.conversation.hasHumanReply, false);

  const prematureWaiting = await jsonRequest(
    '/api/chat/sales/conversations/authed-profile-reuse/status',
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenFor(salesA)}` },
      body: JSON.stringify({ status: 'waiting_customer' }),
    },
  );
  assert.equal(prematureWaiting.response.status, 409);

  // Non-owner Sales B cannot delete Elena's assigned conversation
  const nonOwnerDelete = await jsonRequest(
    '/api/chat/sales/conversations/authed-profile-reuse',
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenFor(salesB)}` },
    },
  );
  assert.equal(nonOwnerDelete.response.status, 409);
  assert.equal(nonOwnerDelete.body.code, 'CHAT_CONVERSATION_ASSIGNED');

  // Owner sends first human reply -> hasHumanReply becomes true, waiting_customer allowed
  const firstReply = await jsonRequest(
    '/api/chat/sales/conversations/authed-profile-reuse/messages',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(salesA)}` },
      body: JSON.stringify({
        senderType: 'sales',
        message: 'Hi! Ako si Elena Cruz from AutoSPF+ Sales. Ano po ang maitutulong ko?',
      }),
    },
  );
  assert.equal(firstReply.response.status, 201);
  assert.equal(firstReply.body.conversation.hasHumanReply, true);

  const validWaiting = await jsonRequest(
    '/api/chat/sales/conversations/authed-profile-reuse/status',
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenFor(salesA)}` },
      body: JSON.stringify({ status: 'waiting_customer' }),
    },
  );
  assert.equal(validWaiting.response.status, 200);

  // Link booking, resolve, customer reopen keeps linkedBookingId intact while clearing stale assignment
  const orderId = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('orders').insertOne({
    _id: orderId,
    customer: authedCustomer._id,
    bookingReference: 'ASPF-261223-7788',
    orderNumber: 'ORD-7788',
    bookingDate: '2026-12-26',
    bookingTime: '10:00',
    status: 'pending_confirmation',
  });
  const linked = await jsonRequest(
    '/api/chat/sales/conversations/authed-profile-reuse/booking',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFor(salesA)}` },
      body: JSON.stringify({ bookingId: orderId.toString() }),
    },
  );
  assert.equal(linked.response.status, 200);
  assert.equal(linked.body.conversation.linkedBookingReference, 'ASPF-261223-7788');

  await jsonRequest('/api/chat/sales/conversations/authed-profile-reuse/status', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${tokenFor(salesA)}` },
    body: JSON.stringify({ status: 'resolved', reason: 'booking_created' }),
  });

  await jsonRequest('/api/chat/conversations/authed-profile-reuse/actions/reopen', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenFor(authedCustomer)}` },
    body: '{}',
  });

  const customerAfterReopen = await jsonRequest(
    '/api/chat/conversations/authed-profile-reuse/messages',
    { headers: { Authorization: `Bearer ${tokenFor(authedCustomer)}` } },
  );
  assert.equal(customerAfterReopen.body.conversation.status, 'needs_sales');
  assert.equal(customerAfterReopen.body.conversation.hasHumanReply, false);
  assert.equal(customerAfterReopen.body.conversation.linkedBookingReference, 'ASPF-261223-7788');
  assert.equal('assignedSalesName' in customerAfterReopen.body.conversation, false);
  assert.equal('assignedSalesUser' in customerAfterReopen.body.conversation, false);

  // Administrator delete preserves linked booking and writes ActivityLog audit entry
  const adminDeleted = await jsonRequest(
    '/api/chat/sales/conversations/authed-profile-reuse',
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenFor(admin)}` },
    },
  );
  assert.equal(adminDeleted.response.status, 200);
  assert.equal(adminDeleted.body.linkedBookingPreserved, true);
  assert.equal(await Order.countDocuments({ _id: orderId }), 1);
  const audit = await ActivityLog.findOne({
    action: 'Concierge Conversation Deleted',
    'metadata.conversationId': 'authed-profile-reuse',
  }).lean();
  assert.ok(audit);
  assert.equal(audit.metadata.linkedBookingPreserved, true);
});

test('private Copilot replays long web and mobile threads and discards late suggestions', async (t) => {
  const sales = await User.create({
    name: 'Sales QA', email: 'qa-copilot@example.test', role: 'sales',
    isVerified: true, status: 'active', isActive: true,
  });
  const headers = { Authorization: 'Bearer ' + tokenFor(sales) };
  const staff = (id, suffix = '', body) => jsonRequest('/api/chat/sales/conversations/' + id + suffix, {
    headers, method: suffix === '/assign' ? 'PATCH' : body ? 'POST' : 'GET', body: JSON.stringify(body),
  });
  const customer = (id, message) => jsonRequest('/api/chat/conversations/' + id + '/messages', {
    method: 'POST', body: JSON.stringify({ guestKey: 'guest-' + id, message, senderType: 'customer', clientMessageId: crypto.randomUUID() }),
  });
  for (const source of ['mobile', 'web']) {
    const conversationId = 'thread-' + source;
    const guestKey = 'guest-' + conversationId;
    await ChatConversation.create({
      conversationId, guestKey, source, status: 'needs_sales', handedOffAt: new Date(), customerName: 'Alex Cruz',
    });
    await ChatSession.create({sessionId:conversationId,leadName:'Alex Cruz',leadPhone:'09171234567'});
    await ChatMessage.insertMany(Array.from({length:211}, (_, i) => ({
      conversationId, sessionId: conversationId, sender: i ? 'assistant' : 'user',
      message: i ? 'I can help.' : 'Ceramic coating for my SUV, around 12k lang budget ko. Warranty?',
      createdAt: new Date(Date.now() - (220-i)*1000),
    })));
    const initial = await staff(conversationId);
    assert.equal(initial.response.status, 200);
    assert.equal(initial.body.conversation.copilot.budget.amount, 12000);
    const update = await customer(conversationId,'Toyota Fortuner 2024 pala, Saturday around 10 AM.');
    assert.equal(update.response.ok,true, JSON.stringify(update.body));
    assert.equal(JSON.stringify(update.body).includes('copilot'),false);
    const info = (await staff(conversationId)).body.conversation.copilot;
    assert.equal(info.vehicleLabel,'2024 Toyota Fortuner');
    assert.equal(info.category,'SUV');
    assert.equal(info.schedule.time,'10:00');
    assert.ok(info.unanswered.includes('Warranty coverage'));
    assert.deepEqual(info.actions,['accept']);
    assert.equal(info.suggestion,undefined);
    assert.equal(await ChatMessage.countDocuments({conversationId,sender:'assistant'}),210);
  }

  const id='thread-mobile';
  assert.equal((await staff(id,'/assign',{})).response.status,200);
  const current=(await staff(id)).body.conversation.copilot;
  const before=process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY='test-only';
  t.after(()=>{if(before===undefined)delete process.env.GROQ_API_KEY;else process.env.GROQ_API_KEY=before});
  const start=Promise.withResolvers();
  const gate=Promise.withResolvers();
  t.mock.method(axios,'post',async(_url,payload)=>{
    start.resolve(payload);
    await gate.promise;
    return {data:{choices:[{message:{content:'{"choice":0}'}}]}};
  });
  const late=staff(id,'/assist',{tool:'suggest',revision:current.revision});
  try {
    const payload=await Promise.race([start.promise,late.then(r=>assert.fail(JSON.stringify(r.body)))]);
    assert.doesNotMatch(JSON.stringify(payload),/Alex Cruz|09171234567|guest-thread/);
    const correction=await customer(id,'Sorry, 2023 pala yung model. Actually kaya ko pala hanggang 18k.');
    assert.equal(correction.response.ok,true);
  } finally {gate.resolve();}
  assert.equal((await late).response.status,409);
  const updated=(await staff(id)).body.conversation.copilot;
  assert.notEqual(updated.revision,current.revision);
  assert.equal(updated.vehicleLabel,'2023 Toyota Fortuner');
  assert.equal(updated.budget.amount,18000);
  assert.equal((await staff('thread-web')).body.conversation.copilot.budget.amount,12000);
  const publicDetail=await jsonRequest('/api/chat/conversations/'+id+'?guestKey=guest-'+id);
  assert.equal(publicDetail.response.status,200);
  assert.doesNotMatch(JSON.stringify(publicDetail.body),/"copilot"|"suggestion"/);
});
