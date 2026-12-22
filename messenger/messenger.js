// ============================================
// mini messenger — frontend
// Works with qwertyiisme-messenger-backend (REST + SSE)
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

    const params = new URLSearchParams(window.location.search);

    function resolveApiBase() {
        const override = (params.get('api') || '').trim();
        if (override && /^https?:\/\//i.test(override)) {
            return override.replace(/\/+$/, '');
        }

        const configured = (config.apiBase || '').trim();
        if (configured) return configured.replace(/\/+$/, '');

        const host = window.location.hostname;
        const isLocal = host === 'localhost'
            || host === '127.0.0.1'
            || host === '[::1]'
            || /^192\.168\./.test(host)
            || /^10\./.test(host)
            || /^172\.(1[6-9]|2\d|3[01])\./.test(host);

        if (isLocal) {
            const scheme = window.location.protocol === 'https:' ? 'https' : 'http';
            return `${scheme}://${host}:8787`;
        }

        return '';
    }

    const API_BASE = resolveApiBase();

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

    const clientId = readStorage(STORAGE_CLIENT, '') || createClientId();
    writeStorage(STORAGE_CLIENT, clientId);

    const seen = new Set();
    let latestId = 0;
    let eventSource = null;
    let reconnectTimer = 0;
    let sending = false;
    let historyLoaded = false;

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

    function createMessageNode(message) {
        const own = message.clientId && message.clientId === clientId;

        const row = document.createElement('article');
        row.className = `message${own ? ' message--own' : ''}`;
        row.dataset.id = String(message.id);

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
        if (!message || !Number.isSafeInteger(message.id) || seen.has(message.id)) {
            return false;
        }

        seen.add(message.id);
        latestId = Math.max(latestId, message.id);

        const node = createMessageNode(message);
        const existing = elements.messages.querySelectorAll('.message');
        let next = null;

        for (const item of existing) {
            if (Number(item.dataset.id) > message.id) {
                next = item;
                break;
            }
        }

        elements.messages.insertBefore(node, next);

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
        const near = isNearBottom();
        const own = message && message.clientId === clientId;
        if (insertMessage(message)) {
            if (forceScroll || near || own) {
                requestAnimationFrame(() => scrollToBottom(true));
            }
        }
    }

    async function loadHistory(options) {
        const settings = options || {};
        const response = await fetch(`${API_BASE}/api/messages?limit=200`, {
            headers: { Accept: 'application/json' },
            cache: 'no-store'
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        const list = Array.isArray(data.messages) ? data.messages : [];
        for (const message of list) {
            insertMessage(message);
        }
        if (Number.isSafeInteger(data.latestId)) {
            latestId = Math.max(latestId, data.latestId);
        }

        historyLoaded = true;
        if (!settings.keepScroll) {
            requestAnimationFrame(() => scrollToBottom(false));
        }
    }

    function closeStream() {
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = 0;
        }
        if (eventSource) {
            eventSource.close();
            eventSource = null;
        }
    }

    function connectStream() {
        closeStream();

        if (!API_BASE) return;

        setStatus('connecting', 'подключение…');
        const source = new EventSource(`${API_BASE}/api/stream?since=${latestId}`);
        eventSource = source;

        source.onopen = () => {
            if (eventSource !== source) return;
            setStatus('connected', 'в сети');
        };

        source.addEventListener('hello', (event) => {
            if (eventSource !== source) return;
            try {
                const data = JSON.parse(event.data);
                const list = Array.isArray(data.messages) ? data.messages : [];
                for (const message of list) {
                    insertMessage(message);
                }
                if (Number.isSafeInteger(data.latestId)) {
                    latestId = Math.max(latestId, data.latestId);
                }
                if (list.length > 0) {
                    requestAnimationFrame(() => scrollToBottom(false));
                }
                setStatus('connected', 'в сети');
                showError('');
            } catch {
                setStatus('error', 'ошибка данных');
            }
        });

        source.addEventListener('message', (event) => {
            if (eventSource !== source) return;
            try {
                receiveMessage(JSON.parse(event.data), false);
            } catch {
                // Ignore a malformed event and keep the stream alive.
            }
        });

        source.onerror = () => {
            if (eventSource !== source) return;
            setStatus('reconnecting', 'переподключение…');

            if (source.readyState === EventSource.CLOSED) {
                source.close();
                eventSource = null;
                reconnectTimer = window.setTimeout(connectStream, 3000);
            }
        };
    }

    async function refresh() {
        if (!API_BASE) return;

        setStatus('connecting', 'обновление…');
        showError('');

        try {
            await loadHistory({ keepScroll: true });
            if (!eventSource || eventSource.readyState === EventSource.CLOSED) {
                connectStream();
            } else {
                setStatus('connected', 'в сети');
            }
        } catch {
            setStatus('error', 'нет связи');
            showError('Не удалось загрузить сообщения. Проверь, что backend запущен.');
        }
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

    async function sendMessage() {
        if (sending) return;

        const text = elements.messageInput.value.trim();
        if (!text) {
            showError('Напиши сообщение.');
            elements.messageInput.focus();
            return;
        }

        if (!API_BASE) {
            showError('Backend не настроен. Укажи apiBase в messenger/config.js.');
            return;
        }

        const name = (elements.nameInput.value || '').trim().slice(0, MAX_NAME);
        writeStorage(STORAGE_NAME, name);

        sending = true;
        elements.sendButton.disabled = true;
        showError('');

        try {
            const response = await fetch(`${API_BASE}/api/messages`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'application/json'
                },
                body: JSON.stringify({ name, text, clientId })
            });

            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                if (response.status === 429) {
                    const wait = Number(data.retryAfter) || 1;
                    throw new Error(`Слишком часто. Попробуй через ${wait} с.`);
                }
                throw new Error(data.message || `Не удалось отправить (HTTP ${response.status}).`);
            }

            elements.messageInput.value = '';
            updateCharCount();
            resizeInput();
            receiveMessage(data, true);
        } catch (error) {
            showError(error.message || 'Ошибка сети. Попробуй ещё раз.');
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

        if (!API_BASE) {
            setStatus('error', 'backend не настроен');
            showError('Укажи apiBase в messenger/config.js — иначе фронтенд не знает, куда отправлять сообщения.');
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

        setStatus('connecting', 'подключение…');

        loadHistory()
            .then(() => {
                connectStream();
            })
            .catch(() => {
                setStatus('error', 'нет связи');
                showError('Backend недоступен. Проверь, что он запущен на порту 8787.');
                connectStream();
            });
    }

    initialize();
})();
