const db = require('../config/db');
const Receipt = require('../model/receipt_model');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');
const SalesLock = require('../model/sales_lock_model');

const loadReceiptSnapshot = async (id) => {
  const [rows] = await db.query('SELECT * FROM receipts WHERE id = ? LIMIT 1', [id]);
  if (!rows.length) return null;
  const r = rows[0];
  let pairedSupplierId = null;
  if (r.account_id === null && r.linked_payment_id) {
    const [pRows] = await db.query('SELECT contact_id FROM payments WHERE id = ? LIMIT 1', [r.linked_payment_id]);
    if (pRows.length) pairedSupplierId = pRows[0].contact_id;
  }
  return {
    ...r,
    is_direct_transfer: r.account_id === null && Boolean(pairedSupplierId),
    customer_id: r.contact_id,
    supplier_id: pairedSupplierId,
    paired_supplier_id: pairedSupplierId
  };
};

const receiptController = {
  createReceipt: async (req, res) => {
    try {
      // Check if receipts module is locked
      const isLocked = await SalesLock.isLocked('receipts');
      if (isLocked) {
        return res.status(403).json({
          success: false,
          message: 'Receipts are currently locked. Cannot create receipts.'
        });
      }

      const user_id = req.user.id;
      const image_url = req.file ? req.file.path : null;

      const receiptData = {
        ...req.body,
        image_url: image_url,
        user_id: user_id
      };

      const newReceipt = await Receipt.create(receiptData);
      const afterSnapshot = await loadReceiptSnapshot(newReceipt.id);
      const recLabel = `Receipt #${newReceipt.id}${newReceipt.amount ? ` (₹${newReceipt.amount})` : ''}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'receipts',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECEIPT',
        record_id: newReceipt.id,
        record_identifier: recLabel,
        record_label: recLabel,
        description: `Created ${recLabel}`,
        target_table: 'receipts',
        undo_mode: 'CUSTOM_HANDLER',
        after_data: afterSnapshot || newReceipt,
        changes: buildCreateSnapshot(newReceipt),
        action_data: { receipt_id: newReceipt.id }
      });
      res.status(201).json({ success: true, message: "Receipt created and account balance updated.", data: newReceipt, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  getAllReceipts: async (req, res) => {
    try {
      const { page = 1, limit = 10, search = '', contact_id = null } = req.body;

      const result = await Receipt.findAllPaginated({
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
  updateReceipt: async (req, res) => {
    try {
      const receiptId = req.body.id;
      const user_id = req.user.id;
      const image_url = req.file ? req.file.path : null;
      const updateData = { ...req.body, user_id };
      if (image_url) updateData.image_url = image_url;

      const oldSnapshot = await loadReceiptSnapshot(receiptId);
      const updatedReceipt = await Receipt.update(receiptId, updateData);
      const afterSnapshot = await loadReceiptSnapshot(receiptId);
      const recLabel = `Receipt #${receiptId}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'receipts',
        action_type: 'UPDATE',
        undo_action_type: oldSnapshot ? 'UPDATE_RECEIPT' : null,
        record_id: receiptId,
        record_identifier: recLabel,
        record_label: recLabel,
        description: `Updated ${recLabel}`,
        target_table: 'receipts',
        undo_mode: 'CUSTOM_HANDLER',
        before_data: oldSnapshot,
        after_data: afterSnapshot || updatedReceipt,
        changes: oldSnapshot ? compareChanges(oldSnapshot, afterSnapshot || updateData) : null,
        action_data: { receipt_id: Number(receiptId) }
      });
      res.status(200).json({ success: true, message: "Receipt updated successfully.", data: updatedReceipt, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: "Server Error", error: error.message });
    }
  },

  deleteReceipt: async (req, res) => {
    try {
      const receiptId = req.body.id;
      const oldSnapshot = await loadReceiptSnapshot(receiptId);
      const affectedRows = await Receipt.delete(receiptId);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Receipt not found' });
      }
      const recLabel = `Receipt #${receiptId}${oldSnapshot?.amount ? ` (₹${oldSnapshot.amount})` : ''}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'receipts',
        action_type: 'DELETE',
        undo_action_type: oldSnapshot ? 'DELETE_RECEIPT' : null,
        record_id: receiptId,
        record_identifier: recLabel,
        record_label: recLabel,
        description: `Deleted ${recLabel}`,
        target_table: 'receipts',
        undo_mode: 'CUSTOM_HANDLER',
        before_data: oldSnapshot,
        changes: oldSnapshot ? buildDeleteSnapshot(oldSnapshot) : null,
        action_data: { receipt_id: Number(receiptId) }
      });
      res.status(200).json({ success: true, message: "Receipt deleted successfully.", undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: "Server Error", error: error.message });
    }
  },

  // Delete all receipts
  deleteAllReceipts: async (req, res) => {
    try {
      const result = await Receipt.deleteAll();
      await logUserActivity(req, {
        model_name: 'receipts',
        action_type: 'DELETE',
        description: `Deleted all receipts (${result.deletedCount} records)`
      });
      res.status(200).json({
        success: true,
        message: `Successfully deleted ${result.deletedCount} receipts`,
        deletedCount: result.deletedCount
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Server Error", error: error.message });
    }
  },

  // Batch delete multiple receipts by IDs
  batchDeleteReceipts: async (req, res) => {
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
          const snap = await loadReceiptSnapshot(id);
          const affectedRows = await Receipt.delete(id);
          if (affectedRows === 0) {
            failed.push({ id, message: 'Receipt not found' });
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
          model_name: 'receipts',
          action_type: 'BATCH_DELETE',
          undo_action_type: 'BATCH_DELETE_RECEIPTS',
          record_id: deletedSnapshots.map((r) => r.id).join(','),
          record_identifier: `${deletedSnapshots.length} Receipt(s)`,
          description: `Batch deleted ${deletedSnapshots.length} receipt(s)`,
          target_table: 'receipts',
          undo_mode: 'CUSTOM_HANDLER',
          before_data: deletedSnapshots,
          changes: { deleted_count: { old: deletedSnapshots.length, new: 0 } },
          action_data: { ids: deletedSnapshots.map((r) => r.id) }
        });
      }

      res.status(200).json({ success: true, deletedCount, failed });
    } catch (error) {
      res.status(500).json({ success: false, message: "Server Error", error: error.message });
    }
  },

  deleteReceiptsByContactId: async (req, res) => {
    try {
      const { contact_id } = req.body;
      if (!contact_id) {
        return res.status(400).json({ success: false, message: 'contact_id is required.' });
      }

      const result = await Receipt.deleteByContactId(contact_id);
      await logUserActivity(req, {
        model_name: 'receipts',
        action_type: 'DELETE',
        description: `Deleted receipts by contact_id ${contact_id} (${result.deletedReceipts} receipts, ${result.deletedSalesInvoices} sales invoices)`
      });

      res.status(200).json({
        success: true,
        message: `Deleted ${result.deletedReceipts} receipts and ${result.deletedSalesInvoices} sales invoices for contact_id ${contact_id}`,
        contact_id,
        contact_code: result.contactCode,
        deletedCount: result.deletedCount,
        deletedReceipts: result.deletedReceipts,
        deletedSalesInvoices: result.deletedSalesInvoices
      });
    } catch (error) {
      res.status(500).json({ success: false, message: "Server Error", error: error.message });
    }
  },

  createDirectSupplierTransfer: async (req, res) => {
    try {
      const isLocked = await SalesLock.isLocked('receipts');
      if (isLocked) {
        return res.status(403).json({
          success: false,
          message: 'Receipts are currently locked. Cannot process transfer.'
        });
      }

      const user_id = req.user.id;
      const transferData = {
        ...req.body,
        user_id
      };

      const result = await Receipt.createDirectSupplierTransfer(transferData);
      const afterSnapshot = await loadReceiptSnapshot(result.receipt_id);

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'receipts',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_DIRECT_TRANSFER',
        record_id: result.receipt_id,
        record_identifier: `Direct Transfer #${result.receipt_id} (₹${result.amount})`,
        description: `Direct transfer of ₹ ${result.amount} from Customer (${result.customer_name}) to Supplier (${result.supplier_name})`,
        target_table: 'receipts',
        undo_mode: 'CUSTOM_HANDLER',
        after_data: afterSnapshot || result,
        changes: buildCreateSnapshot(result),
        action_data: { receipt_id: result.receipt_id }
      });

      res.status(201).json({
        success: true,
        message: 'Direct supplier transfer processed successfully.',
        data: result,
        undoActionId
      });
    } catch (error) {
      console.error('Error in createDirectSupplierTransfer:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  },

  updateDirectSupplierTransfer: async (req, res) => {
    try {
      const isLocked = await SalesLock.isLocked('receipts');
      if (isLocked) {
        return res.status(403).json({
          success: false,
          message: 'Receipts are currently locked. Cannot process transfer.'
        });
      }

      const { id } = req.params;
      const user_id = req.user.id;
      const transferData = {
        ...req.body,
        user_id
      };

      const oldSnapshot = await loadReceiptSnapshot(id);
      const result = await Receipt.updateDirectSupplierTransfer(id, transferData);
      const afterSnapshot = await loadReceiptSnapshot(id);

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'receipts',
        action_type: 'UPDATE',
        undo_action_type: oldSnapshot ? 'UPDATE_RECEIPT' : null,
        record_id: id,
        record_identifier: `Direct Transfer #${id} (₹${result.amount})`,
        description: `Updated direct transfer of ₹ ${result.amount} from Customer (${result.customer_name}) to Supplier (${result.supplier_name})`,
        target_table: 'receipts',
        undo_mode: 'CUSTOM_HANDLER',
        before_data: oldSnapshot,
        after_data: afterSnapshot || result,
        changes: oldSnapshot ? compareChanges(oldSnapshot, afterSnapshot || result) : null,
        action_data: { receipt_id: Number(id) }
      });

      res.status(200).json({
        success: true,
        message: 'Direct supplier transfer updated successfully.',
        data: result,
        undoActionId
      });
    } catch (error) {
      console.error('Error in updateDirectSupplierTransfer:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  }

};
module.exports = receiptController;