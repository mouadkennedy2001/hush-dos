/**
 * ========================================
 *  Doom II Web - Main Controller
 *  ربط كل أزرار الواجهة بمحرك js-dos
 * ========================================
 */

'use strict';

const engine = new DoomEngine();
let selectedWadFile = null;
let uploadedBundleUrl = null;
let uploadedBundleFile = null;
let uploadedFiles = [];
let _starting = false;
let _suppressExitCallback = false;

const $id = (id) => document.getElementById(id);
function bindHandler(id, event, handler) {
    const el = typeof id === 'string' ? $id(id) : id;
    if (el) el.addEventListener(event, handler);
}

/* ================= إشعارات ================= */
let _toastTimer = null;
function toast(message, isError = false) {
    const el = $id('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('error', !!isError);
    el.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
}

/* ================= التنقل والنوافذ ================= */
function showScreen(screenId) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    $id(screenId)?.classList.add('active');
}
function showLoading(show) {
    $id('loading-screen')?.classList.toggle('active', !!show);
}
function showModal(id) { $id(id)?.classList.add('active'); }
function closeModal(id) { $id(id)?.classList.remove('active'); }
function closeAllModals() {
    document.querySelectorAll('.modal.active').forEach((m) => m.classList.remove('active'));
}

/* ================= مزامنة واجهة شريط الأدوات/الحالة ================= */
function syncGameUI(statusText) {
    $id('btn-pause')?.classList.toggle('is-paused', !!engine.isPaused);
    $id('btn-sound')?.classList.toggle('is-muted', !engine.soundEnabled);
    $id('btn-fullscreen')?.classList.toggle('is-fullscreen', !!engine.fullscreenActive);
    const title = engine.currentTitle || 'DOOM II';
    const titleEl = $id('current-game-title');
    if (titleEl) titleEl.textContent = title;
    const statGame = $id('stat-game');
    if (statGame) statGame.textContent = engine.isRunning || engine.currentTitle ? title : '—';
    const statSound = $id('stat-sound');
    if (statSound) statSound.textContent = engine.soundEnabled ? 'يعمل' : 'صامت';
    if (statusText !== undefined) {
        const statStatus = $id('stat-status');
        if (statStatus) statStatus.textContent = statusText;
    }
    const pauseBtn = $id('btn-pause');
    if (pauseBtn) pauseBtn.title = engine.isPaused ? 'استئناف (P)' : 'إيقاف (P)';
}

async function engineExit() {
    _suppressExitCallback = true;
    try {
        await engine.exit();
    } finally {
        setTimeout(() => { _suppressExitCallback = false; }, 400);
    }
    syncGameUI('جاهز');
}

/* ================= تشغيل الألعاب (مسار موحد) ================= */
async function playWithLoader(title, starter) {
    if (_starting) return;
    _starting = true;
    closeAllModals();
    // إظهار شاشة اللعبة أولاً حتى يكون للحاوية حجم حقيقي قبل بدء js-dos
    showScreen('game-screen');
    showLoading(true);
    engine.updateProgress(0);
    engine.updateStatus('تهيئة WebAssembly و DOSBox...');
    syncGameUI('تحميل...');
    if (title) {
        const t = $id('current-game-title');
        if (t) t.textContent = title;
        const sg = $id('stat-game');
        if (sg) sg.textContent = title;
    }
    try {
        await starter();
        showLoading(false);
        syncGameUI('تعمل الآن');
        toast(`بدأت اللعبة: ${engine.currentTitle || title || ''}`);
    } catch (error) {
        showLoading(false);
        const aborted = error?.aborted || error?.name === 'AbortError' ||
            /إلغاء/.test(error?.message || '');
        if (aborted) {
            syncGameUI('جاهز');
            showScreen('splash-screen');
            toast('تم إلغاء التحميل');
            return;
        }
        console.error('خطأ أثناء بدء اللعبة:', error);
        syncGameUI('خطأ');
        showScreen('splash-screen');
        toast('حدث خطأ أثناء بدء اللعبة: ' + (error?.message || error), true);
    } finally {
        _starting = false;
    }
}

