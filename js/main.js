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

/* ================= التهيئة ================= */
document.addEventListener('DOMContentLoaded', async () => {
    console.log('Doom II Web - بدء التشغيل...');
    setupEventListeners();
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

