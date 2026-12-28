const Transport = require('../model/transport_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const transportController = {
  addTransport: async (req, res) => {
    try {
      const { name } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, message: 'The "name" field is required.' });
      }
      const newTransport = await Transport.create(name);
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'transport',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newTransport.id,
        record_identifier: name,
        record_label: name,
        description: `Created transport ${name}`,
        target_table: 'transport',
        undo_mode: 'DELETE_INSERTED',
        after_data: newTransport,
        changes: buildCreateSnapshot(newTransport),
        action_data: { table_name: 'transport', created_ids: [newTransport.id] }
      });
      res.status(201).json({ success: true, message: 'Transport added successfully', data: newTransport, undoActionId });
    } catch (error) {
      // Handle potential duplicate entry error
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ success: false, message: 'This transport name already exists.' });
      }
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getTransports: async (req, res) => {
    try {
      const transports = await Transport.findAll();
      res.status(200).json({ success: true, data: transports });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  updateTransport: async (req, res) => {
    try {
      const { id, name } = req.body;
      if (!id || !name) {
        return res.status(400).json({ success: false, message: 'Both "id" and "name" are required.' });
      }
      
      // Fetch old record before updating
      const oldRecord = await Transport.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Transport not found.' });
      }
      
      const affectedRows = await Transport.update(id, name);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Transport not found.' });
      }
      
      // Compare old vs new values and log changes + undo
      const updatedRecord = { ...oldRecord, name };
      const changes = compareChanges(oldRecord, { name });
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'transport',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: name,
        record_label: name,
        description: `Updated transport ${name}`,
        target_table: 'transport',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes,
        action_data: { table_name: 'transport', previous_values: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Transport updated successfully.', undoActionId });
    } catch (error) {
       if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ success: false, message: 'This transport name already exists.' });
      }
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deleteTransport: async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'The "id" field is required.' });
      }
      const oldRecord = await Transport.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Transport not found.' });
      }
      const affectedRows = await Transport.delete(id);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Transport not found.' });
      }
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'transport',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.name || `Transport #${id}`,
        record_label: oldRecord.name || `Transport #${id}`,
        description: `Deleted transport ${oldRecord.name || id}`,
        target_table: 'transport',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'transport', deleted_records: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Transport deleted successfully.', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  }
};

module.exports = transportController;
