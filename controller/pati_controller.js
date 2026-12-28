const PatiTable = require('../model/pati_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const patiController = {

  createPati: async (req, res) => {
    try {
      const created_by = req.user.id;
      const newPati = await PatiTable.create({ ...req.body, created_by });
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'pati',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newPati.id,
        record_identifier: newPati.pati_type || `PATI #${newPati.id}`,
        record_label: newPati.pati_type || `PATI #${newPati.id}`,
        description: `Created PATI record ${newPati.pati_type || newPati.id}`,
        target_table: 'pati',
        undo_mode: 'DELETE_INSERTED',
        after_data: newPati,
        changes: buildCreateSnapshot(newPati),
        action_data: { table_name: 'pati', created_ids: [newPati.id] }
      });
      res.status(201).json({ success: true, data: newPati, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getAllPati: async (req, res) => {
    try {
      const patiItems = await PatiTable.findAll();
      res.status(200).json({
        success: true,
        data: patiItems
      });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  updatePati: async (req, res) => {
    try {
      const { id, ...patiData } = req.body;
      
      if (!id) {
        return res.status(400).json({ success: false, message: 'Pati ID is required in the body.' });
      }

      // Fetch old record before updating
      const oldRecord = await PatiTable.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Pati item not found' });
      }

      const affectedRows = await PatiTable.update(id, patiData);
      
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Pati item not found' });
      }

      // Compare old vs new values and log changes + undo
      const updatedRecord = (await PatiTable.findById(id)) || { ...oldRecord, ...patiData };
      const changes = compareChanges(oldRecord, updatedRecord);
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'pati',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: updatedRecord.pati_type || oldRecord.pati_type || `PATI #${id}`,
        record_label: updatedRecord.pati_type || oldRecord.pati_type || `PATI #${id}`,
        description: `Updated PATI record ${updatedRecord.pati_type || id}`,
        target_table: 'pati',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes,
        action_data: { table_name: 'pati', previous_values: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Pati item updated successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deletePati: async (req, res) => {
    try {
      const { id } = req.body;
      
      if (!id) {
        return res.status(400).json({ success: false, message: 'Pati ID is required in the body.' });
      }

      const oldRecord = await PatiTable.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Pati item not found' });
      }

      const affectedRows = await PatiTable.delete(id);
      
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Pati item not found' });
      }

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'pati',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.pati_type || `PATI #${id}`,
        record_label: oldRecord.pati_type || `PATI #${id}`,
        description: `Deleted PATI record ${oldRecord.pati_type || id}`,
        target_table: 'pati',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'pati', deleted_records: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Pati item deleted successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getPatiTypes: async (req, res) => {
    try {
      const patiTypes = await PatiTable.findAllPatiTypes();
      res.status(200).json({ success: true, data: patiTypes });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

};

module.exports = patiController;
