const JournalCustomerModel = require('../model/journal_customer_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const journalCustomerController = {
  // Get all customers (for dropdown)
  getAll: async (req, res) => {
    try {
      const customers = await JournalCustomerModel.getAll();

      // For dropdown we only really need id + name, but return full objects for flexibility
      res.status(200).json({
        success: true,
        data: customers,
      });
    } catch (error) {
      console.error('Error in getAll journal customers:', error);
      res
        .status(500)
        .json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Create new customer
  create: async (req, res) => {
    try {
      const { name, notes } = req.body;

      if (!name || !name.trim()) {
        return res
          .status(400)
          .json({ success: false, message: 'Customer name is required' });
      }

      const newCustomer = await JournalCustomerModel.create({
        name: name.trim(),
        notes: notes || null,
      });

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'journal_customers',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newCustomer.id,
        record_identifier: newCustomer.name,
        record_label: newCustomer.name,
        description: `Created journal customer: ${newCustomer.name}`,
        target_table: 'journal_customers',
        undo_mode: 'DELETE_INSERTED',
        after_data: newCustomer,
        changes: buildCreateSnapshot(newCustomer),
        action_data: { table_name: 'journal_customers', created_ids: [newCustomer.id] }
      });

      res.status(201).json({
        success: true,
        message: 'Customer created successfully',
        data: newCustomer,
        undoActionId,
      });
    } catch (error) {
      console.error('Error in create journal customer:', error);

      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(400).json({
          success: false,
          message: 'Customer with this name already exists',
        });
      }

      res
        .status(500)
        .json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Update customer
  update: async (req, res) => {
    try {
      const { id, name, notes } = req.body;

      if (!id) {
        return res
          .status(400)
          .json({ success: false, message: 'Customer ID is required' });
      }

      if (name !== undefined && !name.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Customer name cannot be empty',
        });
      }

      const oldRecord = await JournalCustomerModel.getById(id);
      if (!oldRecord) {
        return res
          .status(404)
          .json({ success: false, message: 'Customer not found' });
      }

      const updatedCustomer = await JournalCustomerModel.update(id, {
        name: name !== undefined ? name.trim() : undefined,
        notes,
      });

      if (!updatedCustomer) {
        return res
          .status(404)
          .json({ success: false, message: 'Customer not found' });
      }

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'journal_customers',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: updatedCustomer.name,
        record_label: updatedCustomer.name,
        description: `Updated journal customer: ${updatedCustomer.name}`,
        target_table: 'journal_customers',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedCustomer,
        changes: compareChanges(oldRecord, updatedCustomer),
        action_data: { table_name: 'journal_customers', previous_values: [oldRecord] }
      });

      res.status(200).json({
        success: true,
        message: 'Customer updated successfully',
        data: updatedCustomer,
        undoActionId,
      });
    } catch (error) {
      console.error('Error in update journal customer:', error);

      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(400).json({
          success: false,
          message: 'Customer with this name already exists',
        });
      }

      res
        .status(500)
        .json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Delete customer
  delete: async (req, res) => {
    try {
      const { id } = req.body;

      if (!id) {
        return res
          .status(400)
          .json({ success: false, message: 'Customer ID is required' });
      }

      const oldRecord = await JournalCustomerModel.getById(id);
      if (!oldRecord) {
        return res
          .status(404)
          .json({ success: false, message: 'Customer not found' });
      }

      const deleted = await JournalCustomerModel.delete(id);

      if (!deleted) {
        return res
          .status(404)
          .json({ success: false, message: 'Customer not found' });
      }

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'journal_customers',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.name,
        record_label: oldRecord.name,
        description: `Deleted journal customer ${oldRecord.name}`,
        target_table: 'journal_customers',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'journal_customers', deleted_records: [oldRecord] }
      });

      res
        .status(200)
        .json({ success: true, message: 'Customer deleted successfully', undoActionId });
    } catch (error) {
      console.error('Error in delete journal customer:', error);

      if (error.message.includes('Cannot delete')) {
        return res
          .status(400)
          .json({ success: false, message: error.message });
      }

      res
        .status(500)
        .json({ success: false, message: 'Server Error', error: error.message });
    }
  },
};

module.exports = journalCustomerController;

