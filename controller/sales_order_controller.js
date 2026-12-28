const SalesOrder = require('../model/sales_order_model');
const db = require('../config/db');
const { logUserActivity, recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');
const SalesLock = require('../model/sales_lock_model');
const UndoAction = require('../model/undo_action_model');

const salesOrderController = {
  createOrder: async (req, res) => {
    try {
      // Check if sales orders module is locked
      const isLocked = await SalesLock.isLocked('sales_orders');
      if (isLocked) {
        return res.status(403).json({
          success: false,
          message: 'Sales Orders are currently locked. Cannot create sales orders.'
        });
      }

      const created_by = req.user.id;
      if (!created_by) {
        return res.status(400).json({ success: false, message: 'Created by user ID is required.' });
      }
      // Map incoming fields to match model expectations
      const orderData = {
        ...req.body,
        order_date: req.body.date, // Map 'date' to 'order_date'
        rate_kz: req.body.rate_kz, // Map 'rate_kg' to 'rate_kz'
        created_by
      };
      const newOrder = await SalesOrder.create(orderData);
      const soLabel = `SO #${orderData.order_number || newOrder.id}${orderData.code_user ? ` (${orderData.code_user})` : ''}`;
      await logUserActivity(req, {
        model_name: 'sales_orders',
        action_type: 'CREATE',
        record_id: newOrder.id,
        record_identifier: soLabel,
        record_label: soLabel,
        description: `Created ${soLabel}`,
        after_data: newOrder,
        changes: buildCreateSnapshot(newOrder)
      });
      const undoActionId = await UndoAction.recordAction({
        user_id: req.user?.id,
        user_name: req.user?.username || req.user?.name,
        module: 'sales_orders',
        action_type: 'CREATE_SALES_ORDER',
        record_id: newOrder.id,
        record_identifier: soLabel,
        description: `Created Sales Order #${orderData.order_number || newOrder.id}`,
        target_table: 'sales_orders',
        undo_mode: 'DELETE_INSERTED',
        after_data: newOrder,
        action_data: {
          order_id: newOrder.id,
          order_number: orderData.order_number
        }
      });
      res.status(201).json({ success: true, data: newOrder, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getAllOrders: async (req, res) => {
    try {
      const { page = 1, limit = 10, search = '' } = req.body;

      const result = await SalesOrder.findAllPaginated({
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

  updateOrder: async (req, res) => {
    try {
      const { id, ...orderData } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Order ID is required in the body.' });
      }

      // Fetch old record before updating
      const oldRecord = await SalesOrder.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Sales order not found' });
      }

      // Map incoming fields to match model expectations
      const mappedData = { ...orderData };
      if (orderData.date !== undefined) {
        mappedData.order_date = orderData.date;
        delete mappedData.date;
      } else if (orderData.order_date !== undefined) {
        mappedData.order_date = orderData.order_date;
      }

      // Filter out undefined fields
      Object.keys(mappedData).forEach((key) => {
        if (mappedData[key] === undefined) {
          delete mappedData[key];
        }
      });
      const affectedRows = await SalesOrder.update(id, mappedData);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Sales order not found' });
      }

      // Compare old vs new values and log changes + record undo
      const updatedRecord = (await SalesOrder.findById(id)) || { ...oldRecord, ...mappedData };
      const changes = compareChanges(oldRecord, updatedRecord);
      const soLabel = `SO #${updatedRecord.order_number || id}${updatedRecord.code_user ? ` (${updatedRecord.code_user})` : ''}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'sales_orders',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: soLabel,
        record_label: soLabel,
        description: `Updated ${soLabel}`,
        target_table: 'sales_orders',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes,
        action_data: { table_name: 'sales_orders', previous_values: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Sales order updated successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  deleteOrder: async (req, res) => {
    try {
      const { id } = req.body;
      if (!id) {
        return res.status(400).json({ success: false, message: 'Order ID is required in the body.' });
      }
      const oldRecord = await SalesOrder.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'Sales order not found' });
      }
      const affectedRows = await SalesOrder.delete(id);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'Sales order not found' });
      }
      const soLabel = `SO #${oldRecord.order_number || id}${oldRecord.code_user ? ` (${oldRecord.code_user})` : ''}`;
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'sales_orders',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: soLabel,
        record_label: soLabel,
        description: `Deleted ${soLabel}`,
        target_table: 'sales_orders',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'sales_orders', deleted_records: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'Sales order deleted successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },
  batchUpdateOrders: async (req, res) => {
    try {
      const orders = req.body;

      if (!Array.isArray(orders) || orders.length === 0) {
        return res.status(400).json({ success: false, message: "Request body must be a non-empty array." });
      }

      const failed = [];
      const success = [];
      const created = [];
      const createdIds = [];
      const previousValues = [];
      const afterValues = [];
      const batchChanges = {};

      for (const orderData of orders) {
        const { id, ...fieldsToUpdate } = orderData;

        // No id = new record, create it
        if (!id) {
          try {
            const created_by = req.user.id;
            const { date, ...restFields } = fieldsToUpdate;
            const newOrderData = {
              ...restFields,
              order_date: date || restFields.order_date,
              created_by
            };
            const newOrder = await SalesOrder.create(newOrderData);
            created.push({ id: newOrder.id });
            createdIds.push(newOrder.id);
            await logUserActivity(req, {
              model_name: 'sales_orders',
              action_type: 'CREATE',
              record_id: newOrder.id,
              record_identifier: `SO #${newOrder.order_number || newOrder.id}`,
              description: 'Created sales order (batch)',
              after_data: newOrder,
              changes: buildCreateSnapshot(newOrder)
            });
          } catch (error) {
            failed.push({ id: null, message: error.message });
          }
          continue;
        }

        // Map incoming fields to match model expectations
        const mappedData = { ...fieldsToUpdate };
        if (fieldsToUpdate.date !== undefined) {
          mappedData.order_date = fieldsToUpdate.date;
          delete mappedData.date;
        } else if (fieldsToUpdate.order_date !== undefined) {
          mappedData.order_date = fieldsToUpdate.order_date;
        }

        // Filter out undefined fields
        Object.keys(mappedData).forEach((key) => {
          if (mappedData[key] === undefined) {
            delete mappedData[key];
          }
        });
        try {
          // Fetch old record before updating
          const oldRecord = await SalesOrder.findById(id);
          if (!oldRecord) {
            failed.push({ id, message: "Sales order not found" });
            continue;
          }

          const affected = await SalesOrder.update(id, mappedData);
          if (affected === 0) {
            failed.push({ id, message: "Sales order not found" });
          } else {
            success.push({ id });
            previousValues.push(oldRecord);
            const updatedRec = (await SalesOrder.findById(id)) || { ...oldRecord, ...mappedData };
            afterValues.push(updatedRec);
            const changes = compareChanges(oldRecord, mappedData);
            if (changes && Object.keys(changes).length > 0) {
              batchChanges[oldRecord.code_user || `SO #${id}`] = changes;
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
          module: 'sales_orders',
          action_type: 'BATCH_CREATE',
          record_id: createdIds.join(','),
          record_identifier: `${createdIds.length} Sales Order(s)`,
          description: `Batch created ${createdIds.length} sales order(s)`,
          target_table: 'sales_orders',
          undo_mode: 'DELETE_INSERTED',
          action_data: { table_name: 'sales_orders', created_ids: createdIds }
        });
      }

      if (previousValues.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'sales_orders',
          action_type: 'BATCH_UPDATE',
          undo_action_type: 'BATCH_EDIT',
          record_id: previousValues.map((r) => r.id).join(','),
          record_identifier: `${previousValues.length} Sales Order(s)`,
          description: `Batch updated ${previousValues.length} sales order(s)`,
          target_table: 'sales_orders',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: previousValues,
          after_data: afterValues,
          changes: Object.keys(batchChanges).length > 0 ? batchChanges : null,
          action_data: { table_name: 'sales_orders', previous_values: previousValues }
        });
      }

      res.status(200).json({ success: true, updated: success.length, created: created.length, failed });

    } catch (error) {
      res.status(500).json({ success: false, message: "Server Error", error: error.message });
    }
  },

  batchDeleteOrders: async (req, res) => {
    try {
      const { ids } = req.body;

      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({ success: false, message: "Request body must contain ids array." });
      }

      let deletedCount = 0;
      const deletedRecords = [];
      for (const id of ids) {
        try {
          const oldRecord = await SalesOrder.findById(id);
          const affected = await SalesOrder.delete(id);
          if (affected > 0) {
            deletedCount++;
            if (oldRecord) deletedRecords.push(oldRecord);
          }
        } catch {
          // ignore individual failures or collect for reporting
        }
      }

      if (deletedRecords.length > 0) {
        await recordAuditAndUndo(req, {
          model_name: 'sales_orders',
          action_type: 'BATCH_DELETE',
          undo_action_type: 'BATCH_DELETE',
          record_id: deletedRecords.map((r) => r.id).join(','),
          record_identifier: `${deletedRecords.length} Sales Order(s)`,
          description: `Batch deleted ${deletedRecords.length} sales order(s)`,
          target_table: 'sales_orders',
          undo_mode: 'SNAPSHOT_RESTORE',
          before_data: deletedRecords,
          changes: { deleted_count: { old: deletedRecords.length, new: 0 } },
          action_data: { table_name: 'sales_orders', deleted_records: deletedRecords }
        });
      }

      res.status(200).json({ success: true, deletedCount });

    } catch (error) {
      res.status(500).json({ success: false, message: "Server Error", error: error.message });
    }
  },

  searchOrdersByUserName: async (req, res) => {
    try {
      const { user_name } = req.body;
      if (!user_name) {
        return res.status(400).json({ success: false, message: "user_name is required in request body" });
      }

      const [users] = await db.query('SELECT id FROM users WHERE user_name LIKE ?', [`%${user_name}%`]);
      if (users.length === 0) {
        return res.status(404).json({ success: false, message: "No user found with that name" });
      }
      const userIds = users.map(u => u.id);

      const orders = await SalesOrder.searchByUserIds(userIds);
      res.status(200).json({ success: true, data: orders });

    } catch (error) {
      res.status(500).json({ success: false, message: "Server error", error: error.message });
    }
  },

  getValidCodeUserList: async (req, res) => {
    try {
      const codeUserList = await SalesOrder.getValidCodeUserList();
      if (codeUserList.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'No valid code_user found for customers'
        });
      }
      res.status(200).json({
        success: true,
        data: codeUserList,
        count: codeUserList.length
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Server Error',
        error: error.message
      });
    }
  },

  getValidCodeUserListForSalesInvoices: async (req, res) => {
    try {
      const codeUserList = await SalesOrder.getValidCodeUserListForSalesInvoices();
      if (codeUserList.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'No valid code_user found with open sales orders'
        });
      }
      res.status(200).json({
        success: true,
        data: codeUserList,
        count: codeUserList.length
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Server Error',
        error: error.message
      });
    }
  },

  getValidCodeUserListForSuppliers: async (req, res) => {
    try {
      const codeUserList = await SalesOrder.getValidCodeUserListForSuppliers();

      if (codeUserList.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'No valid code_user found for suppliers'
        });
      }

      res.status(200).json({
        success: true,
        data: codeUserList,
        count: codeUserList.length
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Server Error',
        error: error.message
      });
    }
  },

  getInventoryByCodeUser: async (req, res) => {
    try {
      const { code_user } = req.body;

      if (!code_user) {
        return res.status(400).json({
          success: false,
          message: 'code_user is required in request body'
        });
      }

      const inventoryItem = await SalesOrder.getInventoryByCodeUser(code_user);

      if (!inventoryItem) {
        return res.status(404).json({
          success: false,
          message: 'No inventory item found with this code_user'
        });
      }

      res.status(200).json({
        success: true,
        data: inventoryItem
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Server Error',
        error: error.message
      });
    }
  },

  getSuppliersCodeAndName: async (req, res) => {
    try {
      const suppliers = await SalesOrder.getSuppliersCodeAndName();
      res.status(200).json({ success: true, data: suppliers });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server Error', error: error.message });
    }
  },

  getStockByItemCode: async (req, res) => {
    try {
      const { item_code } = req.body;

      if (!item_code) {
        return res.status(400).json({
          success: false,
          message: 'item_code is required in the request body.'
        });
      }

      const item = await SalesOrder.findStockByItemCode(item_code);

      if (!item) {
        return res.status(404).json({
          success: false,
          message: 'Item not found.'
        });
      }

      res.status(200).json({
        success: true,
        data: { stock_quantity: item.stock_quantity }
      });

    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Server Error',
        error: error.message
      });
    }
  },

  getJWQty: async (req, res) => {
    try {
      const { item_code, finish } = req.body;

      if (!item_code || !finish) {
        return res.status(200).json({
          success: true,
          data: { jw_qty: 0 }
        });
      }

      const jwQty = await SalesOrder.findJWQtyByItemCodeAndFinish(item_code, finish);

      res.status(200).json({
        success: true,
        data: { jw_qty: jwQty }
      });
    } catch (error) {
      console.error('Error in getJWQty:', error);
      res.status(500).json({
        success: false,
        message: 'Server Error',
        error: error.message
      });
    }
  },

  reconcileOrders: async (req, res) => {
    try {
      const { fix = false } = req.body || {};
      const result = await SalesOrder.reconcileOrders(Boolean(fix));
      res.status(200).json({
        success: true,
        message: fix
          ? `Successfully reconciled and fixed ${result.fixed_count} sales order(s).`
          : `Audit completed. Found ${result.discrepancy_count} discrepancy(ies).`,
        data: result
      });
    } catch (error) {
      console.error('Reconciliation controller error:', error);
      res.status(500).json({
        success: false,
        message: 'Server Error during reconciliation',
        error: error.message
      });
    }
  },
};
module.exports = salesOrderController;