const express = require('express');
const router = express.Router();
const userActivityController = require('../controller/user_activity_controller');
const authMiddleware = require('../middlewares/auth');
const checkPermission = require('../middlewares/checkPermission');

router.use(authMiddleware);

const historyPermissions = ['accounts', 'bank-and-cash-accounts'];

router.post('/getHistory', checkPermission(historyPermissions), userActivityController.getHistory);
router.get('/meta', checkPermission(historyPermissions), userActivityController.getMeta);
router.post('/meta', checkPermission(historyPermissions), userActivityController.getMeta);
router.post('/batchDeleteHistory', checkPermission(historyPermissions), userActivityController.batchDeleteHistory);

module.exports = router;