function startDoom2() {
    return playWithLoader('DOOM II', () => engine.startGame());
}
function startBundle(url, title) {
    return playWithLoader(title, () => engine.startBundle(url, title));
}
function startUploadedFiles(files, exeName, title) {
    return playWithLoader(title, () => engine.startFiles(files, exeName, title));
}
/* ================= معالجات الأزرار ================= */
function handlePause() {
    if (!engine.isRunning) { toast('اللعبة غير تعمل الآن'); return; }
    const paused = engine.togglePause();
    syncGameUI(paused ? 'متوقفة مؤقتاً' : 'تعمل الآن');
    toast(paused ? 'تم الإيقاف مؤقتاً' : 'تم الاستئناف');
}

function handleSound() {
    const enabled = engine.toggleSound();
    syncGameUI();
    toast(enabled ? 'الصوت يعمل' : 'تم كتم الصوت');
}

function handleFullscreen() {
    engine.toggleFullscreen();
    setTimeout(() => syncGameUI(), 350);
}

async function handleRestart() {
    if (_starting) return;
    const title = engine.currentTitle || 'DOOM II';
    await playWithLoader(title, async () => {
        _suppressExitCallback = true;
        try { await engine.restart(); }
        finally { setTimeout(() => { _suppressExitCallback = false; }, 400); }
    });
}

async function handleExit() {
    if (!engine.isRunning && !engine.props && !_starting) {
        showScreen('splash-screen');
        return;
    }
    if (!confirm('هل تريد الخروج من اللعبة والعودة إلى القائمة؟')) return;
    if (document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch (e) { /* تجاهل */ }
    }
    await engineExit();
    showLoading(false);
    showScreen('splash-screen');
    syncGameUI('جاهز');
}

function handleCancelLoad() {
    engine.abortStart();
    showLoading(false);
    syncGameUI('جاهز');
    // باقي المعالجة (إظهار القائمة) تتم في catch الخاص بـ playWithLoader
    showScreen('splash-screen');
    toast('تم إلغاء التحميل');
}

function handleBuiltinGame(btn) {
    const game = btn.dataset.game || '';
    const title = btn.dataset.title || '';
    if (game === 'doom2') { startDoom2(); return; }
    const url = btn.dataset.url || '';
    if (!url) { toast('رابط اللعبة غير متوفر', true); return; }
    startBundle(url, title || game);
}

function handleBundlePlay() {
    if (!uploadedBundleFile) { toast('اختر ملف حزمة .jsdos أولاً', true); return; }
    if (uploadedBundleUrl) URL.revokeObjectURL(uploadedBundleUrl);
    uploadedBundleUrl = URL.createObjectURL(uploadedBundleFile);
    const title = uploadedBundleFile.name.replace(/\.jsdos$/i, '') || 'لعبة DOS';
    startBundle(uploadedBundleUrl, title);
}

function handleFilesPlay() {
    if (!uploadedFiles.length) { toast('اختر ملفات اللعبة أولاً', true); return; }
    const exeName = ($id('exe-name-input')?.value || '').trim();
    if (!exeName) { toast('اكتب اسم الملف التنفيذي، مثال: GAME.EXE', true); return; }
    const title = exeName.replace(/\.(exe|com|bat)$/i, '').toUpperCase();
    startUploadedFiles(uploadedFiles, exeName, title);
}

function handleWadPlay() {
    if (!selectedWadFile) { toast('اختر ملف WAD أولاً أو استخدم النسخة المرفقة', true); return; }
    startDoom2();
}

