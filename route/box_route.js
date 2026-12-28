const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const boxController = require('../controller/box_controller');

const optionalAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return next();
  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (!err && user) req.user = user;
    next();
  });
};

router.get('/getAll', boxController.getAllBoxes);
router.get('/names', boxController.getAllBoxNames);
router.post('/add', optionalAuth, boxController.addBox);
router.put('/update/:id', optionalAuth, boxController.updateBox);
router.post('/batch-update', optionalAuth, boxController.batchUpdateBox);
router.delete('/delete/:id', optionalAuth, boxController.deleteBox);

module.exports = router;
