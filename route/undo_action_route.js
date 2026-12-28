const express = require('express');
const router = express.Router();
const undoActionController = require('../controller/undo_action_controller');
const authMiddleware = require('../middlewares/auth');

router.use(authMiddleware);

// Recent undoable actions (legacy quick access)
router.get('/recent', undoActionController.getRecentActions);
router.post('/recent', undoActionController.getRecentActions);

// Full paginated/filterable Undo History + filter metadata + preview
router.get('/list', undoActionController.listActions);
router.post('/list', undoActionController.listActions);
router.get('/meta', undoActionController.getMeta);
router.post('/meta', undoActionController.getMeta);
router.post('/preview', undoActionController.previewUndo);

// Execute undo for a specific action ID
router.post('/undo', undoActionController.undoAction);

module.exports = router;
