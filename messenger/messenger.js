// ============================================
// mini messenger — static frontend
// Transport: public MQTT over WebSocket (no separate server)
// ============================================

(function () {
    'use strict';

    const config = window.MESSENGER_CONFIG || {};
    const elements = {
        connectionStatus: document.getElementById('connectionStatus'),
        connectionLabel: document.getElementById('connectionLabel'),
        refreshButton: document.getElementById('refreshButton'),
        notifyButton: document.getElementById('notifyButton'),
        messages: document.getElementById('messages'),
        emptyState: document.getElementById('emptyState'),
        composer: document.getElementById('composer'),
        nameInput: document.getElementById('nameInput'),
        messageInput: document.getElementById('messageInput'),
        sendButton: document.getElementById('sendButton'),
        charCount: document.getElementById('charCount'),
        composerHint: document.getElementById('composerHint'),
        composerError: document.getElementById('composerError'),
        replyPreview: document.getElementById('replyPreview'),
        replyAuthor: document.getElementById('replyAuthor'),
        replyText: document.getElementById('replyText'),
        replyCancel: document.getElementById('replyCancel')
    };

    if (!elements.messages || !elements.composer || !elements.messageInput) return;

    const STORAGE_NAME = 'qwertyiisme-messenger-name';
    const STORAGE_CLIENT = 'qwertyiisme-messenger-client';
    const STORAGE_NOTIFICATIONS = 'qwertyiisme-messenger-notifications';
    const MAX_TEXT = 1000;
    const MAX_NAME = 32;
    const MAX_REPLY_TEXT = 240;
    const REACTION_EMOJIS = ['👍', '❤️', '😂', '🔥', '👀', '👎'];

    const BROKER_URL = String(config.brokerUrl || 'wss://broker.hivemq.com:8884/mqtt').trim();
    const TOPIC_PREFIX = String(config.topicPrefix || '').trim().replace(/^\/+|\/+$/g, '');
    const MESSAGE_PREFIX = TOPIC_PREFIX ? `${TOPIC_PREFIX}/msg/` : '';
    const REACTION_PREFIX = TOPIC_PREFIX ? `${TOPIC_PREFIX}/react/` : '';
    const SUBSCRIBE_TOPIC = TOPIC_PREFIX ? `${TOPIC_PREFIX}/msg/+` : '';
    const SUBSCRIBE_REACTION_TOPIC = TOPIC_PREFIX ? `${TOPIC_PREFIX}/react/+/+` : '';
    const HISTORY_TTL_SECONDS = Math.max(60, Math.round((Number(config.historyHours) || 12) * 3600));

    function readStorage(key, fallback) {
        try {
            return window.localStorage.getItem(key) || fallback;
        } catch {
            return fallback;
        }
    }

    function writeStorage(key, value) {
        try {
            window.localStorage.setItem(key, value);
        } catch {
            // Storage can be unavailable in private mode; the chat still works.
        }
    }

    function createClientId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }
        return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    }

    function createMqttClientId() {
        return `qwm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    }

    function createMessageId() {
        return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }

    const clientId = readStorage(STORAGE_CLIENT, '') || createClientId();
    writeStorage(STORAGE_CLIENT, clientId);

    const seen = new Set();
    const messagesById = new Map();
    const reactions = new Map();
    const reactionPending = new Set();
    let client = null;
    let sending = false;
    let replyingTo = null;
    let notificationsEnabled = readStorage(STORAGE_NOTIFICATIONS, '0') === '1';
    let notificationWorkerPromise = null;

    const timeFormatter = new Intl.DateTimeFormat('ru-RU', {
        hour: '2-digit',
        minute: '2-digit'
    });
    const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit'
    });

    function setStatus(state, label) {
        if (elements.connectionStatus) {
            elements.connectionStatus.dataset.state = state;
        }
        if (elements.connectionLabel) {
            elements.connectionLabel.textContent = label;
        }
    }

    function showError(message) {
        if (!elements.composerError) return;
        const text = message || '';
        elements.composerError.textContent = text;
        elements.composerError.hidden = !text;
    }

    function notificationsSupported() {
        return typeof window.Notification !== 'undefined';
    }

    function syncNotifyButton() {
        if (!elements.notifyButton) return;

        const supported = notificationsSupported();
        const granted = supported && window.Notification.permission === 'granted';
        const enabled = supported && granted && notificationsEnabled;

        elements.notifyButton.disabled = !supported;
        elements.notifyButton.setAttribute('aria-pressed', enabled ? 'true' : 'false');

        let label = 'Включить уведомления';
        if (!supported) {
            label = 'Браузер не поддерживает уведомления';
        } else if (window.Notification.permission === 'denied') {
            label = 'Уведомления заблокированы в настройках браузера';
        } else if (enabled) {
            label = 'Уведомления включены';
        }

        elements.notifyButton.setAttribute('aria-label', label);
        elements.notifyButton.title = label;
    }

    function registerNotificationWorker() {
        if (!('serviceWorker' in navigator)) {
            return Promise.resolve(null);
        }

        if (!notificationWorkerPromise) {
            notificationWorkerPromise = navigator.serviceWorker
                .register('sw.js', { scope: './' })
                .then(() => navigator.serviceWorker.ready)
                .catch(() => null);
        }

        return notificationWorkerPromise;
    }

    function requestNotificationPermission() {
        if (!notificationsSupported()) {
            return Promise.resolve('unsupported');
        }

        try {
            const result = window.Notification.requestPermission();
            if (result && typeof result.then === 'function') {
                return result;
            }
        } catch {
            // Fall through to the callback-based API.
        }

        return new Promise((resolve) => {
            try {
                window.Notification.requestPermission(resolve);
            } catch {
                resolve('denied');
            }
        });
    }

    function showSystemNotification(message) {
        const title = `${message.name || 'гость'} · мессенджер`;
        const body = message.text.length > 180 ? `${message.text.slice(0, 177)}…` : message.text;
        const options = {
            body,
            tag: 'qwertyiisme-messenger-message',
            renotify: true,
            data: { url: '/messenger/' }
        };

        try {
            const notification = new window.Notification(title, options);
            notification.onclick = () => {
                window.focus();
                notification.close();
            };
            return;
        } catch {
            // Mobile Chrome doesn't allow the Notification constructor.
        }

        registerNotificationWorker()
            .then((registration) => {
                if (registration && typeof registration.showNotification === 'function') {
                    registration.showNotification(title, options).catch(() => {});
                }
            })
            .catch(() => {});
    }

    async function toggleNotifications() {
        if (!notificationsSupported()) {
            showError('Браузер не поддерживает уведомления.');
            syncNotifyButton();
            return;
        }

        if (window.Notification.permission === 'denied') {
            showError('Уведомления заблокированы в настройках браузера.');
            syncNotifyButton();
            return;
        }

        if (window.Notification.permission === 'default') {
            const permission = await requestNotificationPermission();
            if (permission !== 'granted') {
                notificationsEnabled = false;
                writeStorage(STORAGE_NOTIFICATIONS, '0');
                syncNotifyButton();
                showError('Уведомления не разрешены.');
                return;
            }
            notificationsEnabled = true;
        } else {
            notificationsEnabled = !notificationsEnabled;
        }

        writeStorage(STORAGE_NOTIFICATIONS, notificationsEnabled ? '1' : '0');

        if (notificationsEnabled) {
            registerNotificationWorker();
        }

        syncNotifyButton();
        showError('');
    }

    function shouldShowNotification(message, retained) {
        return Boolean(
            notificationsEnabled
            && !retained
            && notificationsSupported()
            && window.Notification.permission === 'granted'
            && message
            && message.clientId !== clientId
            && (document.hidden || !document.hasFocus())
        );
    }

    function formatTime(value) {
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';

        const now = new Date();
        const sameDay = date.getFullYear() === now.getFullYear()
            && date.getMonth() === now.getMonth()
            && date.getDate() === now.getDate();

        const time = timeFormatter.format(date);
        return sameDay ? time : `${dateFormatter.format(date)}, ${time}`;
    }

    function initialOf(name) {
        const value = String(name || '?').trim();
        return value ? value.charAt(0).toUpperCase() : '?';
    }

    function parseMessage(topic, payload) {
        if (typeof topic !== 'string' || !topic.startsWith(MESSAGE_PREFIX)) {
            return null;
        }

        let data;
        try {
            data = JSON.parse(payload.toString());
        } catch {
            return null;
        }

        if (!data || data.v !== 1 || typeof data.name !== 'string' || typeof data.text !== 'string') {
            return null;
        }

        const text = data.text.slice(0, MAX_TEXT);
        if (!text.trim()) return null;

        const topicId = topic.slice(MESSAGE_PREFIX.length);
        const timestamp = Number(data.ts);
        const createdAt = Number.isFinite(timestamp) && timestamp > 0
            ? new Date(timestamp).toISOString()
            : new Date().toISOString();

        let replyTo = null;
        if (data.replyTo && typeof data.replyTo === 'object' && typeof data.replyTo.id === 'string') {
            const replyId = data.replyTo.id.trim().slice(0, 160);
            if (replyId) {
                replyTo = {
                    id: replyId,
                    name: typeof data.replyTo.name === 'string'
                        ? (data.replyTo.name.trim().slice(0, MAX_NAME) || 'гость')
                        : 'гость',
                    text: typeof data.replyTo.text === 'string'
                        ? data.replyTo.text.slice(0, MAX_REPLY_TEXT)
                        : ''
                };
            }
        }

        return {
            id: String(data.id || topicId || `msg-${Date.now()}`),
            name: data.name.trim().slice(0, MAX_NAME) || 'гость',
            text,
            clientId: typeof data.clientId === 'string' ? data.clientId.slice(0, 80) : '',
            createdAt,
            replyTo
        };
    }

    function createMessageNode(message) {
        const own = message.clientId && message.clientId === clientId;

        const row = document.createElement('article');
        row.className = `message${own ? ' message--own' : ''}`;
        row.dataset.id = String(message.id);
        row.dataset.time = String(new Date(message.createdAt).getTime() || 0);

        const avatar = document.createElement('span');
        avatar.className = 'message__avatar';
        avatar.setAttribute('aria-hidden', 'true');
        avatar.textContent = initialOf(message.name);

        const body = document.createElement('div');
        body.className = 'message__body';

        const meta = document.createElement('div');
        meta.className = 'message__meta';

        const name = document.createElement('span');
        name.className = 'message__name';
        name.textContent = message.name || 'гость';

        const time = document.createElement('time');
        time.className = 'message__time';
        time.dateTime = message.createdAt || '';
        time.textContent = formatTime(message.createdAt);

        const bubble = document.createElement('div');
        bubble.className = 'message__bubble';

        if (message.replyTo) {
            const quote = document.createElement('button');
            quote.type = 'button';
            quote.className = 'message__reply-quote';
            quote.dataset.replyTarget = message.replyTo.id;

            const quoteAuthor = document.createElement('span');
            quoteAuthor.className = 'message__reply-author';
            quoteAuthor.textContent = message.replyTo.name || 'гость';

            quote.append(quoteAuthor);

            if (message.replyTo.text) {
                const quoteText = document.createElement('span');
                quoteText.className = 'message__reply-text';
                quoteText.textContent = message.replyTo.text;
                quote.append(quoteText);
            }

            bubble.append(quote);
        }

        const text = document.createElement('span');
        text.className = 'message__text';
        text.textContent = message.text || '';
        bubble.append(text);

        const reactionList = document.createElement('div');
        reactionList.className = 'message__reactions';
        reactionList.hidden = true;

        const actions = document.createElement('div');
        actions.className = 'message__actions';

        const replyButton = document.createElement('button');
        replyButton.type = 'button';
        replyButton.className = 'message__action';
        replyButton.dataset.messageAction = 'reply';
        replyButton.dataset.messageId = String(message.id);
        replyButton.setAttribute('aria-label', 'Ответить на сообщение');
        replyButton.title = 'Ответить';
        replyButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/></svg>';

        const reactButton = document.createElement('button');
        reactButton.type = 'button';
        reactButton.className = 'message__action';
        reactButton.dataset.messageAction = 'react';
        reactButton.dataset.messageId = String(message.id);
        reactButton.setAttribute('aria-label', 'Поставить реакцию');
        reactButton.title = 'Реакция';
        reactButton.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>';

        actions.append(replyButton, reactButton);

        const picker = document.createElement('div');
        picker.className = 'message__picker';
        picker.hidden = true;

        for (const emoji of REACTION_EMOJIS) {
            const emojiButton = document.createElement('button');
            emojiButton.type = 'button';
            emojiButton.className = 'message__picker-emoji';
            emojiButton.dataset.reactionEmoji = emoji;
            emojiButton.dataset.messageId = String(message.id);
            emojiButton.setAttribute('aria-label', `Реакция ${emoji}`);
            emojiButton.setAttribute('aria-pressed', 'false');
            emojiButton.textContent = emoji;
            picker.append(emojiButton);
        }

        meta.append(name, time);
        body.append(meta, bubble, reactionList, actions, picker);
        row.append(avatar, body);

        return row;
    }

    function findMessageNode(messageId) {
        const wanted = String(messageId);
        for (const node of elements.messages.querySelectorAll('.message')) {
            if (node.dataset.id === wanted) return node;
        }
        return null;
    }

    function syncReactionPicker(row, messageId) {
        if (!row) return;
        const picker = row.querySelector('.message__picker');
        if (!picker) return;

        const per = reactions.get(String(messageId));
        const ownReaction = per ? (per.get(clientId) || '') : '';

        for (const button of picker.querySelectorAll('.message__picker-emoji')) {
            const emoji = button.dataset.reactionEmoji;
            const active = emoji === ownReaction;
            button.classList.toggle('message__picker-emoji--active', active);
            button.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
    }

    function renderReactions(row, messageId) {
        if (!row) return;
        const list = row.querySelector('.message__reactions');
        if (!list) return;

        const per = reactions.get(String(messageId));
        const counts = new Map();
        let ownReaction = '';

        if (per) {
            for (const [reactorId, emoji] of per.entries()) {
                counts.set(emoji, (counts.get(emoji) || 0) + 1);
                if (reactorId === clientId) ownReaction = emoji;
            }
        }

        const fragment = document.createDocumentFragment();
        for (const emoji of REACTION_EMOJIS) {
            const count = counts.get(emoji) || 0;
            if (!count) continue;

            const button = document.createElement('button');
            button.type = 'button';
            button.className = `message__reaction${emoji === ownReaction ? ' message__reaction--own' : ''}`;
            button.dataset.reactionEmoji = emoji;
            button.dataset.messageId = String(messageId);
            button.setAttribute('aria-pressed', emoji === ownReaction ? 'true' : 'false');
            button.setAttribute('aria-label', `${emoji}: ${count}`);
            button.title = emoji === ownReaction ? 'Убрать реакцию' : 'Поставить реакцию';

            const glyph = document.createElement('span');
            glyph.className = 'message__reaction-emoji';
            glyph.textContent = emoji;

            const countLabel = document.createElement('span');
            countLabel.className = 'message__reaction-count';
            countLabel.textContent = String(count);

            button.append(glyph, countLabel);
            fragment.append(button);
        }

        list.replaceChildren(fragment);
        list.hidden = list.childElementCount === 0;
        syncReactionPicker(row, messageId);
    }

    function parseReaction(topic, payload) {
        if (!REACTION_PREFIX || typeof topic !== 'string' || !topic.startsWith(REACTION_PREFIX)) {
            return null;
        }

        const rest = topic.slice(REACTION_PREFIX.length);
        const parts = rest.split('/');
        if (parts.length !== 2) return null;

        let messageId;
        let reactorId;
        try {
            messageId = decodeURIComponent(parts[0]);
            reactorId = decodeURIComponent(parts[1]);
        } catch {
            return null;
        }
        if (!messageId || !reactorId) return null;

        const raw = payload ? payload.toString() : '';
        if (!raw) {
            return { messageId, reactorId, emoji: '' };
        }

        let data;
        try {
            data = JSON.parse(raw);
        } catch {
            return null;
        }
        if (!data || typeof data.reaction !== 'string' || !REACTION_EMOJIS.includes(data.reaction)) {
            return null;
        }

        return { messageId, reactorId, emoji: data.reaction };
    }

    function applyReactionState(messageId, reactorId, emoji) {
        const key = String(messageId);
        let per = reactions.get(key);

        if (!emoji) {
            if (!per) return;
            per.delete(reactorId);
            if (!per.size) reactions.delete(key);
        } else {
            if (!per) {
                per = new Map();
                reactions.set(key, per);
            }
            per.set(reactorId, emoji);
        }

        renderReactions(findMessageNode(key), key);
    }

    function handleIncomingReaction(topic, payload) {
        const reaction = parseReaction(topic, payload);
        if (!reaction) return;
        applyReactionState(reaction.messageId, reaction.reactorId, reaction.emoji);
    }

    function syncReplyPreview() {
        if (!elements.replyPreview) return;
        if (!replyingTo) {
            elements.replyPreview.hidden = true;
            if (elements.replyAuthor) elements.replyAuthor.textContent = '';
            if (elements.replyText) elements.replyText.textContent = '';
            return;
        }

        if (elements.replyAuthor) elements.replyAuthor.textContent = replyingTo.name || 'гость';
        if (elements.replyText) {
            const snippet = String(replyingTo.text || '').replace(/\s+/g, ' ').trim();
            elements.replyText.textContent = snippet.length > 120 ? `${snippet.slice(0, 117)}…` : snippet;
        }
        elements.replyPreview.hidden = false;
    }

    function startReply(messageId) {
        const message = messagesById.get(String(messageId));
        if (!message) return;
        replyingTo = {
            id: String(message.id),
            name: message.name || 'гость',
            text: message.text || ''
        };
        syncReplyPreview();
        if (elements.messageInput) {
            elements.messageInput.focus();
        }
    }

    function clearReply() {
        replyingTo = null;
        syncReplyPreview();
    }

    function insertMessage(message) {
        if (!message || !message.id || seen.has(String(message.id))) {
            return false;
        }

        seen.add(String(message.id));
        messagesById.set(String(message.id), message);
        const node = createMessageNode(message);
        const messageTime = Number(node.dataset.time) || 0;

        let inserted = false;
        for (const existing of elements.messages.querySelectorAll('.message')) {
            const existingTime = Number(existing.dataset.time) || 0;
            if (existingTime > messageTime) {
                elements.messages.insertBefore(node, existing);
                inserted = true;
                break;
            }
        }
        if (!inserted) {
            elements.messages.appendChild(node);
        }

        renderReactions(node, String(message.id));

        if (elements.emptyState) {
            elements.emptyState.hidden = true;
        }

        return true;
    }

    function isNearBottom() {
        const el = elements.messages;
        return el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    }

    function scrollToBottom(smooth) {
        const el = elements.messages;
        el.scrollTo({
            top: el.scrollHeight,
            behavior: smooth ? 'smooth' : 'auto'
        });
    }

    function receiveMessage(message, forceScroll) {
        if (!message) return false;
        const near = isNearBottom();
        const own = message.clientId === clientId;
        const inserted = insertMessage(message);
        if (inserted) {
            if (forceScroll || near || own) {
                requestAnimationFrame(() => scrollToBottom(true));
            }
        }
        return inserted;
    }

    function handleIncoming(topic, payload, retained) {
        if (REACTION_PREFIX && typeof topic === 'string' && topic.startsWith(REACTION_PREFIX)) {
            handleIncomingReaction(topic, payload);
            return;
        }

        const message = parseMessage(topic, payload);
        if (!message) return;

        const inserted = receiveMessage(message, false);
        if (inserted && shouldShowNotification(message, retained)) {
            showSystemNotification(message);
        }
    }

    function closeClient() {
        if (client) {
            const oldClient = client;
            client = null;
            try {
                oldClient.end(true);
            } catch {
                // Ignore shutdown errors.
            }
        }
    }

    function connect() {
        closeClient();
        setStatus('connecting', 'подключение…');
        showError('');

        if (!window.mqtt || typeof window.mqtt.connect !== 'function') {
            setStatus('error', 'нет связи');
            showError('Не удалось загрузить модуль чата. Обнови страницу.');
            return;
        }

        let nextClient;
        try {
            nextClient = window.mqtt.connect(BROKER_URL, {
                clientId: createMqttClientId(),
                clean: true,
                protocolVersion: 5,
                reconnectPeriod: 3000,
                connectTimeout: 10000,
                keepalive: 30
            });
        } catch {
            setStatus('error', 'нет связи');
            showError('Не удалось подключиться к чату. Проверь соединение.');
            return;
        }

        client = nextClient;

        nextClient.on('connect', () => {
            if (client !== nextClient) return;
            setStatus('connecting', 'подключение…');
            nextClient.subscribe([SUBSCRIBE_TOPIC, SUBSCRIBE_REACTION_TOPIC], { qos: 1 }, (error) => {
                if (client !== nextClient) return;
                if (error) {
                    setStatus('error', 'нет связи');
                    showError('Не удалось подключиться к чату. Проверь соединение.');
                    return;
                }
                setStatus('connected', 'в сети');
                showError('');
            });
        });

        nextClient.on('reconnect', () => {
            if (client !== nextClient) return;
            setStatus('reconnecting', 'переподключение…');
        });

        nextClient.on('offline', () => {
            if (client !== nextClient) return;
            setStatus('reconnecting', 'переподключение…');
        });

        nextClient.on('close', () => {
            if (client !== nextClient) return;
            setStatus('reconnecting', 'переподключение…');
        });

        nextClient.on('error', () => {
            if (client !== nextClient) return;
            setStatus('error', 'нет связи');
            showError('Нет связи с чатом. Проверь соединение.');
        });

        nextClient.on('message', (topic, payload, packet) => {
            if (client !== nextClient) return;
            handleIncoming(topic, payload, Boolean(packet && packet.retain));
        });
    }

    function refresh() {
        if (!client || !client.connected) {
            connect();
            return;
        }

        const activeClient = client;
        setStatus('connecting', 'обновление…');
        showError('');

        activeClient.unsubscribe([SUBSCRIBE_TOPIC, SUBSCRIBE_REACTION_TOPIC], () => {
            if (client !== activeClient) return;
            activeClient.subscribe([SUBSCRIBE_TOPIC, SUBSCRIBE_REACTION_TOPIC], { qos: 1 }, (error) => {
                if (client !== activeClient) return;
                if (error) {
                    setStatus('error', 'нет связи');
                    showError('Не удалось загрузить сообщения. Проверь соединение.');
                    return;
                }
                setStatus('connected', 'в сети');
            });
        });
    }

    function updateCharCount() {
        if (!elements.charCount) return;
        elements.charCount.textContent = `${elements.messageInput.value.length} / ${MAX_TEXT}`;
    }

    function resizeInput() {
        const input = elements.messageInput;
        input.style.height = 'auto';
        input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    }

    function publishMessage(topic, payload, withExpiry = true) {
        return new Promise((resolve, reject) => {
            if (!client || !client.connected) {
                reject(new Error('Нет соединения с чатом. Подожди секунду и попробуй снова.'));
                return;
            }

            let settled = false;
            const timer = window.setTimeout(() => {
                if (settled) return;
                settled = true;
                reject(new Error('Чат не ответил. Попробуй ещё раз.'));
            }, 10000);

            const options = { qos: 1, retain: true };
            if (withExpiry) {
                options.properties = { messageExpiryInterval: HISTORY_TTL_SECONDS };
            }

            try {
                client.publish(
                    topic,
                    payload,
                    options,
                    (error) => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        if (error) reject(error);
                        else resolve();
                    }
                );
            } catch (error) {
                clearTimeout(timer);
                settled = true;
                reject(error);
            }
        });
    }

    async function toggleReaction(messageId, emoji) {
        const id = String(messageId);
        if (!REACTION_PREFIX || !REACTION_EMOJIS.includes(emoji)) return;

        if (!client || !client.connected) {
            showError('Нет соединения с чатом. Подожди секунду и попробуй снова.');
            return;
        }

        if (reactionPending.has(id)) return;
        reactionPending.add(id);

        const per = reactions.get(id);
        const previous = per ? (per.get(clientId) || '') : '';
        const next = previous === emoji ? '' : emoji;
        const topic = `${REACTION_PREFIX}${encodeURIComponent(id)}/${encodeURIComponent(clientId)}`;

        applyReactionState(id, clientId, next);

        try {
            const payload = next
                ? JSON.stringify({ v: 1, msgId: id, clientId, reaction: next, ts: Date.now() })
                : new Uint8Array(0);
            await publishMessage(topic, payload, Boolean(next));
            showError('');
        } catch (error) {
            applyReactionState(id, clientId, previous);
            showError('Не удалось поставить реакцию. Попробуй ещё раз.');
        } finally {
            reactionPending.delete(id);
        }
    }

    async function sendMessage() {
        if (sending) return;

        const text = elements.messageInput.value.trim();
        if (!text) {
            showError('Напиши сообщение.');
            elements.messageInput.focus();
            return;
        }

        if (!TOPIC_PREFIX) {
            showError('Чат не настроен: укажи topicPrefix в messenger/config.js.');
            return;
        }

        if (!client || !client.connected) {
            showError('Нет соединения с чатом. Подожди секунду и попробуй снова.');
            return;
        }

        const name = (elements.nameInput.value || '').trim().slice(0, MAX_NAME);
        writeStorage(STORAGE_NAME, name);

        const id = createMessageId();
        const topic = `${MESSAGE_PREFIX}${id}`;
        const payload = {
            v: 1,
            id,
            name,
            text,
            clientId,
            ts: Date.now()
        };

        if (replyingTo) {
            payload.replyTo = {
                id: replyingTo.id,
                name: replyingTo.name,
                text: String(replyingTo.text || '').slice(0, MAX_REPLY_TEXT)
            };
        }

        const serialized = JSON.stringify(payload);

        sending = true;
        elements.sendButton.disabled = true;
        showError('');

        try {
            await publishMessage(topic, serialized);
            elements.messageInput.value = '';
            updateCharCount();
            resizeInput();
            clearReply();
            const message = parseMessage(topic, serialized);
            if (message) receiveMessage(message, true);
        } catch (error) {
            showError(error && error.message ? error.message : 'Не удалось отправить. Попробуй ещё раз.');
        } finally {
            sending = false;
            elements.sendButton.disabled = false;
            elements.messageInput.focus();
        }
    }

    function initialize() {
        const savedName = readStorage(STORAGE_NAME, '');
        if (elements.nameInput) {
            elements.nameInput.value = savedName;
        }

        updateCharCount();
        resizeInput();

        if (!TOPIC_PREFIX) {
            setStatus('error', 'чат не настроен');
            showError('Укажи topicPrefix в messenger/config.js.');
            return;
        }

        elements.composer.addEventListener('submit', (event) => {
            event.preventDefault();
            sendMessage();
        });

        if (elements.replyCancel) {
            elements.replyCancel.addEventListener('click', () => {
                clearReply();
                if (elements.messageInput) elements.messageInput.focus();
            });
        }

        elements.messages.addEventListener('click', (event) => {
            const actionButton = event.target.closest('[data-message-action]');
            if (actionButton) {
                const messageId = actionButton.dataset.messageId;
                const action = actionButton.dataset.messageAction;
                const row = actionButton.closest('.message');

                for (const picker of elements.messages.querySelectorAll('.message__picker:not([hidden])')) {
                    picker.hidden = true;
                }

                if (action === 'reply') {
                    startReply(messageId);
                    return;
                }

                if (action === 'react' && row) {
                    const picker = row.querySelector('.message__picker');
                    if (picker) {
                        picker.hidden = !picker.hidden;
                        if (!picker.hidden) syncReactionPicker(row, row.dataset.id);
                    }
                }
                return;
            }

            const emojiButton = event.target.closest('[data-reaction-emoji]');
            if (emojiButton) {
                const messageId = emojiButton.dataset.messageId
                    || (emojiButton.closest('.message') ? emojiButton.closest('.message').dataset.id : '');
                if (messageId) {
                    toggleReaction(messageId, emojiButton.dataset.reactionEmoji);
                }
                const picker = emojiButton.closest('.message__picker');
                if (picker) picker.hidden = true;
                return;
            }

            const replyQuote = event.target.closest('[data-reply-target]');
            if (replyQuote) {
                const target = findMessageNode(replyQuote.dataset.replyTarget);
                if (target) {
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    target.classList.remove('message--highlight');
                    void target.offsetWidth;
                    target.classList.add('message--highlight');
                    window.setTimeout(() => target.classList.remove('message--highlight'), 1400);
                }
            }
        });

        document.addEventListener('click', (event) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            if (target.closest('.message__picker') || target.closest('[data-message-action="react"]')) {
                return;
            }
            for (const picker of elements.messages.querySelectorAll('.message__picker:not([hidden])')) {
                picker.hidden = true;
            }
        });

        syncReplyPreview();

        elements.messageInput.addEventListener('input', () => {
            updateCharCount();
            resizeInput();
            if (elements.composerError && elements.composerError.textContent) {
                showError('');
            }
        });

        elements.messageInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                sendMessage();
            }
        });

        if (elements.nameInput) {
            elements.nameInput.addEventListener('change', () => {
                writeStorage(STORAGE_NAME, (elements.nameInput.value || '').trim().slice(0, MAX_NAME));
            });
        }

        if (elements.refreshButton) {
            elements.refreshButton.addEventListener('click', refresh);
        }

        if (elements.notifyButton) {
            elements.notifyButton.addEventListener('click', toggleNotifications);
        }

        syncNotifyButton();
        if (notificationsEnabled && notificationsSupported() && window.Notification.permission === 'granted') {
            registerNotificationWorker();
        }
        window.addEventListener('focus', syncNotifyButton);
        document.addEventListener('visibilitychange', syncNotifyButton);

        connect();
    }

    initialize();
})();
