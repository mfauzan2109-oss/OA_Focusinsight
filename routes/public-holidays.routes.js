const express = require('express');
const db = require('../config/database');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

router.get('/api/public-holidays', requireLogin, async (req, res) => {
    try {
        const [rows] = await db.promise().query(`
            SELECT
                DATE_FORMAT(holiday_date, '%Y-%m-%d') AS holiday_date,
                holiday_name
            FROM public_holidays
            WHERE is_active = 1
            ORDER BY holiday_date
        `);

        res.set('Cache-Control', 'no-store');

        return res.json({
            success: true,
            data: rows
        });
    } catch (err) {
        console.error('Public holiday lookup failed:', err);

        return res.status(500).json({
            success: false,
            message: 'Unable to load public holidays.'
        });
    }
});

module.exports = router;
