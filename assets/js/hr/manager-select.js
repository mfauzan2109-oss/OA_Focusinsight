'use strict';

async function loadManagerOptions(
    selectElement,
    selectedId = '',
    excludedId = ''
) {
    selectElement.disabled = true;

    try {
        const response = await fetch('/api/hr/eligible-managers');
        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error('Unable to load managers.');
        }

        selectElement.replaceChildren(
            new Option('Select Manager / Supervisor', '')
        );

        for (const manager of data.managers) {
            if (
                manager.user_id.toLowerCase() ===
                excludedId.toLowerCase()
            ) {
                continue;
            }

            const option = new Option(
                `${manager.name} (${manager.user_id}) - ${manager.position}`,
                manager.user_id
            );

            selectElement.add(option);
        }

        selectElement.value = selectedId;
        selectElement.disabled = false;

    } catch (error) {
        selectElement.replaceChildren(
            new Option('Unable to load managers', '')
        );

        console.error('Manager dropdown:', error);
        throw error;
    }
}