'use strict';

const { sendEmail } = require('./email-service');
const {
    resolveApproverRecipients,
    resolveOutcomeRecipients
} = require('./p1-email');
const {
    enqueueOutcome
} = require('./salary-adjustment-notifications');

const ROLES = [
    'VGM',
    'CEO',
    'Chairman',
    'HR Specialist'
];

const norm = value =>
    String(value || '').trim().toLowerCase();

function problem(status, message) {
    return Object.assign(
        new Error(message),
        { status }
    );
}

function requestId(value) {
    const raw = String(value);

    if (
        !/^[1-9]\d*$/.test(raw) ||
        !Number.isSafeInteger(Number(raw))
    ) {
        throw problem(400, 'Invalid request ID.');
    }

    return Number(raw);
}

function isHR(user) {
    return (
        ['hr', 'human resources'].includes(
            norm(user.department)
        ) ||
        [
            'hr',
            'human resources',
            'hr specialist'
        ].includes(norm(user.position))
    );
}

function canAct(user, record, step) {
    if (!step || step.status !== 'Pending') {
        return false;
    }

    switch (norm(step.approver_role)) {
        case 'vgm':
            return norm(user.position) === 'vgm';

        case 'ceo':
            return norm(user.position) === 'ceo';

        case 'chairman':
            return norm(user.position) === 'chairman';

        case 'hr specialist':
            return (
                norm(user.position) === 'hr specialist' &&
                isHR(user)
            );

        default:
            return false;
    }
}

function canRead(user, record) {
    const id = norm(user.user_id);

    return (
        id === norm(record.requested_by) ||
        id === norm(record.employee_id) ||
        isHR(user) ||
        ['vgm', 'ceo', 'chairman'].includes(
            norm(user.position)
        )
    );
}

function canOpenQueue(user) {
    return [
        'vgm',
        'ceo',
        'chairman',
        'hr specialist'
    ].includes(norm(user.position));
}

function validatePending(record, steps) {
    if (record.status !== 'Pending') {
        throw problem(
            409,
            'Request is already completed or rejected.'
        );
    }

    if (
        steps.length !== ROLES.length ||
        !steps.every(
            (step, index) =>
                Number(step.step_order) === index + 1 &&
                norm(step.approver_role) ===
                norm(ROLES[index])
        )
    ) {
        throw problem(
            409,
            'Approval steps are missing or invalid.'
        );
    }

    const pending =
        steps.filter(
            step => step.status === 'Pending'
        );

    if (pending.length !== 1) {
        throw problem(
            409,
            'Request must have exactly one current approval step.'
        );
    }

    const current = pending[0];

    const sequenceValid = steps.every(step => {
        if (step.step_order < current.step_order) {
            return step.status === 'Approved';
        }

        if (step.step_order > current.step_order) {
            return step.status === 'Waiting';
        }

        return step.status === 'Pending';
    });

    if (!sequenceValid) {
        throw problem(
            409,
            'Approval sequence is inconsistent.'
        );
    }

    return current;
}

async function freshUser(
    connection,
    sessionUserId,
    lock = false
) {
    const [rows] = await connection.query(
        `
        SELECT
            user_id,
            name,
            position,
            department
        FROM users
        WHERE LOWER(user_id) = LOWER(?)
        LIMIT 1
        ${lock ? 'LOCK IN SHARE MODE' : ''}
        `,
        [sessionUserId]
    );

    if (!rows.length) {
        throw problem(
            401,
            'Account not found. Please sign in again.'
        );
    }

    return rows[0];
}

