/**
 * ========================================
 *  Doom II Game Engine - js-dos v8 (local)
 *  محرك اللعبة باستخدام js-dos v8 المحمّل محلياً
 *
 *  إصلاح مشكلة "Dos is not defined":
 *  كان الكود يحمّل https://cdn.js-dos.com/8.2.28/js-dos.js
 *  وهذا النطاق (cdn.js-dos.com) لم يعد موجوداً في DNS،
 *  لذلك لم يُحمّل السكربت أصلاً ولم تُعرّف الدالة Dos.
 *
 *  الحل: تحميل js-dos 8.3.12 محلياً في lib/js-dos/
 *  مع ضبط pathPrefix ليشير إلى lib/js-dos/emulators/
 *  (هذا هو مسار النشر الرسمي في release.zip الخاص بالمكتبة).
 *
 *  ملاحظات عن واجهة js-dos v8 الفعلية (8.3.12):
 *  - Dos(element, options) دالة متزامنة تُرجع DosProps فوراً،
 *    وليست Promise (الكود القديم كان يستخدم await عليها خطأً).
 *  - العنصر يجب أن يكون DIV (حاوية)، وليس canvas، لأن js-dos
 *    تنشئ الـ canvas والواجهة الخاصة بها داخله.
 *  - لا يوجد خيار اسمه "url" لملف js-dos.js؛ الملفات الداخلية
 *    (emulators.js / wdosbox.js / wdosbox.wasm / wlibzip.*)
 *    تُجلب من pathPrefix.
 *  - للتشغيل بدون bundle نستخدم: dosboxConf + initFs ثم autoStart.
 *  - التحكم بعد بدء التشغيل يتم عبر CommandInterface (ci)
 *    الذي يصل في حدث onEvent باسم "ci-ready"، وليس عبر
 *    dosInstance.fs / dosInstance.run كما في الكود القديم.
 * ========================================
 */

'use strict';

/** أكواد المفاتيح في js-dos (GLFW key codes) */
const DOOM_KEYS = Object.freeze({
    ESC: 256,
    ENTER: 257,
    TAB: 258,
    BACKSPACE: 259,
    SPACE: 32,
    RIGHT: 262,
    LEFT: 263,
    DOWN: 264,
    UP: 265,
    PAGE_UP: 266,
    PAGE_DOWN: 267,
    HOME: 268,
    END: 269,
    DELETE: 261,
    F1: 290, F2: 291, F3: 292, F4: 293, F5: 294, F6: 295, F7: 296, F8: 297, F9: 298, F10: 299, F11: 300, F12: 301,
    SHIFT_LEFT: 340,
    SHIFT_RIGHT: 344,
    CTRL_LEFT: 341,
    CTRL_RIGHT: 345,
    ALT_LEFT: 342,
    ALT_RIGHT: 346,
    DIGIT_1: 49, DIGIT_2: 50, DIGIT_3: 51, DIGIT_4: 52, DIGIT_5: 53, DIGIT_6: 54, DIGIT_7: 55,
});

/** إعداد DOSBox احتياطي (يُستخدم فقط إذا تعذّر جلب lib/doom2/dosbox.conf) */
const FALLBACK_DOSBOX_CONF = `
[sdl]
autolock=true
fullscreen=false
windowresolution=original
output=surface
usescancodes=true

[dosbox]
machine=svga_s3
memsize=16

[cpu]
core=auto
cputype=auto
cycles=auto

[mixer]
nosound=false
rate=44100

[render]
aspect=false
scaler=none

[midi]
mpu401=intelligent
mididevice=default

[sblaster]
sbtype=sb16
sbbase=220
irq=7
dma=1
hdma=5
sbmixer=true

[autoexec]
echo off
mount c .
c:
DOOM2.EXE
`.trim();

class DoomEngine {
    constructor() {
        this.container = null;
        /** كائن DosProps الذي تُرجعه Dos() */
        this.props = null;
        /** CommandInterface الذي يصل في حدث ci-ready */
        this.ci = null;
        this.isRunning = false;
        this.isPaused = false;
        this.soundEnabled = true;
        /** ملف WAD مرفوع من المستخدم (إن وُجد)، وإلا يُستخدم assets/doom2.wad */
        this.wadFile = null;
        this.fps = 60;
        /** وضع الفريمات المستهدف: '30' | '60' | 'unlimited' (الافتراضي 60) */
        this.fpsMode = '60';
        this.currentTitle = '';
        this._sessionSeq = 0;
        this._currentSessionSeq = 0;
        this._aborted = false;
        this._lastStart = null;
        this._readyResolve = null;
        this._readyReject = null;
        this._readyTimer = null;
        this._fsListenerAdded = false;
        this._wadFallbackUsed = false;
        this._isFullscreen = false;
        this._fpsTimer = null;
        this._frameCount = 0;
        /** دالة اختيارية يعيّنها main.js عند توقف اللعبة من تلقاء نفسها */
        this.onExitCallback = null;
    }

