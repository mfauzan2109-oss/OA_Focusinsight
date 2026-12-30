(() => {
    // Match backend session timeout.
    // Untuk PM demo: 60 minit.
    // Kalau nak test cepat, temporary tukar ke 2 * 60 * 1000.
    const IDLE_TIMEOUT_MS = 10 * 60 * 1000;

    let idleTimer = null;
    let redirecting = false;

    const rawFetch = window.fetch.bind(window);

    function clearUserSession() {
        sessionStorage.removeItem('userId');
        sessionStorage.removeItem('username');
        sessionStorage.removeItem('position');
        sessionStorage.removeItem('department');
    }

    async function expireSession() {
        if (redirecting) return;

        redirecting = true;

        try {
            await rawFetch('/api/logout', {
                method: 'POST'
            });
        } catch (error) {
            // Session may already be expired.
        }

        clearUserSession();

        window.location.replace('/index.html?expired=1');
    }

    document.addEventListener('click', async (event) => {
        const target = event.target.closest(
            '.logout-item, .sign-out, #logoutBtn, #signOutLink'
        );

        if (!target) return;

        event.preventDefault();
        event.stopImmediatePropagation();

        if (redirecting) return;
        redirecting = true;

        try {
            const response = await rawFetch('/api/logout', {
                method: 'POST',
                credentials: 'same-origin'
            });

            if (!response.ok && response.status !== 401) {
                throw new Error('Logout failed');
            }

            clearTimeout(idleTimer);
            sessionStorage.clear();
            window.location.replace('/index.html');

        } catch (error) {
            redirecting = false;
            console.error('Logout failed:', error);
            alert('Unable to sign out. Please try again.');
        }
    }, true);

    function resetIdleTimer() {
        clearTimeout(idleTimer);

        idleTimer = setTimeout(
            expireSession,
            IDLE_TIMEOUT_MS
        );
    }

    // Catch backend session expiry immediately whenever an API is called.
    window.fetch = async (...args) => {
        const response = await rawFetch(...args);

        if (response.status === 401) {
            expireSession();
        }

        return response;
    };

    [
        'click',
        'keydown',
        'mousemove',
        'scroll',
        'touchstart'
    ].forEach(eventName => {
        window.addEventListener(
            eventName,
            resetIdleTimer,
            { passive: true }
        );
    });

    resetIdleTimer();
})();