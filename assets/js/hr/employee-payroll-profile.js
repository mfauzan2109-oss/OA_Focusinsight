'use strict';

(function () {
    const byId = id => document.getElementById(id);

    const fields = byId('payrollProfileFields');
    const records = byId('payrollSupportingRecords');
    const status = byId('payrollProfileStatus');
    const save = byId('savePayrollProfile');
    const load = byId('loadPayrollProfile');
    const year = byId('payrollYear');

    if (!fields || !records || !status || !save || !load || !year) {
        return;
    }

    let loadedEmployee = null;
    let loadedYear = null;
    let busy = false;

    const controls = {};

    const definitions = [
        ['is_permanent_resident', 'Permanent Resident',
            [['0', 'No'], ['1', 'Yes']]],

        ['epf_category', 'EPF Category', [
            ['EPF_PART_A', 'Part A'],
            ['EPF_PART_C', 'Part C'],
            ['EPF_PART_E', 'Part E'],
            ['EPF_PART_F', 'Part F']
        ]],

        ['socso_category', 'SOCSO Category', [
            ['SOCSO_FIRST', 'First Category'],
            ['SOCSO_SECOND', 'Second Category']
        ]],

        ['eis_eligible', 'EIS Eligible',
            [['0', 'No'], ['1', 'Yes']]],

        ['tax_residency', 'Tax Residency', [
            ['Resident', 'Resident'],
            ['Non-Resident', 'Non-Resident']
        ]],

        ['tax_scheme', 'Tax Scheme',
            [['Standard', 'Standard']]],

        ['employee_category', 'Employee Tax Category', [
            ['1', 'Category 1'],
            ['2', 'Category 2'],
            ['3', 'Category 3']
        ]],

        ['spouse_relief_eligible', 'Spouse Relief Eligible',
            [['0', 'No'], ['1', 'Yes']]],

        ['employee_disabled', 'Employee Disability Relief',
            [['0', 'No'], ['1', 'Yes']]],

        ['spouse_disabled', 'Spouse Disability Relief',
            [['0', 'No'], ['1', 'Yes']]],

        ['qualifying_child_units', 'Qualifying Child Units', null]
    ];

    function addField(key, label, options) {
        const group = document.createElement('div');
        group.className = 'form-group';

        const caption = document.createElement('label');
        caption.className = 'form-label';
        caption.htmlFor = 'payroll_' + key;
        caption.textContent = label;

        const control = document.createElement(
            options ? 'select' : 'input'
        );

        control.id = 'payroll_' + key;
        control.className = 'form-input';

        if (options) {
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = 'Select...';
            control.appendChild(placeholder);

            for (const [value, text] of options) {
                const option = document.createElement('option');
                option.value = value;
                option.textContent = text;
                control.appendChild(option);
            }
        } else {
            control.type = 'text';
            control.inputMode = 'decimal';
            control.maxLength = 7;
        }

        controls[key] = control;

        group.append(caption, control);
        fields.appendChild(group);
    }

    for (const definition of definitions) {
        addField(...definition);
    }

    function setStatus(message) {
        status.textContent = message;
    }

    function currentEmployee() {
        return String(byId('empId')?.value || '').trim();
    }

    function endpoint(employee, assessmentYear) {
        return '/api/hr/payroll-profile/' +
            encodeURIComponent(employee) + '/' +
            encodeURIComponent(assessmentYear);
    }

    function setBusy(value) {
        busy = value;
        load.disabled = value;
        year.disabled = value;

        save.disabled = value ||
            !loadedEmployee ||
            !/^TESTEMP\d{2}$/.test(loadedEmployee);
    }

    function resetProfile() {
        loadedEmployee = null;
        loadedYear = null;

        fields.hidden = true;
        records.hidden = true;
        records.replaceChildren();

        for (const control of Object.values(controls)) {
            control.value = '';
        }

        save.disabled = true;
    }

    async function request(url, options = {}) {
        const response = await fetch(url, {
            credentials: 'same-origin',
            cache: 'no-store',
            ...options
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(
                result.message || 'Payroll profile request failed.'
            );
        }

        return result;
    }

    function addRecordLine(message) {
        const line = document.createElement('p');
        line.textContent = message;
        records.appendChild(line);
    }

    function recordEditor() {
        const editor = document.createElement('fieldset');
        const title = document.createElement('legend');
        title.textContent = 'Verify a 2027 supporting record';
        editor.append(title);
        const input = (key, label, type = 'text') => {
            const caption = document.createElement('label');
            caption.className = 'form-label';
            caption.textContent = label;
            const control = document.createElement(type === 'select' ? 'select' : 'input');
            if (type !== 'select') control.type = type;
            control.id = 'record_' + key;
            control.className = 'form-input';
            caption.append(control);
            editor.append(caption);
            return control;
        };
        const kind = input('kind', 'Record type', 'select');
        kind.add(new Option('TP1 C5(a) · eligible books with receipts', 'TP1'));
        kind.add(new Option('TP3 · prior taxable earnings, EPF and PCB only', 'TP3'));
        kind.add(new Option('TP1 D1(a) · external zakat receipt only', 'Zakat'));
        const month = input('month', 'Deduction month or first payroll month (1–12)', 'number');
        month.min = 1;
        month.max = 12;
        const reference = input('reference', 'Form or receipt reference');
        const amount = input('amount', 'Verified amount (RM)');
        const employment = {
            employer: input('employer', 'Previous employer'),
            start: input('start', 'Employment start in 2027', 'date'),
            end: input('end', 'Employment end before payroll month', 'date'),
            taxable: input('taxable', 'Taxable earnings (RM)'),
            epf: input('epf', 'Employee EPF (RM)'),
            pcb: input('pcb', 'PCB paid (RM)')
        };
        function update() {
            amount.parentElement.hidden = kind.value === 'TP3';
            for (const control of Object.values(employment)) {
                control.parentElement.hidden = kind.value !== 'TP3';
            }
        }
        update();
        kind.addEventListener('change', update);
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'verifySupportingRecord';
        button.textContent = 'Save verified record';
        button.addEventListener('click', async () => {
            if (busy || !loadedEmployee || loadedEmployee !== currentEmployee() ||
                year.value !== loadedYear) return;
            const payload = { kind: kind.value, month: Number(month.value),
                reference: reference.value.trim(), verified: true };
            if (kind.value === 'TP3') {
                for (const [key, control] of Object.entries(employment)) {
                    payload[key] = control.value.trim();
                }
            } else payload.amount = amount.value.trim();
            const condition = {
                TP1: 'eligible non-prohibited books for self, spouse or child, with receipts and no duplicate claim',
                TP3: 'completed prior employment with no exemptions, rebates, optional reliefs or departure levy',
                Zakat: 'zakat paid to an eligible authority outside payroll, with a unique receipt and within normal PCB'
            };
            if (!window.confirm('I verified the signed form and evidence for ' +
                condition[kind.value] + '. Save this record?')) return;
            setBusy(true);
            button.disabled = true;
            try {
                await request(endpoint(loadedEmployee, loadedYear) + '/records', {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
            } catch (error) {
                setStatus(error.message);
                return;
            } finally {
                button.disabled = false;
                setBusy(false);
            }
            await loadProfile();
        });
        editor.append(button);
        records.append(editor);
    }

    function recordAction(kind, item) {
        if (item.voided_at || !/^TESTEMP\d{2}$/.test(loadedEmployee) || loadedYear !== '2027') return;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Void unused ' + kind + ' record';
        button.addEventListener('click', async () => {
            if (busy || currentEmployee() !== loadedEmployee || loadedYear !== year.value) return;
            const reason = window.prompt('Reason for voiding this record before payroll');
            if (!reason?.trim()) return;
            setBusy(true);
            try {
                await request(endpoint(loadedEmployee, loadedYear) + '/records', {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ kind, action: 'void', id: item.id, reason })
                });
            } catch (error) {
                setStatus(error.message);
                return;
            } finally {
                setBusy(false);
            }
            await loadProfile();
        });
        records.append(button);
    }

    function renderRecords(data) {
        records.replaceChildren();

        const heading = document.createElement('h3');
        heading.textContent = 'Supporting Tax Records';
        records.appendChild(heading);

        addRecordLine(
            'TP1 claims: ' + (data.tp1 || []).length
        );

        for (const item of data.tp1 || []) {
            addRecordLine(
                `Month ${item.deduction_month} · ${item.category_code} | RM ${item.claimed_amount}` +
                ` | ${item.form_reference} | ${item.voided_at ? 'Voided' : item.status}`
            );
            if (item.status === 'Approved') recordAction('TP1', item);
        }

        addRecordLine(
            'TP3 records: ' + (data.tp3 || []).length
        );

        for (const item of data.tp3 || []) {
            addRecordLine(
                `${item.previous_employer_name}` +
                ` | RM ${item.taxable_remuneration}` +
                ` | ${item.form_reference} | ${item.voided_at ? 'Voided' : item.status}`
            );
            if (item.status === 'Approved') recordAction('TP3', item);
        }

        addRecordLine(
            'Zakat records: ' + (data.zakat || []).length
        );

        for (const item of data.zakat || []) {
            addRecordLine(
                `Month ${item.deduction_month} | RM ${item.amount} | ${item.receipt_reference}` +
                (item.voided_at ? ' | Voided' : ' | Verified')
            );
            recordAction('Zakat', item);
        }

        if (/^TESTEMP\d{2}$/.test(loadedEmployee) && loadedYear === '2027') {
            const label = document.createElement('label');
            label.textContent = 'For amendments after payment, confirm the first unprocessed month';
            const effective = document.createElement('input');
            effective.type = 'month';
            effective.id = 'payrollEffective';
            effective.className = 'form-input';
            label.append(effective);
            records.append(label);
            if (data.verification.payroll_verified && data.verification.tax_verified) recordEditor();
        }
        records.hidden = false;
    }

    async function loadProfile() {
        if (busy) return;

        resetProfile();

        const employee = currentEmployee();
        const assessmentYear = year.value;

        if (!employee) {
            setStatus('Employee information is not loaded yet.');
            return;
        }

        setBusy(true);
        setStatus('Loading payroll profile...');

        try {
            const result = await request(
                endpoint(employee, assessmentYear)
            );

            if (
                currentEmployee() !== employee ||
                year.value !== assessmentYear
            ) {
                throw new Error('Employee selection changed.');
            }

            const data = result.data;

            const values = {
                ...(data.payroll_profile || {}),
                ...(data.tax_profile || {})
            };

            for (const key of Object.keys(controls)) {
                controls[key].value =
                    values[key] == null ? '' : String(values[key]);
            }

            loadedEmployee = employee;
            loadedYear = assessmentYear;

            fields.hidden = false;

            renderRecords(data);

            const payrollVerified =
                data.verification.payroll_verified;

            const taxVerified =
                data.verification.tax_verified;

            setStatus(
                `Payroll: ${payrollVerified ? 'Verified' : 'Not verified'}` +
                ` | Tax: ${taxVerified ? 'Verified' : 'Not verified'}` +
                ' | Test editing only.'
            );

        } catch (error) {
            resetProfile();
            setStatus(error.message);

        } finally {
            setBusy(false);
        }
    }

    async function saveProfile() {
        if (busy || !loadedEmployee) return;

        if (
            currentEmployee() !== loadedEmployee ||
            year.value !== loadedYear
        ) {
            resetProfile();
            setStatus('Employee selection changed. Reload profile.');
            return;
        }

        const payload = { effective_period: byId('payrollEffective')?.value };

        const numericFields = new Set([
            'is_permanent_resident',
            'eis_eligible',
            'employee_category',
            'spouse_relief_eligible',
            'employee_disabled',
            'spouse_disabled'
        ]);

        for (const [key, control] of Object.entries(controls)) {
            const value = control.value.trim();

            if (!value) {
                setStatus('Complete all payroll and tax fields.');
                control.focus();
                return;
            }

            payload[key] = numericFields.has(key)
                ? Number(value) : value;
        }

        if (
            !window.confirm(
                'Confirm that the payroll and tax information ' +
                'has been reviewed and verified.'
            )
        ) {
            return;
        }

        setBusy(true);
        setStatus('Saving payroll profile...');

        let saved = false;

        try {
            await request(
                endpoint(loadedEmployee, loadedYear),
                {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(payload)
                }
            );

            saved = true;
            setStatus('Payroll profile saved successfully.');

        } catch (error) {
            setStatus(error.message);

        } finally {
            setBusy(false);
        }

        if (saved) {
            await loadProfile();
        }
    }

    load.addEventListener('click', loadProfile);
    save.addEventListener('click', saveProfile);

    year.addEventListener('change', () => {
        resetProfile();
        setStatus('Load the selected assessment year.');
    });
})();