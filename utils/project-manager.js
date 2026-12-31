'use strict';

// Both the dropdown and submission use the signed-in employee's current department.
const eligible = `
    SELECT pm.user_id, pm.name
    FROM users requester
    JOIN users pm ON LOWER(TRIM(pm.department)) = LOWER(TRIM(requester.department))
    WHERE requester.user_id = ? AND TRIM(requester.department) <> ''
      AND LOWER(TRIM(pm.position)) = 'project manager'
      AND pm.user_id <> requester.user_id`;

async function list(connection, requesterId) {
    const [rows] = await connection.execute(eligible + ' ORDER BY pm.name, pm.user_id', [requesterId]);
    return rows;
}

async function selectedId(connection, requesterId, department, value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 20) {
        throw Object.assign(new Error('Select a Project Manager.'), { status: 400 });
    }
    // Lock the selected account and requester until the claim and its steps commit.
    const [rows] = await connection.execute(eligible + `
        AND pm.user_id = ? AND LOWER(TRIM(requester.department)) = LOWER(TRIM(?))
        LOCK IN SHARE MODE`, [requesterId, value.trim(), department]);
    if (rows.length !== 1) {
        throw Object.assign(new Error('Select an eligible Project Manager in your department.'), { status: 400 });
    }
    return rows[0].user_id;
}

function annotateSteps(record, steps) {
    if (record.assigned_pm_id == null) return;
    const pm = steps.find(step => step.approver_role.trim().toLowerCase() === 'project manager');
    if (pm) {
        pm.approver_id = record.assigned_pm_id;
        pm.approver_name = record.assigned_pm_name || record.assigned_pm_id;
    }
}

module.exports = { list, selectedId, annotateSteps };
