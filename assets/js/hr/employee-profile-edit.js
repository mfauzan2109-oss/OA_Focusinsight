document.addEventListener('DOMContentLoaded', async function () {
    const urlParams = new URLSearchParams(window.location.search);
    const empIdParam = urlParams.get('id')?.trim();

    if (!empIdParam) {
        alert('Employee ID is missing.');
        return;
    }

    const managerSelect = document.getElementById('supervisor');
    const managerStatus = document.getElementById('managerStatus');
    let profileLoaded = false;

    // Load profile data from MySQL via API
    async function loadProfileData() {
        try {
            const response = await fetch(`/api/profile/${encodeURIComponent(empIdParam)}`);
            const result = await response.json();

            if (result.success && result.data) {
                const u = result.data;

                // Update Title & Summary Card
                document.getElementById('profileHeading').textContent = `${(u.name || 'USER').toUpperCase()} (${u.user_id})`;
                document.getElementById('summaryName').textContent = u.name || 'N/A';
                document.getElementById('summaryId').textContent = u.user_id || 'N/A';
                document.getElementById('summaryPos').textContent = u.position || 'N/A';
                document.getElementById('summaryDept').textContent = u.department || 'N/A';
                document.getElementById('summaryType').textContent = u.employment_type || 'Full Time';

                // Populate Input Fields
                document.getElementById('fullName').value = u.name || '';
                document.getElementById('email').value = u.email || '';
                document.getElementById('icPassport').value = u.ic_no || '';
                document.getElementById('phoneNo').value = u.phone_no || '';
                document.getElementById('emergencyContact').value = u.emergency_contact || '';
                document.getElementById('address').value = u.address || '';
                document.getElementById('dept').value = u.department || '';
                document.getElementById('position').value = u.position || '';
                await loadManagerOptions(
                    managerSelect,
                    u.manager_id || '',
                    u.user_id
                );

                if (u.manager_id && !managerSelect.value) {
                    managerStatus.textContent =
                        'Previous manager is no longer eligible. Please select a manager.';
                    managerStatus.style.color = '#dc2626';
                } else if (!u.manager_id && u.manager) {
                    managerStatus.textContent =
                        `Previous manager: ${u.manager}. Please select the correct manager.`;
                    managerStatus.style.color = '#d97706';
                }

                if (u.join_date) {
                    try {
                        const formattedDate = new Date(u.join_date).toISOString().split('T')[0];
                        document.getElementById('joinDate').value = formattedDate;
                    } catch (e) {
                        document.getElementById('joinDate').value = '';
                    }
                }

                document.getElementById('empId').value = u.user_id || '';
                profileLoaded = true;
            } else {
                alert('Error loading user profile: ' + (result.message || 'User not found.'));
            }
        } catch (err) {
            console.error('Fetch profile error:', err);
            alert('Database connection error. Ensure your Node.js server is running.');
        }
    }

    await loadProfileData();
    const contractStartEl =
        document.getElementById('contractStartDate');

    const contractEndEl =
        document.getElementById('contractEndDate');

    const saveContractBtn =
        document.getElementById('saveContractDates');

    const contractStatus =
        document.getElementById('contractDateStatus');

    const contractEmployeeId =
        urlParams.get('id')?.trim();

    async function loadContractDates() {
        contractStartEl.disabled = true;
        contractEndEl.disabled = true;
        saveContractBtn.disabled = true;

        if (!contractEmployeeId) {
            contractStatus.textContent =
                'Employee ID is missing.';
            return;
        }

        try {
            const response = await fetch(
                `/api/contract-renewal/employee/${encodeURIComponent(contractEmployeeId)}`
            );

            const result = await response.json();

            if (!response.ok || !result.success) {
                throw new Error(
                    result.message || 'Unable to load contract dates.'
                );
            }

            const data = result.data;

            contractStartEl.value =
                data.contract_start_date || '';

            contractEndEl.value =
                data.contract_end_date || '';

            if (
                !data.contract_start_date &&
                !data.contract_end_date
            ) {
                contractStartEl.disabled = false;
                contractEndEl.disabled = false;
                saveContractBtn.disabled = false;

                contractStatus.textContent =
                    'Contract dates have not been configured.';
                contractStatus.style.color = '#d97706';

            } else if (
                data.contract_start_date &&
                data.contract_end_date
            ) {
                contractStatus.textContent =
                    'Contract dates configured. Use Contract Renewal to update them.';
                contractStatus.style.color = '#16a34a';

            } else {
                contractStatus.textContent =
                    'Incomplete contract information. Contact the system administrator.';
                contractStatus.style.color = '#dc2626';
            }

        } catch (error) {
            contractStatus.textContent = error.message;
            contractStatus.style.color = '#dc2626';
        }
    }

    saveContractBtn.addEventListener('click', async function () {
        const startDate = contractStartEl.value;
        const endDate = contractEndEl.value;

        if (!startDate || !endDate) {
            alert('Please enter both contract dates.');
            return;
        }

        if (endDate < startDate) {
            alert('End date must be on or after start date.');
            return;
        }

        if (!confirm('Confirm initial employee contract dates?')) {
            return;
        }

        saveContractBtn.disabled = true;
        contractStartEl.disabled = true;
        contractEndEl.disabled = true;

        try {
            const response = await fetch(
                `/api/contract-renewal/employee/${encodeURIComponent(contractEmployeeId)}/contract-dates`,
                {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        contract_start_date: startDate,
                        contract_end_date: endDate
                    })
                }
            );

            const result = await response.json();

            if (!response.ok || !result.success) {
                throw new Error(
                    result.message || 'Unable to save contract dates.'
                );
            }

            alert(result.message);
            await loadContractDates();

        } catch (error) {
            alert(error.message);
            await loadContractDates();
        }
    });

    await loadContractDates();

    // Submit profile updates to MySQL database
    document.getElementById('employeeEditForm').addEventListener('submit', async function (e) {
        e.preventDefault();
        if (!profileLoaded || managerSelect.disabled) {
            alert('Profile or manager list is unavailable. Please refresh.');
            return;
        }

        if (managerStatus.textContent && !managerSelect.value) {
            alert('Please resolve the existing manager assignment first.');
            return;
        }

        const payload = {
            name: document.getElementById('fullName').value.trim(),
            email: document.getElementById('email').value.trim(),
            ic_no: document.getElementById('icPassport').value.trim(),
            phone_no: document.getElementById('phoneNo').value.trim(),
            emergency_contact: document.getElementById('emergencyContact').value.trim(),
            address: document.getElementById('address').value.trim(),
            department: document.getElementById('dept').value.trim(),
            position: document.getElementById('position').value.trim(),
            manager_id: managerSelect.value.trim() || null,
            join_date: document.getElementById('joinDate').value
        };

        try {
            const response = await fetch(`/api/profile/${encodeURIComponent(empIdParam)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const result = await response.json();
            if (result.success) {
                alert(result.message || 'Employee profile updated successfully!');
                window.location.href = 'user-management.html';
            } else {
                alert('Update failed: ' + result.message);
            }
        } catch (err) {
            console.error('Save profile error:', err);
            alert('Failed to connect to server. Ensure Node.js server is running.');
        }
    });
});
