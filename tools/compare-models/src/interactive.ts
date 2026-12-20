import type { ComparisonResult, TokenUsage } from './types'
import process from 'node:process'
import * as readline from 'node:readline'
import chalk from 'chalk'

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
})

export function writeLine(message = ''): void {
  process.stdout.write(`${message}\n`)
}

export async function askQuestion(question: string): Promise<string> {
  return new Promise(resolve => {
    rl.question(question, answer => {
      resolve(answer.trim())
    })
  })
}

function formatTokenUsage(usage?: TokenUsage): string {
  if (usage?.promptTokens === undefined) {
    return ''
  }
  const cached = usage.cachedTokens ?? 0
  return chalk.gray(` (${cached}/${usage.promptTokens} prompt tokens cached)`)
}

export function displayComparison(index: number, total: number, result: ComparisonResult, blind = true): void {
  const divider = chalk.gray('─'.repeat(80))
  const titleText = result.bookmark.title ?? ''
  const title = chalk.bold.white(titleText === '' ? 'Untitled' : titleText)
  const urlText = result.bookmark.content.url ?? ''
  const desc = result.bookmark.content.description ?? ''

  const modelAName = blind ? 'Model A' : result.modelA
  const modelBName = blind ? 'Model B' : result.modelB

  const modelATags = result.modelATags.map(tag => chalk.green(`  • ${tag}`)).join('\n')
  const modelBTags = result.modelBTags.map(tag => chalk.yellow(`  • ${tag}`)).join('\n')

  writeLine(chalk.bold.cyan(`\n=== Bookmark ${index}/${total} ===`))
  writeLine(title)
  if (urlText !== '') writeLine(chalk.gray(urlText))
  if (desc !== '') writeLine(chalk.gray(`${desc.substring(0, 200)}...`))
  writeLine(divider)
  writeLine()
  writeLine(chalk.green(`${modelAName}:${formatTokenUsage(result.modelAUsage)}`))
  writeLine(modelATags !== '' ? modelATags : chalk.gray('  (no tags)'))
  writeLine()
  writeLine(chalk.yellow(`${modelBName}:${formatTokenUsage(result.modelBUsage)}`))
  writeLine(modelBTags !== '' ? modelBTags : chalk.gray('  (no tags)'))
  writeLine()
}

export function displayError(message: string): void {
  writeLine(chalk.red(`\n✗ Error: ${message}\n`))
}

export function displayProgress(message: string): void {
  process.stdout.write(chalk.gray(message))
}

export function clearProgress(): void {
  process.stdout.write('\r\x1B[K')
}

export function close(): void {
  rl.close()
}

export function displayFinalResults(results: {
  model1Name: string
  model2Name: string
  model1Votes: number
  model2Votes: number
  skipped: number
  errors: number
  total: number
}): void {
  const winner =
    results.model1Votes > results.model2Votes
      ? results.model1Name
      : results.model2Votes > results.model1Votes
        ? results.model2Name
        : 'TIE'

  const divider = chalk.gray('─'.repeat(80))
  writeLine(divider)
  writeLine(chalk.bold.cyan('\n=== FINAL RESULTS ==='))
  writeLine(divider)
  writeLine(chalk.green(`${results.model1Name}: ${results.model1Votes} votes`))
  writeLine(chalk.yellow(`${results.model2Name}: ${results.model2Votes} votes`))
  writeLine(chalk.gray(`Skipped: ${results.skipped}`))
  writeLine(chalk.red(`Errors: ${results.errors}`))
  writeLine(divider)
  writeLine(chalk.bold(`Total bookmarks tested: ${results.total}`))
  writeLine(winner === 'TIE' ? chalk.bold.cyan(`\n🏁 RESULT: TIE`) : chalk.bold.green(`\n🏆 WINNER: ${winner}`))
  writeLine(divider)
}
