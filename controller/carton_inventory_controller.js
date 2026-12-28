const CartonInventory = require('../model/carton_inventory_model');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');
const UndoAction = require('../model/undo_action_model');

const cartonInventoryController = {
  /**
   * Handles the creation of a new carton.
   */
  addCarton: async (req, res) => {
    try {
      const created_by = req.user.id; // Get user ID from auth middleware
      const { carton_name, carton_quantity, ctn_wt } = req.body;

      // Basic validation
      if (!carton_name || carton_quantity === undefined) {
        return res.status(400).json({ success: false, message: 'Carton name and quantity are required.' });
      }

      const newCarton = await CartonInventory.create({ carton_name, carton_quantity, ctn_wt, created_by });
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'carton_inventory',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newCarton.id,
        record_identifier: carton_name,
        record_label: carton_name,
        description: `Created carton ${carton_name}`,
        target_table: 'carton_inventory',
        undo_mode: 'DELETE_INSERTED',
        after_data: newCarton,
        changes: buildCreateSnapshot(newCarton),
        action_data: { table_name: 'carton_inventory', created_ids: [newCarton.id] }
      });
      res.status(201).json({ success: true, message: 'Carton added successfully!', data: newCarton, undoActionId });

    } catch (error) {
      // Handle unique constraint violation for 'carton_name'
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ success: false, message: 'A carton with this name already exists.' });
      }
      // Handle other server errors
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  getCartonNames: async (req, res) => {
    try {
      const cartonNames = await CartonInventory.findAllCartonNames();
      res.status(200).json({
        success: true,
        data: cartonNames
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Server Error',
        error: error.message
      });
    }
  },

  updateCarton: async (req, res) => {
    try {
      const { id, carton_name, carton_quantity, ctn_wt } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Carton ID is required.' });
      }

      const oldRecord = await CartonInventory.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Carton not found.' });
      }

      const affectedRows = await CartonInventory.update(id, { carton_name, carton_quantity, ctn_wt });
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Carton not found.' });
      }

      const updatedRecord = (await CartonInventory.findById(id)) || { id, carton_name, carton_quantity, ctn_wt };
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'carton_inventory',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: carton_name || oldRecord.carton_name,
        record_label: carton_name || oldRecord.carton_name,
        description: `Updated carton ${carton_name || oldRecord.carton_name}`,
        target_table: 'carton_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes: compareChanges(oldRecord, updatedRecord),
        action_data: { table_name: 'carton_inventory', previous_values: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Carton updated successfully.', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deleteCarton: async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Carton ID is required.' });
      }

      const oldRecord = await CartonInventory.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Carton not found.' });
      }

      const affectedRows = await CartonInventory.delete(id);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Carton not found.' });
      }

      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'carton_inventory',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.carton_name || `Carton #${id}`,
        record_label: oldRecord.carton_name || `Carton #${id}`,
        description: `Deleted carton ${oldRecord.carton_name || id}`,
        target_table: 'carton_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'carton_inventory', deleted_records: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Carton deleted successfully.', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  batchUpdateCartons: async (req, res) => {
    try {
      const items = req.body;
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'Request body must be a non-empty array.' });
      }

      const failed = [];
      const success = [];
      const created = [];
      const createdIds = [];
      const previousValues = [];
      const afterValues = [];
      const batchChanges = {};

      for (const itemData of items) {
        const { id, carton_name, carton_quantity, ctn_wt } = itemData;

        // No id = new record, create it
        if (!id) {
          try {
            const created_by = req.user.id;
            const newCarton = await CartonInventory.create({ carton_name, carton_quantity, ctn_wt, created_by });
            created.push({ id: newCarton.id });
            createdIds.push(newCarton.id);
            await logUserActivity(req, {
              model_name: 'carton_inventory',
              action_type: 'CREATE',
              record_id: newCarton.id,
              record_identifier: carton_name,
              description: `Created carton (batch) ${carton_name || ''}`,
              after_data: newCarton,
              changes: buildCreateSnapshot(newCarton)
            });
          } catch (error) {
            failed.push({ id: null, message: error.message });
          }
          continue;
        }

        try {
          const oldRecord = await CartonInventory.findById(id);
          if (!oldRecord) {
            failed.push({ id, message: 'Carton not found' });
            continue;
          }
          const affected = await CartonInventory.update(id, { carton_name, carton_quantity, ctn_wt });
          if (affected === 0) {
            failed.push({ id, message: 'Carton not found' });
          } else {
            success.push({ id });
            previousValues.push(oldRecord);
            const updatedRec = (await CartonInventory.findById(id)) || { id, carton_name, carton_quantity, ctn_wt };
            afterValues.push(updatedRec);
            const diff = compareChanges(oldRecord, updatedRec);
            if (diff && Object.keys(diff).length > 0) {
              batchChanges[oldRecord.carton_name || `Carton #${id}`] = diff;
            }
          }
        } catch (error) {
          failed.push({ id, message: error.message });
        }
      }

      if (createdIds.length > 0) {
        await UndoAction.recordAction({
          user_id: req.user?.id,
          user_name: req.user?.username || req.user?.name,
          module: 'carton_inventory',
          action_type: 'BATCH_CREATE',
          record_id: createdIds.join(','),
          record_identifier: `${createdIds.length} Carton(s)`,
          description: `Batch created ${createdIds.length} carton(s)`,
          target_table: 'carton_inventory',
          undo_mode: 'DELETE_INSERTED',
          action_data: { table_name: 'carton_inventory', created_ids: createdIds }
        });
      }

      if (previousValues.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'carton_inventory',
          action_type: 'BATCH_UPDATE',
          undo_action_type: 'BATCH_EDIT',
          record_id: previousValues.map((r) => r.id).join(','),
          record_identifier: `${previousValues.length} Carton(s)`,
          description: `Batch updated ${previousValues.length} carton(s)`,
          target_table: 'carton_inventory',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: previousValues,
          after_data: afterValues,
          changes: Object.keys(batchChanges).length > 0 ? batchChanges : null,
          action_data: { table_name: 'carton_inventory', previous_values: previousValues }
        });
      }

      res.status(200).json({ success: true, updated: success.length, created: created.length, failed });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  batchDeleteCartons: async (req, res) => {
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
          const oldRecord = await CartonInventory.findById(id);
          const affected = await CartonInventory.delete(id);
          if (affected > 0) {
            deletedCount++;
            if (oldRecord) deletedRecords.push(oldRecord);
          } else {
            failed.push({ id, message: 'Carton not found' });
          }
        } catch (error) {
          failed.push({ id, message: error.message });
        }
      }

      if (deletedRecords.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'carton_inventory',
          action_type: 'BATCH_DELETE',
          undo_action_type: 'BATCH_DELETE',
          record_id: deletedRecords.map((r) => r.id).join(','),
          record_identifier: `${deletedRecords.length} Carton(s)`,
          description: `Batch deleted ${deletedRecords.length} carton(s)`,
          target_table: 'carton_inventory',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: deletedRecords,
          changes: { deleted_count: { old: deletedRecords.length, new: 0 } },
          action_data: { table_name: 'carton_inventory', deleted_records: deletedRecords }
        });
      }

      res.status(200).json({ success: true, deletedCount, failed });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
};

module.exports = cartonInventoryController;