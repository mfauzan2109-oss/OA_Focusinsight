'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyEligibleWages } = require('./payroll-eligible-wages');
const { calculatePcb } = require('./payroll-pcb-calculator');
const { roundPcbAmount } = require('./payroll-pcb-rounding');
const { validateEmployeeEligibility } = require('./payroll-employee-eligibility');
const { validateTp1Claims } = require('./payroll-tp1-validation');
const { validateAmounts } = require('./payroll-snapshot-integrity');
const { getPayrollPeriod } = require('./payroll-report');

for (const [type, code, expected, kind] of [
    ['Salary', 'RegularSalary', [100,100,100,100], 'Normal'],
    ['Overtime', 'Overtime', [0,100,100,100], 'Additional'],
    ['Allowance', 'MonthlyAllowance', [100,100,100,100], 'Normal'],
    ['Allowance', 'OneOffAllowance', [100,100,100,100], 'Additional'],
    ['Bonus', 'AnnualBonus', [100,0,0,100], 'Additional'],
    ['Bonus', 'NonAnnualBonus', [100,100,100,100], 'Additional'],
    ['Reimbursement', 'OfficialParkingCost', [0,0,0,0], 'Exempt'],
    ['Other', 'OneOffCommission', [100,100,100,100], 'Additional'],
    ['Other', 'OneOffIncentive', [100,100,100,100], 'Additional']
]) {
    test(code, () => {
        const w = classifyEligibleWages(type, '1.00', code);
        assert.deepEqual([w.epf_wages_cents,w.socso_wages_cents,w.eis_wages_cents,
            w.taxable_wages_cents], expected);
        assert.equal(w.remuneration_type, kind);
    });
}

test('No inferred exemption, mixed components or implicit bonus', () => {
    for (const type of ['Allowance','Bonus','Other','Reimbursement']) {
        for (const code of [undefined,'Mixed','constructor',{},['AnnualBonus'],'RegularSalary']) {
            assert.throws(() => classifyEligibleWages(type, '20.00', code));
        }
    }
    assert.throws(() => classifyEligibleWages('Salary', '1.001'));
});

const normal = {
    year: 2027, month: 2, category: 3, taxResidency: 'Resident', taxScheme: 'Standard',
    currentNormalRemunerationCents: 550000, currentNormalEpfCents: 60500,
    currentAdditionalRemunerationCents: 0, currentAdditionalEpfCents: 0,
    previousRemunerationCents: 550000, previousEpfCents: 60500,
    previousPcbCents: 9500, previousZakatCents: 0, currentZakatCents: 0,
    verifiedOtherReliefsCents: 600000
};

test('LHDN 2027 February, March and April worked formula lines, pp. 52-57', () => {
    assert.equal(calculatePcb(normal).pcb_cents, 9500);
    assert.equal(calculatePcb({ ...normal, month: 3, previousRemunerationCents: 1100000,
        previousEpfCents: 121000, previousPcbCents: 19000, verifiedOtherReliefsCents: 630000
    }).pcb_cents, 9320);
    const april = calculatePcb({ ...normal, month: 4, previousRemunerationCents: 1650000,
        previousEpfCents: 181500, previousPcbCents: 28320, verifiedOtherReliefsCents: 660000,
        currentAdditionalRemunerationCents: 825000, currentAdditionalEpfCents: 90800 });
    assert.equal(april.calculation_details.additional_pcb_cents, 57750);
    assert.equal(april.pcb_cents, 66870);
});

test('MTD truncation, five sen rounding and RM10 before external zakat', () => {
    assert.equal(roundPcbAmount(287029n,10n), 28705);
    assert.equal(roundPcbAmount(15206n,1n), 15210);
    assert.equal(roundPcbAmount(152059n,10n), 15205);
    assert.equal(calculatePcb({...normal,currentZakatCents:9000}).pcb_cents,500);
    assert.equal(calculatePcb({...normal,previousPcbCents:104100}).pcb_cents,0);
    assert.equal(calculatePcb({...normal,previousPcbCents:103000}).pcb_cents,1000);
    assert.equal(calculatePcb({...normal,currentAdditionalRemunerationCents:10000}).pcb_cents,9500);
    assert.equal(calculatePcb({...normal,taxResidency:'Non-Resident'}).pcb_cents,165000);
    assert.throws(() => calculatePcb({...normal,year:2028}));
});

