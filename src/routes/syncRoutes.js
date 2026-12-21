const express = require("express");
const router = express.Router();
const { requireAuth } = require("../middlewares/auth");
const { syncAttendance } = require("../controllers/syncController");

router.post("/attendance", requireAuth, syncAttendance);

module.exports = router;
