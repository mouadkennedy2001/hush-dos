/**
 * ========================================
 *  Hush-DOS — GoldSrc Loader (Xash3D FWGS WebAssembly)
 *  تشغيل Half-Life و Counter-Strike 1.6 من مجلدات المستخدم
 *  (valve / cstrike) بمحرك مفتوح المصدر متوافق مع GoldSrc.
 *
 *  الحزم المضمّنة محلياً في lib/xash/ (من npm عبر jsDelivr، ترخيص MIT):
 *   - xash3d-fwgs@1.2.2   : المحرك Xash3D FWGS (WebAssembly)
 *   - hlsdk-portable@0.1.2: مكتبتا Half-Life (client/server)
 *   - cs16-client@0.1.2   : مكتبات Counter-Strike 1.6 (menu/client/server/YaPB)
 *
 *  طريقة الربط مستوحاة من مشروع WebXash المفتوح:
 *  كتابة ملفات المستخدم في الذاكرة الافتراضية /rodir/ ثم extras.pk3
 *  الخاص بالمحرك، ثم xash.main(). الأوامر عبر Cmd_ExecuteString.
 *
 *  ملاحظة: المحرك لا يُعاد تشغيله داخل نفس الصفحة بسهولة؛ الخروج منه
 *  يكون بإعادة تحميل الصفحة (نفس أسلوب WebXash).
 * ========================================
 */

import { Xash3D } from '../lib/xash/xash3d-fwgs/dist/index.js';

const LIB_BASE = new URL('../lib/xash/', import.meta.url).href;
const asset = (rel) => new URL(rel, LIB_BASE).href;

const URLS = {
    xash: asset('xash3d-fwgs/dist/xash.wasm'),
    filesystem: asset('xash3d-fwgs/dist/filesystem_stdio.wasm'),
    menuHl: asset('xash3d-fwgs/dist/libmenu.wasm'),
    webgl2: asset('xash3d-fwgs/dist/libref_webgl2.wasm'),
    soft: asset('xash3d-fwgs/dist/libref_soft.wasm'),
    extras: asset('xash3d-fwgs/dist/valve/extras.pk3'),
    hlClient: asset('hlsdk-portable/dist/valve/cl_dlls/client_emscripten_wasm32.wasm'),
    hlServer: asset('hlsdk-portable/dist/valve/dlls/hl_emscripten_wasm32.wasm'),
    csMenu: asset('cs16-client/dist/cstrike/cl_dlls/menu_emscripten_wasm32.wasm'),
    csClient: asset('cs16-client/dist/cstrike/cl_dlls/client_emscripten_wasm32.wasm'),
    csServer: asset('cs16-client/dist/cstrike/dlls/cs_emscripten_wasm32.wasm'),
    csYapb: asset('cs16-client/dist/cstrike/dlls/yapb_emscripten_wasm32.wasm'),
};

const RO_DIR = '/rodir/';

const DYNAMIC_LIBRARIES = [
    'filesystem_stdio.wasm',
    'libref_webgl2.wasm',
    'cl_dlls/client_emscripten_wasm32.wasm',
    'cl_dlls/menu_emscripten_wasm32.wasm',
    'dlls/hl_emscripten_wasm32.wasm',
    'dlls/bshift_emscripten_wasm32.wasm',
    'dlls/opfor_emscripten_wasm32.wasm',
    'dlls/cs_emscripten_wasm32.wasm',
    'dlls/mp_emscripten_wasm32.wasm',
    'dlls/yapb_emscripten_wasm32.wasm',
];

const MARKERS = ['valve', 'cstrike', 'bshift', 'opfor'];

/** تطبيع مسار: إزالة كل ما قبل أول مقطع معروف (valve/cstrike/...) خلال أول 3 مقاطع */
export function normalizeGoldsrcPath(rawPath) {
    const parts = String(rawPath || '')
        .replace(/\\/g, '/')
        .split('/')
        .filter((s) => s.length && s !== '.' && s !== '..');
    if (!parts.length) return '';
    for (let i = 0; i < Math.min(3, parts.length); i++) {
        if (MARKERS.includes(parts[i].toLowerCase())) {
            return parts.slice(i).join('/');
        }
    }
    return parts.length > 1 ? parts.slice(1).join('/') : parts.join('/');
}

