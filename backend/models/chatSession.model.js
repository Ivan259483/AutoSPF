import mongoose from 'mongoose';
import { operationalClassificationPlugin } from '../plugins/operationalClassification.plugin.js';

const chatSessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    leadName: String,
    leadEmail: String,
    leadPhone: String,
    leadCapturedAt: Date,
    lastIntent: String,
    lastVehicleType: String,
    lastVehicleMake: String,
    lastVehicleModel: String,
    lastVehicleLabel: String,
    lastServiceInterest: String,
    lastPackageInterest: String,
    lastProtectionGoal: String,
    lastBookingIntentAt: Date,
    preferredLanguage: {
      type: String,
      enum: ['english', 'tagalog', 'taglish'],
    },
    lastDetectedLanguage: {
      type: String,
      enum: ['english', 'tagalog', 'taglish'],
    },
    // Thread-local conversational hints. Never used as authorization or a booking selection.
    languagePinned: Boolean,
    budgetPHP: { type: Number, min: 1 },
    selectedPackage: String,
    suspendedIntent: String,
    lastQuestionTopic: String,
    lastTopic: String,
    lastAnsweredIntent: String,
    lastFallbackAt: Date,
    consecutiveFallbackCount: { type: Number, default: 0 },
    lastAssistantReplySignature: String,
    conversationContinuityScore: { type: Number, default: 0 },
    memoryUpdatedAt: Date,
    onboarding: {
      status: {
        type: String,
        enum: ['collecting', 'submitting', 'sent', 'failed'],
      },
      step: {
        type: String,
        enum: ['firstName', 'lastName', 'email', 'phone'],
      },
      intent: String,
      draft: {
        firstName: String,
        lastName: String,
        email: String,
        phone: String,
      },
      correction: {
        field: {
          type: String,
          enum: ['firstName', 'lastName', 'email', 'phone'],
        },
        returnStep: {
          type: String,
          enum: ['firstName', 'lastName', 'email', 'phone'],
        },
        requestedAt: Date,
      },
      startedAt: Date,
      completedAt: Date,
      lastError: String,
      lastSuccessfulStep: {
        type: String,
        enum: ['firstName', 'lastName', 'email', 'phone'],
      },
      lastSubmittedField: {
        type: String,
        enum: ['firstName', 'lastName', 'email', 'phone'],
      },
      lastSubmittedValue: String,
      lastSubmittedAt: Date,
    },
    pendingMessage: String,
    pendingAt: Date,
    lastHandoffPromptAt: Date,
    handoffPromptCount: { type: Number, default: 0 },
    conversationFrustrationScore: { type: Number, default: 0 },
    source: String,
  },
  { timestamps: true }
);

chatSessionSchema.plugin(operationalClassificationPlugin, {
  collectionName: 'chat_sessions',
  label: (session) => session.leadName || session.leadEmail || session.sessionId,
});

export default mongoose.model('ChatSession', chatSessionSchema);
