import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MathPanel, clampPanelWidth, conversationMarkdown, panelWidthLimit } from './MathPanel'
import type { ConversationTurn, LatexUpdate } from '@shared/types'

const reply = (text: string, streaming = false): LatexUpdate => ({
  turns: [{ role: 'assistant', text, at: 0 }],
  streaming,
})

const conversation = (...turns: ConversationTurn[]): LatexUpdate => ({ turns, streaming: false })

const render = (update: LatexUpdate | null, width = 0): string =>
  renderToStaticMarkup(
    <MathPanel
      update={update}
      width={width}
      onResize={() => {}}
      onResizeEnd={() => {}}
      onClose={() => {}}
    />,
  )

const katexCount = (html: string): number => html.match(/class="katex"/g)?.length ?? 0

describe('conversationMarkdown', () => {
  it('puts a literal > in front of every line of a prompt', () => {
    expect(conversationMarkdown([{ role: 'user', text: 'hello', at: 0 }])).toBe('\\> hello')
  })

  it('prefixes every line of a multi-line prompt, not just the first', () => {
    expect(conversationMarkdown([{ role: 'user', text: 'one\ntwo', at: 0 }])).toBe(
      '\\> one\n\\> two',
    )
  })

  it('leaves a blank line inside a prompt as a bare marker', () => {
    expect(conversationMarkdown([{ role: 'user', text: 'one\n\ntwo', at: 0 }])).toBe(
      '\\> one\n\\>\n\\> two',
    )
  })

  it('leaves replies untouched so their Markdown still renders', () => {
    const text = '## Heading\n\n$$x^2$$'
    expect(conversationMarkdown([{ role: 'assistant', text, at: 0 }])).toBe(text)
  })

  it('keeps the turns in order', () => {
    expect(
      conversationMarkdown([
        { role: 'user', text: 'q', at: 0 },
        { role: 'assistant', text: 'a', at: 0 },
      ]),
    ).toBe('\\> q\n\na')
  })
})

describe('panel width', () => {
  it('leaves the terminal its room however wide the window is', () => {
    expect(panelWidthLimit(3000)).toBe(720) // capped by the panel's own maximum
    expect(panelWidthLimit(1000)).toBe(680) // 1000 - 320 for the terminal
    expect(panelWidthLimit(600)).toBe(320) // never narrower than the minimum
  })

  it('clamps a drag to those limits', () => {
    expect(clampPanelWidth(100, 1000)).toBe(320)
    expect(clampPanelWidth(5000, 1000)).toBe(680)
    expect(clampPanelWidth(500.6, 1000)).toBe(501)
  })

  it('lays the panel out at the width it was dragged to', () => {
    expect(render(reply('x'), 500)).toContain('width:500px')
  })

  it('leaves the default share alone until the edge is dragged', () => {
    // 0 means "whatever the stylesheet says", so no width is written at all.
    expect(render(reply('x'), 0)).not.toContain('width:')
  })
})