function buildFilesMap(mode) {
    const isCS = mode === 'cs';
    const menu = isCS ? URLS.csMenu : URLS.menuHl;
    const client = isCS ? URLS.csClient : URLS.hlClient;
    const server = isCS ? URLS.csServer : URLS.hlServer;
    return {
        'xash.wasm': URLS.xash,
        'filesystem_stdio.wasm': URLS.filesystem,
        'cl_dlls/menu_emscripten_wasm32.wasm': menu,
        'cl_dlls/client_emscripten_wasm32.wasm': client,
        'dlls/hl_emscripten_wasm32.wasm': URLS.hlServer,
        'dlls/bshift_emscripten_wasm32.wasm': URLS.hlServer,
        'dlls/opfor_emscripten_wasm32.wasm': URLS.hlServer,
        'dlls/cs_emscripten_wasm32.wasm': URLS.csServer,
        'dlls/mp_emscripten_wasm32.wasm': URLS.csServer,
        'dlls/yapb_emscripten_wasm32.wasm': URLS.csYapb,
        'libref_webgl2.wasm': URLS.webgl2,
        'libref_soft.wasm': URLS.soft,
        'libvgui_support.wasm': menu,
    };
}

function buildLaunchArgs(mode, gameDir) {
    // فريمات GoldSrc غير محدودة افتراضياً (fps_max 0) كما هو مطلوب
    const common = ['-windowed', '+hud_scale', '1', '+volume', '0.5', '+fps_max', '0'];
    if (mode === 'cs') {
        return ['-game', 'cstrike', '+_vgui_menus', '0', ...common];
    }
    const dir = (gameDir || 'valve').toLowerCase();
    if (dir && dir !== 'valve') return ['-game', dir, ...common];
    return [...common];
}

function writeEntry(FS, relPath, data) {
    const path = RO_DIR + relPath;
    const slash = path.lastIndexOf('/');
    if (slash > 0) FS.mkdirTree(path.substring(0, slash));
    FS.writeFile(path, data);
}

/* ================= بديل gfx.wad الأساسي =================
 * محرك Xash يتحقق في Host_InitCommon من وجود اللمب "gfx/conchars"
 * (داخل gfx.wad في مجلد valve) ويتوقف فوراً عند غيابه:
 *   "Host_InitCommon: couldn't load gfx.wad"
 * يحدث ذلك عندما يُرفع مجلد cstrike وحده لـ CS (بدون مجلد valve المصاحب
 * الذي يحتوي gfx.wad) أو عندما تكون نسخة HL ناقصة الملف.
 * عند غياب gfx.wad من ملفات المستخدم نولّد هنا WAD3 صالحاً بلمبات
 * أسماء قياسية (CONCHARS/LAMBDA/...) بصور QPIC شفافة فارغة، فتمرّ
 * بوابة المحرك وتعمل القوائم (خطوط TTF من extras.pk3) واللعب؛
 * اللمبات الأصلية — إن وُجدت — لا تُستبدل أبداً.
 */
function makeQpicLumpData(size) {
    const pixels = size * size;
    const data = new Uint8Array(8 + pixels + 4 + 768);
    const view = new DataView(data.buffer);
    view.setInt32(0, size, true);            // width
    view.setInt32(4, size, true);            // height
    data.fill(255, 8, 8 + pixels);           // فهرس 255 شفاف في صور GoldSrc
    view.setInt32(8 + pixels, 256, true);    // عدد ألوان اللوحة
    const palBase = 8 + pixels + 4;
    for (let i = 0; i < 256; i++) {
        const c = i === 255 ? [255, 0, 255] : [i, i, i];
        data[palBase + i * 3] = c[0];
        data[palBase + i * 3 + 1] = c[1];
        data[palBase + i * 3 + 2] = c[2];
    }
    return data;
}

