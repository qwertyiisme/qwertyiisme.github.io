// ============================================
// qwertyiisme — background canvas
// ============================================

(function () {
    'use strict';

    const shell = document.getElementById('shaderShell');
    const canvas = document.getElementById('bgCanvas');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (shell) {
        shell.dataset.ready = 'true';
        shell.dataset.armed = 'true';
    }

    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
        if (shell) shell.dataset.fallback = 'true';
        return;
    }

    let width = 0;
    let height = 0;
    let dpr = 1;
    let animationFrame = 0;
    let startTime = performance.now();

    const blobs = [
        { x: 0.16, y: 0.32, r: 0.46, color: '63, 214, 192', alpha: 0.16, speed: 0.00015, phase: 0.0 },
        { x: 0.84, y: 0.28, r: 0.42, color: '106, 158, 255', alpha: 0.14, speed: 0.00012, phase: 1.7 },
        { x: 0.58, y: 0.82, r: 0.50, color: '255, 207, 138', alpha: 0.07, speed: 0.00010, phase: 3.1 },
        { x: 0.10, y: 0.88, r: 0.32, color: '127, 231, 212', alpha: 0.09, speed: 0.00018, phase: 4.4 }
    ];

    const GRID = 44;

    function resize() {
        width = window.innerWidth;
        height = window.innerHeight;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(width * dpr));
        canvas.height = Math.max(1, Math.floor(height * dpr));
        canvas.style.width = width + 'px';
        canvas.style.height = height + 'px';
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawDots(time) {
        const driftX = reducedMotion ? 0 : (time * 0.005) % GRID;
        const driftY = reducedMotion ? 0 : (time * 0.0025) % GRID;

        ctx.globalCompositeOperation = 'source-over';

        for (let y = -GRID; y < height + GRID; y += GRID) {
            for (let x = -GRID; x < width + GRID; x += GRID) {
                const px = x + driftX;
                const py = y + driftY;
                const wave = 0.5 + 0.5 * Math.sin((px + py) * 0.012 + time * 0.0009);
                const alpha = 0.035 + wave * 0.085;

                ctx.fillStyle = `rgba(190, 232, 240, ${alpha})`;
                ctx.beginPath();
                ctx.arc(px, py, 1.05, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    function draw(time) {
        const t = time - startTime;

        ctx.clearRect(0, 0, width, height);
        ctx.globalCompositeOperation = 'lighter';

        for (const blob of blobs) {
            const cx = width * (blob.x + Math.sin(t * blob.speed + blob.phase) * 0.07);
            const cy = height * (blob.y + Math.cos(t * blob.speed * 0.8 + blob.phase) * 0.06);
            const radius = Math.max(width, height) * blob.r;

            const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
            gradient.addColorStop(0, `rgba(${blob.color}, ${blob.alpha})`);
            gradient.addColorStop(0.45, `rgba(${blob.color}, ${blob.alpha * 0.35})`);
            gradient.addColorStop(1, `rgba(${blob.color}, 0)`);

            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, width, height);
        }

        drawDots(t);
    }

    function tick(time) {
        draw(time);
        if (!reducedMotion) {
            animationFrame = window.requestAnimationFrame(tick);
        }
    }

    function start() {
        resize();
        startTime = performance.now();
        draw(startTime);
        if (!reducedMotion) {
            cancelAnimationFrame(animationFrame);
            animationFrame = window.requestAnimationFrame(tick);
        }
    }

    start();

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => {
            resize();
            draw(performance.now());
        }, 120);
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            cancelAnimationFrame(animationFrame);
        } else if (!reducedMotion) {
            cancelAnimationFrame(animationFrame);
            animationFrame = window.requestAnimationFrame(tick);
        }
    });
})();

// ============================================
// Vertical slide navigation (TikTok-style)
// ============================================