    /* ================= التهيئة ================= */

    async init() {
        console.log(' DoomEngine: تهيئة المحرك...');
        this.container = document.getElementById('dos-container');

        if (!this.checkDosLoaded()) {
            throw new Error(
                'مكتبة js-dos غير محمّلة: الدالة Dos غير معرّفة.\n' +
                'تأكد أن الملف lib/js-dos/js-dos.js موجود، ' +
                'وأنك تفتح الموقع عبر خادم محلي (http://localhost:8000) وليس file://'
            );
        }

        if (!this.checkWebAssembly()) {
            throw new Error('المتصفح لا يدعم WebAssembly. يرجى تحديث المتصفح.');
        }

        console.log(' js-dos محمّل محلياً و WebAssembly مدعوم');
        if (!this._fsListenerAdded) {
            this._fsListenerAdded = true;
            document.addEventListener('fullscreenchange', () => {
                this._isFullscreen = !!document.fullscreenElement;
            });
        }
        return true;
    }

    /** هل تم تحميل مكتبة js-dos فعلياً؟ (هذا هو فحص "Dos is not defined") */
    checkDosLoaded() {
        return typeof window.Dos === 'function';
    }

    checkWebAssembly() {
        try {
            if (typeof WebAssembly === 'object') {
                const mod = new WebAssembly.Module(Uint8Array.of(0x0, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00));
                return mod instanceof WebAssembly.Module;
            }
        } catch (e) {
            return false;
        }
        return false;
    }

    /* ================= ملف WAD ================= */

    setWadFile(file) {
        this.wadFile = file;
        if (file) {
            console.log(` تم تحميل: ${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`);
        }
    }

    /**
     * بايتات ملف WAD: من ملف مرفوع من المستخدم أو من assets/doom2.wad المحلي
     */
    async _getWadBytes(onProgress) {
        let buffer;
        if (this.wadFile) {
            this.updateStatus('قراءة ملف WAD المرفوع...');
            buffer = await this.wadFile.arrayBuffer();
        } else {
            this.updateStatus('تحميل doom2.wad من assets/...');
            try {
                buffer = await this._fetchWithProgress('assets/doom2.wad', onProgress);
            } catch (error) {
                // في نسخ GitHub/الاستضافة غالباً لا يوجد assets/doom2.wad
                // (مستبعد عبر .gitignore) — نستخدم النسخة الكلاسيكية المرفقة
                console.warn('تعذّر تحميل assets/doom2.wad، سيُستخدم lib/doom2/DOOM2.WAD:', error.message);
                this._wadFallbackUsed = true;
                buffer = await this._fetchBytes('lib/doom2/DOOM2.WAD').then((b) => b.buffer);
            }
        }

        // التحقق أن الملف WAD حقيقي (IWAD لنسخة Doom II الكاملة)
        const head = new TextDecoder().decode(new Uint8Array(buffer, 0, 4));
        if (head !== 'IWAD' && head !== 'PWAD') {
            throw new Error('الملف المحدد ليس ملف WAD صالحاً (لا يبدأ بـ IWAD/PWAD)');
        }

        // ملفات doom2.wad الحديثة (إصدارات Doom + Doom II Collection)
        // تحتوي TITLEPIC بعرض 560 بدل 320 الكلاسيكي، فينهار محرك DOS
        // v1.9 برسالة "Bad V_DrawPatch". عند اكتشاف ذلك نستخدم نسخة
        // DOOM2.WAD الكلاسيكية المرفقة محلياً في lib/doom2/DOOM2.WAD.
        if (!this._isClassicWad(buffer)) {
            console.warn(' ملف WAD حديث غير متوافق مع محرك DOS الكلاسيكي (TITLEPIC بعرض غير 320)، سيُستخدم DOOM2.WAD الكلاسيكي المرفق');
            this.updateStatus('ملف WAD حديث غير متوافق مع DOSBox — استخدام النسخة الكلاسيكية المرفقة...');
            buffer = await this._fetchBytes('lib/doom2/DOOM2.WAD').then((b) => b.buffer);
            this._wadFallbackUsed = true;
        }
        return new Uint8Array(buffer);
    }

