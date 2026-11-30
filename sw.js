
"use strict";

// FH EMPIRE — Push Notification Service Worker

self.addEventListener("install", event => {
    event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
    event.waitUntil(self.clients.claim());
});

// Receive background push notifications

self.addEventListener("push", event => {

    let data = {};

    try {
        data = event.data ? event.data.json() : {};
    } catch (error) {
        console.error("Invalid push payload:", error);
    }

    const orderId = data.order_id || data.orderId;

    const title = data.title || "FH EMPIRE";

    const options = {
        body: data.body || "You have a new notification.",

        icon: new URL(
            "images/logo.png",
            self.registration.scope
        ).href,

        badge: new URL(
            "images/logo.png",
            self.registration.scope
        ).href,

        tag: data.tag || (
            orderId
                ? `fh-order-${orderId}`
                : `fh-general-${Date.now()}`
        ),

        renotify: true,
        silent: false,
        vibrate: [200, 100, 200],

        timestamp: Date.now(),

        data: {
            url: data.url || "admin.html",
            orderId: orderId || null
        }
    };

    event.waitUntil(
        self.registration.showNotification(
            title,
            options
        )
    );
});

// Open the correct page when notification is clicked

self.addEventListener("notificationclick", event => {

    event.notification.close();

    event.waitUntil((async () => {

        const scope = self.registration.scope;

        let targetUrl;

        try {
            targetUrl = new URL(
                event.notification.data?.url || "admin.html",
                scope
            );

            if (
                targetUrl.origin !== self.location.origin ||
                !targetUrl.href.startsWith(scope)
            ) {
                targetUrl = new URL("admin.html", scope);
            }

        } catch {
            targetUrl = new URL("admin.html", scope);
        }

        const windows = await self.clients.matchAll({
            type: "window",
            includeUncontrolled: true
        });

        for (const client of windows) {

            if (client.url === targetUrl.href) {
                return client.focus();
            }
        }

        return self.clients.openWindow(targetUrl.href);

    })());
});
