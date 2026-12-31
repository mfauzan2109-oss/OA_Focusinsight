'use strict';

const configurations = {
    2027: {
        assessment_year: 2027,
        individual_relief_cents: 1200000,

        resident_brackets: [
            { upper_cents: 500000, rate_percent: 0 },
            { upper_cents: 2000000, rate_percent: 1 },
            { upper_cents: 3500000, rate_percent: 3 },
            { upper_cents: 5000000, rate_percent: 6 },
            { upper_cents: 7000000, rate_percent: 11 },
            { upper_cents: 10000000, rate_percent: 18 },
            { upper_cents: 15000000, rate_percent: 24 },
            { upper_cents: 40000000, rate_percent: 25 },
            { upper_cents: 60000000, rate_percent: 26 },
            { upper_cents: 100000000, rate_percent: 28 },
            { upper_cents: null, rate_percent: 30 }
        ],

        source_reference:
            'LHDN MTD Computerized Calculation 2027, page 5'
    }
};

function getPcbConfiguration(year) {
    if (
        !Number.isInteger(year) ||
        !Object.prototype.hasOwnProperty.call(
            configurations, year
        )
    ) {
        const error = new Error(
            'PCB configuration unavailable for assessment year.'
        );

        error.status = 503;
        error.code = 'PAYROLL_PCB_CONFIGURATION_UNAVAILABLE';

        throw error;
    }

    return JSON.parse(
        JSON.stringify(configurations[year])
    );
}

module.exports = { getPcbConfiguration };