async function decide(
    connection,
    sessionUserId,
    idValue,
    body
) {
    const id = requestId(idValue);

    if (
        !body ||
        !['Approved', 'Rejected'].includes(body.status)
    ) {
        throw problem(
            400,
            'Status must be Approved or Rejected.'
        );
    }

    const suppliedStep =
        body.step_order == null
            ? null
            : Number(body.step_order);

    if (
        suppliedStep !== null &&
        (
            !Number.isInteger(suppliedStep) ||
            suppliedStep < 1 ||
            suppliedStep > 4
        )
    ) {
        throw problem(400, 'Invalid step_order.');
    }

    const remarks =
        body.remarks ??
        body.comment ??
        null;

    if (
        remarks != null &&
        (
            typeof remarks !== 'string' ||
            remarks.length > 2000
        )
    ) {
        throw problem(
            400,
            'Remarks must be text with at most 2000 characters.'
        );
    }

    let started = false;

    try {
        await connection.beginTransaction();
        started = true;

        const user = await freshUser(
            connection,
            sessionUserId,
            true
        );

        const [requests] =
            await connection.query(
                `
                SELECT
                    id,
                    requested_by,
                    employee_id,
                    department,
                    proposed_basic_salary,
                    status
                FROM salary_adjustments
                WHERE id = ?
                FOR UPDATE
                `,
                [id]
            );

        if (!requests.length) {
            throw problem(
                404,
                'Salary Adjustment request not found.'
            );
        }

        const record = requests[0];

        if (!canRead(user, record)) {
            throw problem(
                403,
                'Access denied for this Salary Adjustment request.'
            );
        }

        const [steps] =
            await connection.query(
                `
                SELECT *
                FROM salary_adjustment_approval_steps
                WHERE salary_adjustment_id = ?
                ORDER BY step_order
                FOR UPDATE
                `,
                [id]
            );

        const current =
            validatePending(record, steps);

        if (
            suppliedStep !== null &&
            Number(current.step_order) !==
            suppliedStep
        ) {
            throw problem(
                409,
                'Approval step has changed. Reload the request before submitting.'
            );
        }

        if (!canAct(user, record, current)) {
            throw problem(
                403,
                'You are not the approver for the current step.'
            );
        }

        const [changed] =
            await connection.query(
                `
                UPDATE salary_adjustment_approval_steps
                SET
                    status = ?,
                    acted_by = ?,
                    acted_at = NOW(),
                    remarks = ?
                WHERE id = ?
                  AND status = 'Pending'
                `,
                [
                    body.status,
                    user.user_id,
                    remarks?.trim() || null,
                    current.id
                ]
            );

        if (changed.affectedRows !== 1) {
            throw problem(
                409,
                'Approval step has already changed.'
            );
        }

        let overall = 'Pending';
        let next = null;

        if (body.status === 'Rejected') {
            overall = 'Rejected';

            await connection.query(
                `
                UPDATE salary_adjustment_approval_steps
                SET status = 'Cancelled'
                WHERE salary_adjustment_id = ?
                  AND status = 'Waiting'
                `,
                [id]
            );
        } else {
            next =
                steps.find(
                    step =>
                        Number(step.step_order) ===
                        Number(current.step_order) + 1
                ) || null;

            if (next) {
                const [activated] =
                    await connection.query(
                        `
                        UPDATE salary_adjustment_approval_steps
                        SET status = 'Pending'
                        WHERE id = ?
                          AND status = 'Waiting'
                        `,
                        [next.id]
                    );

                if (
                    activated.affectedRows !== 1
                ) {
                    throw problem(
                        409,
                        'Next approval step could not be activated.'
                    );
                }
            } else {
                overall = 'Approved';
            }
        }

        if (overall !== 'Pending') {
            const [updated] =
                await connection.query(
                    `
                    UPDATE salary_adjustments
                    SET status = ?
                    WHERE id = ?
                      AND status = 'Pending'
                    `,
                    [overall, id]
                );

            if (updated.affectedRows !== 1) {
                throw problem(
                    409,
                    'Request has already changed.'
                );
            }
        }

        if (overall === 'Approved') {
            const [salaryUpdated] =
                await connection.query(
                    `
            UPDATE users
            SET basic_salary = ?
            WHERE LOWER(user_id) = LOWER(?)
            `,
                    [
                        record.proposed_basic_salary,
                        record.employee_id
                    ]
                );

            if (salaryUpdated.affectedRows !== 1) {
                throw problem(
                    409,
                    'Employee salary could not be updated.'
                );
            }
        }

        if (overall !== 'Pending') {
            await enqueueOutcome(
                connection,
                record,
                overall
            );
        }

        await connection.commit();

        // Email only AFTER database commit.
        if (next) {
            try {
                const recipients = await resolveApproverRecipients(
                    connection,
                    next.approver_role,
                    record.department
                );

                if (!recipients.length) {
                    console.warn(
                        `[EMAIL] No recipient found for ${next.approver_role} ` +
                        `on REQ-SALARY-ADJUSTMENT-${id}`
                    );
                }

                for (const recipient of recipients) {
                    await sendEmail({
                        to: recipient.email,
                        subject:
                            `Approval Required: REQ-SALARY-ADJUSTMENT-${id}`,
                        text:
                            `Hi ${recipient.name || recipient.user_id},\n\n` +
                            `A Salary Adjustment request requires your approval.\n` +
                            `Request: REQ-SALARY-ADJUSTMENT-${id}\n` +
                            `Role: ${next.approver_role}\n\n` +
                            `Please log in to the FocusInsight OA System to review the request.`
                    });
                }
            } catch (emailError) {
                console.error(
                    '[EMAIL] Salary Adjustment next approver notification failed:',
                    emailError.message
                );
            }
        }

        if (
            !next &&
            ['Approved', 'Rejected'].includes(overall)
        ) {
            try {
                const recipients = await resolveOutcomeRecipients(
                    connection,
                    record.requested_by,
                    'salary_adjustment_cc_recipients',
                    overall === 'Approved'
                );

                for (const recipient of recipients) {
                    const isCc = recipient.kind === 'cc';

                    await sendEmail({
                        to: recipient.email,
                        subject:
                            `${overall}: REQ-SALARY-ADJUSTMENT-${id}`,
                        text:
                            `Hi ${recipient.name || recipient.user_id},\n\n` +
                            `Salary Adjustment REQ-SALARY-ADJUSTMENT-${id} ` +
                            `has been ${overall.toLowerCase()}.\n` +
                            `${isCc
                                ? '\nYou are receiving this email as a CC recipient.\n'
                                : ''
                            }` +
                            `\nPlease log in to the FocusInsight OA System for details.`
                    });
                }
            } catch (emailError) {
                console.error(
                    '[EMAIL] Salary Adjustment final outcome notification failed:',
                    emailError.message
                );
            }
        }

        started = false;

        return {
            success: true,
            id,
            status: overall,
            completed_step:
                Number(current.step_order),
            decision: body.status,
            next_step: next
                ? {
                    step_order:
                        Number(next.step_order),
                    approver_role:
                        next.approver_role
                }
                : null
        };

    } catch (error) {
        if (started) {
            await connection
                .rollback()
                .catch(() => { });
        }

        throw error;
    }
}

module.exports = {
    ROLES,
    norm,
    problem,
    requestId,
    canAct,
    canRead,
    canOpenQueue,
    validatePending,
    freshUser,
    decide
};