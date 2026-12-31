(() => {
    'use strict';

    const root = '/api/printing-production';

    async function api(path, options = {}) {
        const response = await fetch(path, {
            credentials: 'same-origin',
            cache: 'no-store',
            ...options
        });

        if ([401, 403, 404].includes(response.status)) {
            return null;
        }

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || 'Operation failed.');
        }

        return data;
    }

    function element(tag, text) {
        const node = document.createElement(tag);

        if (text !== undefined) {
            node.textContent = String(text);
        }

        return node;
    }

    function panel(id, title) {
        const section = element('section');

        section.id = id;
        section.style.cssText =
            'margin:20px 0;padding:20px;border:1px solid #ddd;' +
            'border-radius:10px;background:#fff;color:#222;';

        const heading = element('h3', title);
        heading.style.marginBottom = '12px';

        section.appendChild(heading);

        return section;
    }

    function line(parent, label, value) {
        const row = element('p');
        row.style.margin = '8px 0';

        row.append(
            element('strong', label + ': '),
            document.createTextNode(String(value ?? '-'))
        );

        parent.appendChild(row);
    }

    async function renderDetails(main) {
        const params = new URLSearchParams(location.search);
        const id = params.get('id');
        const type = params.get('type') || '';

        if (!/printing/i.test(type) || !/^\d+$/.test(id || '')) {
            return;
        }

        const data = await api(`${root}/${id}/completion`);

        if (!data) return;

        const section = panel(
            'printing-completion-status',
            'Production Completion'
        );

        line(section, 'Approval Status', data.approval_status);
        line(section, 'Completion Status', data.completion_status);

        if (data.completion) {
            line(section, 'Completed By',
                data.completion.completed_by);

            line(section, 'Completed At',
                data.completion.completed_at);

            line(section, 'Remarks',
                data.completion.remarks || '-');
        }

        main.appendChild(section);
    }

    async function renderQueue(main) {
        const result = await api(
            '/api/printing-production-completion-queue'
        );

        if (!result) return;

        const section = panel(
            'printing-completion-queue',
            'Printing & Production Completion'
        );

        const content = element('div');
        section.appendChild(content);
        main.appendChild(section);

        function render(rows) {
            content.replaceChildren();

            if (!rows.length) {
                content.appendChild(
                    element('p', 'No assigned printing requests.')
                );

                return;
            }

            for (const item of rows) {
                const card = element('div');

                card.style.cssText =
                    'padding:14px 0;border-bottom:1px solid #ddd;';

                card.appendChild(
                    element('strong', `REQ-PRINT-${item.id}`)
                );

                line(card, 'Requester', item.name);
                line(card, 'Department', item.department);
                line(card, 'Request Type', item.request_type);
                line(card, 'Required Date',
                    item.required_completion_date);

                line(card, 'Approval', item.approval_status);
                line(card, 'Completion', item.completion_status);

                if (item.completion_status === 'Completed') {
                    line(card, 'Completed At', item.completed_at);
                }

                if (
                    item.approval_status === 'Approved' &&
                    item.completion_status === 'Awaiting Completion'
                ) {
                    const remarks = element('textarea');

                    remarks.placeholder = 'Completion remarks (optional)';
                    remarks.maxLength = 5000;
                    remarks.rows = 2;
                    remarks.style.cssText =
                        'display:block;width:100%;margin:8px 0;';

                    const button = element(
                        'button',
                        'Mark as Completed'
                    );

                    button.type = 'button';
                    button.style.cssText =
                        'padding:8px 14px;cursor:pointer;' +
                        'border:0;border-radius:6px;' +
                        'background:#2563eb;color:#fff;';

                    const message = element('p');
                    message.setAttribute('role', 'status');

                    button.addEventListener('click', async () => {
                        if (!window.confirm(
                            `Confirm production completion for request #${item.id}?`
                        )) return;

                        button.disabled = true;
                        message.textContent = 'Saving...';

                        try {
                            const saved = await api(
                                `${root}/${item.id}/complete`,
                                {
                                    method: 'POST',
                                    headers: {
                                        'Content-Type': 'application/json'
                                    },
                                    body: JSON.stringify({
                                        remarks: remarks.value.trim()
                                    })
                                }
                            );

                            if (!saved) {
                                throw new Error('Access denied.');
                            }

                            const updated = await api(
                                '/api/printing-production-completion-queue'
                            );

                            if (!updated) {
                                location.reload();
                                return;
                            }

                            render(updated.data);
                        } catch (error) {
                            message.textContent = error.message;
                            button.disabled = false;
                        }
                    });

                    card.append(remarks, button, message);
                }

                content.appendChild(card);
            }
        }

        render(result.data);
    }

    async function initialize() {
        const main = document.querySelector('main');

        if (!main) return;

        try {
            if (/request-details/i.test(location.pathname)) {
                await renderDetails(main);
            } else {
                await renderQueue(main);
            }
        } catch (error) {
            console.warn(
                'Printing completion unavailable:',
                error.message
            );
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener(
            'DOMContentLoaded',
            initialize,
            { once: true }
        );
    } else {
        initialize();
    }
})();