test('TP1 category and sublimits', () => {
    const claim = { id:1, assessment_year:2027, deduction_month:1, status:'Approved',
        verified_at:'2027-01-01', verified_by:'TEST', form_reference:'test',
        category_code:'C5', claimed_amount_cents:250000, approved_amount_cents:250000 };
    assert.equal(validateTp1Claims(2027,[claim]).total_approved_cents,250000);
    assert.throws(() => validateTp1Claims(2027,[claim,{...claim,id:2}]));
    assert.throws(() => validateTp1Claims(2027,[{...claim,category_code:'C13B'}]));
});

test('Age, citizenship and EIS conflicts fail closed', () => {
    const profile = { verified_at:'2027-01-01',verified_by:'TEST',date_of_birth:'1990-01-01',
        nationality:'Malaysian',is_permanent_resident:0,epf_category:'EPF_PART_A',
        eis_eligible:1,skbbk_eligible:1,socso_category:'SOCSO_FIRST',tax_residency:'Resident' };
    assert.equal(validateEmployeeEligibility(profile,'2027-01').age,37);
    for (const changes of [{date_of_birth:'1967-01-16'},{eis_eligible:0},
        {nationality:'Non-Malaysian'},{is_permanent_resident:1},{tax_residency:'Unknown'}]) {
        assert.throws(() => validateEmployeeEligibility({...profile,...changes},'2027-01'));
    }
});

test('Legacy salary remains readable, altered deductions and bases fail', () => {
    const p = { payment_type:'Salary',gross_amount:'100',epf_amount:'11',socso_amount:'0.50',
        eis_amount:'0.20',tax_amount:'0',net_pay:'88.30' };
    const s = { epf_eligible_wages:'100',socso_eligible_wages:'100',eis_eligible_wages:'100',
        taxable_wages:'100',epf_employee:'11',socso_employee:'0.50',eis_employee:'0.20',
        pcb_amount:'0',net_pay:'88.30' };
    const details = {schema_version:1};
    assert.equal(validateAmounts(p,s,details).classification,'RegularSalary');
    for (const k of ['epf_amount','socso_amount','eis_amount','tax_amount','net_pay']) {
        assert.throws(() => validateAmounts({...p,[k]:'22'},s,details));
    }
    assert.throws(() => validateAmounts(p,{...s,taxable_wages:'0'},details));
    assert.throws(() => validateAmounts(p,s,{schema_version:2}));
});

test('Report periods preserve cutoff policy', () => {
    assert.equal(getPayrollPeriod('2027-02').cutoff_date,'2027-02-28');
    assert.equal(getPayrollPeriod('2028-02').cutoff_date,'2028-02-29');
    assert.equal(getPayrollPeriod('2027-01').cutoff_date,'2027-01-30');
    assert.throws(() => getPayrollPeriod('2027-13'));
});


const skbbkProfile = {
    verified_at: '2026-06-01',
    verified_by: 'TEST',
    date_of_birth: '1990-01-01',
    nationality: 'Malaysian',
    is_permanent_resident: 0,
    epf_category: 'EPF_PART_A',
    socso_category: 'SOCSO_FIRST',
    eis_eligible: 1,
    tax_residency: 'Resident'
};

test('SKBBK verified eligible', () => {
    assert.equal(validateEmployeeEligibility({
        ...skbbkProfile, skbbk_eligible: 1
    }, '2026-06').skbbk_eligible, true);
});

test('SKBBK verified exempt', () => {
    assert.equal(validateEmployeeEligibility({
        ...skbbkProfile, skbbk_eligible: 0
    }, '2026-06').skbbk_eligible, false);
});

test('SKBBK unverified eligibility blocked', () => {
    for (const value of [null, undefined, 2, '1']) {
        assert.throws(() => validateEmployeeEligibility({
            ...skbbkProfile, skbbk_eligible: value
        }, '2026-06'), /SKBBK eligibility requires verification/);
    }
});

test('SKBBK inactive before effective date', () => {
    assert.equal(validateEmployeeEligibility({
        ...skbbkProfile, skbbk_eligible: null
    }, '2026-05').skbbk_eligible, false);
});
