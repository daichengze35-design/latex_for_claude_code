#!/usr/bin/env python3
"""
Writes a Claude Code session transcript containing LaTeX, so the maths panel
can be exercised without spending API usage or typing into the app.

Also points the app at that directory and opens the panel at startup.

Run:  python scripts/make-latex-fixture.py
Undo: delete the printed project directory and reset the settings by hand.
"""
import json
import os
import sys

DEMO_CWD = os.path.join(os.path.expanduser("~"), "latex-demo")
SESSION_ID = "demo0000-1111-2222-3333-444444444444"

REPLY = (
    "The **Gaussian integral** is\n\n"
    "$$\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}$$\n\n"
    "For a general width, $\\int_{-\\infty}^{\\infty} e^{-a x^2}\\,dx = \\sqrt{\\pi/a}$. "
    "In $n$ dimensions the result is $\\pi^{n/2}$, and the normalisation constant "
    "$\\frac{1}{\\sqrt{2\\pi\\sigma^2}}$ makes the distribution integrate to one.\n\n"
    "| width $a$ | value |\n"
    "|---|---|\n"
    "| $1$ | $\\sqrt{\\pi}$ |\n"
    "| $4$ | $\\frac{\\sqrt{\\pi}}{2}$ |\n"
    "\n"
    "A matrix form also exists: $\\int e^{-\\frac{1}{2}\\mathbf{x}^\\top A \\mathbf{x}}\\,"
    "d\\mathbf{x} = \\sqrt{\\frac{(2\\pi)^n}{\\det A}}$.\n"
)


def project_dir_for(cwd: str) -> str:
    """Claude Code encodes the working directory into the project folder name."""
    encoded = "".join(c if c.isalnum() else "-" for c in cwd)
    return os.path.join(os.path.expanduser("~"), ".claude", "projects", encoded)


def main() -> int:
    os.makedirs(DEMO_CWD, exist_ok=True)

    records = [
        {
            "type": "user",
            "cwd": DEMO_CWD,
            "sessionId": SESSION_ID,
            "timestamp": "2026-09-26T22:00:00.000Z",
            "message": {"role": "user", "content": "Explain the Gaussian integral"},
        },
        {
            "type": "assistant",
            "cwd": DEMO_CWD,
            "sessionId": SESSION_ID,
            "timestamp": "2026-09-26T22:00:05.000Z",
            "message": {
                "id": "msg_demo",
                "role": "assistant",
                "content": [{"type": "text", "text": REPLY}],
            },
        },
    ]

    project = project_dir_for(DEMO_CWD)
    os.makedirs(project, exist_ok=True)
    path = os.path.join(project, f"{SESSION_ID}.jsonl")
    with open(path, "w", encoding="utf-8") as handle:
        for record in records:
            # Compact, matching what the CLI itself writes.
            handle.write(
                json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n"
            )

    settings_path = os.path.join(
        os.environ["APPDATA"], "claude-code-studio", "settings.json"
    )
    with open(settings_path, encoding="utf-8") as handle:
        settings = json.load(handle)
    settings["defaultCwd"] = DEMO_CWD
    settings.pop("showLatexPanel", None)
    with open(settings_path, "w", encoding="utf-8") as handle:
        json.dump(settings, handle, indent=2)

    print(f"transcript : {path}")
    print(f"cwd        : {DEMO_CWD}")
    print(f"settings   : defaultCwd -> {DEMO_CWD}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
