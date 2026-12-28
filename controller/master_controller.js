const MasterItem = require('../model/master_model');
const InventoryItem = require('../model/inventory_model');
const BoxInventory = require('../model/box_inventory_model');
const ShrinkInventory = require('../model/shrink_inventory_model');
const LdInventory = require('../model/ld_inventory_model');
const db = require('../config/db');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');
const SalesLock = require('../model/sales_lock_model');
const UndoAction = require('../model/undo_action_model');

const masterController = {
  createItem: async (req, res) => {
    try {
      // Check if master items module is locked
      const isLocked = await SalesLock.isLocked('master_items');
      if (isLocked) {
        return res.status(403).json({
          success: false,
          message: 'Master Product is currently locked. Cannot create master items.'
        });
      }

      const created_by = req.user.id;
      const newItem = await MasterItem.create({ ...req.body, created_by });
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'master_items',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newItem.id,
        record_identifier: newItem.item_code || `Master #${newItem.id}`,
        record_label: newItem.item_code || `Master #${newItem.id}`,
        description: `Created master item ${newItem.item_code || newItem.id}`,
        target_table: 'master_items',
        undo_mode: 'DELETE_INSERTED',
        after_data: newItem,
        changes: buildCreateSnapshot(newItem),
        action_data: { table_name: 'master_items', created_ids: [newItem.id] }
      });
      res.status(201).json({ success: true, data: newItem, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getAllItems: async (req, res) => {
    try {
      const { page = 1, limit = 10, search = '' } = req.body;

      // Fetch paginated master items, cartons, boxes, shrink, and ld
      const [result, cartons, boxes, shrinkItems, ldItems] = await Promise.all([
        MasterItem.findAllPaginated({
          page: parseInt(page),
          limit: parseInt(limit),
          search: search || ''
        }),
        MasterItem.findAllCorton(),
        BoxInventory.findAll(),
        ShrinkInventory.findAll(),
        LdInventory.findAll()
      ]);

      res.status(200).json({
        success: true,
        data: {
          masterItems: result.data,
          cartonInventory: cartons,
          boxInventory: boxes,
          shrinkInventory: shrinkItems,
          ldInventory: ldItems
        },
        pagination: result.pagination
      });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  updateItem: async (req, res) => {
    try {
      // Get ID from the request body
      const { id, ...itemData } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Item ID is required in the body.' });
      }

      // Fetch old record before updating
      const oldRecord = await MasterItem.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Item not found' });
      }

      const affectedRows = await MasterItem.update(id, itemData);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Item not found' });
      }

      // Compare old vs new values and log changes + record undo
      const updatedRecord = (await MasterItem.findById(id)) || { ...oldRecord, ...itemData };
      const changes = compareChanges(oldRecord, updatedRecord);
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'master_items',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: updatedRecord.item_code || oldRecord.item_code || `Master #${id}`,
        record_label: updatedRecord.item_code || oldRecord.item_code || `Master #${id}`,
        description: `Updated master item ${updatedRecord.item_code || id}`,
        target_table: 'master_items',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes,
        action_data: { table_name: 'master_items', previous_values: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Item updated successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deleteItem: async (req, res) => {
    try {
      // Get ID from the request body
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Item ID is required in the body.' });
      }
      const oldRecord = await MasterItem.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Item not found' });
      }
      const affectedRows = await MasterItem.delete(id);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Item not found' });
      }
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'master_items',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.item_code || `Master #${id}`,
        record_label: oldRecord.item_code || `Master #${id}`,
        description: `Deleted master item ${oldRecord.item_code || id}`,
        target_table: 'master_items',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'master_items', deleted_records: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Item deleted successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  getItemCodes: async (req, res) => {
    try {
      const [masterItems, cartons, boxes, shrinkItems, ldItems] = await Promise.all([
        MasterItem.findAllItemCodes(),
        db.query('SELECT carton_name AS item_code, "Carton" AS description FROM carton_inventory'),
        db.query('SELECT box_name AS item_code, "Box" AS description FROM box_inventory'),
        db.query('SELECT shrink_name AS item_code, "Shrink" AS description, kg_dzn FROM shrink_inventory'),
        db.query('SELECT ld_name AS item_code, "LD" AS description, kg_dzn FROM ld_inventory'),
      ]);

      const cartonRows = Array.isArray(cartons[0]) ? cartons[0] : [];
      const boxRows = Array.isArray(boxes[0]) ? boxes[0] : [];
      const shrinkRows = Array.isArray(shrinkItems[0]) ? shrinkItems[0] : [];
      const ldRows = Array.isArray(ldItems[0]) ? ldItems[0] : [];

      const combinedCodes = [
        ...masterItems,
        ...cartonRows,
        ...boxRows,
        ...shrinkRows,
        ...ldRows,
      ];

      res.status(200).json({ success: true, data: combinedCodes });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  batchUpdateItems: async (req, res) => {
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
        const { id, ...fieldsToUpdate } = itemData;

        // No id = new record, create it
        if (!id) {
          try {
            const created_by = req.user.id;
            const newItem = await MasterItem.create({ ...fieldsToUpdate, created_by });
            created.push({ id: newItem.id });
            createdIds.push(newItem.id);
            await logUserActivity(req, {
              model_name: 'master_items',
              action_type: 'CREATE',
              record_id: newItem.id,
              record_identifier: newItem.item_code || `Master #${newItem.id}`,
              description: 'Created master item (batch)',
              after_data: newItem,
              changes: buildCreateSnapshot(newItem)
            });
          } catch (error) {
            failed.push({ id: null, message: error.message });
          }
          continue;
        }

        try {
          const oldRecord = await MasterItem.findById(id);
          if (!oldRecord) {
            failed.push({ id, message: 'Master item not found' });
            continue;
          }
          const affected = await MasterItem.update(id, fieldsToUpdate);
          if (affected === 0) {
            failed.push({ id, message: 'Master item not found' });
          } else {
            success.push({ id });
            previousValues.push(oldRecord);
            const updatedRec = (await MasterItem.findById(id)) || { ...oldRecord, ...fieldsToUpdate };
            afterValues.push(updatedRec);
            const changes = compareChanges(oldRecord, fieldsToUpdate);
            if (changes && Object.keys(changes).length > 0) {
              batchChanges[oldRecord.item_code || `Master #${id}`] = changes;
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
          module: 'master_items',
          action_type: 'BATCH_CREATE',
          record_id: createdIds.join(','),
          record_identifier: `${createdIds.length} Master Item(s)`,
          description: `Batch created ${createdIds.length} master item(s)`,
          target_table: 'master_items',
          undo_mode: 'DELETE_INSERTED',
          action_data: { table_name: 'master_items', created_ids: createdIds }
        });
      }

      if (previousValues.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'master_items',
          action_type: 'BATCH_UPDATE',
          undo_action_type: 'BATCH_EDIT',
          record_id: previousValues.map((r) => r.id).join(','),
          record_identifier: `${previousValues.length} Master Item(s)`,
          description: `Batch updated ${previousValues.length} master item(s)`,
          target_table: 'master_items',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: previousValues,
          after_data: afterValues,
          changes: Object.keys(batchChanges).length > 0 ? batchChanges : null,
          action_data: { table_name: 'master_items', previous_values: previousValues }
        });
      }

      res.status(200).json({ success: true, updated: success.length, created: created.length, failed });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  batchDeleteItems: async (req, res) => {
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
          const oldRecord = await MasterItem.findById(id);
          const affected = await MasterItem.delete(id);
          if (affected > 0) {
            deletedCount++;
            if (oldRecord) deletedRecords.push(oldRecord);
          } else {
            failed.push({ id, message: 'Master item not found' });
          }
        } catch (error) {
          failed.push({ id, message: error.message });
        }
      }

      if (deletedRecords.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'master_items',
          action_type: 'BATCH_DELETE',
          undo_action_type: 'BATCH_DELETE',
          record_id: deletedRecords.map((r) => r.id).join(','),
          record_identifier: `${deletedRecords.length} Master Item(s)`,
          description: `Batch deleted ${deletedRecords.length} master item(s)`,
          target_table: 'master_items',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: deletedRecords,
          changes: { deleted_count: { old: deletedRecords.length, new: 0 } },
          action_data: { table_name: 'master_items', deleted_records: deletedRecords }
        });
      }

      res.status(200).json({ success: true, deletedCount, failed });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  createInventoryFromMaster: async (req, res) => {
    try {
      const { customer_code, item_codes } = req.body;

      if (!customer_code || typeof customer_code !== 'string') {
        return res.status(400).json({ success: false, message: 'customer_code is required.' });
      }

      if (!Array.isArray(item_codes) || item_codes.length === 0) {
        return res.status(400).json({ success: false, message: 'item_codes must be a non-empty array.' });
      }

      const normalizedCustomerCode = customer_code.trim();
      const normalizedItemCodes = [...new Set(item_codes
        .filter(code => typeof code === 'string')
        .map(code => code.trim())
        .filter(Boolean))];

      if (!normalizedCustomerCode) {
        return res.status(400).json({ success: false, message: 'customer_code cannot be empty.' });
      }

      if (normalizedItemCodes.length === 0) {
        return res.status(400).json({ success: false, message: 'item_codes must contain valid item codes.' });
      }

      const [contactRows] = await db.query(
        'SELECT id, type FROM contacts WHERE code = ? AND type IN ("Customer", "Supplier") LIMIT 1',
        [normalizedCustomerCode]
      );

      if (contactRows.length === 0) {
        return res.status(404).json({ success: false, message: 'Contact not found for provided customer_code. Allowed types: Customer, Supplier.' });
      }

      const contactType = contactRows[0].type;

      const created = [];
      const skipped = [];
      const failed = [];

      for (const itemCode of normalizedItemCodes) {
        try {
          const codeUser = `${itemCode}${normalizedCustomerCode}`;

          const [existingRows] = await db.query(
            'SELECT id FROM inventory_items WHERE code_user = ? LIMIT 1',
            [codeUser]
          );

          if (existingRows.length > 0) {
            skipped.push({ item_code: itemCode, reason: 'Already exists for this contact code' });
            continue;
          }

          const [masterRows] = await db.query(
            'SELECT item_code, description, kg_dz FROM master_items WHERE item_code = ? LIMIT 1',
            [itemCode]
          );

          if (masterRows.length === 0) {
            failed.push({ item_code: itemCode, message: 'Master item not found' });
            continue;
          }

          const masterItem = masterRows[0];
          const createdItem = await InventoryItem.create({
            item_code: masterItem.item_code,
            user: normalizedCustomerCode,
            code_user: codeUser,
            description: masterItem.description,
            kg_dzn: masterItem.kg_dz,
            stock_quantity: 0,
            created_by: req.user.id
          });

          created.push({ id: createdItem.id, item_code: masterItem.item_code });
        } catch (error) {
          failed.push({ item_code: itemCode, message: error.message });
        }
      }

      let undoActionId = null;
      if (created.length > 0) {
        const resAudit = await recordAuditAndUndo(req, {
          model_name: 'inventory_items',
          action_type: 'BATCH_CREATE',
          undo_action_type: 'BATCH_CREATE_ITEMS',
          record_id: created.map((c) => c.id).join(','),
          record_identifier: `${created.length} items for ${normalizedCustomerCode}`,
          description: `Created ${created.length} inventory item(s) from master for ${normalizedCustomerCode} [${contactType}]`,
          target_table: 'inventory_items',
          undo_mode: 'DELETE_INSERTED',
          after_data: created,
          changes: { created_count: { old: 0, new: created.length }, items: created.map((c) => c.item_code) },
          action_data: { table_name: 'inventory_items', created_item_ids: created.map((c) => c.id) }
        });
        undoActionId = resAudit.undoActionId;
      } else {
        await logUserActivity(req, {
          model_name: 'inventory_items',
          action_type: 'CREATE',
          description: `Created inventory from master for ${normalizedCustomerCode} [${contactType}] (created: ${created.length}, skipped: ${skipped.length}, failed: ${failed.length})`
        });
      }

      res.status(200).json({
        success: true,
        customer_code: normalizedCustomerCode,
        contact_type: contactType,
        createdCount: created.length,
        skippedCount: skipped.length,
        failedCount: failed.length,
        created,
        skipped,
        failed,
        undoActionId
      });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
};
module.exports = masterController;