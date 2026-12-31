'use strict';

(async () => {
    const field = document.getElementById('assignedPm');
    if (!field) return;
    const placeholder = field.options[0];
    try {
        const response = await fetch('/api/project-managers', { cache: 'no-store' });
        if (!response.ok) throw new Error('PM lookup failed');
        const { data } = await response.json();
        for (const pm of data) {
            field.add(new Option(`${pm.name} (${pm.user_id})`, pm.user_id));
        }
        placeholder.textContent = data.length ? 'Select Project Manager' : 'No eligible Project Manager in your department';
    } catch {
        placeholder.textContent = 'Unable to load Project Managers. Refresh to retry.';
    }
})();
