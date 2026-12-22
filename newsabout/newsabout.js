// ============================================
// newsabout — read-only channel renderer
// ============================================

(function () {
    'use strict';

    const feed = document.getElementById('newsFeed');
    const count = document.getElementById('newsCount');
    const posts = Array.isArray(window.NEWSABOUT_POSTS) ? window.NEWSABOUT_POSTS : [];

    if (!feed) return;

    const formatter = new Intl.DateTimeFormat('ru-RU', {
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });

    function formatDate(value) {
        const date = new Date(`${value}T12:00:00`);
        return Number.isNaN(date.getTime()) ? value : formatter.format(date);
    }

    function pluralizePosts(count) {
        const mod10 = count % 10;
        const mod100 = count % 100;
        if (mod10 === 1 && mod100 !== 11) return 'запись';
        if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'записи';
        return 'записей';
    }

    if (count) {
        count.textContent = `${posts.length} ${pluralizePosts(posts.length)}`;
    }

    if (posts.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'news-empty';
        empty.textContent = 'Пока пусто.';
        feed.appendChild(empty);
        return;
    }

    const sorted = [...posts].sort((a, b) => String(b.date).localeCompare(String(a.date)));

    for (const post of sorted) {
        const article = document.createElement('article');
        article.className = 'news-post';

        const meta = document.createElement('div');
        meta.className = 'news-post__meta';

        const time = document.createElement('time');
        time.dateTime = post.date;
        time.textContent = formatDate(post.date);

        const tag = document.createElement('span');
        tag.className = 'news-post__tag';
        tag.textContent = post.tag || 'update';

        meta.append(time, tag);

        const title = document.createElement('h2');
        title.className = 'news-post__title';
        title.textContent = post.title;

        const text = document.createElement('p');
        text.className = 'news-post__text';
        text.textContent = post.text;

        article.append(meta, title, text);
        feed.appendChild(article);
    }
})();
