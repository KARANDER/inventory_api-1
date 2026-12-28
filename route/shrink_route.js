const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const shrinkController = require('../controller/shrink_controller');

const optionalAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return next();
  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (!err && user) req.user = user;
    next();
  });
};

router.get('/getAll', shrinkController.getAllShrink);
router.get('/names', shrinkController.getAllShrinkNames);
router.post('/add', optionalAuth, shrinkController.addShrink);
router.put('/update/:id', optionalAuth, shrinkController.updateShrink);
router.post('/batch-update', optionalAuth, shrinkController.batchUpdateShrink);
router.delete('/delete/:id', optionalAuth, shrinkController.deleteShrink);

module.exports = router;
