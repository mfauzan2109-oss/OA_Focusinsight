document.addEventListener('DOMContentLoaded', function() {
        let selectedFile = null;

        const username = sessionStorage.getItem('username');
        const userId = sessionStorage.getItem('userId');
        const position = sessionStorage.getItem('position');
        const department = sessionStorage.getItem('department');

        if (!username || !position) {
            alert("Access Denied! Please log in first.");
            window.location.href = "../index.html";
            return;
        }

        // -------- Sidebar / Top bar initialization --------
        document.getElementById('sidebarName').textContent = username;
        document.getElementById('sidebarMeta').textContent = `${userId ? userId.toUpperCase() : ''} . ${department || ''}`;

        const initials = username.split(' ').map(name => name.charAt(0)).join('').substring(0, 2).toUpperCase();
        const topAvatarEl = document.getElementById('topAvatar');
        const sidebarAvatarEl = document.getElementById('sidebarAvatarContainer');
        if (topAvatarEl) topAvatarEl.textContent = initials;

        function updateAvatarDisplay(avatarBase64) {
            if (avatarBase64) {
                const imgHTML = `<img src="${avatarBase64}" alt="Profile Picture" style="width: 100%; height: 100%; object-fit: cover; border-radius: 50%;">`;
                if (sidebarAvatarEl) sidebarAvatarEl.innerHTML = imgHTML;
                if (topAvatarEl) topAvatarEl.innerHTML = imgHTML;
            }
        }
        const formattedUserId = (userId || '').toUpperCase();
        const savedAvatar = localStorage.getItem(`userAvatar_${formattedUserId}`);
        updateAvatarDisplay(savedAvatar);

        function setSafeValue(id, val) { const el = document.getElementById(id); if (el) el.value = val; }

        // -------- Request Information --------
        async function loadRequesterInfo() {
            if (!formattedUserId) return;
            try {
                const res = await fetch(`/api/profile/${formattedUserId}`);
                const result = await res.json();
                if (result.success && result.data) {
                    const data = result.data;
                    setSafeValue('requestedBy', `${data.name || username} (${data.user_id || formattedUserId})`);
                    setSafeValue('requesterPosition', data.position || position || '—');
                    setSafeValue('requesterDept', data.department || department || '—');
                }
            } catch (err) {
                console.error('Error loading requester profile:', err);
                setSafeValue('requestedBy', `${username} (${formattedUserId})`);
                setSafeValue('requesterPosition', position || '—');
                setSafeValue('requesterDept', department || '—');
            }
            setSafeValue('requestDate', new Date().toISOString().split('T')[0]);
        }

        // -------- Employee Lookup (optional auto-fill of payee name) --------
        let lookupTimer = null;
        let lookupVersion = 0;
        let verifiedEmployeeId = '';

        async function lookupEmployee(rawId) {
            const version = ++lookupVersion;
            const statusEl = document.getElementById('employeeLookupStatus');
            const payeeField = document.getElementById('payeeName');
            const empId = (rawId || '').trim().toUpperCase();

            verifiedEmployeeId = '';
            payeeField.value = '';
            payeeField.readOnly = !!empId;

            if (!empId) {
                statusEl.textContent = '';
                return;
            }

            statusEl.textContent = 'Looking up employee...';
            statusEl.style.color = '#94a3b8';

            try {
                const res = await fetch(
                    `/api/profile/${encodeURIComponent(empId)}`
                );
                const result = await res.json();

                if (version !== lookupVersion ||
                    document.getElementById('employeeId').value.trim().toUpperCase() !== empId) {
                    return;
                }

                if (res.ok && result.success && result.data &&
                    result.data.name &&
                    String(result.data.user_id || '').trim().toUpperCase() === empId) {
                    payeeField.value = result.data.name;
                    verifiedEmployeeId = empId;
                    recalcSummary();
                    statusEl.textContent = 'Employee verified.';
                    statusEl.style.color = '#16a34a';
                } else {
                    statusEl.textContent = 'Employee ID not found or unavailable.';
                    statusEl.style.color = '#ef4444';
                }
            } catch (err) {
                if (version !== lookupVersion ||
                    document.getElementById('employeeId').value.trim().toUpperCase() !== empId) return;
                statusEl.textContent = 'Employee lookup failed.';
                statusEl.style.color = '#ef4444';
            }
        }

// -------- Server-calculated Payment Summary --------
        let previewTimer = null;
        let previewVersion = 0;
        let previewController = null;

        const taxField = document.getElementById('taxAmount');
        taxField.readOnly = true;
        taxField.title = 'Calculated automatically by the server';

        const previewStatus = document.getElementById('payrollPreviewStatus');
        const classification = document.getElementById('paymentClass');
        const receipt = document.getElementById('receiptVerified');
        const choices = {
            Salary: [['RegularSalary', 'Regular monthly salary']],
            Overtime: [['Overtime', 'Overtime wages only, excluding allowances']],
            Bonus: [['AnnualBonus', 'Annual bonus'], ['NonAnnualBonus', 'Non-annual cash bonus']],
            Allowance: [['MonthlyAllowance', 'Fully taxable monthly allowance'],
                ['OneOffAllowance', 'Fully taxable non-monthly allowance']],
            Reimbursement: [['OfficialParkingCost', 'Actual official-duty parking cost with receipt']],
            Other: [['OneOffCommission', 'Non-monthly taxable commission'],
                ['OneOffIncentive', 'Non-monthly taxable cash incentive (excluding bonuses and awards)']]
        };
        let reviewedVersion = -1;

        function selectBasis() {
            const type = document.getElementById('paymentType').value;
            classification.replaceChildren(new Option('Select calculation basis', ''));
            for (const [code, label] of choices[type] || []) {
                classification.add(new Option(label, code));
            }
            if (['Salary', 'Overtime'].includes(type)) classification.selectedIndex = 1;
            recalcSummary();
        }

        function fmtRM(value) {
            const n = Number(value);
            return Number.isFinite(n)
                ? 'RM ' + n.toFixed(2)
                : 'RM --';
        }

        function clearDeductions() {
            for (const id of [
                'sumEpf', 'sumSocso',
                'sumEis', 'sumSkbbk', 'sumNetPay'
            ]) {
                document.getElementById(id)
                    .textContent = 'RM --';
            }

            taxField.value = '';
        }

        function recalcSummary() {
            const version = ++previewVersion;
            const parking = classification.value === 'OfficialParkingCost';
            document.getElementById('parkingEvidence').hidden = !parking;
            receipt.checked = false;
            receipt.required = parking;

            clearTimeout(previewTimer);

            if (previewController) {
                previewController.abort();
                previewController = null;
            }

            clearDeductions();

            const payment = {
                employee_id: document.getElementById('employeeId')
                    .value.trim().toUpperCase(),
                classification: classification.value,
                payment_type: document.getElementById('paymentType').value,
                payment_period: document.getElementById('paymentPeriod').value,
                gross_amount: document.getElementById('grossAmount').value
            };

            document.getElementById('sumGross').textContent =
                fmtRM(payment.gross_amount || 0);

            if (
                !payment.employee_id ||
                payment.employee_id !== verifiedEmployeeId ||
                !payment.payment_type ||
                !payment.payment_period ||
                !/^\d{1,8}(\.\d{1,2})?$/.test(payment.gross_amount) ||
                Number(payment.gross_amount) <= 0
            ) {
                previewStatus.textContent =
                    'Enter verified employee and payment details.';
                return;
            }

            if (!payment.classification) {
                previewStatus.textContent = 'Select the verified calculation basis.';
                return;
            }

            previewStatus.textContent = 'Calculating deductions...';

            previewTimer = setTimeout(async () => {
                const controller = new AbortController();
                previewController = controller;

                try {
                    const response = await fetch(
                        '/api/payroll-payment/preview',
                        {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: {
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify(payment),
                            signal: controller.signal
                        }
                    );

                    const result = await response.json();

                    if (version !== previewVersion) return;

                    if (!response.ok || !result.success) {
                        throw new Error(
                            result.message || 'Calculation unavailable.'
                        );
                    }

                    const d = result.data?.deductions;

                    if (!d || ![
                        'gross_amount', 'epf', 'socso',
                        'eis', 'skbbk', 'tax', 'net_pay'
                    ].every(key =>
                        typeof d[key] === 'string' &&
                        /^\d+\.\d{2}$/.test(d[key])
                    )) {
                        throw new Error('Invalid calculation response.');
                    }

                    document.getElementById('sumGross')
                        .textContent = fmtRM(d.gross_amount);
                    document.getElementById('sumEpf')
                        .textContent = fmtRM(d.epf);
                    document.getElementById('sumSocso')
                        .textContent = fmtRM(d.socso);
                    document.getElementById('sumEis')
                        .textContent = fmtRM(d.eis);
                    document.getElementById('sumSkbbk')
                        .textContent = fmtRM(d.skbbk);
                    document.getElementById('sumNetPay')
                        .textContent = fmtRM(d.net_pay);

                    taxField.value = d.tax;

                    reviewedVersion = version;
                    previewStatus.textContent = `Test preview · EPF ${fmtRM(d.epf)} · SOCSO ${fmtRM(d.socso)} · ` +
                        `EIS ${fmtRM(d.eis)} · SKBBK ${fmtRM(d.skbbk)} · PCB ${fmtRM(d.tax)} · Net ${fmtRM(d.net_pay)}`;

                } catch (error) {
                    if (
                        error.name === 'AbortError' ||
                        version !== previewVersion
                    ) return;

                    clearDeductions();
                    previewStatus.textContent = error.message;
                }
            }, 400);
        }

// -------- Drag & Drop File Upload --------
        function handleFileSelected(file) {
            if (!file) return;
            const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png'];
            if (!allowedTypes.includes(file.type)) { alert('Only PDF, JPG, or PNG files are allowed.'); return; }
            if (file.size > 5 * 1024 * 1024) { alert('File size must be 5MB or under.'); return; }

            receipt.checked = false;
            selectedFile = file;
            document.getElementById('fileNameText').textContent = file.name;
            document.getElementById('filePreview').style.display = 'flex';
        }

        function setupDropzone() {
            const dropzone = document.getElementById('dropzone');
            const fileInput = document.getElementById('attachmentInput');
            const browseLink = document.getElementById('browseFilesLink');
            const removeLink = document.getElementById('removeFileLink');

            browseLink.addEventListener('click', (e) => { e.preventDefault(); fileInput.click(); });
            dropzone.addEventListener('click', () => fileInput.click());
            fileInput.addEventListener('change', (e) => handleFileSelected(e.target.files[0]));

            ['dragenter', 'dragover'].forEach(evt => {
                dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
            });
            ['dragleave', 'drop'].forEach(evt => {
                dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove('dragover'); });
            });
            dropzone.addEventListener('drop', (e) => handleFileSelected(e.dataTransfer.files[0]));

            removeLink.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                receipt.checked = false;
                selectedFile = null;
                fileInput.value = '';
                document.getElementById('filePreview').style.display = 'none';
            });
        }

        // -------- Form Submission --------
        async function handleSubmit(e) {
            e.preventDefault();

            const paymentType = document.getElementById('paymentType').value;
            const paymentPeriod = document.getElementById('paymentPeriod').value;
            const payeeName = document.getElementById('payeeName').value.trim();
            const employeeId = document.getElementById('employeeId').value.trim().toUpperCase();
            const icNumber = document.getElementById('icNumber').value.trim();
            const grossAmount = document.getElementById('grossAmount').value;
            const paymentDescription = document.getElementById('paymentDescription').value.trim();
            const bankName = document.getElementById('bankName').value.trim();
            const bankAccountNumber = document.getElementById('bankAccountNumber').value.trim();
            const requestedPaymentDate = document.getElementById('requestedPaymentDate').value;
            const costCenter = document.getElementById('costCenter').value.trim();

            if (reviewedVersion !== previewVersion) {
                alert('Wait for a valid deduction preview before submitting.');
                return;
            }
            if (employeeId && verifiedEmployeeId !== employeeId) {
                alert('Please verify the Employee ID first.');
                return;
            }

            if (classification.value === 'OfficialParkingCost' && !receipt.checked) {
                alert('Verify the attached parking receipt before submitting.');
                return;
            }
            if (!employeeId) {
                alert('A verified employee ID is required.');
                return;
            }

            if (icNumber && !/^\d{6}-?\d{2}-?\d{4}$/.test(icNumber)) {
                alert('Please enter a valid IC number.');
                return;
            }

            if (!paymentType || !paymentPeriod || !payeeName) {
                alert('Please complete all Payment Details fields.'); return;
            }
            if (!grossAmount || parseFloat(grossAmount) <= 0) {
                alert('Please enter a valid Amount (RM).'); return;
            }
            if (!paymentDescription) { alert('Please enter a Payment Description.'); return; }
            if (!bankName || !bankAccountNumber || !requestedPaymentDate || !costCenter) {
                alert('Please complete all Bank & Payment Information fields.'); return;
            }

            if (requestedPaymentDate.slice(0, 7) !== paymentPeriod) {
                alert('Requested payment date must be in the payroll month.');
                return;
            }
            if (!selectedFile) {
                alert('Please attach a supporting document.');
                return;
            }

            const btnSubmit = document.getElementById('btnSubmit');
            btnSubmit.disabled = true;
            btnSubmit.textContent = 'Submitting...';

            const formData = new FormData();
            formData.append('requested_by', formattedUserId);
            formData.append('requester_position', document.getElementById('requesterPosition').value);
            formData.append('request_date', document.getElementById('requestDate').value);
            formData.append('department', document.getElementById('requesterDept').value);
            formData.append('payment_type', paymentType);
            formData.append('classification', classification.value);
            if (receipt.checked) formData.append('receipt_verified', 'true');
            formData.append('payment_period', paymentPeriod);
            formData.append('payee_name', payeeName);
            formData.append('employee_id', employeeId);
            formData.append('ic_number', icNumber);

        let submissionKey = sessionStorage.getItem('payrollSubmissionKey');

        if (!submissionKey || !/^[a-f0-9]{32}$/.test(submissionKey)) {
            submissionKey = Array.from(
                crypto.getRandomValues(new Uint8Array(16)),
                byte => byte.toString(16).padStart(2, '0')
            ).join('');

            sessionStorage.setItem('payrollSubmissionKey', submissionKey);
        }

        formData.append('submission_key', submissionKey);
            formData.append('gross_amount', grossAmount);
            formData.append('payment_description', paymentDescription);
            formData.append('bank_name', bankName);
            formData.append('bank_account_number', bankAccountNumber);
            formData.append('requested_payment_date', requestedPaymentDate);
            formData.append('cost_center', costCenter);
            // Statutory deductions are calculated by the server.
            formData.append('remarks', document.getElementById('remarks').value.trim());
            if (selectedFile) formData.append('attachment', selectedFile);

            try {
                const res = await fetch('/api/submit-payroll-payment', { method: 'POST', body: formData });
                const result = await res.json();

                if (result.success) {
                    alert('Payroll payment request submitted successfully!');
                    sessionStorage.removeItem("payrollSubmissionKey");
                    window.location.href = 'hr-operation.html';
                } else {
                    alert('Error submitting request: ' + (result.message || 'Unknown error.'));
                }
            } catch (err) {
                console.error('Submit failed:', err);
                alert('Client error: ' + err.message);
            } finally {
                btnSubmit.disabled = false;
                btnSubmit.textContent = 'Submit';
            }
        }

        loadRequesterInfo();
        setupDropzone();
        selectBasis();

        document.getElementById('employeeId').addEventListener('input', (e) => {
            clearTimeout(lookupTimer);
            lookupVersion++;
            verifiedEmployeeId = '';
            document.getElementById('payeeName').value = '';
            document.getElementById('payeeName').readOnly = !!e.target.value.trim();
            recalcSummary();
            lookupTimer = setTimeout(() => lookupEmployee(e.target.value), 500);
        });
        document.getElementById('grossAmount').addEventListener('input', recalcSummary);
        document.getElementById('paymentType').addEventListener('change', selectBasis);
        classification.addEventListener('change', recalcSummary);
        document.getElementById('paymentPeriod').addEventListener('input', recalcSummary);
        document.getElementById('paymentPeriod').addEventListener('change', recalcSummary);

        document.getElementById('payrollPaymentForm').addEventListener('submit', handleSubmit);
        document.getElementById('btnCancel').addEventListener('click', () => { window.location.href = 'hr-operation.html'; });
    });