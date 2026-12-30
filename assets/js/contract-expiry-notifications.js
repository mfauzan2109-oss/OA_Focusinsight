'use strict';

async function loadContractExpiryNotifications() {
    try {
        const response = await fetch(
            '/api/contract-expiry/notifications',
            { cache: 'no-store' }
        );

        if (!response.ok) {
            throw new Error('Unable to load expiry reminders.');
        }

        const data = await response.json();

        return data.success && Array.isArray(data.notifications)
            ? data.notifications
            : [];

    } catch (error) {
        console.error('Contract expiry notifications:', error);
        return [];
    }
}

function createContractExpiryCard(item, isHR = false) {
    const card = document.createElement(isHR ? 'a' : 'div');

    card.className = 'noti-card status-reminder';

    if (isHR) {
        card.href = '#contract-expiry';
    } else {
        card.style.cursor = 'default';
    }

    const wrapper = document.createElement('div');

    Object.assign(wrapper.style, {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: '8px'
    });

    const content = document.createElement('div');

    const title = document.createElement('p');
    title.className = 'noti-card-title';
    title.textContent = 'Contract Expiry Reminder';

    const message = document.createElement('p');
    message.className = 'noti-card-formno';
    message.textContent = item.message || '';

    const expiry = document.createElement('p');
    expiry.className = 'noti-card-date';
    expiry.textContent = `Expiry: ${item.contract_end_date}`;

    const pill = document.createElement('span');
    pill.className = 'noti-status-pill reminder';
    pill.textContent = 'Reminder';

    content.append(title, message, expiry);
    wrapper.append(content, pill);
    card.appendChild(wrapper);

    return card;
}