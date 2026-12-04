import json
from pathlib import Path
import re
import sys

source_names = {
    "Source.mioon": "project",
    "Source.mioon.displaced": "displaced",
    "Source.mioon-journal": "journal",
    "Source.mioon-wal": "wal",
    "Source.mioon-shm": "shm",
}
fields = {"dev", "ino", "size", "mtimeNs", "ctimeNs"}

if sys.argv[1] == "kernel":
    prefix = "/mioon-fat32-copy-source-final/"
    path = re.compile(r"/volume/projects/(?:source/|\.source-displaced/)(Source\.mioon(?:\.displaced|-journal|-wal|-shm)?)(?=\s|$)")
    event = re.compile(r"^\s*(\d{2}:\d{2}:\d{2}\.\d+)\s+([-\w.\/\[\]]+)\s")
    process = re.compile(r"\s+([A-Za-z0-9_.-]+)\s*$")
    for line in sys.stdin:
        if prefix not in line:
            continue
        actor = process.search(line)
        when = event.match(line)
        labels = sorted({source_names[match] for match in path.findall(line)})
        if actor and when and labels:
            print(when[1], when[2], ",".join(labels), actor[1], sep="\t", flush=True)
else:
    sample, mode, status, raw = sys.argv[2:]
    text = Path(raw).read_text(errors="replace")
    def count(name):
        found = re.findall(rf"^# {name} (\d+)\s*$", text, re.MULTILINE)
        return int(found[-1]) if found else None
    data = {"sample": int(sample), "mode": mode, "exit": int(status),
            **{name: count(name) for name in ["tests", "pass", "fail", "skipped"]}}
    evidence = re.search(r"FAT copy source state (?:FAT32|exFAT) (\{[^\r\n]+\})", text)
    if evidence:
        try:
            details = json.loads(evidence[1])
            selected = {}
            for key, change in details.get("sourceStateChanges", {}).items():
                if key in fields and isinstance(change, dict) and all(
                    isinstance(change.get(k), str) and re.fullmatch(r"-?\d{1,24}", change[k])
                    for k in ("before", "after")
                ):
                    selected[key] = {k: change[k] for k in ("before", "after")}
            if selected and details.get("database") in ("project", "history"):
                data["sourceStateChanges"] = selected
                data["database"] = details["database"]
        except (ValueError, AttributeError, TypeError):
            pass
    if "sourceStateChanges" in data:
        data["outcome"] = "source-state-change"
    elif data["exit"] == 0 and data["tests"] == data["pass"] == 1 and data["skipped"] == 0:
        data["outcome"] = "pass"
    elif "hdiutil" in text and ("fixture" in text or "image" in text):
        data["outcome"] = "volume-error"
    elif data["tests"] != 1:
        data["outcome"] = "case-not-run"
    else:
        data["outcome"] = "other-failure"
    print(json.dumps(data, ensure_ascii=True, sort_keys=True))
