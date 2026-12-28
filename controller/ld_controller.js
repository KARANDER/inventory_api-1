const LdInventory = require('../model/ld_inventory_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const getAllLd = async (req, res) => {
  try {
    const items = await LdInventory.findAll();
    return res.json({ success: true, data: items });
  } catch (error) {
    console.error('Error fetching LD:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const getAllLdNames = async (req, res) => {
  try {
    const items = await LdInventory.findAllLdNames();
    return res.json({ success: true, data: items });
  } catch (error) {
    console.error('Error fetching LD names:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const addLd = async (req, res) => {
  try {
    const { ld_name, ld_quantity, ld_wt, kg_dzn, created_by } = req.body;
    if (!ld_name) {
      return res.status(400).json({ success: false, message: 'LD name is required' });
    }
    const newLd = await LdInventory.create({
      ld_name,
      ld_quantity: parseFloat(ld_quantity) || 0,
      ld_wt: parseFloat(ld_wt) || 0,
      kg_dzn,
      created_by: created_by || req.user?.id || null,
    });
    const { undoActionId } = await recordAuditAndUndo(req, {
      model_name: 'ld_inventory',
      action_type: 'CREATE',
      undo_action_type: 'CREATE_RECORD',
      record_id: newLd.id,
      record_identifier: ld_name,
      record_label: ld_name,
      description: `Created LD ${ld_name}`,
      target_table: 'ld_inventory',
      undo_mode: 'DELETE_INSERTED',
      after_data: newLd,
      changes: buildCreateSnapshot(newLd),
      action_data: { table_name: 'ld_inventory', created_ids: [newLd.id] },
    });
    return res.status(201).json({ success: true, message: 'LD created successfully', data: newLd, undoActionId });
  } catch (error) {
    console.error('Error adding LD:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const updateLd = async (req, res) => {
  try {
    const { id } = req.params;
    const { ld_name, ld_quantity, ld_wt, kg_dzn } = req.body;
    const oldRecord = await LdInventory.findById(id);
    if (!oldRecord) {
      return res.status(404).json({ success: false, message: 'LD not found' });
    }
    const newValues = {
      ld_name,
      ld_quantity: parseFloat(ld_quantity) || 0,
      ld_wt: parseFloat(ld_wt) || 0,
      kg_dzn,
    };
    const affected = await LdInventory.update(id, newValues);
    if (affected > 0) {
      const updatedRecord = (await LdInventory.findById(id)) || { id: Number(id), ...newValues };
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'ld_inventory',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: ld_name || oldRecord.ld_name,
        record_label: ld_name || oldRecord.ld_name,
        description: `Updated LD ${ld_name || oldRecord.ld_name}`,
        target_table: 'ld_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes: compareChanges(oldRecord, updatedRecord),
        action_data: { table_name: 'ld_inventory', previous_values: [oldRecord] },
      });
      return res.json({ success: true, message: 'LD updated successfully', undoActionId });
    }
    return res.status(404).json({ success: false, message: 'LD not found' });
  } catch (error) {
    console.error('Error updating LD:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const batchUpdateLd = async (req, res) => {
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
        const oldRec = await LdInventory.findById(b.id);
        const newVals = {
          ld_name: b.ld_name,
          ld_quantity: parseFloat(b.ld_quantity) || 0,
          ld_wt: parseFloat(b.ld_wt) || 0,
          kg_dzn: b.kg_dzn,
        };
        if (oldRec) previousValues.push(oldRec);
        await LdInventory.update(b.id, newVals);
        const updatedRec = (await LdInventory.findById(b.id)) || { id: b.id, ...newVals };
        afterValues.push(updatedRec);
        if (oldRec) {
          const itemDiff = compareChanges(oldRec, updatedRec);
          if (itemDiff && Object.keys(itemDiff).length > 0) {
            allChanges[b.ld_name || oldRec.ld_name || `ID #${b.id}`] = itemDiff;
          }
        }
      }
    }
    let undoActionId = null;
    if (previousValues.length > 0) {
      const resAudit = await recordAuditAndUndo(req, {
        model_name: 'ld_inventory',
        action_type: 'BATCH_UPDATE',
        undo_action_type: 'BATCH_EDIT',
        record_id: previousValues.map((r) => r.id).join(','),
        record_identifier: `${previousValues.length} LD item(s)`,
        description: `Batch updated ${previousValues.length} LD item(s)`,
        target_table: 'ld_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: previousValues,
        after_data: afterValues,
        changes: Object.keys(allChanges).length > 0 ? allChanges : null,
        action_data: { table_name: 'ld_inventory', previous_values: previousValues },
      });
      undoActionId = resAudit.undoActionId;
    }
    return res.json({ success: true, message: 'LD items updated successfully', undoActionId });
  } catch (error) {
    console.error('Error batch updating LD:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

const deleteLd = async (req, res) => {
  try {
    const { id } = req.params;
    const oldRecord = await LdInventory.findById(id);
    if (!oldRecord) {
      return res.status(404).json({ success: false, message: 'LD not found' });
    }
    const affected = await LdInventory.delete(id);
    if (affected > 0) {
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'ld_inventory',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.ld_name,
        record_label: oldRecord.ld_name,
        description: `Deleted LD ${oldRecord.ld_name}`,
        target_table: 'ld_inventory',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'ld_inventory', deleted_records: [oldRecord] },
      });
      return res.json({ success: true, message: 'LD deleted successfully', undoActionId });
    }
    return res.status(404).json({ success: false, message: 'LD not found' });
  } catch (error) {
    console.error('Error deleting LD:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getAllLd,
  getAllLdNames,
  addLd,
  updateLd,
  batchUpdateLd,
  deleteLd,
};
