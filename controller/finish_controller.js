const Finishes = require('../model/finish_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const finishesController = {
  addFinish: async (req, res) => {
    try {
      const { finish } = req.body;
      const newFinish = await Finishes.create(finish);
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'finishes',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newFinish.id,
        record_identifier: finish,
        record_label: finish,
        description: `Created finish ${finish}`,
        target_table: 'finishes',
        undo_mode: 'DELETE_INSERTED',
        after_data: newFinish,
        changes: buildCreateSnapshot(newFinish),
        action_data: { table_name: 'finishes', created_ids: [newFinish.id] }
      });
      res.status(201).json({ success: true, data: newFinish, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  },

  getFinishes: async (req, res) => {
    try {
      const finishes = await Finishes.getAll();
      res.status(200).json({ success: true, data: finishes });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  },

  updateFinish: async (req, res) => {
    try {
      const { id, finish } = req.body;
      
      // Fetch old record before updating
      const oldRecord = await Finishes.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Finish not found' });
      }
      
      const affectedRows = await Finishes.update(id, finish);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Finish not found' });
      }
      
      // Compare old vs new values and log changes + undo
      const updatedRecord = { ...oldRecord, finish };
      const changes = compareChanges(oldRecord, { finish });
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'finishes',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: finish,
        record_label: finish,
        description: `Updated finish ${finish}`,
        target_table: 'finishes',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes,
        action_data: { table_name: 'finishes', previous_values: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Finish updated successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  },

  deleteFinish: async (req, res) => {
    try {
      const { id } = req.body;
      const oldRecord = await Finishes.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Finish not found' });
      }
      const affectedRows = await Finishes.delete(id);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Finish not found' });
      }
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'finishes',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.finish || `Finish #${id}`,
        record_label: oldRecord.finish || `Finish #${id}`,
        description: `Deleted finish ${oldRecord.finish || id}`,
        target_table: 'finishes',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'finishes', deleted_records: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Finish deleted successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
};

module.exports = finishesController;
