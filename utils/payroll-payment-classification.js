'use strict';

// KWSP Third Schedule and wage FAQ, PERKESO Acts 4/800, MTD 2027 pp. 16–18, 27.
// Each selection represents one homogeneous payment. Never classify descriptions.
const rules = {
    RegularSalary:       ['Salary',        true,  true,  true,  true,  'Normal'],
    Overtime:            ['Overtime',      false, true,  true,  true,  'Additional'],
    AnnualBonus:         ['Bonus',         true,  false, false, true,  'Additional'],
    NonAnnualBonus:      ['Bonus',         true,  true,  true,  true,  'Additional'],
    MonthlyAllowance:    ['Allowance',     true,  true,  true,  true,  'Normal'],
    OneOffAllowance:     ['Allowance',     true,  true,  true,  true,  'Additional'],
    OfficialParkingCost: ['Reimbursement', false, false, false, false, 'Exempt'],
    OneOffCommission:    ['Other',         true,  true,  true,  true,  'Additional'],
    OneOffIncentive:     ['Other',         true,  true,  true,  true,  'Additional']
};

function resolvePaymentClassification(type, selection) {
    if (selection === undefined) {
        if (type === 'Salary') selection = 'RegularSalary';
        if (type === 'Overtime') selection = 'Overtime';
    }
    if (typeof selection !== 'string' || !Object.hasOwn(rules, selection) ||
        rules[selection][0] !== type) {
        throw Object.assign(new Error('Select a supported classification for a single payment.'), {
            status: 422, code: 'PAYROLL_CLASSIFICATION_REQUIRED'
        });
    }
    return selection;
}

function paymentBasis(type, selection) {
    const classification = resolvePaymentClassification(type, selection);
    const [, epf, socso, eis, taxable, remuneration] = rules[classification];
    return { classification, epf, socso, eis, taxable, remuneration };
}

module.exports = { resolvePaymentClassification, paymentBasis };
