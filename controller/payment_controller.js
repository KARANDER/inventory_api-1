const db = require('../config/db');
const Payment = require('../model/payment_model');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');
const SalesLock = require('../model/sales_lock_model');

const loadPaymentSnapshot = async (id) => {
  const [rows] = await db.query('SELECT * FROM payments WHERE id = ? LIMIT 1', [id]);
  return rows.length ? rows[0] : null;
};

const paymentController = {
  createPayment: async (req, res) => {
    try {
      // Check if payments module is locked
      const isLocked = await SalesLock.isLocked('payments');
      if (isLocked) {
        return res.status(403).json({
          success: false,
          message: 'Payments are currently locked. Cannot create payments.'
        });
      }

      const user_id = req.user.id;
      const image_url = req.file ? req.file.path : null;

      const paymentData = {
        ...req.body,
        image_url: image_url,
        user_id: user_id
      };

      const newPayment = await Payment.create(paymentData);
      const afterSnapshot = await loadPaymentSnapshot(newPayment.id);
      const payLabel = `Payment #${newPayment.id}${newPayment.amount ? ` (₹${newPayment.amount})` : ''}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'payments',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_PAYMENT',
        record_id: newPayment.id,
        record_identifier: payLabel,
        record_label: payLabel,
        description: `Created ${payLabel}`,
        target_table: 'payments',
        undo_mode: 'CUSTOM_HANDLER',
        after_data: afterSnapshot || newPayment,
        changes: buildCreateSnapshot(newPayment),
        action_data: { payment_id: newPayment.id }
      });
      res.status(201).json({ success: true, message: "Payment created and account balance updated.", data: newPayment, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  getAllPayments: async (req, res) => {
    try {
      const { page = 1, limit = 10, search = '', contact_id = null } = req.body;

      const result = await Payment.findAllPaginated({
        page: parseInt(page),
        limit: parseInt(limit),
        search: search || '',
        contact_id: contact_id || null
      });

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination
      });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  updatePayment: async (req, res) => {
    try {
      const paymentId = req.body.id;
      const user_id = req.user.id;
      const image_url = req.file ? req.file.path : null;
      const updateData = { ...req.body, user_id };
      if (image_url) updateData.image_url = image_url;

      const oldSnapshot = await loadPaymentSnapshot(paymentId);
      const updatedPayment = await Payment.update(paymentId, updateData);
      const afterSnapshot = await loadPaymentSnapshot(paymentId);
      const payLabel = `Payment #${paymentId}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'payments',
        action_type: 'UPDATE',
        undo_action_type: oldSnapshot ? 'UPDATE_PAYMENT' : null,
        record_id: paymentId,
        record_identifier: payLabel,
        record_label: payLabel,
        description: `Updated ${payLabel}`,
        target_table: 'payments',
        undo_mode: 'CUSTOM_HANDLER',
        before_data: oldSnapshot,
        after_data: afterSnapshot || updatedPayment,
        changes: oldSnapshot ? compareChanges(oldSnapshot, afterSnapshot || updateData) : null,
        action_data: { payment_id: Number(paymentId) }
      });
      res.status(200).json({ success: true, message: "Payment updated successfully.", data: updatedPayment, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deletePayment: async (req, res) => {
    try {
      const paymentId = req.body.id;
      const oldSnapshot = await loadPaymentSnapshot(paymentId);
      const affectedRows = await Payment.delete(paymentId);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Payment not found' });
      }
      const payLabel = `Payment #${paymentId}${oldSnapshot?.amount ? ` (₹${oldSnapshot.amount})` : ''}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'payments',
        action_type: 'DELETE',
        undo_action_type: oldSnapshot ? 'DELETE_PAYMENT' : null,
        record_id: paymentId,
        record_identifier: payLabel,
        record_label: payLabel,
        description: `Deleted ${payLabel}`,
        target_table: 'payments',
        undo_mode: 'CUSTOM_HANDLER',
        before_data: oldSnapshot,
        changes: oldSnapshot ? buildDeleteSnapshot(oldSnapshot) : null,
        action_data: { payment_id: Number(paymentId) }
      });
      res.status(200).json({ success: true, message: "Payment deleted successfully.", undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Delete all payments
  deleteAllPayments: async (req, res) => {
    try {
      const result = await Payment.deleteAll();
      await logUserActivity(req, {
        model_name: 'payments',
        action_type: 'DELETE',
        description: `Deleted all payments (${result.deletedCount} records)`
      });
      res.status(200).json({
        success: true,
        message: `Successfully deleted ${result.deletedCount} payments`,
        deletedCount: result.deletedCount
      });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Batch delete multiple payments by IDs
  batchDeletePayments: async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: 'Request body must contain ids array.' });
      }

      let deletedCount = 0;
      const failed = [];
      const deletedSnapshots = [];

      for (const id of ids) {
        try {
          const snap = await loadPaymentSnapshot(id);
          const affectedRows = await Payment.delete(id);
          if (affectedRows === 0) {
            failed.push({ id, message: 'Payment not found' });
          } else {
            deletedCount++;
            if (snap) deletedSnapshots.push(snap);
          }
        } catch (error) {
          failed.push({ id, message: error.message });
        }
      }

      if (deletedSnapshots.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'payments',
          action_type: 'BATCH_DELETE',
          undo_action_type: 'BATCH_DELETE_PAYMENTS',
          record_id: deletedSnapshots.map((r) => r.id).join(','),
          record_identifier: `${deletedSnapshots.length} Payment(s)`,
          description: `Batch deleted ${deletedSnapshots.length} payment(s)`,
          target_table: 'payments',
          undo_mode: 'CUSTOM_HANDLER',
          before_data: deletedSnapshots,
          changes: { deleted_count: { old: deletedSnapshots.length, new: 0 } },
          action_data: { ids: deletedSnapshots.map((r) => r.id) }
        });
      }

      res.status(200).json({ success: true, deletedCount, failed });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deletePaymentsByContactId: async (req, res) => {
    try {
      const { contact_id } = req.body;
      if (!contact_id) {
        return res.status(400).json({ success: false, message: 'contact_id is required.' });
      }

      const result = await Payment.deleteByContactId(contact_id);
      await logUserActivity(req, {
        model_name: 'payments',
        action_type: 'DELETE',
        description: `Deleted payments by contact_id ${contact_id} (${result.deletedPayments} payments, ${result.deletedPurchaseInvoices} purchase invoices)`
      });

      res.status(200).json({
        success: true,
        message: `Deleted ${result.deletedPayments} payments and ${result.deletedPurchaseInvoices} purchase invoices for contact_id ${contact_id}`,
        contact_id,
        contact_code: result.contactCode,
        deletedCount: result.deletedCount,
        deletedPayments: result.deletedPayments,
        deletedPurchaseInvoices: result.deletedPurchaseInvoices
      });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  }

};
module.exports = paymentController;
