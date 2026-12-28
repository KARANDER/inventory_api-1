const db = require('../config/db');
const PurchaseInvoice = require('./purchase_invoice_model');
const NewSalesInvoice = require('./new_sales_invoice_model');
const UserActivity = require('./user_activity_model');
const { compareChanges } = require('../utils/compareChanges');
const { recalculateCustomerBalances } = require('../utils/customer_balance_helper');
const { recalculateSupplierPIBalances, recalculateSupplierKGBalances } = require('../utils/supplier_balance_helper');

let undoSchemaPromise = null;

const ALLOWED_UNDO_TABLES = new Set([
  'master_items',
  'inventory_items',
  'sales_orders',
  'invoices',
  'sales_invoice',
  'invoice_items',
  'shipping_cartons',
  'purchase_invoices',
  'purchase_invoice_items',
  'contacts',
  'customer_details',
  'supplier_details',
  'accounts',
  'receipts',
  'payments',
  'supplier_kg_deductions',
  'journal_entries',
  'journal_customers',
  'journal_entry_types',
  'payment_methods',
  'employees',
  'employee_advances',
  'employee_advance_repayments',
  'employee_weekly_salary',
  'job_work',
  'finishes',
  'transport',
  'carton_inventory',
  'box_inventory',
  'shrink_inventory',
  'ld_inventory',
  'order_stock',
  'pati',
  'sales_lock',
  'system_settings',
  'users',
  'user_permissions',
]);

const safeJsonParse = (val) => {
  if (!val) return null;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return null;
  }
};

const safeJsonStringify = (val) => {
  if (val === undefined || val === null) return null;
  if (typeof val === 'string') return val;
  try {
    return JSON.stringify(val);
  } catch {
    return null;
  }
};

const normalizeDateBound = (dateStr, isEnd = false) => {
  if (!dateStr) return null;
  const clean = String(dateStr).trim();
  if (!clean) return null;
  if (/\d{2}:\d{2}/.test(clean)) return clean;
  return isEnd ? `${clean} 23:59:59` : `${clean} 00:00:00`;
};

const stripTimestamps = (obj) => {
  if (!obj || typeof obj !== 'object') return obj;
  const copy = { ...obj };
  delete copy.created_at;
  delete copy.updated_at;
  return copy;
};

const buildUndoWhere = (filters = {}) => {
  const conditions = [];
  const params = [];

  if (filters.user_id) {
    conditions.push('ua.user_id = ?');
    params.push(parseInt(filters.user_id, 10) || filters.user_id);
  }

  if (filters.module) {
    const mod = String(filters.module).trim();
    if (mod === 'sales_invoices' || mod === 'invoices') {
      conditions.push("(ua.module = ? OR ua.module IN ('sales_invoices', 'invoices'))");
      params.push(mod);
    } else {
      conditions.push('ua.module = ?');
      params.push(mod);
    }
  }

  if (filters.action_type) {
    conditions.push('UPPER(ua.action_type) = UPPER(?)');
    params.push(String(filters.action_type).trim());
  }

  if (filters.status) {
    conditions.push('UPPER(ua.status) = UPPER(?)');
    params.push(String(filters.status).trim());
  }

  const startBound = normalizeDateBound(filters.start_date, false);
  if (startBound) {
    conditions.push('ua.created_at >= ?');
    params.push(startBound);
  }

  const endBound = normalizeDateBound(filters.end_date, true);
  if (endBound) {
    conditions.push('ua.created_at <= ?');
    params.push(endBound);
  }

  if (filters.search && String(filters.search).trim()) {
    const terms = String(filters.search).trim().split(/\s+/).filter(Boolean);
    for (const term of terms) {
      const pattern = `%${term}%`;
      conditions.push(`(
        COALESCE(ua.user_name, '') LIKE ?
        OR COALESCE(ua.module, '') LIKE ?
        OR COALESCE(ua.action_type, '') LIKE ?
        OR CAST(COALESCE(ua.record_id, '') AS CHAR) LIKE ?
        OR COALESCE(ua.record_identifier, '') LIKE ?
        OR COALESCE(ua.description, '') LIKE ?
        OR COALESCE(ua.status, '') LIKE ?
        OR DATE_FORMAT(ua.created_at, '%d-%m-%Y %H:%i') LIKE ?
      )`);
      for (let i = 0; i < 8; i++) params.push(pattern);
    }
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, params };
};

const formatUndoRow = (row) => {
  if (!row) return null;
  return {
    ...row,
    action_data: safeJsonParse(row.action_data),
    before_data: safeJsonParse(row.before_data),
    after_data: safeJsonParse(row.after_data),
  };
};

const assertAllowedTable = (tableName) => {
  if (!tableName || !ALLOWED_UNDO_TABLES.has(tableName)) {
    throw new Error(`Undo not allowed for table: ${tableName || 'unknown'}`);
  }
  return tableName;
};

