"""Download Vosk's small English model (40 MB) into commands/models/.

    python -m commands.download_model
"""

from __future__ import annotations

import hashlib
import io
import urllib.request
import zipfile

from .listener import MODEL_PATH

URL = "https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip"
SHA256 = "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498"


def main() -> None:
    if MODEL_PATH.exists():
        print(f"Already there: {MODEL_PATH}")
        return
    print(f"Downloading {URL}")
    with urllib.request.urlopen(URL, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise SystemExit("The download isn't the expected file. Nothing was installed.")
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    zipfile.ZipFile(io.BytesIO(data)).extractall(MODEL_PATH.parent)
    print(f"Done: {MODEL_PATH}")


if __name__ == "__main__":
    main()
