/* Notification worker for the mini messenger. */
'use strict';

self.addEventListener('install', () => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    const target = new URL('./', self.location).href;

    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({
            type: 'window',
            includeUncontrolled: true
        });

        for (const client of windows) {
            if (client.url.startsWith(target)) {
                await client.focus();
                return;
            }
        }

        await self.clients.openWindow(target);
    })());
});
