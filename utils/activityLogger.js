const UserActivity = require('../model/user_activity_model');
const UndoAction = require('../model/undo_action_model');

const extractClientIp = (req) => {
  if (!req) return null;
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || null;
};

/**
 * Helper to log user actions into user_activity table.
 * Non-blocking: never breaks the main controller flow if logging fails.
 */
const logUserActivity = async (
  req,
  {
    model_name,
    action_type,
    record_id = null,
    record_identifier = null,
    record_label = null,
    description = null,
    changes = null,
  }
) => {
  try {
    const user = req?.user;
    if (!user || !user.name) return null;

    return await UserActivity.log({
      user_id: user.id || user.user_id || null,
      user_name: user.name || user.username || user.user_name,
      model_name,
      action_type,
      record_id,
      record_label: record_label || record_identifier,
      description,
      changes,
      ip_address: extractClientIp(req),
    });
  } catch (err) {
    console.error('User activity log error:', err.message || err);
    return null;
  }
};

/**
 * Combined helper to log both an Activity Record (user_activity) AND an Undo Snapshot (undo_actions).
 * Will be used across all controllers in Phase 2 so every create/edit/delete is traceable and undoable.
 */
const recordAuditAndUndo = async (
  req,
  {
    model_name,
    action_type,
    undo_action_type = null,
    record_id = null,
    record_identifier = null,
    record_label = null,
    description,
    changes = null,
    target_table = null,
    undo_mode = 'SNAPSHOT_RESTORE',
    before_data = null,
    after_data = null,
    action_data = null,
  }
) => {
  const user = req?.user || {};
  const userId = user.id || user.user_id || null;
  const userName = user.name || user.username || user.user_name || 'System';

  const activityId = await logUserActivity(req, {
    model_name,
    action_type,
    record_id,
    record_label: record_label || record_identifier,
    description,
    changes,
  });

  let undoActionId = null;
  if (undo_action_type) {
    undoActionId = await UndoAction.recordAction({
      user_id: userId,
      user_name: userName,
      module: model_name,
      action_type: undo_action_type,
      record_id,
      record_identifier: record_identifier || record_label,
      description,
      target_table,
      undo_mode,
      before_data,
      after_data,
      action_data,
    });
  }

  return { activityId, undoActionId };
};

module.exports = {
  logUserActivity,
  recordAuditAndUndo,
  extractClientIp,
};
