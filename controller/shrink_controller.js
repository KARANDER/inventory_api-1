const ShrinkInventory = require('../model/shrink_inventory_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const getAllShrink = async (req, res) => {
  try {
    const items = await ShrinkInventory.findAll();
    return res.json({ success: true, data: items });
  } catch (error) {
    console.error('Error fetching shrink:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const getAllShrinkNames = async (req, res) => {
  try {
    const items = await ShrinkInventory.findAllShrinkNames();
    return res.json({ success: true, data: items });
  } catch (error) {
    console.error('Error fetching shrink names:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const addShrink = async (req, res) => {
  try {
    const { shrink_name, shrink_quantity, shrink_wt, kg_dzn, created_by } = req.body;
    if (!shrink_name) {
      return res.status(400).json({ success: false, message: 'Shrink name is required' });
    }
    const newShrink = await ShrinkInventory.create({
      shrink_name,
      shrink_quantity: parseFloat(shrink_quantity) || 0,
      shrink_wt: parseFloat(shrink_wt) || 0,
      kg_dzn,
      created_by: created_by || req.user?.id || null,
    });
    const { undoActionId } = await recordAuditAndUndo(req, {
      model_name: 'shrink_inventory',
      action_type: 'CREATE',
      undo_action_type: 'CREATE_RECORD',
      record_id: newShrink.id,
      record_identifier: shrink_name,
      record_label: shrink_name,
      description: `Created shrink ${shrink_name}`,
      target_table: 'shrink_inventory',
      undo_mode: 'DELETE_INSERTED',
      after_data: newShrink,
      changes: buildCreateSnapshot(newShrink),
      action_data: { table_name: 'shrink_inventory', created_ids: [newShrink.id] },
    });
    return res.status(201).json({ success: true, message: 'Shrink created successfully', data: newShrink, undoActionId });
  } catch (error) {
    console.error('Error adding shrink:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const updateShrink = async (req, res) => {
  try {
    const { id } = req.params;
    const { shrink_name, shrink_quantity, shrink_wt, kg_dzn } = req.body;
    const oldRecord = await ShrinkInventory.findById(id);
    if (!oldRecord) {
      return res.status(404).json({ success: false, message: 'Shrink not found' });
    }
    const newValues = {
      shrink_name,
      shrink_quantity: parseFloat(shrink_quantity) || 0,
      shrink_wt: parseFloat(shrink_wt) || 0,
      kg_dzn,
    };
    const affected = await ShrinkInventory.update(id, newValues);
    if (affected > 0) {
      const updatedRecord = (await ShrinkInventory.findById(id)) || { id: Number(id), ...newValues };
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'shrink_inventory',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: shrink_name || oldRecord.shrink_name,
        record_label: shrink_name || oldRecord.shrink_name,
        description: `Updated shrink ${shrink_name || oldRecord.shrink_name}`,
        target_table: 'shrink_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes: compareChanges(oldRecord, updatedRecord),
        action_data: { table_name: 'shrink_inventory', previous_values: [oldRecord] },
      });
      return res.json({ success: true, message: 'Shrink updated successfully', undoActionId });
    }
    return res.status(404).json({ success: false, message: 'Shrink not found' });
  } catch (error) {
    console.error('Error updating shrink:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const batchUpdateShrink = async (req, res) => {
  try {
    const { items } = req.body;
    if (!Array.isArray(items)) {
      return res.status(400).json({ success: false, message: 'Items array required' });
    }
    const previousValues = [];
    const afterValues = [];
    const allChanges = {};
    for (const b of items) {
      if (b.id) {
        const oldRec = await ShrinkInventory.findById(b.id);
        const newVals = {
          shrink_name: b.shrink_name,
          shrink_quantity: parseFloat(b.shrink_quantity) || 0,
          shrink_wt: parseFloat(b.shrink_wt) || 0,
          kg_dzn: b.kg_dzn,
        };
        if (oldRec) previousValues.push(oldRec);
        await ShrinkInventory.update(b.id, newVals);
        const updatedRec = (await ShrinkInventory.findById(b.id)) || { id: b.id, ...newVals };
        afterValues.push(updatedRec);
        if (oldRec) {
          const itemDiff = compareChanges(oldRec, updatedRec);
          if (itemDiff && Object.keys(itemDiff).length > 0) {
            allChanges[b.shrink_name || oldRec.shrink_name || `ID #${b.id}`] = itemDiff;
          }
        }
      }
    }
    let undoActionId = null;
    if (previousValues.length > 0) {
      const resAudit = await recordAuditAndUndo(req, {
        model_name: 'shrink_inventory',
        action_type: 'BATCH_UPDATE',
        undo_action_type: 'BATCH_EDIT',
        record_id: previousValues.map((r) => r.id).join(','),
        record_identifier: `${previousValues.length} shrink item(s)`,
        description: `Batch updated ${previousValues.length} shrink item(s)`,
        target_table: 'shrink_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: previousValues,
        after_data: afterValues,
        changes: Object.keys(allChanges).length > 0 ? allChanges : null,
        action_data: { table_name: 'shrink_inventory', previous_values: previousValues },
      });
      undoActionId = resAudit.undoActionId;
    }
    return res.json({ success: true, message: 'Shrink items updated successfully', undoActionId });
  } catch (error) {
    console.error('Error batch updating shrink:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const deleteShrink = async (req, res) => {
  try {
    const { id } = req.params;
    const oldRecord = await ShrinkInventory.findById(id);
    if (!oldRecord) {
      return res.status(404).json({ success: false, message: 'Shrink not found' });
    }
    const affected = await ShrinkInventory.delete(id);
    if (affected > 0) {
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'shrink_inventory',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.shrink_name,
        record_label: oldRecord.shrink_name,
        description: `Deleted shrink ${oldRecord.shrink_name}`,
        target_table: 'shrink_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'shrink_inventory', deleted_records: [oldRecord] },
      });
      return res.json({ success: true, message: 'Shrink deleted successfully', undoActionId });
    }
    return res.status(404).json({ success: false, message: 'Shrink not found' });
  } catch (error) {
    console.error('Error deleting shrink:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getAllShrink,
  getAllShrinkNames,
  addShrink,
  updateShrink,
  batchUpdateShrink,
  deleteShrink,
};