function clearWadSelection() {
    selectedWadFile = null;
    engine.setWadFile(null);
    const input = $id('wad-input');
    if (input) input.value = '';
    const label = $id('wad-label');
    if (label) label.textContent = 'اختر ملف .wad';
    const info = $id('wad-info');
    if (info) info.hidden = true;
    toast('تمت إزالة ملف WAD المخصص؛ ستُستخدم النسخة المرفقة');
}

/* ================= أحداث اختيار الملفات ================= */
function setupFileInputs() {
    bindHandler('bundle-input', 'change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!/\.jsdos$/i.test(file.name)) {
            toast('اختر ملفاً بامتداد .jsdos', true);
            e.target.value = '';
            return;
        }
        uploadedBundleFile = file;
        const label = $id('bundle-label');
        if (label) label.textContent = `${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
        toast('تم اختيار الحزمة؛ اضغط «تشغيل الحزمة»');
    });

    bindHandler('files-input', 'change', (e) => {
        uploadedFiles = Array.from(e.target.files || []);
        const label = $id('files-label');
        if (label) {
            label.textContent = uploadedFiles.length
                ? `تم اختيار ${uploadedFiles.length} ملف`
                : 'اختر ملفات اللعبة';
        }
        const exeInput = $id('exe-name-input');
        if (exeInput && uploadedFiles.length === 1 && /\.(exe|com|bat)$/i.test(uploadedFiles[0].name)) {
            exeInput.value = uploadedFiles[0].name.toUpperCase();
        } else if (exeInput && !exeInput.value && uploadedFiles.length > 1) {
            const firstExe = uploadedFiles.find((f) => /\.(exe|com|bat)$/i.test(f.name));
            if (firstExe) exeInput.value = firstExe.name.toUpperCase();
        }
        if (uploadedFiles.length) toast(`تم اختيار ${uploadedFiles.length} ملف`);
    });

    bindHandler('wad-input', 'change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!/\.wad$/i.test(file.name)) {
            toast('اختر ملفاً بامتداد .wad', true);
            e.target.value = '';
            return;
        }
        selectedWadFile = file;
        engine.setWadFile(file);
        const label = $id('wad-label');
        if (label) label.textContent = file.name;
        const info = $id('wad-info');
        const infoText = $id('wad-info-text');
        if (info && infoText) {
            info.hidden = false;
            infoText.textContent = `${file.name} — ${(file.size / 1024 / 1024).toFixed(2)} MB`;
        }
        toast('تم اختيار ملف WAD؛ اضغط زر التشغيل');
    });
}

/* ================= أزرار اللمس ================= */
// ترسل أحداث مفاتيح حقيقية عبر CommandInterface بدل أحداث وهمية
function setupMobileControls() {
    document.querySelectorAll('[data-key-code]').forEach((btn) => {
        const keyCode = Number.parseInt(btn.dataset.keyCode, 10);
        if (!Number.isFinite(keyCode)) return;
        const press = (e) => { e.preventDefault(); engine.sendKeyEvent(keyCode, true); };
        const release = (e) => { e.preventDefault(); engine.sendKeyEvent(keyCode, false); };
        btn.addEventListener('touchstart', press, { passive: false });
        btn.addEventListener('touchend', release, { passive: false });
        btn.addEventListener('touchcancel', release, { passive: false });
        btn.addEventListener('mousedown', press);
        btn.addEventListener('mouseup', release);
        btn.addEventListener('mouseleave', release);
        btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
}

/* ================= اختصارات لوحة المفاتيح ================= */
function handleKeyboard(e) {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) return;
    if (e.key === 'F11') {
        e.preventDefault();
        handleFullscreen();
    } else if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey) {
        if (engine.isRunning) handlePause();
    } else if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey) {
        handleSound();
    } else if (e.key === 'Escape') {
        closeAllModals();
    }
}

/* ================= ربط كل الأحداث ================= */
function setupEventListeners() {
    bindHandler('btn-play', 'click', startDoom2);
    bindHandler('btn-browse-games', 'click', (e) => { e.preventDefault(); showModal('library-modal'); });
    bindHandler('btn-library', 'click', () => showModal('library-modal'));
    bindHandler('btn-controls', 'click', () => showModal('controls-modal'));
    bindHandler('btn-about', 'click', () => showModal('about-modal'));

    document.querySelectorAll('.btn-play-game').forEach((btn) => {
        btn.addEventListener('click', () => handleBuiltinGame(btn));
    });

    document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal').forEach((modal) => {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) modal.classList.remove('active');
        });
    });

    bindHandler('btn-bundle-play', 'click', handleBundlePlay);
    bindHandler('btn-files-play', 'click', handleFilesPlay);
    bindHandler('btn-wad-play', 'click', handleWadPlay);
    bindHandler('btn-wad-clear', 'click', clearWadSelection);
    setupFileInputs();

    bindHandler('btn-pause', 'click', handlePause);
    bindHandler('btn-sound', 'click', handleSound);
    bindHandler('btn-restart', 'click', handleRestart);
    bindHandler('btn-fullscreen', 'click', handleFullscreen);
    bindHandler('btn-exit', 'click', handleExit);
    bindHandler('btn-cancel-load', 'click', handleCancelLoad);

    engine.onExitCallback = () => {
        if (_suppressExitCallback) return;
        syncGameUI('انتهت اللعبة');
        showLoading(false);
        if ($id('game-screen')?.classList.contains('active')) {
            showScreen('splash-screen');
        }
        toast('انتهت اللعبة');
    };

    document.addEventListener('fullscreenchange', () => syncGameUI());
    document.addEventListener('keydown', handleKeyboard);
    setupMobileControls();
}

/* ================= Hush-DOS: الثيمات ================= */
const THEME_KEY = 'hush-theme';
function applyTheme(name) {
    const classic = name === 'classic';
    document.body.classList.toggle('theme-classic', classic);
    try { localStorage.setItem(THEME_KEY, classic ? 'classic' : 'modern'); } catch (e) { /* تجاهل */ }
    const btn = $id('btn-theme');
    if (btn) {
        btn.setAttribute('aria-pressed', String(classic));
        btn.title = classic ? 'التصميم الكلاسيكي (Steam 2003) — اضغط للتصميم الحديث' : 'التصميم الحديث — اضغط لتصميم Steam الكلاسيكي 2003';
    }
}
function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch (e) { /* تجاهل */ }
    applyTheme(saved === 'classic' ? 'classic' : 'modern');
    bindHandler('btn-theme', 'click', () => {
        const wasClassic = document.body.classList.contains('theme-classic');
        applyTheme(wasClassic ? 'modern' : 'classic');
        toast(wasClassic ? 'تم التبديل إلى التصميم الحديث' : 'تم التبديل إلى تصميم Steam الكلاسيكي 2003');
    });
}

/* ================= Hush-DOS: شاشة إقلاع MS-DOS ================= */
let _bootDone = false;
let _bootResolve = null;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
function skipBoot() {
    if (_bootDone) return;
    _bootDone = true;
    const bs = $id('boot-screen');
    if (bs) {
        bs.classList.add('boot-done');
        setTimeout(() => { bs.hidden = true; }, 500);
    }
    try { sessionStorage.setItem('hush-booted', '1'); } catch (e) { /* تجاهل */ }
    document.removeEventListener('keydown', bootKeyHandler, true);
    _bootResolve?.();
}
function bootKeyHandler(e) {
    if (_bootDone) return;
    e.preventDefault();
    e.stopPropagation();
    skipBoot();
}
async function runBoot() {
    const bs = $id('boot-screen');
    const out = $id('boot-text');
    if (!bs || !out) return;
    let already = false;
    try { already = sessionStorage.getItem('hush-booted') === '1'; } catch (e) { /* تجاهل */ }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (already || reduced) {
        _bootDone = true;
        bs.classList.add('boot-done');
        bs.hidden = true;
        return;
    }
    const done = new Promise((r) => { _bootResolve = r; });
    document.addEventListener('keydown', bootKeyHandler, true);
    bs.addEventListener('pointerdown', skipBoot);
    bindHandler('btn-boot-skip', 'click', skipBoot);
    let acc = '';
    const typeLine = async (text, delay = 160) => {
        if (_bootDone) return;
        acc += text + '\n';
        out.textContent = acc;
        await sleepMs(delay);
    };
    await typeLine('Hush-DOS BIOS v1.33 — Energy Star Ally', 200);
    await typeLine('CPU : Pentium-S 133MHz ......... OK');
    acc += 'Memory Test : ';
    for (let n = 0; n <= 655360 && !_bootDone; n += 65536) {
        out.textContent = acc + n + 'K';
        await sleepMs(55);
    }
    if (!_bootDone) { acc += '655360K OK\n'; out.textContent = acc; }
    await typeLine('Initializing IDE drives ... WDC AC2850F');
    await typeLine('Detecting PS/2 mouse ... found');
    await typeLine('Loading DOS extension drivers ... OK');
    await typeLine('HIMEM.SYS loaded — XMS memory enabled');
    await typeLine('AUTOEXEC.BAT: DOSBox WebAssembly bridge');
    await typeLine('PATH=C:\\DOS;C:\\HUSH');
    await typeLine('C:\\> RUN HUSH-DOS', 120);
    if (!_bootDone) await sleepMs(450);
    if (!_bootDone) skipBoot();
    await done;
}

/* ================= Hush-DOS: بحث المكتبة الجانبي ================= */
function initSidebarSearch() {
    const input = $id('lib-search');
    if (!input) return;
    input.addEventListener('input', () => {
        const q = input.value.trim().toLowerCase();
        document.querySelectorAll('#lib-list li').forEach((li) => {
            const btn = li.querySelector('button');
            const hay = ((btn?.dataset.search || '') + ' ' + (btn?.textContent || '')).toLowerCase();
            li.classList.toggle('is-hidden', !!q && !hay.includes(q));
        });
    });
}

/* ================= Hush-DOS: بطاقات GoldSrc التعريفية ================= */
function handleGoldsrcInfo(title) {
    const name = title || 'اللعبة';
    toast(`${name}: محرك GoldSrc لنظام ويندوز أصلي ولا يعمل داخل DOSBox/WebAssembly. استخدم زر «العب البديل DOS» لتشغيل بديل DOS يعمل فعلياً هنا.`);
}
function initGoldsrcCards() {
    document.querySelectorAll('.btn-goldsrc-info').forEach((btn) => {
        btn.addEventListener('click', () => handleGoldsrcInfo(btn.dataset.title));
    });
    document.querySelectorAll('.btn-open-library').forEach((btn) => {
        btn.addEventListener('click', () => showModal('library-modal'));
    });
}

/* ================= Hush-DOS: أزرار الشريط والتنقل ================= */
function initHushUI() {
    initTheme();
    initSidebarSearch();
    initGoldsrcCards();
    initJoystick();
    initGamepad();
    initTvMode();
    bindHandler('btn-home', 'click', async () => {
        closeAllModals();
        if (engine.isRunning || engine.props || _starting) await engineExit();
        showLoading(false);
        showScreen('splash-screen');
        syncGameUI('جاهز');
        if (document.body.classList.contains('tv-mode')) focusFirstTv();
    });
    bindHandler('btn-hints', 'click', () => {
        const off = document.body.classList.toggle('hints-off');
        $id('btn-hints')?.setAttribute('aria-pressed', String(!off));
        toast(off ? 'تم إخفاء تلميحات التحكم' : 'تم إظهار تلميحات التحكم');
    });
    bindHandler('btn-touch', 'click', () => {
        if (document.body.classList.contains('touch-forced')) {
            document.body.classList.remove('touch-forced');
            document.body.classList.add('touch-off');
            $id('btn-touch')?.setAttribute('aria-pressed', 'false');
            toast('تم إخفاء عصا اللمس');
        } else {
            document.body.classList.remove('touch-off');
            document.body.classList.add('touch-forced');
            $id('btn-touch')?.setAttribute('aria-pressed', 'true');
            toast('تم إظهار عصا اللمس والأزرار على الشاشة');
        }
    });
    bindHandler('touch-weapon', 'click', () => cycleWeapon());
    bindHandler('touch-exit', 'click', () => pulseKey(256));
}

/* ================= Hush-DOS: مدير الاتجاهات (عصا لمس + يد تحكم) ================= */
const DIR_KEYS = { up: 265, down: 264, left: 263, right: 262 };
const dirState = {
    joy: { up: false, down: false, left: false, right: false },
    pad: { up: false, down: false, left: false, right: false },
    sent: { up: false, down: false, left: false, right: false },
};
function syncDirs() {
    ['up', 'down', 'left', 'right'].forEach((d) => {
        const active = !!(dirState.joy[d] || dirState.pad[d]);
        if (active !== dirState.sent[d]) {
            dirState.sent[d] = active;
            try { engine.sendKeyEvent(DIR_KEYS[d], active); } catch (e) { /* تجاهل */ }
        }
    });
}
function pulseKey(code) {
    try { engine.sendKeyEvent(code, true); } catch (e) { /* تجاهل */ }
    setTimeout(() => { try { engine.sendKeyEvent(code, false); } catch (e) { /* تجاهل */ } }, 90);
}
let _weaponIndex = 0;
function cycleWeapon() {
    _weaponIndex = (_weaponIndex % 7) + 1;
    pulseKey(48 + _weaponIndex);
}

/* ================= Hush-DOS: عصا اللمس الافتراضية ================= */
function initJoystick() {
    const base = $id('touch-joystick');
    const knob = $id('joystick-knob');
    if (!base || !knob) return;
    let pointerId = null;
    const setKnob = (dx, dy) => {
        knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    };
    const update = (clientX, clientY) => {
        const r = base.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const max = Math.max(10, r.width / 2 - 14);
        let dx = clientX - cx;
        let dy = clientY - cy;
        const len = Math.hypot(dx, dy);
        if (len > max && len > 0) { dx = (dx / len) * max; dy = (dy / len) * max; }
        setKnob(dx, dy);
        const t = max * 0.3;
        dirState.joy.left = dx < -t;
        dirState.joy.right = dx > t;
        dirState.joy.up = dy < -t;
        dirState.joy.down = dy > t;
        syncDirs();
    };
    const reset = () => {
        pointerId = null;
        setKnob(0, 0);
        dirState.joy = { up: false, down: false, left: false, right: false };
        syncDirs();
        base.classList.remove('is-active');
    };
    base.addEventListener('pointerdown', (e) => {
        pointerId = e.pointerId;
        try { base.setPointerCapture(e.pointerId); } catch (err) { /* تجاهل */ }
        base.classList.add('is-active');
        update(e.clientX, e.clientY);
        e.preventDefault();
    });
    base.addEventListener('pointermove', (e) => {
        if (e.pointerId === pointerId) update(e.clientX, e.clientY);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => {
        base.addEventListener(ev, (e) => { if (e.pointerId === pointerId) reset(); });
    });
    base.addEventListener('contextmenu', (e) => e.preventDefault());
}

/* ================= Hush-DOS: يد تحكم (Gamepad API) ================= */
const padPrev = { pressed: [], dirs: { up: false, down: false, left: false, right: false } };
const padHeld = { fire: false, open: false, run: false };
function padButton(gp, i) { return !!gp?.buttons?.[i]?.pressed; }
function setPadHold(name, code, on) {
    if (padHeld[name] === on) return;
    padHeld[name] = on;
    try { engine.sendKeyEvent(code, on); } catch (e) { /* تجاهل */ }
}
function releaseAllPad() {
    dirState.pad = { up: false, down: false, left: false, right: false };
    syncDirs();
    setPadHold('fire', 341, false);
    setPadHold('open', 32, false);
    setPadHold('run', 340, false);
    padPrev.pressed = [];
    padPrev.dirs = { up: false, down: false, left: false, right: false };
}
function pollGamepad() {
    let gp = null;
    try {
        const gps = navigator.getGamepads ? navigator.getGamepads() : [];
        gp = Array.from(gps || []).find((g) => g) || null;
    } catch (e) { gp = null; }
    if (!gp) {
        releaseAllPad();
        requestAnimationFrame(pollGamepad);
        return;
    }
    const ax = gp.axes?.[0] || 0;
    const ay = gp.axes?.[1] || 0;
    const dz = 0.35;
    const nowDirs = {
        up: ay < -dz || padButton(gp, 12),
        down: ay > dz || padButton(gp, 13),
        left: ax < -dz || padButton(gp, 14),
        right: ax > dz || padButton(gp, 15),
    };
    dirState.pad = nowDirs;
    syncDirs();
    const edge = (i) => padButton(gp, i) && !padPrev.pressed[i];
    if (engine.isRunning) {
        setPadHold('fire', 341, padButton(gp, 0) || padButton(gp, 7));
        setPadHold('open', 32, padButton(gp, 2) || padButton(gp, 5));
        setPadHold('run', 340, padButton(gp, 4));
        if (edge(3)) cycleWeapon();
        if (edge(9)) handlePause();
        if (edge(8)) pulseKey(256);
    } else {
        ['up', 'down', 'left', 'right'].forEach((d) => {
            if (nowDirs[d] && !padPrev.dirs[d]) {
                const tag = document.activeElement?.tagName || '';
                if (!/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) {
                    if (!document.body.classList.contains('tv-mode')) setTvMode(true, false);
                    moveFocus(d);
                }
            }
        });
        if (edge(0)) {
            const a = document.activeElement;
            if (a && a !== document.body && typeof a.click === 'function') a.click();
            else focusFirstTv();
        }
        if (edge(1) && document.querySelector('.modal.active')) closeAllModals();
    }
    padPrev.pressed = Array.from({ length: 16 }, (_, i) => padButton(gp, i));
    padPrev.dirs = { ...nowDirs };
    requestAnimationFrame(pollGamepad);
}
function initGamepad() {
    window.addEventListener('gamepadconnected', (e) => {
        const name = e.gamepad?.id ? String(e.gamepad.id).slice(0, 48) : 'يد تحكم';
        toast('تم توصيل يد التحكم: ' + name);
    });
    window.addEventListener('gamepaddisconnected', () => {
        releaseAllPad();
        toast('تم فصل يد التحكم');
    });
    requestAnimationFrame(pollGamepad);
}

/* ================= Hush-DOS: وضع التلفاز والتنقل المكاني ================= */
function ensureTvHint() {
    if ($id('tv-hint')) return;
    const d = document.createElement('div');
    d.id = 'tv-hint';
    d.textContent = 'وضع التلفاز — الأسهم أو يد التحكم للتنقل • Enter / A للاختيار • Esc / B للإغلاق';
    document.body.appendChild(d);
}
function isTvOn() { return document.body.classList.contains('tv-mode'); }
function setTvMode(on, announce = true) {
    ensureTvHint();
    document.body.classList.toggle('tv-mode', !!on);
    const b = $id('btn-tv');
    b?.setAttribute('aria-pressed', String(!!on));
    b?.classList.toggle('is-on', !!on);
    if (on) {
        focusFirstTv();
        if (announce) toast('تم تفعيل وضع التلفاز — تنقّل بالأسهم أو يد التحكم');
    } else {
        document.querySelectorAll('.is-tv-focus').forEach((el) => el.classList.remove('is-tv-focus'));
        if (announce) toast('تم إيقاف وضع التلفاز');
    }
}
function tvScope() {
    return document.querySelector('.modal.active') || document.querySelector('.screen.active') || document.body;
}
function tvFocusables() {
    const scope = tvScope();
    return Array.from(scope.querySelectorAll('button, input, [tabindex]')).filter((el) => {
        if (el.disabled || el.closest('[hidden]')) return false;
        if (!el.getClientRects().length) return false;
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden';
    });
}
function setTvFocus(el) {
    document.querySelectorAll('.is-tv-focus').forEach((x) => x.classList.remove('is-tv-focus'));
    if (el) {
        el.classList.add('is-tv-focus');
        try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    }
}
function focusFirstTv() {
    const list = tvFocusables();
    if (!list.length) return;
    const play = $id('btn-play');
    setTvFocus(play && list.includes(play) ? play : list[0]);
}
function moveFocus(dir) {
    const list = tvFocusables();
    if (!list.length) return;
    let idx = list.indexOf(document.activeElement);
    if (idx < 0) idx = list.findIndex((el) => el.classList.contains('is-tv-focus'));
    if (idx < 0) { setTvFocus(list[0]); return; }
    const cur = list[idx].getBoundingClientRect();
    const cx = cur.left + cur.width / 2;
    const cy = cur.top + cur.height / 2;
    let best = null;
    let bestScore = Infinity;
    list.forEach((el, i) => {
        if (i === idx) return;
        const r = el.getBoundingClientRect();
        const dx = (r.left + r.width / 2) - cx;
        const dy = (r.top + r.height / 2) - cy;
        let primary;
        let perp;
        if (dir === 'right') { primary = dx; perp = Math.abs(dy); }
        else if (dir === 'left') { primary = -dx; perp = Math.abs(dy); }
        else if (dir === 'down') { primary = dy; perp = Math.abs(dx); }
        else { primary = -dy; perp = Math.abs(dx); }
        if (primary <= 12) return;
        const score = primary + perp * 2.2;
        if (score < bestScore) { bestScore = score; best = el; }
    });
    if (best) setTvFocus(best);
}
function handleTvKeys(e) {
    if (!isTvOn() || engine.isRunning) return;
    const tag = e.target?.tagName || '';
    const inInput = /^(INPUT|TEXTAREA|SELECT)$/.test(tag);
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    if (map[e.key]) {
        if (inInput) return;
        e.preventDefault();
        moveFocus(map[e.key]);
    } else if (e.key === 'Enter' && !inInput) {
        const a = document.activeElement;
        if (a && a !== document.body && typeof a.click === 'function') {
            e.preventDefault();
            a.click();
        }
    } else if (e.key === 'Backspace' && !inInput) {
        e.preventDefault();
        if (document.querySelector('.modal.active')) closeAllModals();
    }
}
function initTvMode() {
    ensureTvHint();
    bindHandler('btn-tv', 'click', () => setTvMode(!isTvOn()));
    document.addEventListener('keydown', handleTvKeys, true);
}

/* ================= التهيئة ================= */
document.addEventListener('DOMContentLoaded', async () => {
    console.log('Doom II Web - بدء التشغيل...');
    setupEventListeners();
    initHushUI();
    runBoot();
    syncGameUI('جاهز');

    if (location.protocol === 'file:') {
        alert(
            'يجب فتح الموقع عبر خادم محلي، وليس بفتح index.html مباشرة.\n' +
            'من مجلد المشروع شغّل: python server.py\n' +
            'ثم افتح: http://localhost:8000'
        );
        return;
    }

    try {
        await engine.init();
        console.log('Doom II Web جاهز — كل الأزرار مربوطة بالمحرك');
    } catch (error) {
        console.error('خطأ في تهيئة المحرك:', error);
        toast('خطأ في التهيئة: ' + error.message, true);
    }
});

// إبقاء الدوال العامة للتوافق مع أي onclick قديم
window.showModal = showModal;
window.closeModal = closeModal;