describe('MathPanel', () => {
  it('typesets an inline formula', () => {
    const html = render(reply('The value is $\\int_0^1 x^2\\,dx = \\frac{1}{3}$ exactly.'))
    expect(katexCount(html)).toBe(1)
    // The delimiters were consumed rather than left on screen.
    expect(html).not.toContain('$\\int_0^1')
  })

  it('typesets display maths as a block', () => {
    const html = render(reply('$$\n\\nabla\\cdot\\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}\n$$'))
    expect(html).toContain('katex-display')
  })

  it('renders the Markdown around the maths', () => {
    const html = render(
      reply('## Heading\n\n**bold** and\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$x^2$$'),
    )
    expect(html).toContain('<h2>')
    expect(html).toContain('<strong>')
    expect(html).toContain('<table>')
    expect(katexCount(html)).toBe(1)
  })

  it('shows a placeholder before the first reply arrives', () => {
    expect(render(null)).toContain('math-empty')
    expect(render(null)).not.toContain('katex')
    expect(render(conversation())).toContain('math-empty')
  })

  it('marks a still-arriving message as live', () => {
    expect(render(reply('$x$', true))).toContain('math-live')
  })

  it('degrades a broken formula to its source without losing the message', () => {
    // \notacommand does not exist. With throwOnError:false KaTeX renders the
    // offending source in red rather than throwing, so the panel survives.
    const html = render(reply('before $\\notacommand{x}$ after $a^2$'))
    expect(html).toContain('\\notacommand')
    expect(html).toContain('before')
    expect(html).toContain('after')
    expect(html).toContain('katex-html')
  })

  it('leaves a lone dollar alone', () => {
    const html = render(reply('Costs $5.'))
    expect(katexCount(html)).toBe(0)
    expect(html).toContain('$5')
  })

  it('KNOWN LIMITATION: two dollar amounts are read as one formula', () => {
    // remark-math pairs the first `$` with the next one, whatever lies between,
    // so prose containing two prices is typeset as nonsense maths. A stricter
    // delimiter scanner fixes this, but it is not what this version does — the
    // assertion records the behaviour rather than pretending it is correct.
    expect(katexCount(render(reply('Costs $5 and $10.')))).toBe(1)
  })

  it('renders a realistic multi-formula reply', () => {
    const text = [
      'Maxwell, in differential form:',
      '',
      '$$\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}$$',
      '$$\\nabla \\cdot \\mathbf{B} = 0$$',
      '',
      'and the wave speed $c = 1/\\sqrt{\\mu_0\\varepsilon_0}$.',
    ].join('\n')
    expect(katexCount(render(reply(text)))).toBe(3)
  })

  it('shows the prompt as a prompt, not as a block quote', () => {
    // Unescaped, the `>` would be read as Markdown block-quote syntax and the
    // panel would draw a rule down the left edge instead of the prompt glyph.
    const html = render(conversation({ role: 'user', text: 'explain $x^2$', at: 0 }))
    expect(html).not.toContain('<blockquote')
    expect(html).toContain('explain')
    expect(katexCount(html)).toBe(1)
  })

  it('does not let a prompt turn into a heading', () => {
    const html = render(conversation({ role: 'user', text: '# not a heading', at: 0 }))
    expect(html).not.toContain('<h1>')
    expect(html).toContain('not a heading')
  })

  it('typesets the formulas of both roles in one conversation', () => {
    const html = render(
      conversation(
        { role: 'user', text: 'what is $a^2$?', at: 0 },
        { role: 'assistant', text: 'It is $a \\cdot a$.', at: 0 },
      ),
    )
    expect(katexCount(html)).toBe(2)
  })
})

describe('TeX delimiters', () => {
  it('typesets an inline formula written \\(\u2026\\)', () => {
    // Models write TeX's own delimiters, which remark-math does not read. The
    // panel used to print the source: `(\mathrm{SO_2})`.
    const html = render(reply('The gas \\(\\mathrm{SO_2}\\) is acidic.'))
    expect(katexCount(html)).toBe(1)
    // The delimiters were consumed rather than left on screen. (KaTeX does
    // keep the TeX source itself, in the MathML annotation.)
    expect(html).not.toContain('\\(')
  })

  it('typesets a display formula written \\[\u2026\\] on its own line', () => {
    const html = render(
      reply('Before.\n\n\\[\n\\mathrm{CaCl_2 + H_2O}\n\\]\n\nAfter.'),
    )
    expect(html).toContain('katex-display')
    expect(html).not.toContain('\\[')
  })

  it('leaves TeX delimiters inside code alone', () => {
    const html = render(reply('Use `\\(x\\)` inline.\n\n```\n\\(y\\)\n```'))
    expect(katexCount(html)).toBe(0)
    expect(html).toContain('\\(x\\)')
    expect(html).toContain('\\(y\\)')
  })

  it('keeps two formulas written back to back apart', () => {
    // Converted naively this is `$a$$b$`, which remark-math pairs into one
    // broken formula rather than two.
    const html = render(reply('Here \\(a\\)\\(b\\) there.'))
    expect(katexCount(html)).toBe(2)
    expect(html).not.toContain('katex-error')
  })

  it('mixes dollar and TeX delimiters in one paragraph', () => {
    const html = render(reply('$a$ and \\(b\\) and $c$'))
    expect(katexCount(html)).toBe(3)
    expect(html).not.toContain('katex-error')
  })

  it('typesets a reply shaped like a real one', () => {
    const text = [
      '**少量 \\(\\mathrm{SO_2}\\)（漂白粉过量）：**',
      '',
      '$$\\mathrm{Ca(ClO)_2 + SO_2 + H_2O = CaSO_4\\downarrow + HCl + HClO}$$',
      '',
      '生成 \\(\\mathrm{CaSO_4}\\) 沉淀。',
    ].join('\n')
    expect(katexCount(render(reply(text)))).toBe(3)
  })
})
