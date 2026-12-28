"""The plugin's own update: only a complete, newer release with the right SHA-256
replaces the plugin folder, and a failure leaves the old one in place."""
import asyncio
import hashlib
import io
import json
import os
import shutil
import sys
import tempfile
import types
import zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, os.path.join(ROOT, "py_modules"))
sys.path.insert(0, ROOT)

tmp = tempfile.mkdtemp()
decky = types.ModuleType("decky")
decky.DECKY_PLUGIN_RUNTIME_DIR = os.path.join(tmp, "data")
decky.DECKY_PLUGIN_SETTINGS_DIR = os.path.join(tmp, "settings")
decky.DECKY_PLUGIN_DIR = os.path.join(tmp, "plugins", "decky-throne")
decky.DECKY_PLUGIN_VERSION = "0.2.0"


class _Log:
    def __getattr__(self, name):
        return lambda *a, **k: None


decky.logger = _Log()
sys.modules["decky"] = decky

import main  # noqa: E402

os.lchown = os.chown = lambda *a, **k: None  # the test does not run as root

GOOD = {
    "plugin.json": '{"name": "Throne VPN"}',
    "package.json": '{"version": "0.3.0"}',
    "main.py": "NEW = True\n",
    "dist/index.js": "export default 1",
    "py_modules/throne_api.py": "X = 1\n",
}


def make_zip(files, folder="decky-throne/"):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for name, text in files.items():
            z.writestr(folder + name, text)
    return b.getvalue()


def attempt(data, version="0.3.0", sha=None):
    """Run one update against a fake release; returns (result, is the new code in place)."""
    shutil.rmtree(tmp)
    os.makedirs(decky.DECKY_PLUGIN_DIR)
    with open(os.path.join(decky.DECKY_PLUGIN_DIR, "main.py"), "w") as f:
        f.write("OLD = True\n")
    p = main.Plugin()
    p._github_latest = lambda repo, rx: {
        "version": version, "name": "x", "url": "u", "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest() if sha is None else sha}

    def download(url, dest, size):
        with open(dest, "wb") as f:
            f.write(data)
        return hashlib.sha256(data).hexdigest()

    p._download = download
    p._restart_loader = lambda: asyncio.sleep(0)
    r = asyncio.run(p.update_plugin())
    with open(os.path.join(decky.DECKY_PLUGIN_DIR, "main.py")) as f:
        new = "NEW" in f.read()
    left = set(os.listdir(decky.DECKY_PLUGIN_RUNTIME_DIR)) - {"plugin.old"}
    assert not left, left
    assert p._busy == ""
    return r, new


def refused(code, *a, **k):
    r, new = attempt(*a, **k)
    assert not r["ok"] and r["code"] == code and not new, (r, new)


r, new = attempt(make_zip(GOOD))
assert r == {"ok": True, "updated": True, "version": "0.3.0"} and new, (r, new)
for same_or_older in ("0.2.0", "0.1.9"):
    r, new = attempt(make_zip(GOOD), version=same_or_older)
    assert r["ok"] and not r["updated"] and not new

refused("checksum_mismatch", make_zip(GOOD), sha="0" * 64)
refused("checksum_mismatch", make_zip(GOOD), sha="")  # no digest: never install unchecked
refused("plugin_update_failed", make_zip({k: v for k, v in GOOD.items() if k != "dist/index.js"}))
refused("plugin_update_failed", make_zip({**GOOD, "main.py": "def broken(:\n"}))
refused("plugin_update_failed", make_zip({**GOOD, "package.json": '{"version": "0.2.5"}'}))
refused("plugin_update_failed", make_zip({**GOOD, "../../evil": "x"}))
refused("plugin_update_failed", make_zip(GOOD, folder="other/"))
refused("plugin_update_failed", b"not a zip")

k = main._version_key
assert k("v1.0.0") > k("0.9.9") and k("1.4.10") > k("1.4.9") and k("1.4") == k("1.4.0")
assert main.PLUGIN_ASSET_RE.match("decky-throne-0.2.0.zip")
assert not main.PLUGIN_ASSET_RE.match("throne-deck-install.sh")

text = main.Plugin()._polkit_text()
for a in ("set-dns-servers", "set-domains", "set-default-route", "set-dns-over-tls", "revert"):
    assert f'"org.freedesktop.resolve1.{a}"' in text
shutil.rmtree(tmp, ignore_errors=True)
print("ok: plugin update")
