const db = require('../config/db');

let schemaPromise = null;

const KNOWN_MODELS = [
  'accounts',
  'carton_inventory',
  'box_inventory',
  'shrink_inventory',
  'ld_inventory',
  'contacts',
  'database',
  'backup',
  'employee_advance_repayments',
  'employee_advances',
  'employee_weekly_salary',
  'employees',
  'finishes',
  'inventory_items',
  'invoices',
  'sales_invoices',
  'purchase_invoices',
  'sales_orders',
  'order_stock',
  'job_work',
  'journal_customers',
  'journal_entries',
  'journal_entry_types',
  'master_items',
  'pati',
  'payment_methods',
  'payments',
  'receipts',
  'sales_lock',
  'supplier_kg_deductions',
  'system_settings',
  'transport',
  'undo_actions',
  'users',
];

const KNOWN_ACTIONS = [
  'CREATE',
  'UPDATE',
  'DELETE',
  'BATCH_CREATE',
  'BATCH_UPDATE',
  'BATCH_DELETE',
  'UNDO',
  'LOGIN',
  'LOGOUT',
  'BACKUP',
  'RESTORE',
  'LOCK',
  'UNLOCK',
];

const normalizeDateBound = (dateStr, isEnd = false) => {
  if (!dateStr) return null;
  const clean = String(dateStr).trim();
  if (!clean) return null;
  // Already has time part
  if (/\d{2}:\d{2}/.test(clean)) return clean;
  return isEnd ? `${clean} 23:59:59` : `${clean} 00:00:00`;
};

const safeParseJson = (val) => {
  if (!val) return null;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return null;
  }
};

