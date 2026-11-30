"""Builds the user manuals (English, Spanish, Italian, Portuguese) as PDF, in the style of the
Rthoptera Desk manual: body_<lang>.html + cover + contents (with page numbers) + style.css,
printed with headless Chrome. Page numbers are found by reading the PDF back with pdftotext.

    python docs/manual/build.py            (all languages)
    python docs/manual/build.py es it      (some)

Screenshots: shots/<name>_<lang>.png, taken from the app's demo mode
(npm run dev, then http://localhost:1420/?demo&lang=<lang>[&dialog=names|export]).
"""
import html
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUTDIR = HERE.parent  # docs/
VERSION = "0.4.2"
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "google-chrome",
]
CHROME = next((c for c in CHROME_CANDIDATES if os.path.exists(c)), CHROME_CANDIDATES[-1])

L = {
    "en": dict(
        manual="User Manual", file="Rthoptera_File_Explorer_User_Manual",
        tag="From the field to the analysis: Rthoptera Field records and recorder audio, paired, checked and ready for Rthoptera Desk",
        date="November 2026", version="Version", contents="Contents", figures="List of figures", figure="Figure",
        short={"main": "The main window", "names": "The Names dialog", "export": "The export dialog"},
    ),
    "es": dict(
        manual="Manual de Usuario", file="Rthoptera_File_Explorer_Manual_de_Usuario",
        tag="Del terreno al análisis: registros de Rthoptera Field y audio de la grabadora, emparejados, revisados y listos para Rthoptera Desk",
        date="Noviembre 2026", version="Versión", contents="Contenido", figures="Lista de figuras", figure="Figura",
        short={"main": "La ventana principal", "names": "El diálogo Nombres", "export": "El diálogo de exportación"},
    ),
    "it": dict(
        manual="Manuale Utente", file="Rthoptera_File_Explorer_Manuale_Utente",
        tag="Dal campo all'analisi: registrazioni di Rthoptera Field e audio del registratore, abbinate, controllate e pronte per Rthoptera Desk",
        date="Novembre 2026", version="Versione", contents="Indice", figures="Elenco delle figure", figure="Figura",
        short={"main": "La finestra principale", "names": "La finestra Nomi", "export": "La finestra di esportazione"},
    ),
    "pt": dict(
        manual="Manual do Usuário", file="Rthoptera_File_Explorer_Manual_do_Usuario",
        tag="Do campo à análise: registros do Rthoptera Field e áudio do gravador, pareados, verificados e prontos para o Rthoptera Desk",
        date="Novembro 2026", version="Versão", contents="Sumário", figures="Lista de figuras", figure="Figura",
        short={"main": "A janela principal", "names": "O diálogo Nomes", "export": "O diálogo de exportação"},
    ),
}


def clean(t):
    return html.unescape(re.sub(r"<[^>]+>", "", t)).strip()


def build(lang):
    s = L[lang]
    header = f"Rthoptera File Explorer {VERSION} — {s['manual']}"
    css = (HERE / "style.css").read_text(encoding="utf-8").replace("{HEADER}", header)
    body = (HERE / f"body_{lang}.html").read_text(encoding="utf-8")
    out_pdf = OUTDIR / f"{s['file']}_v{VERSION}.pdf"
    out_html = HERE / f"manual_{lang}.html"

    # number the figures (and anchor them for the list of figures)
    figs = []

    def num(m):
        n = len(figs) + 1
        figs.append((n, s["short"].get(m.group(1).split("_")[0], m.group(1))))
        return m.group(0).replace("<figcaption>", f'<figcaption id="fig{n}"><b>{s["figure"]} {n}.</b> ')

    body = re.sub(r'<img src="shots/([^"]+)\.png"[^>]*><figcaption>', num, body)
    heads = re.findall(r'<h([12])[^>]*id="([^"]+)"[^>]*>(.*?)</h\1>', body, flags=re.S)
    entries = [(int(lv), i, clean(t)) for lv, i, t in heads]
    # a sentence that only appears in the body (not in the contents): where page counting starts
    first_p = clean(re.search(r"<p>(.*?)</p>", body, re.S).group(1))[:40]

    def toc_html(pages):
        out = [f'<div class="toc"><h1 class="first" style="page-break-before:avoid">{s["contents"]}</h1>']
        for lv, i, t in entries:
            out.append(f'<div class="row l{lv}"><span class="t">{html.escape(t)}</span><span class="d"></span><span class="n">{pages.get(i, "")}</span></div>')
        out.append(f'<h2 style="margin-top:9mm;break-after:avoid">{s["figures"]}</h2>')
        for n, t in figs:
            out.append(f'<div class="row l2"><span class="t">{s["figure"]} {n}. {html.escape(t)}</span><span class="d"></span><span class="n">{pages.get(f"fig{n}", "")}</span></div>')
        out.append("</div>")
        return "\n".join(out)

    cover = f"""<div class="cover"><div class="band"></div><img src="logo.png">
<h1><b>Rthoptera</b> File Explorer</h1><div class="sub">{s['manual']}</div>
<div class="tag2">{html.escape(s['tag'])}</div>
<div class="ver">{s['version']} {VERSION} &nbsp;&middot;&nbsp; {s['date']}</div>
<div class="fine">Rthoptera File Explorer &nbsp;&middot;&nbsp; github.com/panchorivasf/rthoptera-file-explorer</div></div>"""

    def render(pages):
        out_html.write_text(
            f"<!doctype html><html lang='{lang}'><head><meta charset='utf-8'><title>{header}</title><style>{css}</style></head>"
            f"<body>{cover}{toc_html(pages)}{body}</body></html>",
            encoding="utf-8",
        )
        subprocess.run(
            [CHROME, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", "--allow-file-access-from-files",
             f"--print-to-pdf={out_pdf}", out_html.as_uri()],
            check=True, capture_output=True, timeout=180,
        )

    def page_map():
        txt = subprocess.run(["pdftotext", "-enc", "UTF-8", "-layout", str(out_pdf), "-"], capture_output=True).stdout.decode("utf-8", "replace")
        pgs = txt.split("\f")
        key0 = re.sub(r"\s+", " ", first_p)[:30]
        cutoff = next((n for n, pg in enumerate(pgs, 1) if key0 in re.sub(r"\s+", " ", pg)), 1) - 1
        res = {}
        for lv, i, t in entries:
            key = re.sub(r"\s+", " ", t)[:38]
            for n, pg in enumerate(pgs, start=1):
                if n <= cutoff:
                    continue
                flat = re.sub(r"[ \t]+", " ", pg)
                if any(line.strip().startswith(key) for line in flat.split("\n")):
                    res[i] = n
                    break
        for n, _ in figs:
            for k, pg in enumerate(pgs, start=1):
                if k > cutoff and re.search(rf"^\s*{s['figure']} {n}\.", pg, re.M):
                    res[f"fig{n}"] = k
                    break
        return res

    render({})
    pm = page_map()
    render(pm)
    pm2 = page_map()
    if pm2 != pm:
        render(pm2)
        pm2 = page_map()
    missing = [t for lv, i, t in entries if i not in pm2]
    print(f"{lang}: {out_pdf.name} — {len(entries)} headings, {len(figs)} figures" + (f"; not located: {missing}" if missing else ""))


if __name__ == "__main__":
    for lang in sys.argv[1:] or list(L):
        build(lang)
