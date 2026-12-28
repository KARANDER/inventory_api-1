const BoxInventory = require('../model/box_inventory_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const getAllBoxes = async (req, res) => {
  try {
    const boxes = await BoxInventory.findAll();
    return res.json({ success: true, data: boxes });
  } catch (error) {
    console.error('Error fetching boxes:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const getAllBoxNames = async (req, res) => {
  try {
    const boxes = await BoxInventory.findAllBoxNames();
    return res.json({ success: true, data: boxes });
  } catch (error) {
    console.error('Error fetching box names:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const addBox = async (req, res) => {
  try {
    const { box_name, box_quantity, box_wt, created_by } = req.body;
    if (!box_name) {
      return res.status(400).json({ success: false, message: 'Box name is required' });
    }
    const newBox = await BoxInventory.create({
      box_name,
      box_quantity: parseFloat(box_quantity) || 0,
      box_wt: parseFloat(box_wt) || 0,
      created_by: created_by || req.user?.id || null,
    });
    const { undoActionId } = await recordAuditAndUndo(req, {
      model_name: 'box_inventory',
      action_type: 'CREATE',
      undo_action_type: 'CREATE_RECORD',
      record_id: newBox.id,
      record_identifier: box_name,
      record_label: box_name,
      description: `Created box ${box_name}`,
      target_table: 'box_inventory',
      undo_mode: 'DELETE_INSERTED',
      after_data: newBox,
      changes: buildCreateSnapshot(newBox),
      action_data: { table_name: 'box_inventory', created_ids: [newBox.id] },
    });
    return res.status(201).json({ success: true, message: 'Box created successfully', data: newBox, undoActionId });
  } catch (error) {
    console.error('Error adding box:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const updateBox = async (req, res) => {
  try {
    const { id } = req.params;
    const { box_name, box_quantity, box_wt } = req.body;
    const oldRecord = await BoxInventory.findById(id);
    if (!oldRecord) {
      return res.status(404).json({ success: false, message: 'Box not found' });
    }
    const newValues = {
      box_name,
      box_quantity: parseFloat(box_quantity) || 0,
      box_wt: parseFloat(box_wt) || 0,
    };
    const affected = await BoxInventory.update(id, newValues);
    if (affected > 0) {
      const updatedRecord = (await BoxInventory.findById(id)) || { id: Number(id), ...newValues };
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'box_inventory',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: box_name || oldRecord.box_name,
        record_label: box_name || oldRecord.box_name,
        description: `Updated box ${box_name || oldRecord.box_name}`,
        target_table: 'box_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes: compareChanges(oldRecord, newValues),
        action_data: { table_name: 'box_inventory', previous_values: [oldRecord] },
      });
      return res.json({ success: true, message: 'Box updated successfully', undoActionId });
    }
    return res.status(404).json({ success: false, message: 'Box not found' });
  } catch (error) {
    console.error('Error updating box:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const batchUpdateBox = async (req, res) => {
  try {
    const { boxes } = req.body;
    if (!Array.isArray(boxes)) {
      return res.status(400).json({ success: false, message: 'Boxes array required' });
    }
    const previousValues = [];
    const afterValues = [];
    const allChanges = {};
    for (const b of boxes) {
      if (b.id) {
        const oldRec = await BoxInventory.findById(b.id);
        const newVals = {
          box_name: b.box_name,
          box_quantity: parseFloat(b.box_quantity) || 0,
          box_wt: parseFloat(b.box_wt) || 0,
        };
        if (oldRec) previousValues.push(oldRec);
        await BoxInventory.update(b.id, newVals);
        afterValues.push({ id: b.id, ...newVals });
        if (oldRec) {
          const itemDiff = compareChanges(oldRec, newVals);
          if (itemDiff && Object.keys(itemDiff).length > 0) {
            allChanges[b.box_name || oldRec.box_name || `ID #${b.id}`] = itemDiff;
          }
        }
      }
    }
    let undoActionId = null;
    if (previousValues.length > 0) {
      const resAudit = await recordAuditAndUndo(req, {
        model_name: 'box_inventory',
        action_type: 'BATCH_UPDATE',
        undo_action_type: 'BATCH_EDIT',
        record_id: previousValues.map((r) => r.id).join(','),
        record_identifier: `${previousValues.length} box(es)`,
        description: `Batch updated ${previousValues.length} box item(s)`,
        target_table: 'box_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: previousValues,
        after_data: afterValues,
        changes: Object.keys(allChanges).length > 0 ? allChanges : null,
        action_data: { table_name: 'box_inventory', previous_values: previousValues },
      });
      undoActionId = resAudit.undoActionId;
    }
    return res.json({ success: true, message: 'Box items updated successfully', undoActionId });
  } catch (error) {
    console.error('Error batch updating boxes:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const deleteBox = async (req, res) => {
  try {
    const { id } = req.params;
    const oldRecord = await BoxInventory.findById(id);
    if (!oldRecord) {
      return res.status(404).json({ success: false, message: 'Box not found' });
    }
    const affected = await BoxInventory.delete(id);
    if (affected > 0) {
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'box_inventory',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.box_name,
        record_label: oldRecord.box_name,
        description: `Deleted box ${oldRecord.box_name}`,
        target_table: 'box_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'box_inventory', deleted_records: [oldRecord] },
      });
      return res.json({ success: true, message: 'Box deleted successfully', undoActionId });
    }
    return res.status(404).json({ success: false, message: 'Box not found' });
  } catch (error) {
    console.error('Error deleting box:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getAllBoxes,
  getAllBoxNames,
  addBox,
  updateBox,
  batchUpdateBox,
  deleteBox,
};