(function () {
    'use strict';

    const shell = document.querySelector('.shell');
    const slides = Array.from(document.querySelectorAll('.screen'));
    if (!shell || slides.length < 2) return;

    const dots = Array.from(document.querySelectorAll('.slide-dot'));
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let active = 0;
    let wheelLockUntil = 0;
    let scrollTicking = false;

    function slideTop(slide) {
        return slide.getBoundingClientRect().top - shell.getBoundingClientRect().top + shell.scrollTop;
    }

    function renderDots() {
        dots.forEach((dot, index) => {
            const isActive = index === active;
            dot.classList.toggle('is-active', isActive);
            if (isActive) {
                dot.setAttribute('aria-current', 'true');
            } else {
                dot.removeAttribute('aria-current');
            }
        });
    }

    function setActive(index) {
        if (index === active) return;
        active = index;
        renderDots();
    }

    function goTo(index) {
        const target = Math.max(0, Math.min(slides.length - 1, index));
        if (target === active && Math.abs(shell.scrollTop - slideTop(slides[target])) < 2) return;
        active = target;
        renderDots();
        shell.scrollTo({
            top: slideTop(slides[target]),
            behavior: reducedMotion ? 'auto' : 'smooth'
        });
    }

    function updateActiveFromScroll() {
        const top = shell.scrollTop;
        let best = 0;
        let bestDistance = Infinity;

        slides.forEach((slide, index) => {
            const distance = Math.abs(slideTop(slide) - top);
            if (distance < bestDistance) {
                bestDistance = distance;
                best = index;
            }
        });

        if (top + shell.clientHeight >= shell.scrollHeight - 2) {
            best = slides.length - 1;
        }

        setActive(best);
    }

    shell.addEventListener('scroll', () => {
        if (scrollTicking) return;
        scrollTicking = true;
        window.requestAnimationFrame(() => {
            scrollTicking = false;
            updateActiveFromScroll();
        });
    }, { passive: true });

    dots.forEach((dot) => {
        dot.addEventListener('click', () => {
            const index = Number(dot.dataset.slide);
            if (!Number.isNaN(index)) goTo(index);
        });
    });

    shell.addEventListener('wheel', (event) => {
        if (Math.abs(event.deltaY) < 4) return;

        const direction = event.deltaY > 0 ? 1 : -1;
        const currentSlide = slides[active];
        const currentTop = slideTop(currentSlide);
        const currentBottom = currentTop + currentSlide.offsetHeight;
        const viewTop = shell.scrollTop;
        const viewBottom = viewTop + shell.clientHeight;
        const tallerThanViewport = currentSlide.offsetHeight > shell.clientHeight + 2;

        // Let a tall slide scroll inside itself before flipping to the next one.
        const canScrollInside = tallerThanViewport && (
            (direction > 0 && viewBottom < currentBottom - 2) ||
            (direction < 0 && viewTop > currentTop + 2)
        );
        if (canScrollInside) return;

        const next = active + direction;
        if (next < 0 || next >= slides.length) return;

        event.preventDefault();
        const now = performance.now();
        if (now < wheelLockUntil) return;
        wheelLockUntil = now + 750;
        goTo(next);
    }, { passive: false });

    window.addEventListener('keydown', (event) => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
        const tag = (event.target && event.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

        if (event.key === 'ArrowDown' || event.key === 'PageDown') {
            event.preventDefault();
            goTo(active + 1);
        } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
            event.preventDefault();
            goTo(active - 1);
        } else if (event.key === 'Home') {
            event.preventDefault();
            goTo(0);
        } else if (event.key === 'End') {
            event.preventDefault();
            goTo(slides.length - 1);
        }
    });

    document.querySelectorAll('a[href^="#"]').forEach((link) => {
        link.addEventListener('click', (event) => {
            const id = link.getAttribute('href').slice(1);
            const target = document.getElementById(id);
            const index = slides.indexOf(target);
            if (index !== -1) {
                event.preventDefault();
                goTo(index);
            }
        });
    });

    updateActiveFromScroll();
})();

