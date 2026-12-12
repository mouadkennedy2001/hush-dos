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

/* ================= حالة وضع GoldSrc (Xash3D) ================= */
let xashActive = null;      // كائن Xash3D الجاري تشغيله (إن وُجد)
let xashMode = null;        // 'hl' | 'cs'
let xashIsPaused = false;
let _xashLoading = false;
let _xashFpsTimer = null;
let _xashFrameCount = 0;
let _xashLastTs = 0;
/** حالة أوامر الضغط المستمر في Xash (مفاتيح أسماء -> bool) */
const xashHoldState = {};
const goldsrcState = {
    hl: { files: null, zip: null, gameDir: 'valve', valid: false, count: 0, size: 0 },
    cs: { files: null, zip: null, gameDir: 'cstrike', valid: false, count: 0, size: 0 },
};
const GOLDSRC_MARKERS = ['valve', 'cstrike', 'bshift', 'opfor'];

function xashCmd(cmd) {
    try { xashActive?.Cmd_ExecuteString?.(cmd); } catch (e) { /* تجاهل */ }
}
function xashPulse(cmd, ms = 90) {
    if (!xashActive) return;
    xashCmd(cmd);
    setTimeout(() => { if (cmd.startsWith('+')) xashCmd('-' + cmd.slice(1)); }, ms);
}
function setXashHold(name, cmd, on) {
    if (xashHoldState[name] === on) return;
    xashHoldState[name] = on;
    if (!xashActive) return;
    xashCmd(on ? cmd : '-' + cmd.slice(1));
}
/** تحويل أكواد مفاتيح DOS إلى أوامر GoldSrc (للأزرار اللمسية ويد التحكم) */
function xashKeyAction(code, on) {
    if (!xashActive) return false;
    if (code === 341) { setXashHold('fire', '+attack', on); return true; }   // Ctrl -> إطلاق
    if (code === 32) { setXashHold('open', '+use', on); return true; }        // Space -> تفاعل
    if (code === 340) { setXashHold('run', '+speed', on); return true; }     // Shift -> ركض/سرعة
    if (code === 256 && on) { xashCmd('escape'); return true; }               // Esc -> قائمة
    if (code === 257 && on) { xashCmd('escape'); return true; }               // Enter -> قائمة/تأكيد
    return true; // في وضع Xash نتجاهل بقية أكواد DOS بدل تسريبها للمحرك الخاطئ
}
function startXashFpsMonitor() {
    stopXashFpsMonitor();
    _xashFrameCount = 0;
    _xashLastTs = performance.now();
    const tick = (ts) => {
        if (!xashActive) return;
        _xashFrameCount++;
        if (ts - _xashLastTs >= 1000) {
            const fpsEl = $id('stat-fps');
            if (fpsEl) fpsEl.textContent = String(_xashFrameCount);
            _xashFrameCount = 0;
            _xashLastTs = ts;
        }
        _xashFpsTimer = requestAnimationFrame(tick);
    };
    _xashFpsTimer = requestAnimationFrame(tick);
}
function stopXashFpsMonitor() {
    if (_xashFpsTimer) cancelAnimationFrame(_xashFpsTimer);
    _xashFpsTimer = null;
}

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
    resetVirtualControls();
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
    if (xashActive) {
        xashIsPaused = !xashIsPaused;
        engine.isPaused = xashIsPaused;
        xashCmd(xashIsPaused ? 'setpause 1' : 'setpause 0');
        syncGameUI(xashIsPaused ? 'متوقفة مؤقتاً' : 'تعمل الآن');
        toast(xashIsPaused ? 'تم الإيقاف مؤقتاً' : 'تم الاستئناف');
        return;
    }
    if (!engine.isRunning) { toast('اللعبة غير تعمل الآن'); return; }
    const paused = engine.togglePause();
    syncGameUI(paused ? 'متوقفة مؤقتاً' : 'تعمل الآن');
    toast(paused ? 'تم الإيقاف مؤقتاً' : 'تم الاستئناف');
}

