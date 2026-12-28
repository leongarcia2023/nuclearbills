"""Runs one of Open States' scrapers inside their image:  python run.py tx bills session=90R --scrape ...

It is their command with three things changed:

1. A session their volunteers haven't added yet can be supplied (NB_SESSION, from AHEAD in states.mjs), so the first
   weeks of January aren't missed.
2. Their check that a legislature's list of sessions matches their own is skipped. It is there to nudge their
   maintainers, and it would stop the whole state the day a legislature lists a session nobody has added yet.
3. Texas publishes its bills on a public FTP server. Their scraper opens a new connection for every folder and every
   file, and the server starts refusing them partway through. Here it all goes over one connection, and a file is
   only downloaded again when the server's listing says it changed.
"""
import atexit
import ftplib
import importlib
import json
import os
import re
import sys
import time

from openstates.cli import update

ahead = json.loads(os.environ.get("NB_SESSION") or "null")


def add_session(state, juris):
    known = {s["identifier"] for s in juris.legislative_sessions}
    if not ahead or ahead["identifier"] in known:
        return
    juris.legislative_sessions.append(ahead)
    sid = ahead["identifier"]
    if state == "al":
        cls = type(juris)
        ids = cls.get_scraper_ids
        mine = {"session_year": sid[:4], "session_type": ahead["name"]}
        cls.get_scraper_ids = lambda self, s: mine if s == sid else ids(self, s)
    elif state == "or":
        importlib.import_module("or.utils").SESSION_KEYS.setdefault(sid, sid)
    elif state == "wi":
        importlib.import_module("wi.common").SESSION_TERMS.setdefault(sid, f"{sid[:4]}-{int(sid[:4]) + 1}")
    elif state == "ga":
        # Georgia numbers its sessions, and lists the numbers in the same service the bills come from.
        util = importlib.import_module("ga.util")
        listed = util.backoff(util.get_client("Session").service.GetSessions)["Session"]
        number = next((x["Id"] for x in listed if x["Description"].strip() == ahead["_scraped_name"]), None)
        if number is not None:      # without it their scraper stops with a KeyError, which reads as "not open yet"
            util.SESSION_SITE_IDS.setdefault(sid, number)


get_jurisdiction = update.get_jurisdiction


def patched(name):
    juris, module = get_jurisdiction(name)
    add_session(name, juris)
    return juris, module


update.get_jurisdiction = patched
update.check_session_list = lambda juris: {s["identifier"] for s in juris.legislative_sessions if s.get("active")}


def one_connection():
    from tx.bills import TXBillScraper as S

    host = S._FTP_ROOT
    row = re.compile(r"^(\d{2}-\d{2}-\d{2}\s+\d{2}:\d{2}[AP]M)\s+(<DIR>|\d+)\s+(.+?)\s*$")
    held = {"ftp": None}
    keep = os.path.join(os.environ.get("NB_KEEP", "/keep"), "tx-files")      # last night's files, and their stamps
    index = os.path.join(keep, "index.json")
    os.makedirs(keep, exist_ok=True)
    try:
        with open(index) as f:
            had = json.load(f)
    except (OSError, ValueError):
        had = {}
    stamps, count = {}, {"kept": 0, "fetched": 0}

    def steady(fn, tries=7):
        """Run fn on the one connection, opening it again if the server hangs up."""
        for i in range(tries):
            try:
                if held["ftp"] is None:
                    held["ftp"] = ftplib.FTP(host, timeout=60)
                    held["ftp"].login()
                return fn(held["ftp"])
            except ftplib.error_perm:
                raise
            except (OSError, EOFError, ftplib.Error):
                held["ftp"] = None
                if i == tries - 1:
                    raise
                time.sleep(4 * (i + 1))

    def listing(ftp, path):
        lines = []
        ftp.cwd("/" + path)
        ftp.retrlines("LIST", lines.append)
        return lines

    def files(self, path):
        try:
            lines = steady(lambda ftp: listing(ftp, path))
        except ftplib.error_perm:
            self.info(f"nothing at {path} yet")
            return
        for m in filter(None, map(row.match, lines)):
            name = f"{path}/{m[3]}"
            if m[2] == "<DIR>":
                yield from files(self, name)
            else:
                stamps[name] = f"{m[1]} {m[2]}"
                yield f"ftp://{host}/{name}"

    def fetch(ftp, path):
        parts = []
        ftp.retrbinary("RETR /" + path, parts.append)
        return b"".join(parts)

    def kept(path):
        return os.path.join(keep, path.replace("/", "__"))

    def body(path):
        if stamps.get(path) and had.get(path) == stamps[path]:
            try:
                with open(kept(path), "rb") as f:
                    data = f.read()
                count["kept"] += 1
                return data
            except OSError:
                pass
        data = steady(lambda ftp: fetch(ftp, path))
        time.sleep(0.05)
        count["fetched"] += 1
        with open(kept(path), "wb") as f:
            f.write(data)
        if stamps.get(path):
            had[path] = stamps[path]
        if count["fetched"] % 200 == 0:
            done()
        return data

    def done():
        with open(index + ".new", "w") as f:
            json.dump(had, f)
        os.replace(index + ".new", index)

    def finish():
        done()
        print(f"Texas: {count['kept']} files unchanged since last time, {count['fetched']} downloaded")

    atexit.register(finish)

    class Page:
        def __init__(self, content):
            self.content = content
            self.text = content.decode("utf-8", "replace")

    web_get = S.get

    def get(self, url, *args, **kwargs):
        if not url.startswith("ftp://"):
            return web_get(self, url, *args, **kwargs)
        return Page(body(url.split(host + "/", 1)[1]))

    S._get_ftp_files = files
    S.get = get


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "tx" and sys.argv[2] == "bills":
        one_connection()
    update.main()
