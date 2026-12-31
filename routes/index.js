const express = require('express');

const router = express.Router();

router.use(require('./dashboard.routes'));
router.use(require('./auth.routes'));

// P1 form routes
router.use(require('./leave.routes'));
router.use(require('./public-holidays.routes'));
router.use(require('./probation.routes'));

// Dedicated workflow and submission APIs
router.use(require('./hiring-approval.routes'));
router.use(require('./contract-renewal.routes'));
router.use(require('./recruitment.routes'));
router.use(require('./manpower-outsourcing.routes'));
router.use(require('./india-visa.routes'));
router.use(require('./printing-production'));
router.use(require('./payroll-payment.routes'));
router.use(require('./payroll-profile.routes'));
router.use(require('./finance-payroll.routes'));
router.use(require('./travel-loan.routes'));
router.use(require('./p1-request.routes'));

// Main branch reports / existing APIs
router.use(require('./request.routes'));

// P1 notifications + approval MUST be before legacy approval
router.use(require('./resignation-notifications.routes'));
router.use(require('./resignation-approval.routes'));
router.use(require('./approval-history.routes'));
router.use(require('./bulk-approval.routes'));

// Legacy fallback
router.use(require('./approval.routes'));

router.use(require('./hr.routes'));
router.use(require('./users.routes'));
router.use(require('./reports.routes'));
router.use(require('./it-reports.routes'));
router.use(require('./reminder.routes'));
router.use(require('./workflow.routes'));

// Latest main feature
router.use(require('./announcements.routes'));

// Preserve existing main features

router.use(require('./legacy-forms.routes'));

module.exports = router;