"""Texas publishes its bills on a public FTP server. Open States' scraper opens a new connection for every folder and
every file, and the server starts refusing them partway through. This runs the same scraper over one connection.

    python tx.py tx bills session=90R --scrape ...      (inside the Open States image)
"""
import ftplib
import re
import sys
import time

from tx.bills import TXBillScraper as S

HOST = S._FTP_ROOT
LINE = re.compile(r"^\d{2}-\d{2}-\d{2}\s+\d{2}:\d{2}[AP]M\s+(<DIR>)?\s+(?:\d+)?\s+(.+?)\s*$")
ftp = None


def steady(fn, tries=7):
    """Run fn on the one connection, opening it again if the server hangs up."""
    global ftp
    for i in range(tries):
        try:
            if ftp is None:
                ftp = ftplib.FTP(HOST, timeout=60)
                ftp.login()
            return fn()
        except ftplib.error_perm:
            raise
        except (OSError, EOFError, ftplib.Error):
            ftp = None
            if i == tries - 1:
                raise
            time.sleep(4 * (i + 1))


def listing(path):
    lines = []
    ftp.cwd("/" + path)
    ftp.retrlines("LIST", lines.append)
    return lines


def files(self, path):
    try:
        lines = steady(lambda: listing(path))
    except ftplib.error_perm:
        self.info(f"nothing at {path} yet")
        return
    for line in lines:
        m = LINE.match(line)
        if not m:
            continue
        if m[1]:
            yield from files(self, f"{path}/{m[2]}")
        else:
            yield f"ftp://{HOST}/{path}/{m[2]}"


class Page:
    def __init__(self, body):
        self.content = body
        self.text = body.decode("utf-8", "replace")


def fetch(path):
    parts = []
    ftp.retrbinary("RETR /" + path, parts.append)
    return b"".join(parts)


web_get = S.get


def get(self, url, *args, **kwargs):
    if not url.startswith("ftp://"):
        return web_get(self, url, *args, **kwargs)
    page = Page(steady(lambda: fetch(url.split(HOST + "/", 1)[1])))
    time.sleep(0.05)
    return page


S._get_ftp_files = files
S.get = get

if __name__ == "__main__":
    from openstates.cli.update import main

    main()
