// Shared by the Approval Queue and both Request Details pages.
window.P1Details = (() => {
    const fields = {
        'loan': ['loan_type', 'amount_requested', 'proj_name', 'model_no', 'person_in_charge',
            'disbursement_method', 'account_holder', 'account_number', 'bank_details'],
        'recruitment requisition': ['requester_department', 'requester_position'],
        'hiring approval': [
            'hiring_department',
            'candidate_name',
            'applied_position',
            'interviewer_name',
            'interview_date',
            'interview_time',
            'join_date',
            'end_date',
            'period',
            'ratings',
            'total_points',
            'passing_points',
            'max_points',
            'passed',
            'overall_comment',
            'conclusion',
            'propose_role',
            'recommendation',
            'current_salary',
            'reason_for_leaving',
            'expected_salary',
            'suggested_salary',
            'overtime_concerns',
            'business_trip_concerns',
            'night_shift'
        ],
        'payroll payment request': [
            'payment_type',
            'classification',
            'payment_period',
            'payee_name',
            'employee_id',
            'gross_amount',
            'payment_description',
            'bank_name',
            'bank_account_number',
            'requested_payment_date',
            'cost_center',
            'epf_amount',
            'socso_amount',
            'eis_amount',
            'skbbk_amount',
            'tax_amount',
            'net_pay',
            'remarks',
            'payment_status'
        ],
'contract renewal': [
            'current_start_date',
            'current_end_date',
            'current_duration',
            'current_salary',
            'proposed_start_date',
            'proposed_end_date',
            'proposed_duration',
            'proposed_salary',
            'reason_for_renewal',
            'performance_summary',
            'attendance_status',
            'employee_remarks',
            'discipline_status',
            'renewal_recommendation',
            'supervisor_recommendation'
        ],
        'job transfer': [
            'transfer_type', 'proposed_transfer_date', 'current_department', 'new_department',
            'current_position', 'new_position', 'current_location', 'new_location',
            'current_supervisor', 'new_supervisor', 'current_salary', 'proposed_salary',
            'job_scope_change', 'job_description', 'reason_for_transfer'
        ],
        'salary adjustment': [
            'next_position', 'adjustment_type', 'current_basic_salary', 'proposed_basic_salary',
            'adjustment_amount', 'adjustment_percentage', 'effective_date', 'justification'
        ],
        resignation: ['notice_date', 'last_working_date', 'notice_period', 'reason', 'hr_remarks'],
        'probation confirmation': [
            'probation_period', 'probation_end_date', 'reason_remarks', 'overall_recommendation',
            'proposed_confirmation_date', 'extended_probation_period', 'performance_summary',
            'total_points', 'passing_points'
        ]
    };

    function kind(type) {
        const key = String(type).trim().toLowerCase().replace(/[-_]/g, ' ');
        if (['travel loan', 'loan application', 'travel loan application'].includes(key)) return 'loan';
        if (key === 'recruitment') return 'recruitment requisition';
        if (key === 'probation') return 'probation confirmation';
        if (key === 'hiring approval form') return 'hiring approval';
        if (key === 'contract renewal form' ||
            key === 'contract renewals') {
            return 'contract renewal';
        }
        if (['payroll payment', 'payroll payment requests',
            'payroll payment request form'].includes(key)) {
            return 'payroll payment request';
        }
return Object.hasOwn(fields, key) ? key : null;
    }

    function node(tag, className, text) {
        const element = document.createElement(tag);
        element.className = className;
        if (text != null) element.textContent = text;
        return element;
    }

    function display(key, value) {
        if (key === 'passed' && value != null) {
            return Number(value) === 1 ? 'Passed' : 'Below Passing Points';
        }

        if (key === 'ratings' && value) {
            try {
                const ratings = typeof value === 'string'
                    ? JSON.parse(value)
                    : value;

                const labels = {
                    jobKnowledge: 'Job Knowledge',
                    relevantExperience: 'Relevant Experience',
                    verbalCommunication: 'Verbal Communication',
                    attitude: 'Attitude',
                    experience: 'Experience'
                };

                return Object.entries(labels)
                    .map(([name, label]) =>
                        `${label}: ${ratings[name] ?? '-'}/5`
                    )
                    .join('\n');
            } catch {
                return 'Ratings unavailable';
            }
        }
        if (value == null || value === '') return '—';
        if (key === 'amount_requested' || key.endsWith('_salary') || key === 'adjustment_amount') return 'RM ' + Number(value).toFixed(2);
        if (['gross_amount', 'epf_amount', 'socso_amount',
            'eis_amount', 'skbbk_amount', 'tax_amount', 'net_pay'].includes(key)) {
            return 'RM ' + Number(value).toFixed(2);
        }
if (key === 'adjustment_percentage') return Number(value).toFixed(2) + '%';
        if (key.endsWith('_date') && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
            return new Date(value).toLocaleDateString('en-GB');
        }
        return value;
    }

    function renderFields(root, type, data, queue = false) {
        const key = kind(type);
        const grid = queue ? node('div', 'detail-fields-grid') : root;
        root.replaceChildren();
        if (queue) root.append(grid);
        function add(label, value) {
            const group = node('div', queue ? 'detail-field' : 'form-group');
            const box = node('div', queue ? 'field-box' : 'form-control-static', value);
            box.style.whiteSpace = 'pre-wrap';
            box.style.overflowWrap = 'anywhere';
            if (String(value).length > 60) group.style.gridColumn = '1 / -1';
            group.append(node('label', '', label), box);
            grid.append(group);
            return box;
        }

        if (key === 'job transfer') {
            add('Submitted On', display('request_date', data.created_at));
        } else {
            add('Submitted By', data.requested_by_name || data.initiator_name || data.requested_by || '—');
        }
        const keys = key === 'job transfer'
            ? fields[key]
            : ['loan', 'recruitment requisition', 'hiring approval', 'contract renewal', 'payroll payment request'].includes(key)
                ? ['request_date', ...fields[key]]
                : ['request_date', 'position', 'employment_type',
                    'employment_date', ...fields[key]];
        if (key === 'probation confirmation') {
            keys.push(...Object.keys(data).filter(k => k.startsWith('assessment_')));
        }
        for (const field of keys) {
            if (key === 'loan' && data.summary_only && data[field] == null) continue;
            if (!queue && ['reason', 'justification'].includes(field)) continue;
            if (key === 'probation confirmation' && data[field] == null) continue;
            const label = field === 'hr_remarks' ? 'HR Remarks'
                : field.replace(/^assessment_/, '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
            add(label, display(field, data[field]));
        }
        if (key === 'recruitment requisition') {
            for (const [index, position] of (data.positions || []).entries()) {
                const prefix = 'Position ' + (index + 1) + ' · ';
                for (const field of ['position_title', 'department', 'vacancies', 'required_start_date',
                    'recruitment_type', 'employee_being_replaced', 'employment_type', 'work_location',
                    'reason_for_recruitment', 'job_description', 'key_responsibilities', 'qualification',
                    'skills', 'experience', 'salary_range', 'budget_cost_center', 'hiring_priority',
                    'recruitment_source', 'position_type', 'reporting_to', 'salary_min', 'salary_max',
                    'budget', 'benefits', 'justification']) {
                    if (position[field] == null || position[field] === '') continue;
                    const label = field.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
                    add(prefix + label, display(field, position[field]));
                }
                if (position.document_url) {
                    const link = node('a', 'doc-link-btn', position.supporting_document || 'View attachment');
                    link.href = position.document_url;
                    link.target = '_blank';
                    link.rel = 'noopener';
                    add(prefix + 'Supporting document', '').replaceChildren(link);
                }
            }
        }
        if (!queue) return;

        const box = key === 'recruitment requisition' ? null : add('Supporting Document', 'No attachment');
        if (box && data.supporting_document) {
            const link = node('a', 'doc-link-btn', 'View Attachment');
            link.href = '/' + data.supporting_document.replace(/^[/\\]+/, '');
            link.target = '_blank';
            link.rel = 'noopener';
            box.replaceChildren(link);
        }
        const history = node('div', 'detail-field');
        history.style.marginTop = '14px';
        const timeline = node('div', 'field-box');
        timeline.style.display = 'block';
        history.append(node('label', '', 'Approval Timeline'), timeline);
        root.append(history);
        renderTimeline(timeline, data.approval_steps);
    }

    function renderTimeline(root, steps) {
        root.replaceChildren();
        if (!steps?.length) {
            root.textContent = 'No approval history available.';
            return;
        }
        const colors = { Approved: '#16a34a', Rejected: '#dc2626', Pending: '#d97706' };
        for (const step of steps) {
            const row = node('div', 'approval-step');
            row.style.marginTop = '8px';
            const status = node('span', '', step.status);
            status.style.color = colors[step.status] || '#64748b';
            row.append(node('strong', '', (step.step_label || step.approver_role) + ' · '), status);
            const name = step.acted_by_name || step.acted_by || step.approver_name;
            const when = step.acted_at && new Date(step.acted_at).toLocaleString('en-GB');
            if (name || when) row.append(node('div', '', [name, when].filter(Boolean).join(' · ')));
            if (step.remarks) {
                const note = node('div', '', step.remarks);
                note.style.whiteSpace = 'pre-wrap';
                note.style.overflowWrap = 'anywhere';
                row.append(note);
            }
            root.append(row);
        }
    }

    function setupTransferActions(data) {
        const send = document.getElementById('btnSendEmail');
        send.onclick = async () => {
            send.disabled = true;
            try {
                const response = await fetch('/api/job-transfers/' + data.id + '/email', { method: 'POST' });
                const result = await response.json();
                alert(result.message || 'Unable to send summary.');
            } catch {
                alert('Unable to send summary.');
            } finally {
                send.disabled = false;
            }
        };
        const text = document.createElement('div');
        text.className = 'form-control-static';
        text.id = 'transferImplementation';
        text.textContent = data.applied_at
            ? 'Implemented on ' + new Date(data.applied_at).toLocaleString('en-GB')
            : 'Approved · Awaiting HR implementation';
        if (data.status === 'Approved') document.getElementById('req-reason').after(text);
    }

    function renderOvertimeDays(root, data) {
        if (!Array.isArray(data.ot_items) || !data.ot_items.length) return false;
        const grid = node('div', 'detail-fields-grid');
        const rm = value => 'RM ' + Number(value).toFixed(2);
        for (const row of data.ot_items) {
            const group = node('div', 'detail-field');
            const box = node('div', 'field-box', [
                row.start_time + ' – ' + row.end_time + ' (' + row.break_minutes + ' min break)',
                row.payable_hours + ' hours · ' + rm(row.ot_pay),
                'Meal ' + rm(row.meal_allowance) + ' · Afternoon ' + rm(row.afternoon_allowance) + ' · Night ' + rm(row.night_allowance),
                row.reason, 'Total ' + rm(row.item_total)
            ].join('\n'));
            box.style.whiteSpace = 'pre-wrap';
            box.style.overflowWrap = 'anywhere';
            group.append(node('label', '', display('ot_date', row.ot_date) + ' · ' + row.day_type), box);
            grid.append(group);
        }
        root.replaceChildren(grid, node('strong', '', 'Total claim ' + rm(data.total_claim)));
        return true;
    }

    return { kind, renderOvertimeDays, renderFields, renderTimeline, setupTransferActions };
})();
