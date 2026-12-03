import mongoose from 'mongoose';
import {
  OPERATIONAL_ACTIVITY_TYPES,
  operationalClassificationPlugin,
} from '../plugins/operationalClassification.plugin.js';

const activityLogSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: [
      // ── Authentication ──
      'login',
      'logout',
      'failed_login',
      'password_reset',
      'account_lock',
      'session_restore',
      'email_verified',
      'login_otp_sent',
      'failed_login_otp',
      'password_set',
      // System-authorized client ownership setup evidence. This remains an
      // authoritative auth audit and is intentionally not in the deletable
      // DEMO_OPERATIONAL_ACTIVITY_TYPES manifest.
      'client_administrator_setup_completed',

      // ── User Management ──
      'user_created',
      'user_edited',
      'role_changed',
      'user_deactivated',
      'user_deleted',
      'user_restored',
      'user_archived',
      'user_activated',

      // ── Bookings ──
      'booking_created',
      'booking_updated',
      'booking_cancelled',
      'booking_completed',
      'booking_assigned',
      'booking_started',
      'new_booking',
      'status_change',

      // ── POS / Sales ──
      'payment_success',
      'payment_failed',
      'payment_completed',
      'invoice_generated',
      'billing_update',
      'billing_checkout',
      'refund_processed',
      'pos_transaction',
      'price_override',

      // ── Inventory ──
      'stock_in',
      'stock_out',
      'low_stock',
      'inventory_edit',
      'inventory_update',
      'inventory_deduction',

      // ── Service Staff ──
      'service_started',
      'service_progress',
      'service_completed',
      'started_job',
      'completed_job',

      // ── Quality Control ──
      'qc_approved',
      'qc_returned',
      'qc_stage_update',
      'qc_handoff_sheet',

      // ── Customer ──
      'customer_registered',
      'customer_booking',
      'customer_payment',
      'customer_status_change',

      // ── System ──
      'access_denied',
      'system_error',
      'api_error',
      'sync_failed',
      'database_issue',
      'maintenance',
      'settings',
      'generated_report',
    ],
    required: true
  },
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    required: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false
  },
  userName: {
    type: String,
    required: true
  },
  userRole: {
    type: String,
    default: 'system'
  },
  module: {
    type: String,
    enum: ['Auth', 'Booking', 'User', 'POS', 'Inventory', 'System', 'Settings', 'Report', 'Service', 'Customer', 'QualityChecker'],
    default: 'System'
  },
  action: {
    type: String,
    default: ''
  },
  status: {
    type: String,
    enum: ['success', 'warning', 'error', 'info'],
    default: 'success'
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  }
}, {
  timestamps: true
});

// Per-user/staff activity timeline
activityLogSchema.index({ userId: 1, createdAt: -1 });
// Admin log filtering by category + recency
activityLogSchema.index({ type: 1, module: 1, createdAt: -1 });
// Keep bare createdAt for global timeline queries (admin dashboard)
activityLogSchema.index({ createdAt: -1 });
activityLogSchema.plugin(operationalClassificationPlugin, {
  resolveCollectionName: (activity) => (
    OPERATIONAL_ACTIVITY_TYPES.includes(activity.type) ? 'activity' : null
  ),
  label: (activity) => activity.title || activity.action || activity.type,
});

const ActivityLog = mongoose.model('ActivityLog', activityLogSchema);

export default ActivityLog;
