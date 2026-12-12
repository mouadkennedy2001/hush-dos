"""خادم محلي بسيط لمشروع Doom II Web.

js-dos و WebAssembly والملفات المحلية (WAD/WASM) لا تعمل عبر بروتوكول
file:// بسبب قيود المتصفح (CORS)، لذلك يجب خدمة المشروع عبر HTTP.

التشغيل:
    python server.py            # يفتح http://localhost:8000 تلقائياً
    python server.py 8080       # منفذ مخصص
    python server.py --no-browser
"""

import functools
import mimetypes
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# النوع الصحيح لملفات WebAssembly - بدونه يرفض بعض المتصفحات تحميل WASM
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("application/zip", ".jsdos")

ROOT = Path(__file__).resolve().parent


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):  # إخفاء سجلات الطلبات العادية
        if " 4" in fmt or " 5" in fmt:
            super().log_message(fmt, *args)


def main() -> int:
    # كونسول ويندوز الافتراضي cp1252 ينهار مع الإيموجي/العربية
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    port = int(args[0]) if args and args[0].isdigit() else 8000
    open_browser = "--no-browser" not in sys.argv

    handler = functools.partial(QuietHandler, directory=str(ROOT))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)

    url = f"http://localhost:{port}/"
    print("Doom II Web — الخادم المحلي يعمل")
    print(f"   افتح في المتصفح: {url}")
    print("   لإيقاف الخادم: Ctrl+C")

    if open_browser:
        import webbrowser

        webbrowser.open(url)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nتم إيقاف الخادم.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
