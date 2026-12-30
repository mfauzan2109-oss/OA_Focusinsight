'use strict';

const cron = require('node-cron');
const mysql = require('mysql2/promise');

const {
    deliverExpiryEmails
} = require('./contract-expiry-email');
const db = require('../config/database');
const {
    generateReminders
} = require('./contract-expiry-reminders');

let running = false;
let scheduledTask = null;

async function runContractExpiryCheck() {
    if (running) return;

    running = true;

    let emailConnection = null;

    try {
        const result = await generateReminders(
            db.promise()
        );

        console.log('[Contract Expiry]', result);

        let emailResult = null;

        if (process.env.CONTRACT_EXPIRY_EMAIL_ENABLED === 'true') {
            emailConnection = await mysql.createConnection({
                host: process.env.DB_HOST || 'localhost',
                user: process.env.DB_USER || 'root',
                password: process.env.DB_PASSWORD || 'mysql',
                database: process.env.DB_NAME || 'portal_oa',
                dateStrings: ['DATE']
            });

            emailResult = await deliverExpiryEmails(
                emailConnection
            );

            console.log(
                '[Contract Expiry Email]',
                emailResult
            );
        }

        return {
            ...result,
            email: emailResult
        };

    } catch (error) {
        console.error(
            '[Contract Expiry] Check failed:',
            error.message
        );
    } finally {
        try {
            if (emailConnection) {
                await emailConnection.end();
            }
        } catch (error) {
            console.error(
                '[Contract Expiry] Connection cleanup failed:',
                error.message
            );
        } finally {
            running = false;
        }
    }
}

function startContractExpiryScheduler() {
    if (process.env.CONTRACT_EXPIRY_ENABLED !== 'true') {
        console.log('[Contract Expiry] Scheduler disabled.');
        return;
    }

    if (scheduledTask) return;

    scheduledTask = cron.schedule(
        '0 9 * * *',
        runContractExpiryCheck,
        {
            timezone: 'Asia/Kuala_Lumpur'
        }
    );

    console.log('[Contract Expiry] Scheduler started.');

    // Catch up after server downtime.
    runContractExpiryCheck();
}

module.exports = {
    runContractExpiryCheck,
    startContractExpiryScheduler
};