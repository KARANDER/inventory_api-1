const db = require('../config/db');
const JobWork = require('../model/job_work_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const jobWorkController = {
  createJobWork: async (req, res) => {
    try {
      const created_by = req.user?.id || null;
      const jobWorkData = {
        ...req.body,
        created_by
      };

      const newRecord = await JobWork.create(jobWorkData);

      let undoActionId = null;
      try {
        const resAudit = await recordAuditAndUndo(req, {
          model_name: 'job_work',
          action_type: 'CREATE',
          undo_action_type: 'CREATE_RECORD',
          record_id: newRecord.id,
          record_identifier: `JW #${newRecord.id}${newRecord.item_code ? ` (${newRecord.item_code})` : ''}`,
          description: `Created Job Work record #${newRecord.id} for item ${newRecord.item_code || ''}`,
          target_table: 'job_work',
          undo_mode: 'DELETE_INSERTED',
          after_data: newRecord,
          changes: buildCreateSnapshot(newRecord),
          action_data: { table_name: 'job_work', created_ids: [newRecord.id] }
        });
        undoActionId = resAudit.undoActionId;
      } catch (logErr) {
        console.error('Activity logging failed for Job Work create:', logErr.message);
      }

      res.status(201).json({ success: true, data: newRecord, undoActionId });
    } catch (error) {
      console.error('Error in createJobWork:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getAllJobWork: async (req, res) => {
    try {
      const { page = 1, limit = 50, search = '' } = req.body;

      const result = await JobWork.findAllPaginated({
        page: parseInt(page) || 1,
        limit: parseInt(limit) || 50,
        search: search || ''
      });

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination
      });
    } catch (error) {
      console.error('Error in getAllJobWork:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  updateJobWork: async (req, res) => {
    try {
      const { id, ...data } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'ID is required.' });
      }

      const oldRecord = await JobWork.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Record not found.' });
      }

      const affected = await JobWork.update(id, data);
      if (affected === 0) {
        return res.status(404).json({ success: false, message: 'Record not found or no changes made.' });
      }

      const updatedRecord = await JobWork.findById(id);

      let undoActionId = null;
      try {
        const resAudit = await recordAuditAndUndo(req, {
          model_name: 'job_work',
          action_type: 'UPDATE',
          undo_action_type: 'UPDATE_RECORD',
          record_id: id,
          record_identifier: `JW #${id}${updatedRecord?.item_code ? ` (${updatedRecord.item_code})` : ''}`,
          description: `Updated Job Work record #${id}`,
          target_table: 'job_work',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: oldRecord,
          after_data: updatedRecord,
          changes: compareChanges(oldRecord, updatedRecord || data),
          action_data: { table_name: 'job_work', previous_values: [oldRecord] }
        });
        undoActionId = resAudit.undoActionId;
      } catch (logErr) {
        console.error('Activity logging failed for Job Work update:', logErr.message);
      }

      res.status(200).json({ success: true, data: updatedRecord, undoActionId });
    } catch (error) {
      console.error('Error in updateJobWork:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deleteJobWork: async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'ID is required.' });
      }

      const oldRecord = await JobWork.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Record not found.' });
      }

      const affected = await JobWork.delete(id);
      if (affected === 0) {
        return res.status(404).json({ success: false, message: 'Record not found.' });
      }

      let undoActionId = null;
      try {
        const resAudit = await recordAuditAndUndo(req, {
          model_name: 'job_work',
          action_type: 'DELETE',
          undo_action_type: 'DELETE_RECORD',
          record_id: id,
          record_identifier: `JW #${id}${oldRecord.item_code ? ` (${oldRecord.item_code})` : ''}`,
          description: `Deleted Job Work record #${id}`,
          target_table: 'job_work',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: oldRecord,
          changes: buildDeleteSnapshot(oldRecord),
          action_data: { table_name: 'job_work', deleted_records: [oldRecord] }
        });
        undoActionId = resAudit.undoActionId;
      } catch (logErr) {
        console.error('Activity logging failed for Job Work delete:', logErr.message);
      }

      res.status(200).json({ success: true, message: 'Record deleted successfully.', undoActionId });
    } catch (error) {
      console.error('Error in deleteJobWork:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  batchUpdateJobWork: async (req, res) => {
    try {
      const { items } = req.body;
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'Items array is required.' });
      }

      const itemIds = items.map((i) => i.id).filter(Boolean);
      let previousValues = [];
      if (itemIds.length > 0) {
        const [oldRows] = await db.query('SELECT * FROM job_work WHERE id IN (?)', [itemIds]);
        previousValues = oldRows;
      }

      const updatedCount = await JobWork.batchUpdate(items);

      let undoActionId = null;
      if (previousValues.length > 0) {
        const [afterRows] = await db.query('SELECT * FROM job_work WHERE id IN (?)', [itemIds]);
        const resAudit = await recordAuditAndUndo(req, {
          model_name: 'job_work',
          action_type: 'BATCH_UPDATE',
          undo_action_type: 'BATCH_EDIT',
          record_id: itemIds.join(','),
          record_identifier: `${updatedCount} Job Work record(s)`,
          description: `Batch updated ${updatedCount} job work record(s)`,
          target_table: 'job_work',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: previousValues,
          after_data: afterRows,
          changes: { updated_count: { old: previousValues.length, new: updatedCount } },
          action_data: { table_name: 'job_work', previous_values: previousValues }
        });
        undoActionId = resAudit.undoActionId;
      }

      res.status(200).json({
        success: true,
        message: `${updatedCount} records updated successfully.`,
        updatedCount,
        undoActionId
      });
    } catch (error) {
      console.error('Error in batchUpdateJobWork:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  batchDeleteJobWork: async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: 'IDs array is required.' });
      }

      let deletedRecords = [];
      if (ids.length > 0) {
        const [oldRows] = await db.query('SELECT * FROM job_work WHERE id IN (?)', [ids]);
        deletedRecords = oldRows;
      }

      const deletedCount = await JobWork.batchDelete(ids);

      let undoActionId = null;
      if (deletedRecords.length > 0) {
        const resAudit = await recordAuditAndUndo(req, {
          model_name: 'job_work',
          action_type: 'BATCH_DELETE',
          undo_action_type: 'BATCH_DELETE',
          record_id: ids.join(','),
          record_identifier: `${deletedCount} Job Work record(s)`,
          description: `Batch deleted ${deletedCount} job work record(s)`,
          target_table: 'job_work',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: deletedRecords,
          changes: { deleted_count: { old: deletedRecords.length, new: 0 } },
          action_data: { table_name: 'job_work', deleted_records: deletedRecords }
        });
        undoActionId = resAudit.undoActionId;
      }

      res.status(200).json({
        success: true,
        message: `${deletedCount} records deleted successfully.`,
        deletedCount,
        undoActionId
      });
    } catch (error) {
      console.error('Error in batchDeleteJobWork:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getJWQty: async (req, res) => {
    try {
      const { item_code, finish } = req.body;
      if (!item_code || !finish) {
        return res.status(200).json({ success: true, data: { jw_qty: 0 } });
      }
      const jwQty = await JobWork.getJWQty(item_code, finish);
      res.status(200).json({
        success: true,
        data: { jw_qty: jwQty }
      });
    } catch (error) {
      console.error('Error in getJWQty:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getJobWorkCustomers: async (req, res) => {
    try {
      const customers = await JobWork.getJobWorkCustomers();
      res.status(200).json({
        success: true,
        data: customers
      });
    } catch (error) {
      console.error('Error in getJobWorkCustomers:', error);
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  }
};

module.exports = jobWorkController;
