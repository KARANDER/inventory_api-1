const SupplierKGDeduction = require('../model/supplier_kg_model');
const { recalculateSupplierKGBalances } = require('../utils/supplier_balance_helper');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const supplierKGController = {
  createDeduction: async (req, res) => {
    try {
      const {
        contact_id,
        supplier2_id,
        transfer_contact_id,
        date,
        net_kg,
        notes,
        material_type,
        entry_type,
        supplier2_entry_type,
        transfer_entry_type,
      } = req.body;
      const partnerId = supplier2_id ?? transfer_contact_id ?? null;
      const partnerEntryType = supplier2_entry_type ?? transfer_entry_type ?? 'CR';
      if (!contact_id) {
        return res.status(400).json({ success: false, message: 'Supplier is required' });
      }
      if (!net_kg || parseFloat(net_kg) <= 0) {
        return res.status(400).json({ success: false, message: 'Net KG must be greater than 0' });
      }

      const result = await SupplierKGDeduction.create({
        contact_id,
        supplier2_id: partnerId,
        date,
        net_kg,
        notes,
        material_type,
        entry_type: entry_type || 'CR',
        supplier2_entry_type: partnerEntryType,
      });

      const afterSnapshot = await SupplierKGDeduction.getById(result.id);
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'supplier_kg_deductions',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_SUPPLIER_KG',
        record_id: result.id,
        record_identifier: `KG #${result.id} (${net_kg} kg)`,
        description: partnerId
          ? `Transferred ${net_kg} Net KG between suppliers ${contact_id} (${result.entry_type}) & ${partnerId} (${result.transfer_entry_type})`
          : `Recorded ${net_kg} Net KG (${result.entry_type}) for supplier ${contact_id}`,
        target_table: 'supplier_kg_deductions',
        undo_mode: 'CUSTOM_HANDLER',
        after_data: afterSnapshot || result,
        changes: buildCreateSnapshot(afterSnapshot || result),
        action_data: { deduction_id: result.id }
      });

      res.status(201).json({
        success: true,
        message: partnerId
          ? 'Supplier-to-supplier Net KG transfer recorded successfully'
          : 'Net KG entry recorded successfully',
        data: result,
        undoActionId
      });
    } catch (error) {
      console.error('Error creating Net KG deduction:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  },

  getAllDeductions: async (req, res) => {
    try {
      const options = {
        contact_id: req.body.contact_id || req.query.contact_id || null,
        page: parseInt(req.body.page || req.query.page || 1, 10),
        limit: parseInt(req.body.limit || req.query.limit || 50, 10),
        search: req.body.search || req.query.search || ''
      };

      const result = await SupplierKGDeduction.getAll(options);
      res.status(200).json({
        success: true,
        data: result.data,
        pagination: {
          total: result.total,
          page: result.page,
          totalPages: result.totalPages,
          limit: options.limit
        }
      });
    } catch (error) {
      console.error('Error getting Net KG deductions:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  },

  getDeductionById: async (req, res) => {
    try {
      const id = req.params.id || req.body.id;
      const deduction = await SupplierKGDeduction.getById(id);
      if (!deduction) {
        return res.status(404).json({ success: false, message: 'Deduction not found' });
      }
      res.status(200).json({ success: true, data: deduction });
    } catch (error) {
      console.error('Error getting Net KG deduction:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  },

  updateDeduction: async (req, res) => {
    try {
      const id = req.params.id || req.body.id;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Deduction ID is required' });
      }
      const {
        contact_id,
        supplier2_id,
        transfer_contact_id,
        date,
        net_kg,
        notes,
        entry_type,
        supplier2_entry_type,
        transfer_entry_type,
      } = req.body;
      const partnerId =
        supplier2_id !== undefined
          ? supplier2_id
          : transfer_contact_id !== undefined
            ? transfer_contact_id
            : undefined;
      const partnerEntryType =
        supplier2_entry_type !== undefined
          ? supplier2_entry_type
          : transfer_entry_type !== undefined
            ? transfer_entry_type
            : undefined;

      const oldSnapshot = await SupplierKGDeduction.getById(id);
      const result = await SupplierKGDeduction.update(id, {
        contact_id,
        supplier2_id: partnerId,
        date,
        net_kg,
        notes,
        entry_type,
        supplier2_entry_type: partnerEntryType,
      });
      const afterSnapshot = await SupplierKGDeduction.getById(id);

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'supplier_kg_deductions',
        action_type: 'UPDATE',
        undo_action_type: oldSnapshot ? 'UPDATE_SUPPLIER_KG' : null,
        record_id: id,
        record_identifier: `KG #${id}`,
        description: `Updated Net KG deduction ${id}`,
        target_table: 'supplier_kg_deductions',
        undo_mode: 'CUSTOM_HANDLER',
        before_data: oldSnapshot,
        after_data: afterSnapshot || result,
        changes: oldSnapshot ? compareChanges(oldSnapshot, afterSnapshot || result) : null,
        action_data: { deduction_id: Number(id) }
      });

      res.status(200).json({
        success: true,
        message: 'Net KG deduction updated and balances recalculated',
        data: result,
        undoActionId
      });
    } catch (error) {
      console.error('Error updating Net KG deduction:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  },

  deleteDeduction: async (req, res) => {
    try {
      const id = req.params.id || req.body.id;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Deduction ID is required' });
      }

      const oldSnapshot = await SupplierKGDeduction.getById(id);
      const result = await SupplierKGDeduction.delete(id);

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'supplier_kg_deductions',
        action_type: 'DELETE',
        undo_action_type: oldSnapshot ? 'DELETE_SUPPLIER_KG' : null,
        record_id: id,
        record_identifier: `KG #${id}${oldSnapshot?.net_kg ? ` (${oldSnapshot.net_kg} kg)` : ''}`,
        description: `Deleted Net KG deduction ${id}`,
        target_table: 'supplier_kg_deductions',
        undo_mode: 'CUSTOM_HANDLER',
        before_data: oldSnapshot,
        changes: oldSnapshot ? buildDeleteSnapshot(oldSnapshot) : null,
        action_data: { deduction_id: Number(id) }
      });

      res.status(200).json({
        success: true,
        message: 'Net KG deduction deleted and balances recalculated',
        data: result,
        undoActionId
      });
    } catch (error) {
      console.error('Error deleting Net KG deduction:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  },

  batchDeleteDeductions: async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: 'ids array is required' });
      }
      const deletedSnapshots = [];
      for (const id of ids) {
        const snap = await SupplierKGDeduction.getById(id);
        if (snap) deletedSnapshots.push(snap);
      }
      const result = await SupplierKGDeduction.batchDelete(ids);

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'supplier_kg_deductions',
        action_type: 'BATCH_DELETE',
        undo_action_type: deletedSnapshots.length > 0 ? 'BATCH_DELETE_SUPPLIER_KG' : null,
        record_id: ids.join(','),
        record_identifier: `${result.deletedCount} Net KG entry(s)`,
        description: `Batch deleted ${result.deletedCount} Net KG deduction(s)`,
        target_table: 'supplier_kg_deductions',
        undo_mode: 'CUSTOM_HANDLER',
        before_data: deletedSnapshots,
        changes: { deleted_count: { old: deletedSnapshots.length, new: 0 } },
        action_data: { ids }
      });

      res.status(200).json({
        success: true,
        message: `Successfully deleted ${result.deletedCount} Net KG deduction(s)`,
        ...result,
        undoActionId
      });
    } catch (error) {
      console.error('Error batch deleting Net KG deductions:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  },

  deleteDeductionsByContact: async (req, res) => {
    try {
      const contact_id = req.body.contact_id || req.params.contact_id;
      if (!contact_id) {
        return res.status(400).json({ success: false, message: 'contact_id is required' });
      }
      const result = await SupplierKGDeduction.deleteByContactId(contact_id);

      if (logUserActivity) {
        try {
          await logUserActivity(req, {
            model_name: 'supplier_kg_deductions',
            action_type: 'DELETE',
            record_id: contact_id,
            description: `Deleted all Net KG deductions for supplier ${contact_id}`
          });
        } catch (e) {
          console.warn('Activity log failed:', e.message);
        }
      }

      res.status(200).json({
        success: true,
        message: `Successfully deleted ${result.deletedCount} Net KG deduction(s) for supplier`,
        ...result
      });
    } catch (error) {
      console.error('Error deleting Net KG deductions by supplier:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  },

  recalculateBalances: async (req, res) => {
    try {
      const contact_id = req.body.contact_id || req.params.contact_id;
      if (!contact_id) {
        return res.status(400).json({ success: false, message: 'contact_id is required' });
      }
      const result = await recalculateSupplierKGBalances(contact_id);
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      console.error('Error recalculating KG balances:', error);
      res.status(500).json({ success: false, message: error.message || 'Server Error' });
    }
  }
};

module.exports = supplierKGController;