function handleSound() {
    if (xashActive) {
        engine.soundEnabled = !engine.soundEnabled;
        xashCmd('volume ' + (engine.soundEnabled ? '0.5' : '0'));
        syncGameUI();
        toast(engine.soundEnabled ? 'الصوت يعمل' : 'تم كتم الصوت');
        return;
    }
    const enabled = engine.toggleSound();
    syncGameUI();
    toast(enabled ? 'الصوت يعمل' : 'تم كتم الصوت');
}

function handleFullscreen() {
    engine.toggleFullscreen();
    setTimeout(() => syncGameUI(), 350);
}

async function handleRestart() {
    if (xashActive) {
        // محرك Xash لا يُعاد تشغيله داخل نفس الصفحة بأمان؛ إعادة التحميل هي الطريقة الموثوقة
        if (confirm('إعادة تشغيل لعبة GoldSrc تتطلب إعادة تحميل الصفحة (ستحتاج إعادة اختيار مجلد اللعبة). متابعة؟')) {
            location.reload();
        }
        return;
    }
    if (_starting) return;
    const title = engine.currentTitle || 'DOOM II';
    await playWithLoader(title, async () => {
        _suppressExitCallback = true;
        try { await engine.restart(); }
        finally { setTimeout(() => { _suppressExitCallback = false; }, 400); }
    });
}

