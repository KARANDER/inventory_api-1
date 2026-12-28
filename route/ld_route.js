const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const ldController = require('../controller/ld_controller');

const optionalAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return next();
  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (!err && user) req.user = user;
    next();
  });
};

router.get('/getAll', ldController.getAllLd);
router.get('/names', ldController.getAllLdNames);
router.post('/add', optionalAuth, ldController.addLd);
router.put('/update/:id', optionalAuth, ldController.updateLd);
router.post('/batch-update', optionalAuth, ldController.batchUpdateLd);
router.delete('/delete/:id', optionalAuth, ldController.deleteLd);

module.exports = router;
