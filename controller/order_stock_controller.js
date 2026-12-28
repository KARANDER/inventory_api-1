const OrderStock = require('../model/order_stock_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const { compareChanges, buildCreateSnapshot, buildDeleteSnapshot } = require('../utils/compareChanges');

const orderStockController = {
  addOrderStock: async (req, res) => {
    try {
      const { order_stock } = req.body;
      const newOrderStock = await OrderStock.create(order_stock);
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'order_stock',
        action_type: 'CREATE',
        undo_action_type: 'CREATE_RECORD',
        record_id: newOrderStock.id,
        record_identifier: String(order_stock),
        record_label: String(order_stock),
        description: `Created order stock ${order_stock}`,
        target_table: 'order_stock',
        undo_mode: 'DELETE_INSERTED',
        after_data: newOrderStock,
        changes: buildCreateSnapshot(newOrderStock),
        action_data: { table_name: 'order_stock', created_ids: [newOrderStock.id] }
      });
      res.status(201).json({ success: true, data: newOrderStock, undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  },

  getOrderStock: async (req, res) => {
    try {
      const stocks = await OrderStock.getAll();
      res.status(200).json({ success: true, data: stocks });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  },

  updateOrderStock: async (req, res) => {
    try {
      const { id, order_stock } = req.body;
      
      // Fetch old record before updating
      const oldRecord = await OrderStock.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'OrderStock not found' });
      }
      
      const affectedRows = await OrderStock.update(id, order_stock);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'OrderStock not found' });
      }
      
      // Compare old vs new values and log changes + undo
      const updatedRecord = { ...oldRecord, order_stock };
      const changes = compareChanges(oldRecord, { order_stock });
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'order_stock',
        action_type: 'UPDATE',
        undo_action_type: 'UPDATE_RECORD',
        record_id: id,
        record_identifier: String(order_stock),
        record_label: String(order_stock),
        description: `Updated order stock ${order_stock}`,
        target_table: 'order_stock',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        after_data: updatedRecord,
        changes,
        action_data: { table_name: 'order_stock', previous_values: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'OrderStock updated successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  },

  deleteOrderStock: async (req, res) => {
    try {
      const { id } = req.body;
      const oldRecord = await OrderStock.findById(id);
      if (!oldRecord) {
        return res.status(404).json({ success: false, message: 'OrderStock not found' });
      }
      const affectedRows = await OrderStock.delete(id);
      if (affectedRows === 0) {
        return res.status(404).json({ success: false, message: 'OrderStock not found' });
      }
      const { undoActionId } = await recordAuditAndUndo(req, {
        model_name: 'order_stock',
        action_type: 'DELETE',
        undo_action_type: 'DELETE_RECORD',
        record_id: id,
        record_identifier: oldRecord.order_stock || `OrderStock #${id}`,
        record_label: oldRecord.order_stock || `OrderStock #${id}`,
        description: `Deleted order stock ${oldRecord.order_stock || id}`,
        target_table: 'order_stock',
        undo_mode: 'SNAPSHOT_RESTORE',
        before_data: oldRecord,
        changes: buildDeleteSnapshot(oldRecord),
        action_data: { table_name: 'order_stock', deleted_records: [oldRecord] }
      });
      res.status(200).json({ success: true, message: 'OrderStock deleted successfully', undoActionId });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
};

module.exports = orderStockController;