async function handleExit() {
    if (xashActive || _xashLoading) {
        if (!confirm('هل تريد الخروج من لعبة GoldSrc والعودة إلى القائمة؟ سيُعاد تحميل الصفحة.')) return;
        if (document.fullscreenElement) {
            try { await document.exitFullscreen(); } catch (e) { /* تجاهل */ }
        }
        try { xashActive?.Sys_Quit?.(); } catch (e) { /* تجاهل */ }
        setTimeout(() => location.reload(), 150);
        return;
    }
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
    if (_xashLoading || xashActive) {
        // إلغاء تحميل Xash أثناء الكتابة في الذاكرة لا يمكن التراجع عنه بأمان — إعادة تحميل
        showLoading(false);
        syncGameUI('جاهز');
        toast('تم إلغاء التحميل — إعادة تحميل الصفحة...');
        setTimeout(() => location.reload(), 350);
        return;
    }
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
        const press = (e) => {
            e.preventDefault();
            if (xashActive) { xashKeyAction(keyCode, true); return; }
            engine.sendKeyEvent(keyCode, true);
        };
        const release = (e) => {
            e.preventDefault();
            if (xashActive) { xashKeyAction(keyCode, false); return; }
            engine.sendKeyEvent(keyCode, false);
        };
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
        resetVirtualControls();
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
    showModal('library-modal');
    toast(`${name}: تعمل فعلياً بمحرك Xash3D المفتوح من مجلداتك (valve / cstrike) — ارفع المجلد أو ملف ZIP ثم اضغط زر التشغيل في بطاقتها بالأسفل.`);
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
    initFpsSetting();
    initSidebarSearch();
    initGoldsrcCards();
    initGoldsrcUpload();
    initRotateHint();
    initXashLook();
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
        document.body.classList.toggle('hints-on', !off);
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
const XASH_DIR_CMDS = { up: '+forward', down: '+back', left: '+moveleft', right: '+moveright' };
function syncDirs() {
    ['up', 'down', 'left', 'right'].forEach((d) => {
        const active = !!(dirState.joy[d] || dirState.pad[d]);
        if (active !== dirState.sent[d]) {
            dirState.sent[d] = active;
            if (xashActive) {
                const cmd = XASH_DIR_CMDS[d];
                xashCmd(active ? cmd : '-' + cmd.slice(1));
                return;
            }
            try { engine.sendKeyEvent(DIR_KEYS[d], active); } catch (e) { /* تجاهل */ }
        }
    });
}
function pulseKey(code) {
    if (xashActive) { xashKeyAction(code, true); return; }
    try { engine.sendKeyEvent(code, true); } catch (e) { /* تجاهل */ }
    setTimeout(() => { try { engine.sendKeyEvent(code, false); } catch (e) { /* تجاهل */ } }, 90);
}
let _weaponIndex = 0;
function cycleWeapon() {
    if (xashActive) {
        _weaponIndex = (_weaponIndex % 5) + 1; // خانات GoldSrc من 1 إلى 5
        xashCmd('slot' + _weaponIndex);
        return;
    }
    _weaponIndex = (_weaponIndex % 7) + 1;
    pulseKey(48 + _weaponIndex);
}
/** إعادة ضبط كل حالات التحكم الافتراضي (عصا + يد تحكم + أوامر Xash) */
function resetVirtualControls() {
    dirState.joy = { up: false, down: false, left: false, right: false };
    dirState.pad = { up: false, down: false, left: false, right: false };
    dirState.sent = { up: false, down: false, left: false, right: false };
    padHeld.fire = false; padHeld.open = false; padHeld.run = false;
    Object.keys(xashHoldState).forEach((k) => { xashHoldState[k] = false; });
    const knob = $id('joystick-knob');
    if (knob) knob.style.transform = 'translate(-50%, -50%)';
    $id('touch-joystick')?.classList.remove('is-active');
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
    if (xashActive) { xashKeyAction(code, on); return; }
    try { engine.sendKeyEvent(code, on); } catch (e) { /* تجاهل */ }
}
function releaseAllPad() {
    dirState.pad = { up: false, down: false, left: false, right: false };
    syncDirs();
    setPadHold('fire', 341, false);
    setPadHold('open', 32, false);
    setPadHold('run', 340, false);
    setXashHold('lookR', '+right', false);
    setXashHold('lookL', '+left', false);
    setXashHold('lookU', '+lookup', false);
    setXashHold('lookD', '+lookdown', false);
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
        if (xashActive) {
            // العصا اليمنى للالتفات في GoldSrc
            const rx = gp.axes?.[2] || 0;
            const ry = gp.axes?.[3] || 0;
            setXashHold('lookR', '+right', rx > 0.4);
            setXashHold('lookL', '+left', rx < -0.4);
            setXashHold('lookU', '+lookup', ry < -0.4);
            setXashHold('lookD', '+lookdown', ry > 0.4);
        }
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

/* ================= ضبط الفريمات (30 / 60 / غير محدود) ================= */
const FPS_KEY = 'hush-fps';
function initFpsSetting() {
    let saved = '60';
    try { saved = localStorage.getItem(FPS_KEY) || '60'; } catch (e) { /* تجاهل */ }
    if (!['30', '60', 'unlimited'].includes(saved)) saved = '60';
    const sel = $id('fps-select');
    if (sel) sel.value = saved;
    engine.setFpsMode(saved);
    bindHandler('fps-select', 'change', () => {
        const v = sel ? sel.value : saved;
        engine.setFpsMode(v);
        try { localStorage.setItem(FPS_KEY, v); } catch (e) { /* تجاهل */ }
        const label = v === 'unlimited' ? 'غير محدود' : v;
        if (xashActive) {
            toast('ألعاب GoldSrc تعمل بفريمات غير محدودة دائماً (fps_max 0)');
        } else if (engine.isRunning) {
            toast(`وضع الفريمات: ${label} — اضغط «إعادة التشغيل» لتطبيقه فوراً على اللعبة الحالية`);
        } else {
            toast(`وضع الفريمات: ${label} — سيُطبّق عند تشغيل اللعبة`);
        }
    });
}

/* ================= تنبيه تدوير الهاتف ================= */
function initRotateHint() {
    const hint = $id('rotate-hint');
    if (!hint) return;
    let dismissed = false;
    try { dismissed = sessionStorage.getItem('hush-rotate-dismissed') === '1'; } catch (e) { /* تجاهل */ }
    const update = () => {
        const gameOn = !!$id('game-screen')?.classList.contains('active');
        const portrait = window.matchMedia?.('(orientation: portrait)')?.matches;
        const narrow = window.matchMedia?.('(max-width: 760px)')?.matches;
        hint.hidden = !(gameOn && !dismissed && portrait && narrow);
    };
    bindHandler('btn-rotate-dismiss', 'click', () => {
        dismissed = true;
        try { sessionStorage.setItem('hush-rotate-dismissed', '1'); } catch (e) { /* تجاهل */ }
        hint.hidden = true;
    });
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', () => setTimeout(update, 80));
    setInterval(update, 900);
    update();
}

/* ================= رفع مجلدات GoldSrc وتحليلها ================= */
function normalizeGoldsrcPath(rawPath) {
    const parts = String(rawPath || '')
        .replace(/\\/g, '/')
        .split('/')
        .filter((s) => s.length && s !== '.');
    if (!parts.length) return '';
    for (let i = 0; i < Math.min(3, parts.length); i++) {
        if (GOLDSRC_MARKERS.includes(parts[i].toLowerCase())) return parts.slice(i).join('/');
    }
    return parts.length > 1 ? parts.slice(1).join('/') : parts.join('/');
}
function formatMB(bytes) {
    return (Number(bytes || 0) / 1024 / 1024).toFixed(1) + ' MB';
}
/**
 * تحليل قائمة مسارات مطبّعة لوضع معين.
 * صالح إذا وُجد مجلد اللعبة (valve/cstrike...) وفيه أي ملفات.
 */
function analyzeGoldsrcPaths(normalizedPaths, mode) {
    const wanted = mode === 'cs' ? ['cstrike'] : ['valve', 'bshift', 'opfor'];
    const lower = normalizedPaths.map((p) => p.toLowerCase());
    let gameDir = null;
    let countInDir = 0;
    for (const w of wanted) {
        const c = lower.filter((p) => p.startsWith(w + '/')).length;
        if (c > countInDir) { countInDir = c; gameDir = w; }
    }
    const hasLiblist = gameDir ? lower.some((p) => p === gameDir + '/liblist.gam') : false;
    const hasMaps = gameDir ? lower.some((p) => p.startsWith(gameDir + '/maps/') && p.endsWith('.bsp')) : false;
    // gfx.wad موجود عادة في مجلد valve المصاحب؛ غيابه يسبب خطأ المحرك
    // "Host_InitCommon: couldn't load gfx.wad" ما لم يُولّد له بديل أساسي
    const hasGfxWad = lower.some((p) => p.endsWith('/gfx.wad') || p === 'gfx.wad');
    const hasValve = lower.some((p) => p.startsWith('valve/'));
    return {
        valid: !!gameDir && countInDir > 0,
        gameDir: gameDir || (mode === 'cs' ? 'cstrike' : 'valve'),
        countInDir,
        hasLiblist,
        hasMaps,
        hasGfxWad,
        hasValve,
    };
}
function updateGoldsrcUI(mode) {
    const st = goldsrcState[mode];
    const prefix = mode === 'cs' ? 'cs' : 'hl';
    const playBtn = $id('btn-' + prefix + '-play');
    const info = $id(prefix + '-info');
    const infoText = $id(prefix + '-info-text');
    if (playBtn) playBtn.disabled = !st.valid;
    if (info && infoText) {
        if (st.valid) {
            info.hidden = false;
            const notes = [];
            if (!st.hasLiblist) notes.push('بدون liblist.gam (وضع Demo/Uplink)');
            if (!st.hasGfxWad) {
                notes.push(mode === 'cs' && !st.hasValve
                    ? 'بدون مجلد valve المصاحب وgfx.wad — سيُولّد بديل أساسي تلقائياً (الأفضل: المجلد الحاوي على cstrike و valve معاً)'
                    : 'بدون gfx.wad — سيُولّد بديل أساسي تلقائياً عند التشغيل');
            } else if (mode === 'cs' && !st.hasValve) {
                notes.push('بدون مجلد valve المصاحب (يُفضّل اختيار المجلد الحاوي على cstrike و valve معاً)');
            }
            infoText.textContent =
                `تم اكتشاف ${st.gameDir}/ — ${st.count} ملف (${formatMB(st.size)})` +
                (notes.length ? ' — ' + notes.join('، ') : '');
        } else {
            info.hidden = true;
            infoText.textContent = '';
        }
    }
}
function setGoldsrcFromFolder(mode, fileList) {
    const st = goldsrcState[mode];
    const prefix = mode === 'cs' ? 'cs' : 'hl';
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const entries = files.map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
    const normalized = entries.map((e) => normalizeGoldsrcPath(e.path));
    const a = analyzeGoldsrcPaths(normalized, mode);
    st.files = entries;
    st.zip = null;
    st.gameDir = a.gameDir;
    st.valid = a.valid;
    st.count = files.length;
    st.size = files.reduce((s, f) => s + (f.size || 0), 0);
    st.hasLiblist = a.hasLiblist;
    st.hasMaps = a.hasMaps;
    st.hasGfxWad = a.hasGfxWad;
    st.hasValve = a.hasValve;
    const label = $id(prefix + '-folder-label');
    if (label) label.textContent = `تم اختيار ${files.length} ملف`;
    const zipLabel = $id(prefix + '-zip-label');
    if (zipLabel) zipLabel.textContent = mode === 'cs' ? 'أو ملف ZIP' : 'أو ملف ZIP';
    updateGoldsrcUI(mode);
    if (a.valid) {
        toast(`تم اكتشاف مجلد ${a.gameDir}/ بنجاح — اضغط زر التشغيل`);
    } else {
        toast(mode === 'cs'
            ? 'لم يتم العثور على مجلد cstrike داخل الاختيار. اختر المجلد الحاوي على cstrike أو المجلد نفسه.'
            : 'لم يتم العثور على مجلد valve داخل الاختيار. اختر المجلد الحاوي على valve أو المجلد نفسه.', true);
    }
}
async function setGoldsrcFromZip(mode, zipFile) {
    const st = goldsrcState[mode];
    const prefix = mode === 'cs' ? 'cs' : 'hl';
    const label = $id(prefix + '-zip-label');
    if (label) label.textContent = 'جارٍ فحص ZIP...';
    try {
        if (typeof window.JSZip === 'undefined') throw new Error('مكتبة فك الضغط غير محمّلة');
        const zip = await window.JSZip.loadAsync(zipFile);
        const names = [];
        zip.forEach((path, entry) => { if (!entry.dir) names.push(path); });
        const normalized = names.map((n) => normalizeGoldsrcPath(n));
        const a = analyzeGoldsrcPaths(normalized, mode);
        st.zip = zipFile;
        st.files = null;
        st.gameDir = a.gameDir;
        st.valid = a.valid;
        st.count = names.length;
        st.size = zipFile.size;
        st.hasLiblist = a.hasLiblist;
        st.hasMaps = a.hasMaps;
        st.hasGfxWad = a.hasGfxWad;
        st.hasValve = a.hasValve;
        if (label) label.textContent = `${zipFile.name} (${formatMB(zipFile.size)})`;
        updateGoldsrcUI(mode);
        if (a.valid) {
            toast(`تم اكتشاف ${a.gameDir}/ داخل ملف ZIP — اضغط زر التشغيل`);
        } else {
            toast(mode === 'cs'
                ? 'ملف ZIP لا يحتوي مجلد cstrike. تأكد أن ZIP يحتوي cstrike/liblist.gam أو ملفات اللعبة.'
                : 'ملف ZIP لا يحتوي مجلد valve. تأكد أن ZIP يحتوي valve/ وملفات اللعبة.', true);
        }
    } catch (error) {
        console.error('خطأ فحص ZIP:', error);
        if (label) label.textContent = 'أو ملف ZIP';
        toast('تعذّر فحص ملف ZIP: ' + (error?.message || error), true);
    }
}
function initGoldsrcUpload() {
    bindHandler('hl-folder-input', 'change', (e) => setGoldsrcFromFolder('hl', e.target.files));
    bindHandler('cs-folder-input', 'change', (e) => setGoldsrcFromFolder('cs', e.target.files));
    bindHandler('hl-zip-input', 'change', (e) => {
        const f = e.target.files?.[0];
        if (f) setGoldsrcFromZip('hl', f);
    });
    bindHandler('cs-zip-input', 'change', (e) => {
        const f = e.target.files?.[0];
        if (f) setGoldsrcFromZip('cs', f);
    });
    bindHandler('btn-hl-play', 'click', () => startGoldsrc('hl'));
    bindHandler('btn-cs-play', 'click', () => startGoldsrc('cs'));
}

/* ================= تشغيل GoldSrc ================= */
async function startGoldsrc(mode) {
    const st = goldsrcState[mode];
    if (!st || (!st.files && !st.zip) || !st.valid) {
        toast('اختر أولاً مجلد اللعبة (valve/cstrike) أو ملف ZIP صالح', true);
        return;
    }
    const title = mode === 'cs' ? 'Counter-Strike 1.6' : 'Half-Life';
    await playWithLoader(title, async () => {
        _xashLoading = true;
        const canvas = $id('xash-canvas');
        const stage = document.querySelector('.dos-stage');
        if (!canvas) throw new Error('عنصر canvas الخاص بـ GoldSrc غير موجود');
        canvas.hidden = false;
        stage?.classList.add('xash-active');
        engine.updateStatus('تحميل محرك Xash3D...');
        engine.updateProgress(5);
        let loader;
        try {
            // المسار يُحسب من عنوان الصفحة (لا من main.js) ليعمل في أي مجلد نشر
            const loaderUrl = new URL('js/xash-loader.js', document.baseURI).href;
            loader = await import(loaderUrl);
        } catch (e) {
            throw new Error('تعذّر تحميل مُحمّل GoldSrc (js/xash-loader.js): ' + (e?.message || e));
        }
        const xash = await loader.startXash({
            canvas,
            mode,
            files: st.files,
            zipFile: st.zip,
            gameDir: st.gameDir,
            onProgress: (pct, text) => {
                engine.updateProgress(pct);
                if (text) engine.updateStatus(text);
            },
        });
        xashActive = xash;
        xashMode = mode;
        xashIsPaused = false;
        _xashLoading = false;
        engine.currentTitle = title;
        engine.isRunning = true;
        engine.isPaused = false;
        startXashFpsMonitor();
        // fps_max 0 موجود أصلاً في وسائط الإطلاق؛ نعيده بعد استقرار الإقلاع
        // لأن تنفيذ أوامر الكونسول قبل اكتمال تهيئة المحرك قد يسبب خطأ _Mem_Alloc
        const startedXash = xash;
        setTimeout(() => { if (xashActive === startedXash) xashCmd('fps_max 0'); }, 3000);
        console.log('Xash3D جاهز:', title);
    });
}

/* ================= سحب بالإصبع على كانفس Xash للالتفات ================= */
function initXashLook() {
    const canvas = $id('xash-canvas');
    if (!canvas) return;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let accX = 0;
    let accY = 0;
    canvas.addEventListener('pointerdown', (e) => {
        if (!xashActive) return;
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        accX = 0; accY = 0;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* تجاهل */ }
        // ملاحظة: لا نستدعي preventDefault هنا حتى تصل أحداث الماوس المتوافقة
        // إلى قوائم المحرك (GameUI) ونقراتها؛ التمرير ممنوع بـ touch-action:none
    });
    canvas.addEventListener('pointermove', (e) => {
        if (!dragging || !xashActive) return;
        accX += e.clientX - lastX;
        accY += e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        const step = 9;
        let guard = 0;
        while (accX > step && guard++ < 6) { xashPulse('+right', 45); accX -= step; }
        while (accX < -step && guard++ < 6) { xashPulse('+left', 45); accX += step; }
        while (accY > step && guard++ < 6) { xashPulse('+lookdown', 45); accY -= step; }
        while (accY < -step && guard++ < 6) { xashPulse('+lookup', 45); accY += step; }
    });
    const end = (e) => {
        if (!dragging) return;
        dragging = false;
        accX = 0; accY = 0;
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => canvas.addEventListener(ev, end));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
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

