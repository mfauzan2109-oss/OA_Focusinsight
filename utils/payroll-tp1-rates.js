'use strict';

const { getPcbConfiguration } = require('./payroll-pcb-rates');

function getTp1Configuration(year) {
    getPcbConfiguration(year);

    return {
        assessment_year: year,
        categories: {
            C1: 800000,
            C2: 600000,
            C3: 700000,
            C4: 1000000,
            C5: 250000,
            C6: 100000,
            C7: 300000,
            C8: 800000,
            C9: 400000,
            C10: 700000,
            C11: 300000,
            C12: 400000,
            C13: 50000,
            C14: 250000,
            C15: 700000,
            C16: 100000
        },
        sublimits: {
            C1C: 100000,
            C3B: 300000,
            C3C: 200000,
            C4C: 100000,
            C4D: 100000,
            C4E: 100000,
            C4F: 300000,
            C4G: 100000,
            C4H: 1000000,
            C10A: 400000,
            C10B: 300000,
            C13A: 35000,
            C13B: 15000,
            C15A: 700000,
            C15B: 500000
        },
        requires_special_validation: [
            'C4', 'C6', 'C7', 'C8', 'C9',
            'C10', 'C13', 'C14', 'C15'
        ],
        source_reference: 'LHDN MTD/TP1 Form 1/2027'
    };
}

module.exports = { getTp1Configuration };