/** بناء ملف WAD3 صالح باللمبات القياسية لملف gfx.wad (بدون أي محتوى أصلي) */
export function buildMinimalGfxWad() {
    const lumps = [
        { name: 'CONCHARS', size: 128, type: 0x42 },
        { name: 'LAMBDA', size: 128, type: 0x42 },
        { name: 'LAMBDA64', size: 64, type: 0x42 },
        { name: 'LAMBDA32', size: 32, type: 0x42 },
        { name: 'PAUSED', size: 64, type: 0x42 },
        { name: 'BACKTILE', size: 64, type: 0x42 },
    ];
    const datas = lumps.map((l) => makeQpicLumpData(l.size));
    const headerSize = 12;
    const totalLumpBytes = datas.reduce((s, d) => s + d.length, 0);
    const infoOffset = headerSize + totalLumpBytes;
    const wad = new Uint8Array(infoOffset + lumps.length * 32);
    const view = new DataView(wad.buffer);
    wad.set([0x57, 0x41, 0x44, 0x33], 0); // WAD3
    view.setInt32(4, lumps.length, true);
    view.setInt32(8, infoOffset, true);
    let pos = headerSize;
    lumps.forEach((lump, i) => {
        const data = datas[i];
        wad.set(data, pos);
        const info = infoOffset + i * 32;
        view.setInt32(info, pos, true);          // filepos
        view.setInt32(info + 4, data.length, true); // disksize
        view.setInt32(info + 8, data.length, true); // size
        wad[info + 12] = lump.type;
        wad[info + 13] = 0;                      // compression
        // 14..15 محشو صفري
        for (let c = 0; c < lump.name.length; c++) wad[info + 16 + c] = lump.name.charCodeAt(c);
        pos += data.length;
    });
    return wad;
}

/**
 * بدء محرك Xash3D مع ملفات المستخدم.
 * @param {object} opts
 * @param {HTMLCanvasElement} opts.canvas
 * @param {'hl'|'cs'} opts.mode
 * @param {Array<{path:string, file:Blob}>} [opts.files] ملفات مجلد مختار (مسارات خام)
 * @param {Blob} [opts.zipFile] ملف ZIP يحتوي مجلد اللعبة
 * @param {string} [opts.gameDir] مجلد اللعبة المكتشف (valve/cstrike/bshift/opfor)
 * @param {(pct:number, text:string)=>void} [opts.onProgress]
 * @returns {Promise<Xash3D>}
 */