// ============================================
// Music island + playlist
// ============================================

(function () {
    'use strict';

    const island = document.getElementById('musicIsland');
    const audio = document.getElementById('siteAudio');
    if (!island || !audio) return;

    const tracks = (Array.isArray(window.SITE_PLAYLIST) ? window.SITE_PLAYLIST : [])
        .filter((track) => track && track.src);
    if (!tracks.length) {
        island.hidden = true;
        return;
    }

    const base = island.dataset.base || '';
    const toggle = document.getElementById('musicToggle');
    const cover = document.getElementById('musicCover');
    const title = document.getElementById('musicTitle');
    const artist = document.getElementById('musicArtist');
    const progress = document.getElementById('musicProgress');
    const listToggle = document.getElementById('musicListToggle');
    const playlist = document.getElementById('musicPlaylist');
    const playlistTracks = document.getElementById('musicPlaylistTracks');
    const playlistCount = document.getElementById('musicCount');

    let currentIndex = -1;
    let autoStartPending = false;
    let autoStartArmed = false;
    let musicGate = null;
    let gateHideTimer = 0;
    let gateOpening = false;
    let gateSwipeAt = 0;

    function formatCount(count) {
        const mod100 = count % 100;
        const mod10 = count % 10;
        if (mod100 >= 11 && mod100 <= 14) return count + ' треков';
        if (mod10 === 1) return count + ' трек';
        if (mod10 >= 2 && mod10 <= 4) return count + ' трека';
        return count + ' треков';
    }

    function stopAutoStartListeners() {
        if (!autoStartArmed) return;
        autoStartArmed = false;
        document.removeEventListener('pointerdown', onFirstGesture, true);
        document.removeEventListener('pointerup', onFirstGesture, true);
        document.removeEventListener('touchstart', onFirstGesture, true);
        document.removeEventListener('touchend', onFirstGesture, true);
        document.removeEventListener('wheel', onFirstGesture, true);
        document.removeEventListener('keydown', onFirstGesture, true);
        document.removeEventListener('click', onFirstGesture, true);
    }

    function armAutoStartListeners() {
        if (autoStartArmed || !autoStartPending) return;
        autoStartArmed = true;
        const options = { capture: true, passive: true };
        document.addEventListener('pointerdown', onFirstGesture, options);
        document.addEventListener('pointerup', onFirstGesture, options);
        document.addEventListener('touchstart', onFirstGesture, options);
        document.addEventListener('touchend', onFirstGesture, options);
        document.addEventListener('wheel', onFirstGesture, options);
        document.addEventListener('keydown', onFirstGesture, options);
        document.addEventListener('click', onFirstGesture, options);
    }

    function isPlaybackControl(target) {
        return target instanceof Element && Boolean(target.closest('#musicToggle, #musicGate, .music-playlist__track'));
    }

    function ensureMusicGate() {
        if (musicGate) return musicGate;

        const gate = document.createElement('button');
        gate.type = 'button';
        gate.id = 'musicGate';
        gate.className = 'music-gate';
        gate.hidden = true;
        gate.setAttribute('aria-label', 'Включить музыку и открыть сайт');
        gate.innerHTML = `
            <span class="music-gate__content">
                <span class="music-gate__orb" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11.02-6.86a1 1 0 0 0 0-1.72L9.5 4.28A1 1 0 0 0 8 5.14Z"/>
                    </svg>
                </span>
                <span class="music-gate__hint">нажми, чтобы открыть</span>
            </span>
        `;

        const openGate = () => {
            if (gateOpening) return;
            gateOpening = true;
            const attempt = audio.play();
            if (!attempt || typeof attempt.then !== 'function') {
                gateOpening = false;
                return;
            }
            attempt.then(() => {
                gateOpening = false;
                autoStartPending = false;
                stopAutoStartListeners();
                setPlayingState();
                hideMusicGate();
            }).catch(() => {
                gateOpening = false;
                setPlayingState();
            });
        };

        gate.addEventListener('click', () => {
            if (performance.now() - gateSwipeAt < 350) return;
            openGate();
        });
        gate.addEventListener('wheel', openGate, { passive: true });

        let pointerStart = null;
        gate.addEventListener('pointerdown', (event) => {
            pointerStart = { x: event.clientX, y: event.clientY, type: event.pointerType };
        });
        gate.addEventListener('pointerup', (event) => {
            if (!pointerStart) return;
            const start = pointerStart;
            pointerStart = null;
            if (start.type === 'mouse') return;
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) {
                gateSwipeAt = performance.now();
                openGate();
            }
        });
        gate.addEventListener('pointercancel', () => {
            pointerStart = null;
        });

        let touchStart = null;
        gate.addEventListener('touchstart', (event) => {
            const touch = event.changedTouches[0];
            if (touch) touchStart = { x: touch.clientX, y: touch.clientY };
        }, { passive: true });
        gate.addEventListener('touchend', (event) => {
            if (!touchStart) return;
            const start = touchStart;
            touchStart = null;
            const touch = event.changedTouches[0];
            if (touch && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 12) {
                gateSwipeAt = performance.now();
                openGate();
            }
        }, { passive: true });
        gate.addEventListener('touchcancel', () => {
            touchStart = null;
        }, { passive: true });

        document.body.append(gate);
        musicGate = gate;
        return gate;
    }

    function showMusicGate() {
        if (!autoStartPending) return;
        const gate = ensureMusicGate();
        clearTimeout(gateHideTimer);
        gate.hidden = false;
        gate.classList.remove('is-visible', 'is-leaving');
        void gate.offsetWidth;
        gate.classList.add('is-visible');
    }

    function hideMusicGate() {
        if (!musicGate || musicGate.hidden) return;
        const gate = musicGate;
        clearTimeout(gateHideTimer);
        gate.classList.remove('is-visible');
        gate.classList.add('is-leaving');
        gateHideTimer = setTimeout(() => {
            gate.hidden = true;
            gate.classList.remove('is-leaving');
        }, 750);
    }

    function onFirstGesture(event) {
        if (!autoStartPending) {
            stopAutoStartListeners();
            return;
        }
        const target = event.target;
        if (target instanceof Element && target.closest('#musicGate')) return;
        if (event.type !== 'wheel' && isPlaybackControl(target)) return;
        const attempt = audio.play();
        if (attempt && typeof attempt.then === 'function') {
            attempt.then(() => {
                autoStartPending = false;
                stopAutoStartListeners();
                setPlayingState();
            }).catch(() => {
                setPlayingState();
            });
        }
    }

    function startInitialAutoplay() {
        autoStartPending = true;
        const attempt = audio.play();
        if (!attempt || typeof attempt.then !== 'function') {
            armAutoStartListeners();
            return;
        }
        attempt.then(() => {
            autoStartPending = false;
            stopAutoStartListeners();
            setPlayingState();
        }).catch(() => {
            setPlayingState();
            if (audio.error) return;
            autoStartPending = true;
            armAutoStartListeners();
            showMusicGate();
        });
    }

    function setPlayingState() {
        const isPlaying = !audio.paused && !audio.ended;
        if (isPlaying) {
            autoStartPending = false;
            stopAutoStartListeners();
            hideMusicGate();
        }
        island.classList.toggle('is-playing', isPlaying);
        toggle.setAttribute('aria-pressed', String(isPlaying));
        toggle.setAttribute('aria-label', isPlaying ? 'Поставить на паузу' : 'Включить музыку');
    }

    function updateProgress() {
        const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
        const percent = duration > 0 ? Math.min(100, Math.max(0, (audio.currentTime / duration) * 100)) : 0;
        progress.style.width = percent + '%';
    }

    function renderPlaylist() {
        playlistTracks.replaceChildren();
        playlistCount.textContent = formatCount(tracks.length);

        tracks.forEach((track, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'music-playlist__track' + (index === currentIndex ? ' is-active' : '');
            if (index === currentIndex) button.setAttribute('aria-current', 'true');

            const number = document.createElement('span');
            number.className = 'music-playlist__num';
            number.textContent = String(index + 1).padStart(2, '0');

            const info = document.createElement('span');
            info.className = 'music-playlist__info';

            const name = document.createElement('span');
            name.className = 'music-playlist__name';
            name.textContent = track.title || 'без названия';

            const author = document.createElement('span');
            author.className = 'music-playlist__artist';
            author.textContent = track.artist || 'unknown artist';

            if (track.cover) {
                const artwork = document.createElement('img');
                artwork.className = 'music-playlist__cover';
                artwork.src = base + track.cover;
                artwork.alt = '';
                artwork.loading = 'lazy';
                artwork.decoding = 'async';
                button.append(artwork);
            }

            info.append(name, author);
            button.append(number, info);
            button.addEventListener('click', () => {
                selectTrack(index, true);
                setPlaylistOpen(false);
            });
            playlistTracks.append(button);
        });
    }

    function selectTrack(index, autoplay) {
        currentIndex = (index + tracks.length) % tracks.length;
        const track = tracks[currentIndex];

        audio.pause();
        audio.src = base + track.src;
        audio.loop = tracks.length === 1;
        audio.load();

        title.textContent = track.title || 'без названия';
        artist.textContent = track.artist ? '— ' + track.artist : '';
        if (track.cover) {
            cover.src = base + track.cover;
            cover.hidden = false;
        } else {
            cover.removeAttribute('src');
            cover.hidden = true;
        }
        progress.style.width = '0%';
        renderPlaylist();

        if (autoplay) {
            audio.play().catch(() => {
                setPlayingState();
            });
        }
    }

    function setPlaylistOpen(open) {
        playlist.hidden = !open;
        listToggle.setAttribute('aria-expanded', String(open));
        listToggle.setAttribute('aria-label', open ? 'Закрыть плейлист' : 'Открыть плейлист');
    }

    toggle.addEventListener('click', () => {
        if (audio.paused) {
            audio.play().catch(() => {
                setPlayingState();
            });
        } else {
            audio.pause();
        }
    });

    listToggle.addEventListener('click', () => {
        setPlaylistOpen(playlist.hidden);
    });

    document.addEventListener('click', (event) => {
        if (!playlist.hidden && !island.contains(event.target)) {
            setPlaylistOpen(false);
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !playlist.hidden) {
            setPlaylistOpen(false);
            listToggle.focus();
        }
    });

    audio.addEventListener('play', setPlayingState);
    audio.addEventListener('pause', setPlayingState);
    audio.addEventListener('timeupdate', updateProgress);
    audio.addEventListener('loadedmetadata', updateProgress);
    audio.addEventListener('canplay', () => island.classList.remove('is-error'));
    audio.addEventListener('error', () => {
        island.classList.add('is-error');
        autoStartPending = false;
        stopAutoStartListeners();
        hideMusicGate();
    });
    audio.addEventListener('ended', () => {
        if (tracks.length > 1) {
            selectTrack(currentIndex + 1, true);
        } else {
            audio.currentTime = 0;
            audio.play().catch(() => setPlayingState());
        }
    });

    selectTrack(0, false);
    setPlayingState();
    startInitialAutoplay();
})();

// ============================================
// Hero stack — hidden projects button
// ============================================

(function () {
    'use strict';

    const trigger = document.getElementById('heroStackTrigger');
    const link = document.getElementById('heroSecretProjects');
    if (!trigger || !link) return;

    trigger.addEventListener('click', () => {
        trigger.hidden = true;
        trigger.setAttribute('aria-expanded', 'true');
        link.hidden = false;
        link.focus({ preventScroll: true });
    });
})();
