const Account = require('../model/account_model');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');
const SalesLock = require('../model/sales_lock_model');

const accountController = {
  createAccount: async (req, res) => {
    try {
      // Check if accounts module is locked
      const isLocked = await SalesLock.isLocked('accounts');
      if (isLocked) {
        return res.status(403).json({
          success: false,
          message: 'Bank and Cash Accounts are currently locked. Cannot create accounts.'
        });
      }

      const created_by = req.user.id;
      const newAccount = await Account.create({ ...req.body, created_by });
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'accounts',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newAccount.id,
        record_identifier: newAccount.account_name || `Account #${newAccount.id}`,
        record_label: newAccount.account_name || `Account #${newAccount.id}`,
        description: `Created account ${newAccount.account_name || newAccount.id}`,
        target_table: 'accounts',
        undo_mode: 'DELETE_INSERTED',
        after_data: newAccount,
        changes: buildCreateSnapshot(newAccount),
        action_data: { table_name: 'accounts', created_ids: [newAccount.id] }
      });
      res.status(201).json({ success: true, data: newAccount, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getAllAccounts: async (req, res) => {
    try {
      const { page = 1, limit = 10, search = '' } = req.body;

      const result = await Account.findAllPaginated({
        page: parseInt(page),
        limit: parseInt(limit),
        search: search || ''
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

  // --- NEW: Controller for updating an account ---
  updateAccount: async (req, res) => {
    try {
      const { id, ...accountData } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Account ID is required in the body.' });
      }

      // Fetch old record before updating
      const oldRecord = await Account.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Account not found' });
      }

      const affectedRows = await Account.update(id, accountData);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Account not found' });
      }

      // Compare old vs new values and log changes + undo
      const updatedRecord = (await Account.findById(id)) || { ...oldRecord, ...accountData };
      const changes = compareChanges(oldRecord, updatedRecord);
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'accounts',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: updatedRecord.account_name || oldRecord.account_name || `Account #${id}`,
        record_label: updatedRecord.account_name || oldRecord.account_name || `Account #${id}`,
        description: `Updated account ${updatedRecord.account_name || oldRecord.account_name || id}`,
        target_table: 'accounts',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes,
        action_data: { table_name: 'accounts', previous_values: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Account updated successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // --- NEW: Controller for deleting an account ---
  deleteAccount: async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Account ID is required in the body.' });
      }
      const oldRecord = await Account.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Account not found' });
      }
      const affectedRows = await Account.delete(id);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Account not found' });
      }
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'accounts',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.account_name || `Account #${id}`,
        record_label: oldRecord.account_name || `Account #${id}`,
        description: `Deleted account ${oldRecord.account_name || id}`,
        target_table: 'accounts',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'accounts', deleted_records: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Account deleted successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Delete all Bank and Cash accounts
  deleteAllBankCashAccounts: async (req, res) => {
    try {
      const result = await Account.deleteAllBankCash();
      await logUserActivity(req, {
        model_name: 'accounts',
        action_type: 'DELETE',
        description: `Deleted all Bank and Cash accounts (${result.deletedCount} records)`
      });
      res.status(200).json({
        success: true,
        message: `Successfully deleted ${result.deletedCount} Bank and Cash accounts`,
        deletedCount: result.deletedCount
      });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  // Batch delete multiple accounts by IDs
  batchDeleteAccounts: async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: 'Request body must contain ids array.' });
      }

      let deletedCount = 0;
      const failed = [];
      const deletedRecords = [];

      for (const id of ids) {
        try {
          const oldRecord = await Account.findById(id);
          const affected = await Account.delete(id);
          if (affected > 0) {
            deletedCount++;
            if (oldRecord) deletedRecords.push(oldRecord);
          } else {
            failed.push({ id, message: 'Account not found' });
          }
        } catch (error) {
          failed.push({ id, message: error.message });
        }
      }

      if (deletedRecords.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'accounts',
          action_type: 'BATCH_DELETE',
          undo_action_type: 'BATCH_DELETE',
          record_id: deletedRecords.map((r) => r.id).join(','),
          record_identifier: `${deletedRecords.length} Account(s)`,
          description: `Batch deleted ${deletedRecords.length} account(s)`,
          target_table: 'accounts',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: deletedRecords,
          changes: { deleted_count: { old: deletedRecords.length, new: 0 } },
          action_data: { table_name: 'accounts', deleted_records: deletedRecords }
        });
      }

      res.status(200).json({ success: true, deletedCount, failed });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  }
};
module.exports = accountController;