export async function startXash(opts) {
    const { canvas, mode, files, zipFile, gameDir, onProgress } = opts || {};
    if (!canvas) throw new Error('عنصر canvas غير متوفر لتشغيل GoldSrc');
    const progress = (pct, text) => { try { onProgress?.(pct, text); } catch (e) { /* تجاهل */ } };

    const filesMap = buildFilesMap(mode);
    const args = buildLaunchArgs(mode, gameDir);

    // منفذ GLFW داخل المحرك يتبنى حجم الكانفس الحالي كنافذة اللعبة؛
    // بدونه يبقى الكانفس 300x150 الافتراضي فتُقصّ القوائم والمشهد.
    const stage = canvas.parentElement;
    const targetW = Math.round(Math.max(640, Math.min(1600, (stage?.clientWidth || canvas.clientWidth || 1280))));
    const targetH = Math.round(Math.max(480, Math.min(1200, (stage?.clientHeight || canvas.clientHeight || 720))));
    canvas.width = targetW;
    canvas.height = targetH;

    progress(8, 'تهيئة محرك Xash3D (WebAssembly)...');
    const xash = new Xash3D({
        canvas,
        arguments: args,
        dynamicLibraries: [...DYNAMIC_LIBRARIES],
        filesMap,
        libraries: {
            filesystem: URLS.filesystem,
            xash: URLS.xash,
            menu: filesMap['cl_dlls/menu_emscripten_wasm32.wasm'],
            client: filesMap['cl_dlls/client_emscripten_wasm32.wasm'],
            server: filesMap['dlls/hl_emscripten_wasm32.wasm'],
        },
        module: {
            locateFile: (path) => filesMap[path] || path,
            print: (log) => console.log('[Xash]', log),
            printErr: (log) => console.warn('[Xash]', log),
        },
    });

    await xash.init();
    const FS = xash.em?.FS;
    if (!FS) throw new Error('تعذّر الوصول إلى نظام ملفات محرك Xash');

    FS.mkdirTree(RO_DIR);

    // هل وُجد gfx.wad ضمن ملفات المستخدم؟ (إن غاب سنولّد بديلاً أساسياً قبل بدء المحرك)
    let hasGfxWad = false;
    const noteGfxWad = (relPath) => {
        if (/(^|\/)gfx\.wad$/i.test(String(relPath || ''))) hasGfxWad = true;
    };

    if (zipFile) {
        if (typeof window.JSZip === 'undefined') {
            throw new Error('مكتبة فك الضغط (JSZip) غير محمّلة');
        }
        progress(16, 'فك ملف ZIP الخاص باللعبة...');
        const zip = await window.JSZip.loadAsync(zipFile);
        const entries = [];
        zip.forEach((path, entry) => { if (!entry.dir) entries.push({ path, entry }); });
        let done = 0;
        for (const e of entries) {
            const rel = normalizeGoldsrcPath(e.path);
            if (!rel) continue;
            noteGfxWad(rel);
            const data = await e.entry.async('uint8array');
            writeEntry(FS, rel, data);
            done++;
            if (done % 16 === 0) {
                progress(Math.round(16 + (done / Math.max(1, entries.length)) * 62), `نسخ ملفات اللعبة... ${done}/${entries.length}`);
            }
        }
    } else if (files && files.length) {
        let done = 0;
        const total = files.length;
        for (const f of files) {
            const rel = normalizeGoldsrcPath(f.path || f.file?.name || '');
            if (!rel) { done++; continue; }
            noteGfxWad(rel);
            const blob = f.file || f;
            const data = new Uint8Array(await blob.arrayBuffer());
            writeEntry(FS, rel, data);
            done++;
            if (done % 16 === 0) {
                progress(Math.round(16 + (done / Math.max(1, total)) * 62), `نسخ ملفات اللعبة... ${done}/${total}`);
            }
        }
    } else {
        throw new Error('لم يتم اختيار ملفات لعبة GoldSrc');
    }

    // إصلاح "Host_InitCommon: couldn't load gfx.wad":
    // إن لم يوجد gfx.wad في ملفات المستخدم (مثل رفع cstrike وحده بدون valve)
    // نكتب بديلاً أساسياً صالحاً في مجلد اللعبة ومجلد valve قبل بدء المحرك.
    if (!hasGfxWad) {
        progress(80, 'ملف gfx.wad مفقود — إنشاء بديل أساسي لبدء المحرك...');
        try {
            const minimalWad = buildMinimalGfxWad();
            const dirs = [];
            const gameLower = (gameDir || (mode === 'cs' ? 'cstrike' : 'valve')).toLowerCase();
            if (gameLower) dirs.push(gameLower);
            if (!dirs.includes('valve')) dirs.push('valve');
            for (const dir of dirs) {
                writeEntry(FS, dir + '/gfx.wad', minimalWad);
            }
            console.log('[Xash] تم توليد gfx.wad أساسي في:', dirs.join(', '));
        } catch (e) {
            console.warn('[Xash] تعذّر توليد gfx.wad الأساسي:', e?.message || e);
        }
    }

    progress(82, 'تحميل ملفات المحرك المساعدة (extras.pk3)...');
    const extrasResp = await fetch(URLS.extras);
    if (!extrasResp.ok) throw new Error(`تعذّر تحميل extras.pk3 (${extrasResp.status})`);
    FS.writeFile(RO_DIR + 'extras.pk3', new Uint8Array(await extrasResp.arrayBuffer()));

    FS.chdir(RO_DIR);
    progress(92, 'بدء محرك GoldSrc...');
    xash.main();
    progress(100, 'المحرك يعمل الآن!');
    return xash;
}

/** تنفيذ أمر في كونسول المحرك بأمان */
export function execCmd(xash, cmd) {
    try { xash?.Cmd_ExecuteString?.(cmd); } catch (e) { console.warn('[Xash] cmd:', e?.message || e); }
}

/** ضغطة أمر مؤقتة مثل +attack ثم -attack */
export function pulseCmd(xash, cmd, ms = 90) {
    if (!xash) return;
    execCmd(xash, cmd);
    setTimeout(() => { if (cmd.startsWith('+')) execCmd(xash, '-' + cmd.slice(1)); }, ms);
}

/** إيقاف المحرك (الخروج الكامل من الصفحة يُدار من main.js) */
export function stopXash(xash) {
    try { xash?.quit?.(); } catch (e) { /* تجاهل */ }
}
