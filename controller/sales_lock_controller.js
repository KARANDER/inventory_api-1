const SalesLock = require('../model/sales_lock_model');
const { recordAuditAndUndo } = require('../utils/activityLogger');
const db = require('../config/db');

const salesLockController = {
    // Get all module lock statuses
    getAllStatuses: async (req, res) => {
        try {
            const statuses = await SalesLock.getAllStatuses();

            res.status(200).json({
                success: true,
                data: statuses
            });
        } catch (error) {
            console.error('Error getting all lock statuses:', error);
            res.status(500).json({
                success: false,
                message: 'Server error.',
                error: error.message
            });
        }
    },

    // Get lock status for a specific module
    getStatus: async (req, res) => {
        try {
            const { module_name } = req.body;
            const moduleName = module_name || 'all';

            const status = await SalesLock.getStatus(moduleName);

            res.status(200).json({
                success: true,
                data: status
            });
        } catch (error) {
            console.error('Error getting lock status:', error);
            res.status(500).json({
                success: false,
                message: 'Server error.',
                error: error.message
            });
        }
    },

    // Toggle lock ON/OFF for a specific module
    toggleLock: async (req, res) => {
        try {
            const { module_name, is_locked } = req.body;
            const userId = req.user.id;

            if (!module_name) {
                return res.status(400).json({
                    success: false,
                    message: 'module_name is required.'
                });
            }

            if (typeof is_locked !== 'boolean') {
                return res.status(400).json({
                    success: false,
                    message: 'is_locked must be true or false.'
                });
            }

            // Special handling for "all" - lock/unlock ALL modules
            if (module_name === 'all') {
                const beforeStatuses = await SalesLock.getAllStatuses();
                // Update ALL modules including "all" itself
                const query = `
          UPDATE sales_lock 
          SET is_locked = ?, 
              locked_by = ?, 
              ${is_locked ? 'locked_at = NOW()' : 'unlocked_at = NOW()'}
        `;
                await db.query(query, [is_locked, userId]);

                const allStatuses = await SalesLock.getAllStatuses();

                await recordAuditAndUndo(req, {
                    model_name: 'sales_lock',
                    action_type: is_locked ? 'LOCK' : 'UNLOCK',
                    undo_action_type: 'UPDATE_RECORD',
                    record_id: 'all',
                    record_identifier: 'All Modules',
                    record_label: 'All Modules',
                    description: `${is_locked ? 'Locked' : 'Unlocked'} all modules`,
                    target_table: 'sales_lock',
                    undo_mode: 'SNAPSHOT_RESTORE',
                    before_data: beforeStatuses,
                    after_data: allStatuses,
                    changes: { all_modules: { old: beforeStatuses.map(s => `${s.module_name}:${s.is_locked ? 1 : 0}`).join(','), new: is_locked ? 'locked' : 'unlocked' } },
                    action_data: { table_name: 'sales_lock', previous_values: beforeStatuses }
                });

                return res.status(200).json({
                    success: true,
                    message: `All modules ${is_locked ? 'locked' : 'unlocked'} successfully.`,
                    data: allStatuses
                });
            }

            // Normal single module toggle
            const beforeStatus = await SalesLock.getStatus(module_name);
            const updatedStatus = await SalesLock.toggleLock(userId, module_name, is_locked);

            await recordAuditAndUndo(req, {
                model_name: 'sales_lock',
                action_type: is_locked ? 'LOCK' : 'UNLOCK',
                undo_action_type: 'UPDATE_RECORD',
                record_id: updatedStatus.id,
                record_identifier: module_name,
                record_label: updatedStatus.display_name || module_name,
                description: `${is_locked ? 'Locked' : 'Unlocked'} ${module_name} module`,
                target_table: 'sales_lock',
                undo_mode: 'SNAPSHOT_RESTORE',
                before_data: beforeStatus ? [beforeStatus] : [{ module_name, is_locked: !is_locked }],
                after_data: [updatedStatus],
                changes: { is_locked: { old: Boolean(beforeStatus?.is_locked), new: Boolean(is_locked) } },
                action_data: { table_name: 'sales_lock', previous_values: beforeStatus ? [beforeStatus] : [{ module_name, is_locked: !is_locked }] }
            });

            res.status(200).json({
                success: true,
                message: `${updatedStatus.display_name || module_name} ${is_locked ? 'locked' : 'unlocked'} successfully.`,
                data: updatedStatus
            });
        } catch (error) {
            console.error('Error toggling lock:', error);
            res.status(500).json({
                success: false,
                message: 'Server error.',
                error: error.message
            });
        }
    }
};

module.exports = salesLockController;
