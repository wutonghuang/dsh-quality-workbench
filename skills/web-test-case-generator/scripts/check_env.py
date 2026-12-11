#!/usr/bin/env python
"""Check the runtime dependencies of web-test-case-generator.

Exit 0 when every dependency is importable, 1 otherwise, printing the exact
install command for each missing module.
"""

import sys


def main() -> int:
    print(f"python: {sys.executable} ({sys.version.split()[0]})")

    missing = []
    for module, hint in (
        ("openpyxl", "pip install openpyxl"),
        ("xmindparser", "pip install xmindparser>=1.0.9"),
    ):
        try:
            __import__(module)
        except Exception as error:  # noqa: BLE001 - report anything that blocks the import
            print(f"  MISS {module}: {error}")
            missing.append(hint)
        else:
            print(f"  ok   {module}")

    if missing:
        print("\nInstall the missing modules, then re-run this check:")
        for hint in dict.fromkeys(missing):
            print(f"  {hint}")
        print("\nxmindparser is only needed when the requirement input is .xmind.")
        return 1

    print("\nReady.")
    return 0


def _force_utf8_stdio():
    """Windows 控制台 UTF-8 兜底；reconfigure 幂等，不重复包裹。"""
    import sys as _sys
    for _name in ("stdout", "stderr"):
        _stream = getattr(_sys, _name, None)
        _reconfigure = getattr(_stream, "reconfigure", None)
        if _reconfigure is None:
            continue
        try:
            _reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass


if __name__ == "__main__":
    _force_utf8_stdio()
    sys.exit(main())
