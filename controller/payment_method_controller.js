const PaymentMethodModel = require('../model/payment_method_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const paymentMethodController = {
  // Get all payment methods
  getAll: async (req, res) => {
    try {
      const methods = await PaymentMethodModel.getAll();
      res.status(200).json({ success: true, data: methods });
    } catch (error) {
      console.error('Error in getAll payment methods:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Create new payment method
  create: async (req, res) => {
    try {
      const { name } = req.body;

      if (!name || !name.trim()) {
        return res.status(400).json({ success: false, message: 'Payment method name is required' });
      }

      const newMethod = await PaymentMethodModel.create(name.trim());

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'payment_methods',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newMethod.id,
        record_identifier: newMethod.name || name,
        record_label: newMethod.name || name,
        description: `Created payment method: ${name}`,
        target_table: 'payment_methods',
        undo_mode: 'DELETE_INSERTED',
        after_data: newMethod,
        changes: buildCreateSnapshot(newMethod),
        action_data: { table_name: 'payment_methods', created_ids: [newMethod.id] }
      });

      res.status(201).json({ success: true, message: 'Payment method created successfully', data: newMethod, undoActionId });
    } catch (error) {
      console.error('Error in create payment method:', error);
      
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(400).json({ success: false, message: 'Payment method with this name already exists' });
      }
      
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Update payment method
  update: async (req, res) => {
    try {
      const { id, name } = req.body;

      if (!id) {
        return res.status(400).json({ success: false, message: 'Payment method ID is required' });
      }

      if (!name || !name.trim()) {
        return res.status(400).json({ success: false, message: 'Payment method name is required' });
      }

      const oldRecord = await PaymentMethodModel.getById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Payment method not found' });
      }

      const updatedMethod = await PaymentMethodModel.update(id, name.trim());

      if (!updatedMethod) {
        return res.status(404).json({ success: false, message: 'Payment method not found' });
      }

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'payment_methods',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: updatedMethod.name || name,
        record_label: updatedMethod.name || name,
        description: `Updated payment method: ${name}`,
        target_table: 'payment_methods',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedMethod,
        changes: compareChanges(oldRecord, updatedMethod),
        action_data: { table_name: 'payment_methods', previous_values: [oldRecord] }
      });

      res.status(200).json({ success: true, message: 'Payment method updated successfully', data: updatedMethod, undoActionId });
    } catch (error) {
      console.error('Error in update payment method:', error);
      
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(400).json({ success: false, message: 'Payment method with this name already exists' });
      }
      
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Delete payment method
  delete: async (req, res) => {
    try {
      const { id } = req.body;

      if (!id) {
        return res.status(400).json({ success: false, message: 'Payment method ID is required' });
      }

      const oldRecord = await PaymentMethodModel.getById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Payment method not found' });
      }

      const deleted = await PaymentMethodModel.delete(id);

      if (!deleted) {
        return res.status(404).json({ success: false, message: 'Payment method not found' });
      }

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'payment_methods',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.name || `Method #${id}`,
        record_label: oldRecord.name || `Method #${id}`,
        description: `Deleted payment method ${oldRecord.name || id}`,
        target_table: 'payment_methods',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'payment_methods', deleted_records: [oldRecord] }
      });

      res.status(200).json({ success: true, message: 'Payment method deleted successfully', undoActionId });
    } catch (error) {
      console.error('Error in delete payment method:', error);
      
      if (error.message.includes('Cannot delete')) {
        return res.status(400).json({ success: false, message: error.message });
      }
      
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  }
};

module.exports = paymentMethodController;


