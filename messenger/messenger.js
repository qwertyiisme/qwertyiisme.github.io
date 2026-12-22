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
        messages: document.getElementById('messages'),
        emptyState: document.getElementById('emptyState'),
        composer: document.getElementById('composer'),
        nameInput: document.getElementById('nameInput'),
        messageInput: document.getElementById('messageInput'),
        sendButton: document.getElementById('sendButton'),
        charCount: document.getElementById('charCount'),
        composerHint: document.getElementById('composerHint'),
        composerError: document.getElementById('composerError')
    };

    if (!elements.messages || !elements.composer || !elements.messageInput) return;

    const STORAGE_NAME = 'qwertyiisme-messenger-name';
    const STORAGE_CLIENT = 'qwertyiisme-messenger-client';
    const MAX_TEXT = 1000;
    const MAX_NAME = 32;

    const BROKER_URL = String(config.brokerUrl || 'wss://broker.hivemq.com:8884/mqtt').trim();
    const TOPIC_PREFIX = String(config.topicPrefix || '').trim().replace(/^\/+|\/+$/g, '');
    const MESSAGE_PREFIX = TOPIC_PREFIX ? `${TOPIC_PREFIX}/msg/` : '';
    const SUBSCRIBE_TOPIC = TOPIC_PREFIX ? `${TOPIC_PREFIX}/msg/+` : '';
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
    let client = null;
    let sending = false;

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

        return {
            id: String(data.id || topicId || `msg-${Date.now()}`),
            name: data.name.trim().slice(0, MAX_NAME) || 'гость',
            text,
            clientId: typeof data.clientId === 'string' ? data.clientId.slice(0, 80) : '',
            createdAt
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
        bubble.textContent = message.text || '';

        meta.append(name, time);
        body.append(meta, bubble);
        row.append(avatar, body);

        return row;
    }

    function insertMessage(message) {
        if (!message || !message.id || seen.has(String(message.id))) {
            return false;
        }

        seen.add(String(message.id));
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
        if (!message) return;
        const near = isNearBottom();
        const own = message.clientId === clientId;
        if (insertMessage(message)) {
            if (forceScroll || near || own) {
                requestAnimationFrame(() => scrollToBottom(true));
            }
        }
    }

    function handleIncoming(topic, payload) {
        const message = parseMessage(topic, payload);
        if (message) receiveMessage(message, false);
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
            nextClient.subscribe(SUBSCRIBE_TOPIC, { qos: 1 }, (error) => {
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

        nextClient.on('message', (topic, payload) => {
            if (client !== nextClient) return;
            handleIncoming(topic, payload);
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

        activeClient.unsubscribe(SUBSCRIBE_TOPIC, () => {
            if (client !== activeClient) return;
            activeClient.subscribe(SUBSCRIBE_TOPIC, { qos: 1 }, (error) => {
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

    function publishMessage(topic, payload) {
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

            try {
                client.publish(
                    topic,
                    payload,
                    {
                        qos: 1,
                        retain: true,
                        properties: { messageExpiryInterval: HISTORY_TTL_SECONDS }
                    },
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

        sending = true;
        elements.sendButton.disabled = true;
        showError('');

        try {
            await publishMessage(topic, JSON.stringify(payload));
            elements.messageInput.value = '';
            updateCharCount();
            resizeInput();
            const message = parseMessage(topic, JSON.stringify(payload));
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

        connect();
    }

    initialize();
})();