    /**
     * هل هذا WAD بصيغة كلاسيكية يفهمها محرك Doom v1.9؟
     * الفحص: أول 4 بايتات من lump اسمه TITLEPIC هي (العرض، الارتفاع)
     *   كـ int16 بخطوة صغيرة: الكلاسيكي 320×200، الحديث 560×200.
     * عند غياب TITLEPIC (PWADs) لا نحجب الملف ونتركه كما هو.
     */
    _isClassicWad(buffer) {
        try {
            const view = new DataView(buffer);
            if (view.byteLength < 12) return true;
            const numLumps = view.getInt32(4, true);
            const dirOffset = view.getInt32(8, true);
            if (numLumps <= 0 || dirOffset <= 0) return true;

            const decoder = new TextDecoder();
            for (let i = 0; i < numLumps; i++) {
                const entry = dirOffset + i * 16;
                if (entry + 16 > view.byteLength) break;
                const pos = view.getInt32(entry, true);
                const nameBytes = new Uint8Array(buffer, entry + 8, 8);
                const name = decoder.decode(nameBytes).replace(/\0.*$/, '');
                if (name !== 'TITLEPIC') continue;
                if (pos < 0 || pos + 4 > view.byteLength) return true;
                const width = view.getInt16(pos, true);
                const height = view.getInt16(pos + 2, true);
                return width === 320 && height === 200;
            }
            return true;
        } catch (error) {
            console.warn(' تعذّر فحص توافق WAD:', error.message);
            return true;
        }
    }

