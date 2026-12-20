import type { InspectOptions } from 'node:util'
import * as process from 'node:process'
import { inspect } from 'node:util'
import chalk from 'chalk'

export interface CliTerminal {
  stdout: (text: string) => void
  stderr: (text: string) => void
  isTTY: boolean
}

export function printObject(
  terminal: CliTerminal,
  output: unknown,
  asJson: boolean,
  extraOptions?: InspectOptions,
): void {
  if (asJson) {
    terminal.stdout(JSON.stringify(output, undefined, 4))
  } else {
    terminal.stdout(inspect(output, { colors: terminal.isTTY, ...extraOptions }))
  }
}

export function printStatusMessage(terminal: CliTerminal, success: boolean, message: unknown): void {
  const status = success ? 'Success' : 'Error'
  const colorFunction = success ? chalk.green : chalk.red
  terminal.stderr(colorFunction(`${status}: ${String(message)}`))
}

export function printErrorMessageWithReason(terminal: CliTerminal, message: string, error: unknown): void {
  const errorMessage = error instanceof Error ? error.message : String(error)
  printStatusMessage(terminal, false, `${message}. Reason: ${errorMessage}`)
}

export function formatBytes(size: number): string {
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB']
  if (size === 0) {
    return '0 Bytes'
  }
  const index = Math.floor(Math.log(size) / Math.log(1024))
  return `${(size / 1024 ** index).toFixed(2)} ${sizes[index]}`
}

export function createProgressReporter(terminal: CliTerminal) {
  let wroteLine = false

  const formatExtra = (value?: string) => (value !== undefined && value.length > 0 ? ` ${chalk.gray(value)}` : '')

  return {
    start(title: string) {
      terminal.stdout(`${chalk.cyan(title)} ${chalk.gray('…')}`)
    },
    endSuccess(extra?: string) {
      terminal.stdout(`${chalk.green('✓')}${formatExtra(extra)}`)
    },
    endFail(extra?: string) {
      terminal.stdout(`${chalk.red('✗')}${formatExtra(extra)}`)
    },
    update(prefix: string, current: number, total?: number, suffix?: string) {
      const totalPart = total != null ? `/${total}` : ''
      const text = `${chalk.gray(prefix)} ${current}${totalPart}${formatExtra(suffix)}`
      if (terminal.isTTY && process.stdout.isTTY) {
        try {
          process.stdout.clearLine(0)
          process.stdout.cursorTo(0)
          process.stdout.write(text)
          wroteLine = true
          return
        } catch {
          // Non-writable TTY fallback
        }
      }
      terminal.stdout(text)
    },
    done() {
      if (wroteLine) {
        process.stdout.write('\n')
        wroteLine = false
      }
    },
  }
}