const buildWhereClause = (filters = {}) => {
  const conditions = [];
  const params = [];

  if (filters.user_id) {
    conditions.push('ua.user_id = ?');
    params.push(parseInt(filters.user_id, 10) || filters.user_id);
  }

  if (filters.model_name) {
    const m = String(filters.model_name).trim();
    // Treat 'sales_invoices' and 'invoices' consistently when filtering SI if requested
    if (m === 'sales_invoices' || m === 'invoices') {
      conditions.push("(ua.model_name = ? OR ua.model_name IN ('sales_invoices', 'invoices'))");
      params.push(m);
    } else {
      conditions.push('ua.model_name = ?');
      params.push(m);
    }
  }

  if (filters.action_type) {
    conditions.push('UPPER(ua.action_type) = UPPER(?)');
    params.push(String(filters.action_type).trim());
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
        OR CAST(COALESCE(ua.user_id, '') AS CHAR) LIKE ?
        OR COALESCE(ua.model_name, '') LIKE ?
        OR COALESCE(ua.action_type, '') LIKE ?
        OR CAST(COALESCE(ua.record_id, '') AS CHAR) LIKE ?
        OR COALESCE(ua.record_label, '') LIKE ?
        OR COALESCE(ua.description, '') LIKE ?
        OR CAST(COALESCE(ua.changes, '') AS CHAR) LIKE ?
        OR DATE_FORMAT(ua.created_at, '%d-%m-%Y %H:%i') LIKE ?
      )`);
      for (let i = 0; i < 9; i++) params.push(pattern);
    }
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, params };
};

const UserActivity = {
  ensureSchema: async () => {
    if (!schemaPromise) {
      schemaPromise = (async () => {
        try {
          // Ensure table exists
          await db.query(`
            CREATE TABLE IF NOT EXISTS user_activity (
              id INT(11) NOT NULL AUTO_INCREMENT,
              user_id INT(11) NULL,
              user_name VARCHAR(191) NOT NULL,
              model_name VARCHAR(191) NOT NULL,
              action_type VARCHAR(50) NOT NULL,
              record_id VARCHAR(100) DEFAULT NULL,
              record_label VARCHAR(255) DEFAULT NULL,
              description TEXT DEFAULT NULL,
              changes LONGTEXT DEFAULT NULL,
              ip_address VARCHAR(64) DEFAULT NULL,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              PRIMARY KEY (id),
              KEY idx_user_id (user_id),
              KEY idx_model_name (model_name),
              KEY idx_action_type (action_type),
              KEY idx_created_at (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
          `);

          const [cols] = await db.query('SHOW COLUMNS FROM user_activity');
          const colMap = new Map(cols.map((c) => [c.Field, c]));

          // Widen action_type from restrictive ENUM to VARCHAR(50)
          const actCol = colMap.get('action_type');
          if (actCol && String(actCol.Type || '').toLowerCase().startsWith('enum')) {
            await db.query('ALTER TABLE user_activity MODIFY COLUMN action_type VARCHAR(50) NOT NULL');
          }

          // Widen record_id to VARCHAR(100) so string IDs (codes/filenames) work
          const recCol = colMap.get('record_id');
          if (recCol && String(recCol.Type || '').toLowerCase().includes('int')) {
            await db.query('ALTER TABLE user_activity MODIFY COLUMN record_id VARCHAR(100) DEFAULT NULL');
          }

          // Allow nullable user_id if needed
          const uidCol = colMap.get('user_id');
          if (uidCol && String(uidCol.Null || '').toUpperCase() === 'NO') {
            try {
              await db.query('ALTER TABLE user_activity DROP FOREIGN KEY fk_user_activity_user');
            } catch {}
            await db.query('ALTER TABLE user_activity MODIFY COLUMN user_id INT(11) NULL');
          }

          if (!colMap.has('changes')) {
            await db.query('ALTER TABLE user_activity ADD COLUMN changes LONGTEXT DEFAULT NULL');
          }
          if (!colMap.has('record_label')) {
            await db.query('ALTER TABLE user_activity ADD COLUMN record_label VARCHAR(255) DEFAULT NULL AFTER record_id');
          }
          if (!colMap.has('ip_address')) {
            await db.query('ALTER TABLE user_activity ADD COLUMN ip_address VARCHAR(64) DEFAULT NULL AFTER changes');
          }
        } catch (err) {
          console.warn('UserActivity schema migration note:', err.message);
        }
      })();
    }
    return schemaPromise;
  },

  // Generic logger used by controllers and helpers
  log: async ({
    user_id = null,
    user_name,
    model_name,
    action_type,
    record_id = null,
    record_label = null,
    description = null,
    changes = null,
    ip_address = null,
  }) => {
    if (!user_name || !model_name || !action_type) return null;
    await UserActivity.ensureSchema();

    const query = `
      INSERT INTO user_activity
      (user_id, user_name, model_name, action_type, record_id, record_label, description, changes, ip_address)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const serializedChanges =
      changes === null || changes === undefined
        ? null
        : typeof changes === 'string'
          ? changes
          : JSON.stringify(changes);

    const values = [
      user_id || null,
      String(user_name).slice(0, 191),
      String(model_name).slice(0, 191),
      String(action_type).toUpperCase().slice(0, 50),
      record_id !== null && record_id !== undefined ? String(record_id).slice(0, 100) : null,
      record_label !== null && record_label !== undefined ? String(record_label).slice(0, 255) : null,
      description || null,
      serializedChanges,
      ip_address ? String(ip_address).slice(0, 64) : null,
    ];

    const [result] = await db.query(query, values);
    return result.insertId;
  },

  // Legacy-compatible list
  findAll: async (filters = {}) => {
    const result = await UserActivity.findAllPaginated(filters);
    return result.data;
  },

  // Full paginated search + summary stats
  findAllPaginated: async (filters = {}) => {
    await UserActivity.ensureSchema();
    const { whereSql, params } = buildWhereClause(filters);

    const isAll = filters.limit === 'all' || Number(filters.limit) >= 100000;
    const numLimit = isAll ? 1000000 : Math.min(1000, Math.max(1, parseInt(filters.limit, 10) || 50));
    const numPage = isAll ? 1 : Math.max(1, parseInt(filters.page, 10) || 1);
    const numOffset =
      filters.offset !== undefined && filters.offset !== null && filters.page === undefined
        ? Math.max(0, parseInt(filters.offset, 10) || 0)
        : (numPage - 1) * numLimit;

    const summarySql = `
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN DATE(ua.created_at) = CURDATE() THEN 1 ELSE 0 END) AS todayCount,
        SUM(CASE WHEN UPPER(ua.action_type) IN ('CREATE', 'BATCH_CREATE') THEN 1 ELSE 0 END) AS createCount,
        SUM(CASE WHEN UPPER(ua.action_type) IN ('UPDATE', 'BATCH_UPDATE') THEN 1 ELSE 0 END) AS updateCount,
        SUM(CASE WHEN UPPER(ua.action_type) IN ('DELETE', 'BATCH_DELETE') THEN 1 ELSE 0 END) AS deleteCount,
        SUM(CASE WHEN UPPER(ua.action_type) = 'LOGIN' THEN 1 ELSE 0 END) AS loginCount,
        SUM(CASE WHEN UPPER(ua.action_type) = 'UNDO' THEN 1 ELSE 0 END) AS undoCount
      FROM user_activity ua
      ${whereSql}
    `;
    const [sumRows] = await db.query(summarySql, params);
    const sumRow = sumRows[0] || {};
    const total = Number(sumRow.total) || 0;

    const dataSql = `
      SELECT ua.*
      FROM user_activity ua
      ${whereSql}
      ORDER BY ua.created_at DESC, ua.id DESC
      LIMIT ? OFFSET ?
    `;
    const [rows] = await db.query(dataSql, [...params, numLimit, numOffset]);

    const data = rows.map((row) => ({
      ...row,
      changes: safeParseJson(row.changes) ?? row.changes,
    }));

    return {
      data,
      pagination: {
        page: numPage,
        limit: isAll ? total : numLimit,
        total,
        totalPages: isAll ? 1 : Math.max(1, Math.ceil(total / numLimit)),
      },
      summary: {
        totalRecords: total,
        todayCount: Number(sumRow.todayCount) || 0,
        createCount: Number(sumRow.createCount) || 0,
        updateCount: Number(sumRow.updateCount) || 0,
        deleteCount: Number(sumRow.deleteCount) || 0,
        loginCount: Number(sumRow.loginCount) || 0,
        undoCount: Number(sumRow.undoCount) || 0,
      },
    };
  },

  getMeta: async () => {
    await UserActivity.ensureSchema();
    const [userRows] = await db.query('SELECT id, user_name, email FROM users ORDER BY user_name ASC');
    const [histUserRows] = await db.query(
      'SELECT DISTINCT user_id, user_name FROM user_activity WHERE user_id IS NOT NULL ORDER BY user_name ASC'
    );
    const [modelRows] = await db.query(
      "SELECT DISTINCT model_name FROM user_activity WHERE model_name IS NOT NULL AND model_name != '' ORDER BY model_name ASC"
    );
    const [actionRows] = await db.query(
      "SELECT DISTINCT UPPER(action_type) AS action_type FROM user_activity WHERE action_type IS NOT NULL AND action_type != '' ORDER BY action_type ASC"
    );

    const userMap = new Map();
    for (const u of userRows) {
      userMap.set(Number(u.id), { id: Number(u.id), user_name: u.user_name, email: u.email || '' });
    }
    for (const hu of histUserRows) {
      const uid = Number(hu.user_id);
      if (uid && !userMap.has(uid)) {
        userMap.set(uid, { id: uid, user_name: hu.user_name || `User #${uid}`, email: '' });
      }
    }

    const modelSet = new Set(KNOWN_MODELS);
    for (const r of modelRows) {
      if (r.model_name) modelSet.add(r.model_name);
    }

    const actionSet = new Set(KNOWN_ACTIONS);
    for (const r of actionRows) {
      if (r.action_type) actionSet.add(r.action_type);
    }

    return {
      users: Array.from(userMap.values()).sort((a, b) =>
        String(a.user_name || '').localeCompare(String(b.user_name || ''), undefined, { sensitivity: 'base' })
      ),
      models: Array.from(modelSet).sort(),
      action_types: Array.from(actionSet),
    };
  },

  batchDeleteByIds: async (ids = []) => {
    await UserActivity.ensureSchema();
    if (!Array.isArray(ids) || ids.length === 0) {
      return { deletedCount: 0, notFoundIds: [] };
    }

    const [existingRows] = await db.query(
      'SELECT id FROM user_activity WHERE id IN (?)',
      [ids]
    );

    const existingIds = existingRows.map((row) => row.id);
    const existingSet = new Set(existingIds);
    const notFoundIds = ids.filter((id) => !existingSet.has(id));

    let deletedCount = 0;
    if (existingIds.length > 0) {
      const [deleteResult] = await db.query(
        'DELETE FROM user_activity WHERE id IN (?)',
        [existingIds]
      );
      deletedCount = deleteResult.affectedRows || 0;
    }

    return { deletedCount, notFoundIds };
  },
};

module.exports = UserActivity;