const UndoAction = {
  ensureSchema: async () => {
    if (!undoSchemaPromise) {
      undoSchemaPromise = (async () => {
        try {
          await db.query(`
            CREATE TABLE IF NOT EXISTS undo_actions (
              id INT AUTO_INCREMENT PRIMARY KEY,
              user_id INT NULL,
              user_name VARCHAR(100) NULL,
              module VARCHAR(100) NOT NULL,
              action_type VARCHAR(100) NOT NULL,
              record_id VARCHAR(100) NULL,
              record_identifier VARCHAR(255) NULL,
              description VARCHAR(500) NOT NULL,
              target_table VARCHAR(100) NULL,
              undo_mode VARCHAR(50) NULL DEFAULT 'CUSTOM_HANDLER',
              before_data LONGTEXT NULL,
              after_data LONGTEXT NULL,
              action_data LONGTEXT NULL,
              status ENUM('ACTIVE', 'UNDONE', 'FAILED') DEFAULT 'ACTIVE',
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              undone_at TIMESTAMP NULL,
              undone_by_user_id INT NULL,
              undone_by_user_name VARCHAR(100) NULL,
              error_message TEXT NULL,
              INDEX idx_user_created (user_id, created_at),
              INDEX idx_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
          `);

          const [cols] = await db.query('SHOW COLUMNS FROM undo_actions');
          const colMap = new Map(cols.map((c) => [c.Field, c]));

          const modCol = colMap.get('module');
          if (modCol && String(modCol.Type || '').toLowerCase() === 'varchar(50)') {
            await db.query('ALTER TABLE undo_actions MODIFY COLUMN module VARCHAR(100) NOT NULL');
          }
          const actCol = colMap.get('action_type');
          if (actCol && String(actCol.Type || '').toLowerCase() === 'varchar(50)') {
            await db.query('ALTER TABLE undo_actions MODIFY COLUMN action_type VARCHAR(100) NOT NULL');
          }
          const recCol = colMap.get('record_id');
          if (recCol && String(recCol.Type || '').toLowerCase().includes('int')) {
            await db.query('ALTER TABLE undo_actions MODIFY COLUMN record_id VARCHAR(100) NULL');
          }
          const descCol = colMap.get('description');
          if (descCol && String(descCol.Type || '').toLowerCase() === 'varchar(255)') {
            await db.query('ALTER TABLE undo_actions MODIFY COLUMN description VARCHAR(500) NOT NULL');
          }

          if (!colMap.has('target_table')) {
            await db.query('ALTER TABLE undo_actions ADD COLUMN target_table VARCHAR(100) NULL AFTER description');
          }
          if (!colMap.has('undo_mode')) {
            await db.query("ALTER TABLE undo_actions ADD COLUMN undo_mode VARCHAR(50) NULL DEFAULT 'CUSTOM_HANDLER' AFTER target_table");
          }
          if (!colMap.has('before_data')) {
            await db.query('ALTER TABLE undo_actions ADD COLUMN before_data LONGTEXT NULL AFTER undo_mode');
          }
          if (!colMap.has('after_data')) {
            await db.query('ALTER TABLE undo_actions ADD COLUMN after_data LONGTEXT NULL AFTER before_data');
          }
          if (!colMap.has('undone_by_user_id')) {
            await db.query('ALTER TABLE undo_actions ADD COLUMN undone_by_user_id INT NULL AFTER undone_at');
          }
          if (!colMap.has('undone_by_user_name')) {
            await db.query('ALTER TABLE undo_actions ADD COLUMN undone_by_user_name VARCHAR(100) NULL AFTER undone_by_user_id');
          }
          if (!colMap.has('error_message')) {
            await db.query('ALTER TABLE undo_actions ADD COLUMN error_message TEXT NULL AFTER undone_by_user_name');
          }
        } catch (err) {
          console.warn('UndoAction schema migration note:', err.message);
        }
      })();
    }
    return undoSchemaPromise;
  },

  recordAction: async ({
    user_id = null,
    user_name = null,
    module,
    action_type,
    record_id = null,
    record_identifier = null,
    description,
    target_table = null,
    undo_mode = 'CUSTOM_HANDLER',
    before_data = null,
    after_data = null,
    action_data = null,
  }) => {
    try {
      await UndoAction.ensureSchema();
      const sql = `
        INSERT INTO undo_actions
        (user_id, user_name, module, action_type, record_id, record_identifier, description, target_table, undo_mode, before_data, after_data, action_data, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
      `;
      const [result] = await db.query(sql, [
        user_id || null,
        user_name ? String(user_name).slice(0, 100) : null,
        String(module || 'system').slice(0, 100),
        String(action_type || 'UNKNOWN').slice(0, 100),
        record_id !== null && record_id !== undefined ? String(record_id).slice(0, 100) : null,
        record_identifier ? String(record_identifier).slice(0, 255) : null,
        String(description || `${action_type}`).slice(0, 500),
        target_table ? String(target_table).slice(0, 100) : null,
        undo_mode || 'CUSTOM_HANDLER',
        safeJsonStringify(before_data),
        safeJsonStringify(after_data),
        safeJsonStringify(action_data),
      ]);
      return result.insertId;
    } catch (err) {
      console.error('Error recording undo action:', err);
      return null;
    }
  },

  getRecentActions: async ({ user_id = null, limit = 10 } = {}) => {
    await UndoAction.ensureSchema();
    let sql = 'SELECT * FROM undo_actions WHERE 1=1';
    const params = [];

    if (user_id) {
      sql += ' AND (user_id = ? OR user_id IS NULL)';
      params.push(user_id);
    }

    sql += ' ORDER BY id DESC LIMIT ?';
    params.push(Number(limit) || 10);

    const [rows] = await db.query(sql, params);
    return rows.map(formatUndoRow);
  },

  listActions: async (filters = {}) => {
    await UndoAction.ensureSchema();
    const { whereSql, params } = buildUndoWhere(filters);

    const isAll = filters.limit === 'all' || Number(filters.limit) >= 100000;
    const numLimit = isAll ? 1000000 : Math.min(1000, Math.max(1, parseInt(filters.limit, 10) || 50));
    const numPage = isAll ? 1 : Math.max(1, parseInt(filters.page, 10) || 1);
    const numOffset = (numPage - 1) * numLimit;

    const summarySql = `
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN ua.status = 'ACTIVE' THEN 1 ELSE 0 END) AS activeCount,
        SUM(CASE WHEN ua.status = 'UNDONE' THEN 1 ELSE 0 END) AS undoneCount,
        SUM(CASE WHEN ua.status = 'FAILED' THEN 1 ELSE 0 END) AS failedCount,
        SUM(CASE WHEN DATE(ua.created_at) = CURDATE() THEN 1 ELSE 0 END) AS todayCount
      FROM undo_actions ua
      ${whereSql}
    `;
    const [sumRows] = await db.query(summarySql, params);
    const sumRow = sumRows[0] || {};
    const total = Number(sumRow.total) || 0;

    const dataSql = `
      SELECT ua.*
      FROM undo_actions ua
      ${whereSql}
      ORDER BY ua.id DESC
      LIMIT ? OFFSET ?
    `;
    const [rows] = await db.query(dataSql, [...params, numLimit, numOffset]);

    return {
      data: rows.map(formatUndoRow),
      pagination: {
        page: numPage,
        limit: isAll ? total : numLimit,
        total,
        totalPages: isAll ? 1 : Math.max(1, Math.ceil(total / numLimit)),
      },
      summary: {
        total,
        activeCount: Number(sumRow.activeCount) || 0,
        undoneCount: Number(sumRow.undoneCount) || 0,
        failedCount: Number(sumRow.failedCount) || 0,
        todayCount: Number(sumRow.todayCount) || 0,
      },
    };
  },

  getMeta: async () => {
    await UndoAction.ensureSchema();
    const [userRows] = await db.query(
      'SELECT DISTINCT user_id, user_name FROM undo_actions WHERE user_id IS NOT NULL ORDER BY user_name ASC'
    );
    const [moduleRows] = await db.query(
      "SELECT DISTINCT module FROM undo_actions WHERE module IS NOT NULL AND module != '' ORDER BY module ASC"
    );
    const [typeRows] = await db.query(
      "SELECT DISTINCT action_type FROM undo_actions WHERE action_type IS NOT NULL AND action_type != '' ORDER BY action_type ASC"
    );
    return {
      users: userRows.map((u) => ({ id: Number(u.user_id), user_name: u.user_name || `User #${u.user_id}` })),
      modules: moduleRows.map((m) => m.module),
      action_types: typeRows.map((t) => t.action_type),
      statuses: ['ACTIVE', 'UNDONE', 'FAILED'],
    };
  },

  previewUndo: async (actionId) => {
    await UndoAction.ensureSchema();
    const action = await UndoAction.getById(actionId);
    if (!action) {
      throw new Error('Undo action not found.');
    }

    let diff = null;
    if (
      action.before_data &&
      action.after_data &&
      typeof action.before_data === 'object' &&
      typeof action.after_data === 'object' &&
      !Array.isArray(action.before_data)
    ) {
      diff = compareChanges(action.before_data, action.after_data);
    }

    return {
      action,
      diff,
      can_undo: action.status === 'ACTIVE',
      rollback_summary:
        action.undo_mode === 'DELETE_INSERTED'
          ? `Will remove newly created record(s) from ${action.target_table || action.module}.`
          : action.undo_mode === 'SNAPSHOT_RESTORE_DELETE' || String(action.action_type).includes('DELETE')
            ? `Will restore deleted record(s) into ${action.target_table || action.module}.`
            : action.undo_mode === 'SNAPSHOT_RESTORE' || String(action.action_type).includes('UPDATE') || String(action.action_type).includes('EDIT')
              ? `Will restore previous values in ${action.target_table || action.module}.`
              : `Will run rollback handler (${action.action_type}) on ${action.module}.`,
    };
  },

  getById: async (id) => {
    await UndoAction.ensureSchema();
    const [rows] = await db.query('SELECT * FROM undo_actions WHERE id = ? LIMIT 1', [id]);
    if (rows.length === 0) return null;
    return formatUndoRow(rows[0]);
  },

  markUndone: async (id, byUser = {}) => {
    await UndoAction.ensureSchema();
    await db.query(
      'UPDATE undo_actions SET status = "UNDONE", undone_at = CURRENT_TIMESTAMP, undone_by_user_id = ?, undone_by_user_name = ?, error_message = NULL WHERE id = ?',
      [byUser.id || byUser.user_id || null, byUser.name || byUser.user_name || null, id]
    );
  },

  executeUndo: async (actionId, currentUser = {}, meta = {}) => {
    await UndoAction.ensureSchema();
    const action = await UndoAction.getById(actionId);
    if (!action) {
      throw new Error('Undo action not found.');
    }
    if (action.status === 'UNDONE') {
      throw new Error('This action has already been undone.');
    }

    const { module: mod, action_type, record_id, action_data, target_table, undo_mode, before_data } = action;
    const requestingUserId =
      (typeof currentUser === 'object' ? (currentUser.id || currentUser.user_id) : currentUser) ||
      action.user_id ||
      null;
    const requestingUserName =
      (typeof currentUser === 'object' ? (currentUser.name || currentUser.user_name || currentUser.username) : null) ||
      action.user_name ||
      'System';

    // Model-delegated actions manage their own DB transactions internally.
    // Run them before marking the undo record UNDONE to avoid nested transaction deadlocks.
    const markAndLogUndo = async () => {
      await db.query(
        'UPDATE undo_actions SET status = "UNDONE", undone_at = CURRENT_TIMESTAMP, undone_by_user_id = ?, undone_by_user_name = ?, error_message = NULL WHERE id = ?',
        [requestingUserId, requestingUserName, actionId]
      );
      try {
        await UserActivity.log({
          user_id: requestingUserId,
          user_name: requestingUserName,
          model_name: mod || 'undo_actions',
          action_type: 'UNDO',
          record_id: record_id || actionId,
          record_label: action.record_identifier || `Undo #${actionId}`,
          description: `Undid action #${actionId} (${action_type}): ${action.description}`,
          changes: before_data || action_data || null,
          ip_address: meta.ip_address || null,
        });
      } catch {}
    };

    try {
      // -----------------------------------------------------------------------
      // Model-delegated financial/invoice undo handlers (own transactions)
      // -----------------------------------------------------------------------
      if (action_type === 'UPDATE_SALES_INVOICE') {
        const invoiceId = record_id || action_data?.invoice_id;
        if (!invoiceId || !before_data?.invoice) {
          throw new Error('Previous Sales Invoice snapshot is missing.');
        }
        const [curItems] = await db.query('SELECT id FROM invoice_items WHERE invoice_id = ?', [invoiceId]);
        const curItemIds = new Set(curItems.map((r) => Number(r.id)));
        const oldItems = Array.isArray(before_data.items) ? before_data.items : [];
        const oldItemIdSet = new Set(oldItems.map((i) => Number(i.id)).filter(Boolean));
        const deletedItemIds = [...curItemIds].filter((cid) => !oldItemIdSet.has(cid));

        const restoreItems = oldItems.map((it) => {
          const clean = stripTimestamps({ ...it });
          delete clean.invoice_id;
          // If row was deleted during edit, insert as new (omit id); otherwise update in place
          if (!curItemIds.has(Number(clean.id))) {
            delete clean.id;
          }
          return clean;
        });

        const restoreCartons = (Array.isArray(before_data.cartons) ? before_data.cartons : []).map((c) => ({
          carton_number: c.carton_number || null,
          carton_weight: parseFloat(c.carton_weight) || 0,
          weight_per_ctn: parseFloat(c.weight_per_ctn) || 0,
        }));

        const hdr = before_data.invoice;
        await NewSalesInvoice.update(invoiceId, {
          invoice_number: hdr.invoice_number,
          invoice_date: hdr.invoice_date,
          customer_id: hdr.customer_id,
          reference_no_1: hdr.reference_no_1,
          reference_no_2: hdr.reference_no_2,
          sub_total: hdr.sub_total,
          gst_amount: hdr.gst_amount,
          other_charge: hdr.other_charge,
          other_charge_amount: hdr.other_charge_amount,
          grand_total: hdr.grand_total,
          tr_number: hdr.tr_number,
          lr_number: hdr.lr_number,
          is_wa: hdr.is_wa,
          is_dispatched: hdr.is_dispatched,
          is_okay: hdr.is_okay,
          is_gst: hdr.is_gst,
          is_freight: hdr.is_freight,
          is_note: hdr.is_note,
          invoice_note: hdr.invoice_note,
          attachment_url: hdr.attachment_url,
          items: restoreItems,
          deleted_item_ids: deletedItemIds,
          cartons: restoreCartons,
          allow_over_invoice: true,
        });

        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'UPDATE_PURCHASE_INVOICE') {
        const invoiceId = record_id || action_data?.invoice_id;
        if (!invoiceId || !before_data?.invoice) {
          throw new Error('Previous Purchase Invoice snapshot is missing.');
        }
        const [curItems] = await db.query(
          'SELECT id FROM purchase_invoice_items WHERE invoice_id = ?',
          [invoiceId]
        );
        const curItemIds = new Set(curItems.map((r) => Number(r.id)));
        const oldItems = Array.isArray(before_data.items) ? before_data.items : [];
        const oldItemIdSet = new Set(oldItems.map((i) => Number(i.id)).filter(Boolean));
        const deletedItemIds = [...curItemIds].filter((cid) => !oldItemIdSet.has(cid));

        const restoreItems = oldItems.map((it) => {
          const clean = stripTimestamps({ ...it });
          delete clean.invoice_id;
          if (!curItemIds.has(Number(clean.id))) {
            delete clean.id;
          }
          return clean;
        });

        const hdr = before_data.invoice;
        await PurchaseInvoice.updateWithItems(
          invoiceId,
          {
            invoice_number: hdr.invoice_number,
            issue_date: hdr.issue_date,
            due_date: hdr.due_date,
            image_url: hdr.image_url,
            code_user: hdr.code_user,
            user: hdr.user,
            is_pcs: hdr.is_pcs,
            is_wa: hdr.is_wa,
          },
          restoreItems,
          deletedItemIds
        );

        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'CREATE_RECEIPT' || action_type === 'CREATE_DIRECT_TRANSFER') {
        const Receipt = require('./receipt_model');
        const rId = record_id || action_data?.receipt_id;
        if (!rId) throw new Error('Receipt ID missing in undo record.');
        const affected = await Receipt.delete(rId);
        if (!affected) throw new Error('Receipt no longer exists or was already deleted.');
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'UPDATE_RECEIPT') {
        const Receipt = require('./receipt_model');
        const rId = record_id || action_data?.receipt_id;
        if (!rId || !before_data) throw new Error('Receipt snapshot missing in undo record.');
        if (before_data.is_direct_transfer) {
          await Receipt.updateDirectSupplierTransfer(rId, before_data);
        } else {
          await Receipt.update(rId, stripTimestamps(before_data));
        }
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'DELETE_RECEIPT' || action_type === 'BATCH_DELETE_RECEIPTS') {
        const Receipt = require('./receipt_model');
        const rows = Array.isArray(before_data) ? before_data : (before_data ? [before_data] : []);
        if (rows.length === 0) throw new Error('Deleted receipt snapshot missing.');
        for (const r of rows) {
          if (r.account_id === null && r.paired_supplier_id) {
            await Receipt.createDirectSupplierTransfer({
              date: r.date,
              amount: r.amount,
              customer_id: r.contact_id,
              supplier_id: r.paired_supplier_id,
              description: r.description,
              reference: r.reference,
              note: r.note,
              user_id: r.user_id || requestingUserId,
            });
          } else {
            await Receipt.create(stripTimestamps(r));
          }
        }
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'CREATE_PAYMENT') {
        const Payment = require('./payment_model');
        const pId = record_id || action_data?.payment_id;
        if (!pId) throw new Error('Payment ID missing in undo record.');
        const affected = await Payment.delete(pId);
        if (!affected) throw new Error('Payment no longer exists or was already deleted.');
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'UPDATE_PAYMENT') {
        const Payment = require('./payment_model');
        const pId = record_id || action_data?.payment_id;
        if (!pId || !before_data) throw new Error('Payment snapshot missing in undo record.');
        await Payment.update(pId, stripTimestamps(before_data));
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'DELETE_PAYMENT' || action_type === 'BATCH_DELETE_PAYMENTS') {
        const Payment = require('./payment_model');
        const rows = Array.isArray(before_data) ? before_data : (before_data ? [before_data] : []);
        if (rows.length === 0) throw new Error('Deleted payment snapshot missing.');
        for (const p of rows) {
          await Payment.create(stripTimestamps(p));
        }
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'CREATE_SUPPLIER_KG') {
        const SupplierKG = require('./supplier_kg_model');
        const dId = record_id || action_data?.deduction_id;
        if (!dId) throw new Error('Deduction ID missing in undo record.');
        await SupplierKG.delete(dId);
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'UPDATE_SUPPLIER_KG') {
        const SupplierKG = require('./supplier_kg_model');
        const dId = record_id || action_data?.deduction_id;
        if (!dId || !before_data) throw new Error('Deduction snapshot missing.');
        await SupplierKG.update(dId, {
          contact_id: before_data.contact_id,
          supplier2_id: before_data.transfer_contact_id ?? null,
          date: before_data.date,
          net_kg: before_data.net_kg,
          notes: before_data.notes,
          entry_type: before_data.entry_type,
          supplier2_entry_type: before_data.transfer_entry_type,
        });
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      if (action_type === 'DELETE_SUPPLIER_KG' || action_type === 'BATCH_DELETE_SUPPLIER_KG') {
        const SupplierKG = require('./supplier_kg_model');
        const rows = Array.isArray(before_data) ? before_data : (before_data ? [before_data] : []);
        if (rows.length === 0) throw new Error('Deleted deduction snapshot missing.');
        for (const d of rows) {
          await SupplierKG.create({
            contact_id: d.contact_id,
            supplier2_id: d.transfer_contact_id ?? null,
            date: d.date,
            net_kg: d.net_kg,
            material_type: d.material_type,
            notes: d.notes,
            entry_type: d.entry_type || 'CR',
            supplier2_entry_type: d.transfer_entry_type || 'CR',
          });
        }
        await markAndLogUndo();
        return { success: true, message: `Successfully undone: ${action.description}` };
      }

      // -----------------------------------------------------------------------
      // Transactional Undo Handlers (run inside a single connection transaction)
      // -----------------------------------------------------------------------
      const connection = await db.getConnection();
      try {
        await connection.beginTransaction();

        switch (action_type) {
          case 'DUPLICATE_ITEMS':
          case 'BATCH_CREATE_ITEMS': {
            const itemIds = action_data?.created_item_ids || action_data?.created_ids || [];
            if (!Array.isArray(itemIds) || itemIds.length === 0) {
              throw new Error('No created item IDs found in undo action record.');
            }
            await connection.query('DELETE FROM inventory_items WHERE id IN (?)', [itemIds]);
            break;
          }

          case 'CREATE_SALES_ORDER': {
            const orderId = record_id || action_data?.order_id;
            if (!orderId) throw new Error('Sales order ID not specified in undo record.');
            const [soRows] = await connection.query('SELECT id, invoice_status FROM sales_orders WHERE id = ? LIMIT 1', [orderId]);
            if (soRows.length === 0) throw new Error('Sales order no longer exists or was already deleted.');
            if (soRows[0].invoice_status === 'Invoiced' || soRows[0].invoice_status === 'Partial') {
              throw new Error('Cannot undo: This Sales Order has already been invoiced.');
            }
            await connection.query('DELETE FROM sales_orders WHERE id = ?', [orderId]);
            break;
          }

          case 'CREATE_SALES_INVOICE': {
            const invoiceId = record_id || action_data?.invoice_id;
            if (!invoiceId) throw new Error('Sales invoice ID not specified in undo record.');
            const [invRows] = await connection.query('SELECT id FROM invoices WHERE id = ? LIMIT 1', [invoiceId]);
            if (invRows.length > 0) {
              const result = await NewSalesInvoice.undoInvoice(
                invoiceId,
                requestingUserId || action.user_id || null,
                'Undone via Undo Action',
                connection
              );
              if (!result.success) throw new Error(result.message || 'Failed to undo sales invoice.');
            } else {
              const [legacyRows] = await connection.query('SELECT * FROM sales_invoice WHERE id = ? LIMIT 1', [invoiceId]);
              if (legacyRows.length === 0) throw new Error('Sales invoice no longer exists or was already deleted.');
              const inv = legacyRows[0];
              const itemCode = action_data?.item_code || inv.item_code;
              const totalPcs = parseFloat(action_data?.total_pcs ?? inv.total_pcs) || 0;
              const netKg = parseFloat(action_data?.net_kg ?? inv.net_kg) || 0;
              if (itemCode && (totalPcs > 0 || netKg > 0)) {
                await connection.query(
                  'UPDATE master_items SET stock_quantity = stock_quantity + ?, stock_kg = COALESCE(stock_kg, 0) + ? WHERE item_code = ?',
                  [totalPcs, netKg, itemCode]
                );
              }
              await connection.query('DELETE FROM sales_invoice WHERE id = ?', [invoiceId]);
            }
            break;
          }

          case 'CREATE_PURCHASE_INVOICE': {
            const invoiceId = record_id || action_data?.invoice_id;
            if (!invoiceId) throw new Error('Purchase invoice ID not specified in undo record.');
            const result = await PurchaseInvoice.undoInvoice(
              invoiceId,
              requestingUserId || action.user_id || null,
              'Undone via Undo Action',
              connection
            );
            if (!result.success) throw new Error(result.message || 'Failed to undo purchase invoice.');
            break;
          }

          case 'DELETE_SALES_INVOICE': {
            if (!before_data?.invoice) throw new Error('Deleted Sales Invoice snapshot missing.');
            const invRow = stripTimestamps(before_data.invoice);
            await connection.query('INSERT INTO invoices SET ?', [invRow]);
            const oldItems = Array.isArray(before_data.items) ? before_data.items : [];
            for (const it of oldItems) {
              await connection.query('INSERT INTO invoice_items SET ?', [stripTimestamps(it)]);
            }
            const oldCartons = Array.isArray(before_data.cartons) ? before_data.cartons : [];
            for (const c of oldCartons) {
              await connection.query('INSERT INTO shipping_cartons SET ?', [stripTimestamps(c)]);
            }
            if (invRow.customer_id) {
              await recalculateCustomerBalances(invRow.customer_id, connection);
            }
            break;
          }

          case 'DELETE_PURCHASE_INVOICE': {
            if (!before_data?.invoice) throw new Error('Deleted Purchase Invoice snapshot missing.');
            const invRow = stripTimestamps(before_data.invoice);
            await connection.query('INSERT INTO purchase_invoices SET ?', [invRow]);
            const oldItems = Array.isArray(before_data.items) ? before_data.items : [];
            for (const it of oldItems) {
              await connection.query('INSERT INTO purchase_invoice_items SET ?', [stripTimestamps(it)]);
            }
            const supplierCode = invRow.code_user || invRow.user;
            if (supplierCode) {
              await recalculateSupplierPIBalances(supplierCode, connection);
              await recalculateSupplierKGBalances(supplierCode, connection);
            }
            break;
          }

          case 'BATCH_DELETE':
          case 'DELETE_RECORD': {
            const tableName = assertAllowedTable(action_data?.table_name || target_table);
            const deletedRecords =
              action_data?.deleted_records ||
              (Array.isArray(before_data) ? before_data : before_data ? [before_data] : []);
            if (deletedRecords.length === 0) throw new Error('No backup records available to restore.');

            for (const rec of deletedRecords) {
              // Handle contacts bundled with details sub-rows
              if (tableName === 'contacts' && rec.contact) {
                await connection.query('INSERT INTO contacts SET ?', [stripTimestamps(rec.contact)]);
                if (rec.customer_details) {
                  await connection.query('INSERT INTO customer_details SET ?', [stripTimestamps(rec.customer_details)]);
                }
                if (rec.supplier_details) {
                  await connection.query('INSERT INTO supplier_details SET ?', [stripTimestamps(rec.supplier_details)]);
                }
              } else if (tableName === 'users' && rec.user) {
                await connection.query('INSERT INTO users SET ?', [stripTimestamps(rec.user)]);
                if (Array.isArray(rec.permissions) && rec.permissions.length > 0) {
                  await connection.query('INSERT INTO user_permissions (user_id, permission_name) VALUES ?', [
                    rec.permissions.map((p) => [rec.user.id, p]),
                  ]);
                }
              } else {
                await connection.query('INSERT INTO ?? SET ?', [tableName, stripTimestamps(rec)]);
              }
            }
            break;
          }

          case 'BATCH_EDIT':
          case 'BATCH_UPDATE':
          case 'UPDATE_RECORD': {
            const tableName = assertAllowedTable(action_data?.table_name || target_table);

            // Special key-based tables (system_settings / sales_lock)
            if (tableName === 'system_settings' && before_data?.setting_key !== undefined) {
              await connection.query(
                'INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
                [before_data.setting_key, typeof before_data.setting_value === 'string' ? before_data.setting_value : JSON.stringify(before_data.setting_value)]
              );
              break;
            }
            if (tableName === 'sales_lock') {
              const lockRows = Array.isArray(before_data) ? before_data : (before_data ? [before_data] : []);
              for (const lr of lockRows) {
                if (lr.module_name) {
                  await connection.query('UPDATE sales_lock SET is_locked = ? WHERE module_name = ?', [
                    lr.is_locked ? 1 : 0,
                    lr.module_name,
                  ]);
                }
              }
              break;
            }

            const previousValues =
              action_data?.previous_values ||
              (Array.isArray(before_data) ? before_data : before_data ? [before_data] : []);
            if (previousValues.length === 0) throw new Error('No previous values available to restore.');

            for (const item of previousValues) {
              if (tableName === 'contacts' && item.contact) {
                const { id: cid, ...cFields } = stripTimestamps(item.contact);
                if (cid && Object.keys(cFields).length > 0) {
                  await connection.query('UPDATE contacts SET ? WHERE id = ?', [cFields, cid]);
                }
                if (item.customer_details && cid) {
                  const cd = stripTimestamps({ ...item.customer_details });
                  delete cd.id;
                  await connection.query('UPDATE customer_details SET ? WHERE contact_id = ?', [cd, cid]);
                }
                if (item.supplier_details && cid) {
                  const sd = stripTimestamps({ ...item.supplier_details });
                  delete sd.id;
                  await connection.query('UPDATE supplier_details SET ? WHERE contact_id = ?', [sd, cid]);
                }
              } else if (tableName === 'users' && item.user) {
                const { id: uid, ...uFields } = stripTimestamps(item.user);
                if (uid && Object.keys(uFields).length > 0) {
                  await connection.query('UPDATE users SET ? WHERE id = ?', [uFields, uid]);
                }
                if (Array.isArray(item.permissions) && uid) {
                  await connection.query('DELETE FROM user_permissions WHERE user_id = ?', [uid]);
                  if (item.permissions.length > 0) {
                    await connection.query('INSERT INTO user_permissions (user_id, permission_name) VALUES ?', [
                      item.permissions.map((p) => [uid, p]),
                    ]);
                  }
                }
              } else {
                const { id: rowId, ...oldFields } = stripTimestamps(item);
                if (rowId && Object.keys(oldFields).length > 0) {
                  await connection.query('UPDATE ?? SET ? WHERE id = ?', [tableName, oldFields, rowId]);
                }
              }
            }
            break;
          }

          case 'CREATE_RECORD':
          case 'BATCH_CREATE': {
            const tableName = assertAllowedTable(action_data?.table_name || target_table);
            const ids = action_data?.created_ids || (record_id ? [record_id] : []);
            if (!Array.isArray(ids) || ids.length === 0) {
              throw new Error('No created record IDs found to undo.');
            }
            if (tableName === 'contacts') {
              await connection.query('DELETE FROM customer_details WHERE contact_id IN (?)', [ids]);
              await connection.query('DELETE FROM supplier_details WHERE contact_id IN (?)', [ids]);
            }
            await connection.query('DELETE FROM ?? WHERE id IN (?)', [tableName, ids]);
            break;
          }

          default: {
            // Generic fallback by undo_mode for any future/custom action_type
            if (undo_mode === 'DELETE_INSERTED' && target_table) {
              const tableName = assertAllowedTable(target_table);
              const ids = action_data?.created_ids || (record_id ? [record_id] : []);
              if (ids.length === 0) throw new Error('No created IDs found to remove.');
              if (tableName === 'contacts') {
              await connection.query('DELETE FROM customer_details WHERE contact_id IN (?)', [ids]);
              await connection.query('DELETE FROM supplier_details WHERE contact_id IN (?)', [ids]);
            }
            await connection.query('DELETE FROM ?? WHERE id IN (?)', [tableName, ids]);
              break;
            }
            if (undo_mode === 'SNAPSHOT_RESTORE' && target_table && before_data) {
              const tableName = assertAllowedTable(target_table);
              const rows = Array.isArray(before_data) ? before_data : [before_data];
              for (const item of rows) {
                const { id: rowId, ...oldFields } = stripTimestamps(item);
                if (rowId && Object.keys(oldFields).length > 0) {
                  await connection.query('UPDATE ?? SET ? WHERE id = ?', [tableName, oldFields, rowId]);
                }
              }
              break;
            }
            throw new Error(`Unsupported undo action type: ${action_type}`);
          }
        }

        await connection.query(
          'UPDATE undo_actions SET status = "UNDONE", undone_at = CURRENT_TIMESTAMP, undone_by_user_id = ?, undone_by_user_name = ?, error_message = NULL WHERE id = ?',
          [requestingUserId, requestingUserName, actionId]
        );

        await connection.commit();

        try {
          await UserActivity.log({
            user_id: requestingUserId,
            user_name: requestingUserName,
            model_name: mod || 'undo_actions',
            action_type: 'UNDO',
            record_id: record_id || actionId,
            record_label: action.record_identifier || `Undo #${actionId}`,
            description: `Undid action #${actionId} (${action_type}): ${action.description}`,
            changes: before_data || action_data || null,
            ip_address: meta.ip_address || null,
          });
        } catch {}

        return { success: true, message: `Successfully undone: ${action.description}` };
      } catch (err) {
        await connection.rollback();
        throw err;
      } finally {
        connection.release();
      }
    } catch (err) {
      try {
        await db.query('UPDATE undo_actions SET error_message = ? WHERE id = ?', [
          String(err.message || 'Undo failed').slice(0, 1000),
          actionId,
        ]);
      } catch {}
      throw err;
    }
  },
};

module.exports = UndoAction;
