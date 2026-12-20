import { createMemoryTerminal } from 'clerc'
import { describe, expect, it } from 'vitest'
import { formatBytes, printErrorMessageWithReason, printObject, printStatusMessage } from './output.ts'

describe('cli output', () => {
  it('prints formatted JSON when --json is enabled and inspected output otherwise', () => {
    const terminal = createMemoryTerminal()
    printObject(terminal, { id: 'bm_1', count: 2 }, true)
    expect(JSON.parse(terminal.stdoutText())).toEqual({ id: 'bm_1', count: 2 })

    terminal.clear()
    printObject(terminal, { id: 'bm_1', count: 2 }, false)
    expect(terminal.stdoutText()).toContain('bm_1')
  })

  it('prints status and error messages to stderr', () => {
    const terminal = createMemoryTerminal()
    printStatusMessage(terminal, true, 'Saved')
    printErrorMessageWithReason(terminal, 'Operation failed', new Error('boom'))
    expect(terminal.stderrText()).toContain('Success: Saved')
    expect(terminal.stderrText()).toContain('Error: Operation failed. Reason: boom')
  })

  it('formats byte sizes', () => {
    expect(formatBytes(0)).toBe('0 Bytes')
    expect(formatBytes(1024)).toBe('1.00 KB')
    expect(formatBytes(1048576)).toBe('1.00 MB')
  })
})