    async _fetchWithProgress(url, onProgress) {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(
                `تعذّر تحميل ${url} (${response.status}). ` +
                'تأكد من تشغيل الموقع عبر خادم محلي: python server.py ثم افتح http://localhost:8000'
            );
        }
        const total = Number(response.headers.get('Content-Length')) || 0;
        if (!response.body || !total) {
            return response.arrayBuffer();
        }
        const reader = response.body.getReader();
        const chunks = new Uint8Array(total);
        let received = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.set(value, received);
            received += value.length;
            onProgress?.(received / total);
        }
        return chunks.buffer;
    }

    async _fetchBytes(url, required = true) {
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`${url}: ${response.status}`);
            return new Uint8Array(await response.arrayBuffer());
        } catch (error) {
            if (required) {
                throw new Error(
                    `تعذّر تحميل ${url}. تأكد من تشغيل الموقع عبر خادم محلي (http://localhost:8000) وليس file://`
                );
            }
            console.warn(` تعذّر تحميل ${url} (اختياري):`, error.message);
            return null;
        }
    }

    async _fetchText(url, fallback) {
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`${url}: ${response.status}`);
            return await response.text();
        } catch (error) {
            console.warn(` تعذّر تحميل ${url}، سيُستخدم إعداد احتياطي`, error.message);
            return fallback;
        }
    }

    /* ================= بدء اللعبة ================= */

    _makeAbortError() {
        const err = new Error('تم إلغاء تحميل اللعبة');
        err.name = 'AbortError';
        err.aborted = true;
        return err;
    }

    _assertDosReady() {
        if (!this.checkDosLoaded()) {
            throw new Error(
                'الدالة Dos غير معرّفة: لم تُحمّل مكتبة js-dos من lib/js-dos/js-dos.js. ' +
                'تأكد من فتح الموقع عبر http://localhost:8000 وليس file://'
            );
        }
        this.container = this.container || document.getElementById('dos-container');
        if (!this.container) throw new Error('عنصر الحاوية #dos-container غير موجود في الصفحة');
    }

    /* ================= وضع الفريمات ================= */

    /** ضبط وضع الفريمات المستهدف: '30' أو '60' أو 'unlimited' */
    setFpsMode(mode) {
        const m = String(mode || '60');
        this.fpsMode = (m === '30' || m === 'unlimited') ? m : '60';
        return this.fpsMode;
    }

    /**
     * تطبيق وضع الفريمات على نص إعداد DOSBox:
     *  - '30': frameskip=1 (رسم إطار من كل إطارين) للحصول على ~30 إطاراً مستقراً
     *  - '60': frameskip=0 مع الحفاظ على cycles الإعداد الأصلي
     *  - 'unlimited': frameskip=0 + cycles=max لأقصى سرعة
     */
    _applyFpsToConf(conf) {
        const text = String(conf || '');
        if (!text.trim()) return text;
        const mode = this.fpsMode;
        const frameskip = mode === '30' ? '1' : '0';
        const cycles = mode === 'unlimited' ? 'max' : null;

        let section = '';
        let hasFrameskip = false;
        let hasCycles = false;
        const out = [];
        for (const line of text.split(/\r?\n/)) {
            const sm = line.match(/^\s*\[([^\]]+)\]\s*$/);
            if (sm) section = sm[1].trim().toLowerCase();
            const km = line.match(/^\s*([A-Za-z0-9_]+)\s*=/);
            const key = km ? km[1].toLowerCase() : '';
            if (section === 'render' && key === 'frameskip') {
                out.push('frameskip=' + frameskip);
                hasFrameskip = true;
                continue;
            }
            if (cycles && section === 'cpu' && key === 'cycles') {
                out.push('cycles=' + cycles);
                hasCycles = true;
                continue;
            }
            out.push(line);
        }

        let result = out.join('\n');
        const insertIntoSection = (sec, kv) => {
            const re = new RegExp('^\\[' + sec + '\\]\\s*$', 'mi');
            if (re.test(result)) {
                result = result.replace(re, (m) => m + '\n' + kv);
            } else if (/^\[autoexec\]/mi.test(result)) {
                result = result.replace(/^\[autoexec\]/mi, '[' + sec + ']\n' + kv + '\n[autoexec]');
            } else {
                result += '\n[' + sec + ']\n' + kv + '\n';
            }
        };
        if (!hasFrameskip) insertIntoSection('render', 'frameskip=' + frameskip);
        if (cycles && !hasCycles) insertIntoSection('cpu', 'cycles=' + cycles);
        return result;
    }

    /** تشغيل DOOM II الكلاسيكية من الملفات المحلية (مع دعم WAD مرفوع) */
    async startGame() {
        if (this.isRunning) return;
        this._aborted = false;
        this._lastStart = { type: 'doom2' };
        this._assertDosReady();

        this.updateStatus('تحميل ملفات اللعبة محلياً...');
        this.updateProgress(5);

        const wadPromise = this._getWadBytes((ratio) => {
            const pct = 5 + Math.round(ratio * 35); // 5% -> 40%
            this.updateProgress(pct);
            this.updateStatus(`تحميل doom2.wad... ${Math.round(ratio * 100)}%`);
        });
        const exePromise = this._fetchBytes('lib/doom2/DOOM2.EXE');
        const cfgPromise = this._fetchBytes('lib/doom2/DEFAULT.CFG', false);
        const confPromise = this._fetchText('lib/doom2/dosbox.conf', FALLBACK_DOSBOX_CONF);

        const [wadBytes, exeBytes, cfgBytes, dosboxConf] = await Promise.all([
            wadPromise, exePromise, cfgPromise, confPromise,
        ]);

        if (this._aborted) throw this._makeAbortError();

        if (!/DOOM2\.EXE/i.test(dosboxConf)) {
            throw new Error('ملف lib/doom2/dosbox.conf لا يحتوي أمر تشغيل DOOM2.EXE في [autoexec]');
        }

        const initFs = [
            { path: 'DOOM2.EXE', contents: exeBytes },
            { path: 'DOOM2.WAD', contents: wadBytes },
        ];
        if (cfgBytes) initFs.push({ path: 'DEFAULT.CFG', contents: cfgBytes });

        return this._startPlayer(
            { dosboxConf: this._applyFpsToConf(dosboxConf), initFs },
            'DOOM II'
        );
    }

    /**
     * تشغيل حزمة جاهزة (.jsdos) من رابط أو Blob URL (ملف رفعه المستخدم)
     * @param {string} url رابط الحزمة أو URL.createObjectURL(file)
     * @param {string} [title] اسم اللعبة للعرض
     */
    async startBundle(url, title) {
        if (!url) throw new Error('رابط حزمة اللعبة (.jsdos) مطلوب');
        if (this.isRunning) await this.exit();
        this._aborted = false;
        this._lastStart = { type: 'bundle', url, title: title || '' };
        this._assertDosReady();
        this.updateStatus(`تحميل حزمة اللعبة${title ? ' (' + title + ')' : ''}...`);
        this.updateProgress(10);

        // إعادة بناء الحزمة محلياً بـ JSZip لتطبيق وضع الفريمات على dosbox.conf
        // مع الحفاظ على المجلدات الفرعية (مثل ID1/ في Quake).
        // عند أي فشل نرجع للتشغيل المباشر عبر js-dos نفسه (url).
        if (typeof window.JSZip !== 'undefined') {
            try {
                const rebuilt = await this._rebuildBundleWithFps(url);
                if (rebuilt) return this._startPlayer(rebuilt, title || 'لعبة DOS');
            } catch (error) {
                if (error?.aborted || error?.name === 'AbortError') throw error;
                console.warn(' تعذّر إعادة بناء الحزمة محلياً، سيتم التشغيل المباشر:', error?.message || error);
                this.updateStatus('تعذّر تعديل إعدادات الحزمة — تشغيل مباشر...');
            }
        }
        return this._startPlayer({ url }, title || 'لعبة DOS');
    }

    /** فك حزمة .jsdos وتطبيق وضع الفريمات؛ يُرجع {dosboxConf, initFs} أو null عند التعذر */
    async _rebuildBundleWithFps(url) {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`تعذّر تحميل حزمة اللعبة (${response.status})`);
        const buffer = await response.arrayBuffer();
        if (this._aborted) throw this._makeAbortError();

        this.updateStatus('فك حزمة اللعبة لتطبيق إعدادات الفريمات...');
        this.updateProgress(14);
        const zip = await window.JSZip.loadAsync(buffer);
        if (this._aborted) throw this._makeAbortError();

        const entries = [];
        zip.forEach((path, entry) => {
            if (!entry.dir) entries.push({ path, entry });
        });
        const isConf = (p) => /(^|\/)dosbox\.conf$/i.test(p);
        const confEntry =
            entries.find((e) => /^\.jsdos\/dosbox\.conf$/i.test(e.path)) ||
            entries.find((e) => isConf(e.path)) ||
            null;
        if (!confEntry) return null;

        const confText = await confEntry.entry.async('string');
        if (this._aborted) throw this._makeAbortError();
        if (!confText || !confText.trim()) return null;

        const initFs = [];
        let done = 0;
        for (const e of entries) {
            const rel = e.path.replace(/^\.\//, '');
            // نتخطى ملفات الإعداد والبيانات الوصفية — الإعداد يُمرّر منفصلاً بعد التعديل
            if (/^\.jsdos\//i.test(rel) || isConf(rel)) continue;
            const contents = await e.entry.async('uint8array');
            initFs.push({ path: rel, contents });
            done++;
            if (done % 8 === 0) {
                const ratio = entries.length ? done / entries.length : 1;
                this.updateProgress(Math.round(14 + ratio * 26));
                if (this._aborted) throw this._makeAbortError();
            }
        }
        if (!initFs.length) return null;
        return { dosboxConf: this._applyFpsToConf(confText), initFs };
    }

    /**
     * تشغيل لعبة من ملفات رفعها المستخدم مباشرة (EXE/COM + ملفاتها)
     * @param {Array<File|{path:string,contents:Uint8Array}>|FileList} files
     * @param {string} exeName اسم الملف القابل للتنفيذ داخل الحزمة (مثال: DUNE.EXE)
     * @param {string} [title]
     */
    async startFiles(files, exeName, title) {
        if (!files || !files.length) throw new Error('اختر ملفات اللعبة أولاً');
        const exeBase = String(exeName || '').split(/[\\/]/).pop().trim().toUpperCase();
        if (!/^[A-Z0-9_]+\.(EXE|COM|BAT)$/.test(exeBase)) {
            throw new Error('اسم الملف القابل للتنفيذ غير صالح. مثال صحيح: DUNE.EXE أو GAME.COM');
        }
        if (this.isRunning) await this.exit();
        this._aborted = false;
        this._assertDosReady();
        this.updateStatus('قراءة ملفات اللعبة المرفوعة...');
        this.updateProgress(8);

        const list = Array.from(files);
        const initFs = [];
        for (const item of list) {
            let name;
            let contents;
            if (item instanceof Blob) {
                name = item.name || '';
                contents = new Uint8Array(await item.arrayBuffer());
            } else if (item && typeof item === 'object' && 'contents' in item) {
                name = item.path || '';
                contents = item.contents instanceof Uint8Array ? item.contents : new Uint8Array(item.contents);
            } else {
                throw new Error('صيغة ملف غير مدعومة للرفع');
            }
            const base = String(name).split(/[\\/]/).pop().trim().toUpperCase();
            if (!base) continue;
            initFs.push({ path: base, contents });
            if (this._aborted) throw this._makeAbortError();
        }
        if (!initFs.some((f) => f.path === exeBase)) {
            throw new Error(`الملف ${exeBase} غير موجود ضمن الملفات المرفوعة`);
        }

        const dosboxConf = [
            '[sdl]', 'autolock=true', 'fullscreen=false', 'windowresolution=original',
            'output=surface', 'usescancodes=true', '',
            '[dosbox]', 'machine=svga_s3', 'memsize=16', '',
            '[cpu]', 'core=auto', 'cputype=auto', 'cycles=auto', '',
            '[mixer]', 'nosound=false', 'rate=44100', '',
            '[render]', 'aspect=false', 'scaler=none', '',
            '[midi]', 'mpu401=intelligent', 'mididevice=default', '',
            '[sblaster]', 'sbtype=sb16', 'sbbase=220', 'irq=7', 'dma=1', 'hdma=5', 'sbmixer=true', '',
            '[autoexec]', 'echo off', 'mount c .', 'c:', exeBase, '',
        ].join('\n');

        const gameTitle = title || exeBase;
        // نخزن الإعداد الخام ونطبّق وضع الفريمات عند كل تشغيل (لتعمل إعادة التشغيل بالوضع الحالي)
        this._lastStart = { type: 'files', dosboxConf, initFs, exeName: exeBase, title: gameTitle };
        return this._startPlayer(
            { dosboxConf: this._applyFpsToConf(dosboxConf), initFs },
            gameTitle
        );
    }

    /** إلغاء عملية تحميل/بدء جارية (زر الإلغاء في شاشة التحميل) */
    abortStart() {
        this._aborted = true;
        clearTimeout(this._readyTimer);
        this._readyTimer = null;
        try { this._readyReject?.(this._makeAbortError()); } catch (e) { /* تجاهل */ }
        this._readyResolve = null;
        this._readyReject = null;
        try { this.props?.stop?.(); } catch (e) { console.warn(' تعذّر إيقاف المشغّل أثناء الإلغاء:', e.message); }
        try { this.ci?.exit?.(); } catch (e) { /* تجاهل */ }
        this.props = null;
        this.ci = null;
        this.isRunning = false;
        this.isPaused = false;
        if (this.container) this.container.innerHTML = '';
        this.updateProgress(0);
        this.updateStatus('تم إلغاء التحميل');
    }

    /** النواة العامة لبدء المشغّل: إما بحزمة url أو بـ dosboxConf + initFs */
    async _startPlayer(opts, title) {
        if (this.isRunning) return;
        this._assertDosReady();
        this._aborted = false;
        this.currentTitle = title || '';
        const isBundle = !!opts.url;

        this.updateStatus(isBundle ? `تحميل حزمة ${title || 'اللعبة'}...` : 'بدء DOSBox...');
        this.updateProgress(isBundle ? 15 : 55);
        this.container.innerHTML = '';

        const readyPromise = new Promise((resolve, reject) => {
            this._readyResolve = resolve;
            this._readyReject = reject;
            this._readyTimer = setTimeout(() => {
                if (this._aborted) {
                    reject(this._makeAbortError());
                } else {
                    reject(new Error(
                        'انتهت مهلة بدء DOSBox. ' +
                        'جرّب تحديث الصفحة، وتأكد من فتح الموقع عبر http://localhost:8000'
                    ));
                }
            }, isBundle ? 120_000 : 90_000);
        });
        // منع تحذير unhandled rejection إذا أُلغي التحميل قبل await
        readyPromise.catch(() => {});

        const options = {
            pathPrefix: 'lib/js-dos/emulators/',
            backend: 'dosbox',
            backendLocked: true,
            autoStart: true,
            kiosk: true,
            theme: 'dark',
            lang: 'en',
            volume: this.soundEnabled ? 1 : 0,
            onEvent: (event, arg) => this._onDosEvent(event, arg),
        };
        if (isBundle) {
            options.url = opts.url;
        } else {
            options.dosboxConf = opts.dosboxConf;
            options.initFs = opts.initFs;
        }

        // رقم جلسة جديد: أحداث الخروج من جلسات سابقة تُتجاهَل لاحقاً
        this._currentSessionSeq = ++this._sessionSeq;

        let props;
        try {
            props = Dos(this.container, options);
            this.props = props;
        } catch (error) {
            clearTimeout(this._readyTimer);
            this._readyResolve = null;
            this._readyReject = null;
            throw new Error('فشل إنشاء مشغّل js-dos: ' + error.message);
        }

        if (this._aborted) {
            try { props?.stop?.(); } catch (e) { /* تجاهل */ }
            clearTimeout(this._readyTimer);
            throw this._makeAbortError();
        }

        this.updateStatus('في انتظار جاهزية DOSBox...');
        this.updateProgress(70);

        try {
            await readyPromise;
        } catch (error) {
            clearTimeout(this._readyTimer);
            try { props?.stop?.(); } catch (e) { /* تجاهل */ }
            if (this.props === props) this.props = null;
            throw error;
        }
        clearTimeout(this._readyTimer);
        this._readyResolve = null;
        this._readyReject = null;

        if (this._aborted) {
            try { props?.stop?.(); } catch (e) { /* تجاهل */ }
            throw this._makeAbortError();
        }

        this.isRunning = true;
        this.isPaused = false;
        this.updateProgress(100);
        this.updateStatus(` ${title || 'اللعبة'} تعمل الآن!`);
        console.log(' ci-ready: DOSBox جاهز واللعبة تعمل');
    }

    _onDosEvent(event, arg) {
        console.log(' js-dos event:', event);
        if (event === 'ci-ready') {
            if (this._aborted) {
                try { this.props?.stop?.(); } catch (e) { /* تجاهل */ }
                return;
            }
            this.ci = arg;
            clearTimeout(this._readyTimer);
            this._readyResolve?.();
            this._attachCiEvents(this._currentSessionSeq);
        } else if (event === 'emu-ready') {
            this.updateProgress(Math.max(this._currentProgress(), 65));
            this.updateStatus('تم تحميل محاكي DOSBox...');
        }
    }

    _attachCiEvents(sessionSeq) {
        if (!this.ci?.events) return;
        try {
            this.ci.events().onFrame(() => {
                if (sessionSeq === this._sessionSeq) this._countFrame();
            });
            this.ci.events().onExit(() => {
                // تجاهل خروج جلسة قديمة وصل متأخراً أثناء تشغيل لعبة جديدة
                if (sessionSeq !== this._sessionSeq) {
                    console.log(' تجاهل حدث خروج لجلسة قديمة');
                    return;
                }
                console.log(' انتهت اللعبة (DOSBox exit)');
                const wasRunning = this.isRunning;
                this.isRunning = false;
                // لا نُعلم الواجهة إلا إذا خرجت اللعبة من تلقاء نفسها أثناء عملها
                // (الخروج اليدوي من الواجهة يمرّ عبر engineExit ولديه معالجته الخاصة)
                if (wasRunning) this.onExitCallback?.();
            });
            this.ci.events().onMessage((type, ...args) => {
                if (type === 'error') console.error(' DOSBox:', ...args);
                else console.log('DOSBox:', ...args);
            });
        } catch (error) {
            console.warn(' تعذّر ربط أحداث CommandInterface:', error.message);
        }
        this.startFPSMonitor();
    }

    _currentProgress() {
        const fill = document.getElementById('progress-fill');
        return fill ? Number.parseInt(fill.style.width, 10) || 0 : 0;
    }

    /* ================= التحكم ================= */

    togglePause() {
        if (!this.ci && !this.props) return false;
        this.isPaused = !this.isPaused;
        try {
            if (this.props?.setPaused) this.props.setPaused(this.isPaused);
            else if (this.isPaused) this.ci?.pause();
            else this.ci?.resume();
        } catch (error) {
            console.warn(' تعذّر تبديل الإيقاف:', error.message);
        }
        return this.isPaused;
    }

    toggleSound() {
        this.soundEnabled = !this.soundEnabled;
        try {
            if (this.soundEnabled) this.ci?.unmute();
            else this.ci?.mute();
        } catch (error) {
            console.warn(' تعذّر تبديل الصوت (CI):', error.message);
        }
        try {
            this.props?.setVolume?.(this.soundEnabled ? 1 : 0);
        } catch (error) {
            console.warn(' تعذّر تبديل الصوت (Props):', error.message);
        }
        return this.soundEnabled;
    }

    /** إرسال ضغطة مفتاح إلى DOSBox (الضغط مستمر حتى keyUp) */
    sendKeyEvent(keyCode, pressed) {
        try {
            this.ci?.sendKeyEvent?.(keyCode, pressed);
        } catch (error) {
            console.warn(' تعذّر إرسال المفتاح:', error.message);
        }
    }

    /** ضغطة كاملة (ضغط + تحرير) */
    simulateKeyPress(keyCode) {
        try {
            this.ci?.simulateKeyPress?.(keyCode);
        } catch (error) {
            console.warn(' تعذّر محاكاة ضغطة المفتاح:', error.message);
        }
    }

    /* ================= دورة الحياة ================= */

    async restart() {
        const last = this._lastStart;
        await this.exit();
        if (!last) return this.startGame();
        if (last.type === 'bundle') return this.startBundle(last.url, last.title);
        if (last.type === 'files') {
            return this._startPlayer(
                { dosboxConf: this._applyFpsToConf(last.dosboxConf), initFs: last.initFs },
                last.title
            );
        }
        return this.startGame();
    }

    async exit() {
        this._aborted = true;
        try { this._readyReject?.(this._makeAbortError()); } catch (e) { /* تجاهل */ }
        this._readyResolve = null;
        this._readyReject = null;
        this.isRunning = false;
        this.isPaused = false;
        this._isFullscreen = false;
        this.stopFPSMonitor();
        clearTimeout(this._readyTimer);

        try {
            if (this.props?.stop) {
                await this.props.stop();
            } else if (this.ci?.exit) {
                await this.ci.exit();
            }
        } catch (error) {
            console.warn(' خطأ أثناء إيقاف DOSBox:', error.message);
        }

        this.props = null;
        this.ci = null;
        if (this.container) this.container.innerHTML = '';
    }

    toggleFullscreen() {
        const target = document.getElementById('game-screen') || this.container;
        const active = this._isFullscreen || !!document.fullscreenElement;
        try {
            if (active) {
                if (document.fullscreenElement) {
                    document.exitFullscreen?.().catch(() => {});
                } else if (this.props?.setFullScreen) {
                    this.props.setFullScreen(false);
                }
                this._isFullscreen = false;
                return false;
            }
            if (this.props?.setFullScreen) {
                this.props.setFullScreen(true);
                this._isFullscreen = true;
                return true;
            }
        } catch (error) {
            console.warn(' تعذّر ملء الشاشة عبر js-dos، سيتم استخدام واجهة المتصفح:', error.message);
        }
        // احتياطي واجهة المتصفح: نعتمد على الحالة السابقة لا على fullscreenElement فقط
        if (active) {
            document.exitFullscreen?.().catch(() => {});
            this._isFullscreen = false;
            return false;
        }
        target?.requestFullscreen?.().then(() => {
            this._isFullscreen = true;
        }).catch(() => { this._isFullscreen = false; });
        return true;
    }

    get fullscreenActive() {
        return this._isFullscreen || !!document.fullscreenElement;
    }

    /* ================= FPS ================= */

    _countFrame() {
        this._frameCount++;
    }

    startFPSMonitor() {
        this.stopFPSMonitor();
        this._frameCount = 0;
        this._fpsTimer = setInterval(() => {
            if (!this.isRunning) return;
            this.fps = this._frameCount;
            this._frameCount = 0;
            const fpsEl = document.getElementById('stat-fps');
            if (fpsEl) fpsEl.textContent = String(this.fps);
        }, 1000);
    }

    stopFPSMonitor() {
        if (this._fpsTimer) {
            clearInterval(this._fpsTimer);
            this._fpsTimer = null;
        }
    }

    /* ================= واجهة التحميل ================= */

    updateProgress(percent) {
        const clamped = Math.max(0, Math.min(100, Math.round(percent)));
        const fill = document.getElementById('progress-fill');
        const text = document.getElementById('progress-text');
        if (fill) fill.style.width = clamped + '%';
        if (text) text.textContent = clamped + '%';
    }

    updateStatus(text) {
        const status = document.getElementById('loader-status');
        if (status) status.textContent = text;
    }
}

// تصدير المحرك والمفاتيح
window.DoomEngine = DoomEngine;
window.DOOM_KEYS = DOOM_KEYS;
