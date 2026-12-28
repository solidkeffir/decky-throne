"""Installer checks that need no Steam Deck: bash syntax, and messages in one language each."""
import os
import re
import subprocess

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
PATH = os.path.join(ROOT, "installer", "install.sh.in")
src = open(PATH, encoding="utf-8").read()
subprocess.run(["bash", "-n", PATH], check=True)

# every message goes through L "English" "Русский"
for n, line in enumerate(src.splitlines(), 1):
    if re.search(r'\b(say|ok|warn|die) "', line):
        assert '"$(L "' in line, f"line {n}: not translated: {line.strip()}"

# run the real functions on this machine: wrong OS or root must stop with a clear message
funcs = src[: src.rindex('main "$@"')]
for lang, word, no in (("en_US.UTF-8", "Error:", "Ошибка"), ("ru_RU.UTF-8", "Ошибка:", "Error"), ("C", "Error:", "Ошибка")):
    env = {"PATH": os.environ["PATH"], "HOME": "/nonexistent", "LANG": lang}
    r = subprocess.run(["bash", "-c", funcs + "\nuname() { echo Plan9; }\nid() { echo 1000; }\npreflight"],
                       env=env, capture_output=True, text=True)
    assert r.returncode == 1 and word in r.stderr and no not in r.stderr, (lang, r)
    r = subprocess.run(["bash", "-c", funcs + "\nmain --bogus"], env=env, capture_output=True, text=True)
    assert r.returncode == 1, r
print("ok: installer")
