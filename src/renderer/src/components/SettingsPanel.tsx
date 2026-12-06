import { useCallback, useEffect, useState } from 'react'
import type { CliDetection, Settings } from '@shared/types'
import { EFFORT_LEVELS } from '@shared/types'

interface Props {
  settings: Settings
  onClose(): void
  onSaved(next: Settings): void
}

export function SettingsPanel({ settings, onClose, onSaved }: Props) {
  const [draft, setDraft] = useState<Settings>(settings)
  const [detection, setDetection] = useState<CliDetection | null>(null)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)

  const detect = useCallback(async () => {
    setChecking(true)
    try {
      setDetection(await window.api.cli.detect())
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    void detect()
  }, [detect])

  const patch = useCallback(
    <K extends keyof Settings>(key: K, value: Settings[K]) =>
      setDraft((d) => ({ ...d, [key]: value })),
    [],
  )

  const save = useCallback(async () => {
    setSaving(true)
    try {
      onSaved(await window.api.settings.set(draft))
      onClose()
    } finally {
      setSaving(false)
    }
  }, [draft, onClose, onSaved])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="Settings" aria-modal="true">
        <div className="modal-head">
          <span>Settings</span>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div className="field">
            <label className="field-label" htmlFor="cliPath">
              Claude Code CLI
            </label>
            <div className="field-row">
              <input
                id="cliPath"
                className="input"
                value={draft.cliPath}
                placeholder="auto-detect"
                onChange={(e) => patch('cliPath', e.target.value)}
              />
              <button type="button" className="btn" onClick={() => void window.api.cli.browse().then((p) => p && patch('cliPath', p))}>
                Browse
              </button>
              <button type="button" className="btn" onClick={() => void detect()} disabled={checking}>
                {checking ? '…' : 'Test'}
              </button>
            </div>
            <p className="field-help">
              {detection?.available
                ? `Found: ${detection.path} (${detection.version})`
                : (detection?.error ?? 'Not checked yet.')}
            </p>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="cwd">
              Working directory
            </label>
            <div className="field-row">
              <input
                id="cwd"
                className="input"
                value={draft.defaultCwd}
                placeholder="Home directory"
                onChange={(e) => patch('defaultCwd', e.target.value)}
              />
              <button
                type="button"
                className="btn"
                onClick={() => void window.api.cli.browseDir().then((p) => p && patch('defaultCwd', p))}
              >
                Choose
              </button>
            </div>
            <p className="field-help">
              Where new sessions start. This is also how the CLI decides which project its
              transcript belongs to.
            </p>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="extraArgs">
              Extra CLI arguments
            </label>
            <input
              id="extraArgs"
              className="input"
              value={draft.extraArgs}
              placeholder="e.g. --model opus"
              onChange={(e) => patch('extraArgs', e.target.value)}
            />
            <p className="field-help">
              Passed straight through, exactly as you would type them in a shell.
            </p>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="effort">
              Reasoning effort
            </label>
            <select
              id="effort"
              className="select"
              value={draft.defaultEffort}
              onChange={(e) => patch('defaultEffort', e.target.value as Settings['defaultEffort'])}
            >
              <option value="">CLI default</option>
              {EFFORT_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
            <p className="field-help">
              Passed as <code>--effort</code> to new sessions; change it mid-session with
              <code> /effort</code>. Higher levels reason more deeply and can be considerably
              slower.
            </p>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="theme">
              Theme
            </label>
            <select
              id="theme"
              className="select"
              value={draft.theme}
              onChange={(e) => patch('theme', e.target.value as Settings['theme'])}
            >
              <option value="system">Follow system</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="fontSize">
              Font size — {draft.fontSize}px
            </label>
            <input
              id="fontSize"
              type="range"
              min={9}
              max={24}
              value={draft.fontSize}
              onChange={(e) => patch('fontSize', Number(e.target.value))}
              style={{ width: '100%' }}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="fontFamily">
              Font
            </label>
            <input
              id="fontFamily"
              className="input"
              value={draft.fontFamily}
              onChange={(e) => patch('fontFamily', e.target.value)}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="scrollback">
              Scrollback lines
            </label>
            <input
              id="scrollback"
              className="input"
              type="number"
              min={500}
              max={100000}
              step={500}
              value={draft.scrollback}
              onChange={(e) => patch('scrollback', Number(e.target.value) || 5000)}
            />
          </div>

          <div className="field">
            <label className="field-label" style={{ display: 'flex', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.showLatexPanel}
                onChange={(e) => patch('showLatexPanel', e.target.checked)}
              />
              Show the formulas panel at startup
            </label>
            <p className="field-help">
              Toggle it any time with Ctrl+M. The terminal is unaffected either way.
            </p>
          </div>

          <div className="field">
            <label className="field-label" style={{ display: 'flex', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={draft.latexPrompt}
                onChange={(e) => patch('latexPrompt', e.target.checked)}
              />
              Ask the model to write mathematics as LaTeX
            </label>
            <p className="field-help">
              KaTeX can only lay out delimited LaTeX. Left alone, a model often writes plain
              Unicode maths instead (∮_∂V E·dA), which nothing can typeset — so the panel would
              have nothing to render. Ignored if you set your own
              <code> --append-system-prompt</code> below.
            </p>
          </div>
        </div>

        <div className="modal-foot">
          <span />
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}
