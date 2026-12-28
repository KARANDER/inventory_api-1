const UndoAction = require('../model/undo_action_model');
const { extractClientIp } = require('../utils/activityLogger');

const undoActionController = {
  /**
   * Get recent undoable actions (legacy quick list)
   * GET/POST /undo-actions/recent
   */
  getRecentActions: async (req, res) => {
    try {
      const user = req.user;
      const limit = parseInt(req.query.limit || req.body?.limit, 10) || 15;
      const allUsers = req.query.all === 'true' || req.body?.all === true;
      const userId = allUsers ? null : (user?.id || req.query.user_id || null);

      const actions = await UndoAction.getRecentActions({ user_id: userId, limit });
      res.status(200).json({
        success: true,
        data: actions,
      });
    } catch (err) {
      console.error('Error fetching recent undo actions:', err);
      res.status(500).json({
        success: false,
        message: 'Failed to fetch recent undo actions.',
        error: err.message,
      });
    }
  },

  /**
   * Paginated, filterable Undo History across all users
   * POST/GET /undo-actions/list
   */
  listActions: async (req, res) => {
    try {
      const src = req.method === 'GET' ? (req.query || {}) : (req.body || {});
      const {
        user_id,
        module,
        action_type,
        status,
        start_date,
        end_date,
        search = '',
        page = 1,
        limit = 50,
      } = src;

      const result = await UndoAction.listActions({
        user_id,
        module,
        action_type,
        status,
        start_date,
        end_date,
        search,
        page,
        limit,
      });

      res.status(200).json({
        success: true,
        data: result.data,
        pagination: result.pagination,
        summary: result.summary,
      });
    } catch (err) {
      console.error('Error listing undo actions:', err);
      res.status(500).json({
        success: false,
        message: 'Failed to load undo history.',
        error: err.message,
      });
    }
  },

  /**
   * Metadata for Undo filters (users, modules, action types, statuses)
   * GET/POST /undo-actions/meta
   */
  getMeta: async (req, res) => {
    try {
      const meta = await UndoAction.getMeta();
      res.status(200).json({
        success: true,
        data: meta,
      });
    } catch (err) {
      console.error('Error loading undo meta:', err);
      res.status(500).json({
        success: false,
        message: 'Failed to load undo filter metadata.',
        error: err.message,
      });
    }
  },

  /**
   * Preview what an Undo will restore without mutating data
   * POST /undo-actions/preview
   */
  previewUndo: async (req, res) => {
    try {
      const { id } = req.body || {};
      if (!id) {
        return res.status(400).json({ success: false, message: 'Action ID is required.' });
      }
      const preview = await UndoAction.previewUndo(id);
      res.status(200).json({
        success: true,
        data: preview,
      });
    } catch (err) {
      console.error('Error previewing undo action:', err);
      res.status(400).json({
        success: false,
        message: err.message || 'Failed to preview undo action.',
      });
    }
  },

  /**
   * Execute undo for a specific action ID
   * POST /undo-actions/undo
   * Body: { id: 123 }
   */
  undoAction: async (req, res) => {
    try {
      const { id } = req.body || {};
      if (!id) {
        return res.status(400).json({
          success: false,
          message: 'Action ID is required.',
        });
      }

      const result = await UndoAction.executeUndo(id, req.user, {
        ip_address: extractClientIp(req),
      });
      res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (err) {
      console.error('Error executing undo action:', err);
      res.status(400).json({
        success: false,
        message: err.message || 'Failed to undo action.',
        error: err.message,
      });
    }
  },
};

module.exports = undoActionController;
