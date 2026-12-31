'use strict';

function eligibilityError(message) {
    const error = new Error(message);
    error.status = 422;
    error.code = 'PAYROLL_ELIGIBILITY_INVALID';
    return error;
}

function parseDate(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        throw eligibilityError('Invalid date format.');
    }

    const date = new Date(value + 'T00:00:00.000Z');

    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== value
    ) {
        throw eligibilityError('Invalid calendar date.');
    }

    return date;
}

function calculateAge(dateOfBirth, effectiveDate) {
    const birth = parseDate(dateOfBirth);
    const effective = parseDate(effectiveDate);

    if (birth > effective) {
        throw eligibilityError(
            'Date of birth is after the effective date.'
        );
    }

    let age =
        effective.getUTCFullYear() - birth.getUTCFullYear();

    if (
        effective.getUTCMonth() < birth.getUTCMonth() ||
        (
            effective.getUTCMonth() === birth.getUTCMonth() &&
            effective.getUTCDate() < birth.getUTCDate()
        )
    ) {
        age--;
    }

    return age;
}

function validateEmployeeEligibility(profile, paymentPeriod) {
    if (!profile || !profile.verified_at || !profile.verified_by) {
        throw eligibilityError('Verified payroll profile required.');
    }

    if (
        typeof paymentPeriod !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(paymentPeriod)
    ) {
        throw eligibilityError('Invalid payroll period.');
    }

    const start = paymentPeriod + '-01';
    const first = parseDate(start);

    const end = new Date(first.getTime());
    end.setUTCMonth(end.getUTCMonth() + 1);
    end.setUTCDate(0);

    const endDate = end.toISOString().slice(0, 10);

    const age = calculateAge(profile.date_of_birth, start);
    const endAge = calculateAge(profile.date_of_birth, endDate);

    const boundaries = [14, 18, 55, 57, 60, 75];

    if (boundaries.some(limit => age < limit && endAge >= limit)) {
        throw eligibilityError(
            'Statutory age-transition month requires review.'
        );
    }

    if (age < 14 || age >= 75) {
        throw eligibilityError(
            'EPF age exemption requires separate handling.'
        );
    }

    if (!['Malaysian', 'Non-Malaysian'].includes(profile.nationality)) {
        throw eligibilityError('Invalid nationality.');
    }

    if (![0, 1].includes(profile.is_permanent_resident)) {
        throw eligibilityError('Invalid permanent resident status.');
    }

    const citizen = profile.nationality === 'Malaysian';
    const pr = profile.is_permanent_resident === 1;

    if (citizen && pr) throw eligibilityError('Citizens cannot also be classified as PR.');
    if ((citizen || pr) && age >= 18 && age < 57 && !profile.eis_eligible) {
        throw eligibilityError('EIS exemption requires separate verification.');
    }

    let allowedEpf;

    if (citizen) {
        allowedEpf = [age < 60 ? 'EPF_PART_A' : 'EPF_PART_E'];
    } else if (pr) {
        allowedEpf = [age < 60 ? 'EPF_PART_A' : 'EPF_PART_C'];
    } else {
        // HR must verify any historical EPF membership exception.
        allowedEpf = [
            'EPF_PART_F',
            age < 60 ? 'EPF_PART_A' : 'EPF_PART_C'
        ];
    }

    if (!allowedEpf.includes(profile.epf_category)) {
        throw eligibilityError('EPF category conflicts with profile.');
    }

    const allowedSocso = age >= 60
        ? ['SOCSO_SECOND']
        : age >= 55
            ? ['SOCSO_FIRST', 'SOCSO_SECOND']
            : ['SOCSO_FIRST'];

    if (!allowedSocso.includes(profile.socso_category)) {
        throw eligibilityError('SOCSO category conflicts with age.');
    }

    if (![0, 1].includes(profile.eis_eligible)) {
        throw eligibilityError('Invalid EIS eligibility.');
    }

    if (
        profile.eis_eligible === 1 &&
        ((!citizen && !pr) || age < 18 || age >= 60)
    ) {
        throw eligibilityError('EIS eligibility conflicts with profile.');
    }

    if (!['Resident', 'Non-Resident'].includes(profile.tax_residency)) {
        throw eligibilityError('Invalid tax residency.');
    }

    const skbbkActive = paymentPeriod >= '2026-06';

    if (
        skbbkActive &&
        ![0, 1].includes(profile.skbbk_eligible)
    ) {
        throw eligibilityError(
            'SKBBK eligibility requires verification.'
        );
    }

    return {
        skbbk_eligible:
            skbbkActive && profile.skbbk_eligible === 1,
        age,
        epf_category: profile.epf_category,
        socso_category: profile.socso_category,
        eis_eligible: profile.eis_eligible === 1,
        tax_residency: profile.tax_residency
    };
}

module.exports = {
    calculateAge,
    validateEmployeeEligibility
};