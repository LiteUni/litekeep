import type { TagInferenceResult } from './inferenceClient'
import type { Bookmark, ComparisonResult } from './types'
import process from 'node:process'
import chalk from 'chalk'
import { LitekeepAPIClient } from './apiClient'
import { runTaggingForModel } from './bookmarkProcessor'
import { config } from './config'
import { createInferenceClient } from './inferenceClient'
import {
  askQuestion,
  clearProgress,
  close,
  displayComparison,
  displayError,
  displayFinalResults,
  displayProgress,
  writeLine,
} from './interactive'

interface VoteCounters {
  model1Votes: number
  model2Votes: number
  skipped: number
  errors: number
  total: number
}

async function runModelTaggingOrReport(bookmark: Bookmark, modelName: string): Promise<TagInferenceResult | null> {
  try {
    return await runTaggingForModel(bookmark, createInferenceClient(modelName), {
      modelName,
      lang: 'english',
      contextLength: config.INFERENCE_CONTEXT_LENGTH,
    })
  } catch (error) {
    clearProgress()
    displayError(`${modelName} failed: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

async function runComparisonForBookmark(bookmark: Bookmark, isExistingMode: boolean): Promise<ComparisonResult | null> {
  const model1Result = await runModelTaggingOrReport(bookmark, config.MODEL1_NAME)
  if (model1Result === null) {
    return null
  }

  const model2Label = isExistingMode ? 'Existing AI Tags' : config.MODEL2_NAME!
  const model2Result = isExistingMode
    ? { tags: bookmark.tags.filter(t => t.attachedBy === 'ai').map(t => t.name) }
    : await runModelTaggingOrReport(bookmark, config.MODEL2_NAME!)
  if (model2Result === null) {
    return null
  }

  const modelAIsModel1 = Math.random() < 0.5
  return {
    bookmark,
    modelA: modelAIsModel1 ? config.MODEL1_NAME : model2Label,
    modelATags: modelAIsModel1 ? model1Result.tags : model2Result.tags,
    modelAUsage: modelAIsModel1 ? model1Result : model2Result,
    modelB: modelAIsModel1 ? model2Label : config.MODEL1_NAME,
    modelBTags: modelAIsModel1 ? model2Result.tags : model1Result.tags,
    modelBUsage: modelAIsModel1 ? model2Result : model1Result,
  }
}

function recordVote(comparison: ComparisonResult, answer: string, counters: VoteCounters): void {
  const modelAIsModel1 = comparison.modelA === config.MODEL1_NAME
  if (answer === '1') {
    comparison.winner = 'modelA'
    if (modelAIsModel1) counters.model1Votes++
    else counters.model2Votes++
    return
  }
  if (answer === '2') {
    comparison.winner = 'modelB'
    if (modelAIsModel1) counters.model2Votes++
    else counters.model1Votes++
    return
  }
  comparison.winner = 'skip'
  counters.skipped++
}

async function main() {
  writeLine(chalk.cyan('\n🚀 LiteKeep Model Comparison Tool\n'))

  const isExistingMode = config.COMPARISON_MODE === 'model-vs-existing'
  if (isExistingMode) {
    writeLine(chalk.yellow(`Mode: Comparing ${config.MODEL1_NAME} against existing AI tags\n`))
  } else {
    if (config.MODEL2_NAME === undefined || config.MODEL2_NAME === '') {
      writeLine(chalk.red('\n✗ Error: MODEL2_NAME is required for model-vs-model comparison mode\n'))
      process.exit(1)
    }
    writeLine(chalk.yellow(`Mode: Comparing ${config.MODEL1_NAME} vs ${config.MODEL2_NAME}\n`))
  }

  const apiClient = new LitekeepAPIClient()
  displayProgress('Fetching bookmarks from LiteKeep...')
  let bookmarks = await apiClient.fetchBookmarks(config.COMPARE_LIMIT)
  clearProgress()

  if (isExistingMode) {
    bookmarks = bookmarks.filter(b => b.tags.some(t => t.attachedBy === 'ai'))
    writeLine(chalk.green(`✓ Fetched ${bookmarks.length} link bookmarks with existing AI tags\n`))
  } else {
    writeLine(chalk.green(`✓ Fetched ${bookmarks.length} link bookmarks\n`))
  }

  if (bookmarks.length === 0) {
    writeLine(chalk.yellow('\n⚠ No bookmarks found with AI tags. Please add some bookmarks with AI tags first.\n'))
    return
  }

  const counters: VoteCounters = {
    model1Votes: 0,
    model2Votes: 0,
    skipped: 0,
    errors: 0,
    total: bookmarks.length,
  }

  for (const [index, bookmark] of bookmarks.entries()) {
    const label = bookmark.title ?? bookmark.content.title
    displayProgress(
      `[${index + 1}/${bookmarks.length}] Running inference on: ${label === null || label === '' ? 'Untitled' : label}`,
    )

    const comparison = await runComparisonForBookmark(bookmark, isExistingMode)
    if (comparison === null) {
      counters.errors++
      continue
    }

    clearProgress()
    displayComparison(index + 1, bookmarks.length, comparison, true)

    const answer = (
      await askQuestion('Which tags do you prefer? [1=Model A, 2=Model B, s=skip, q=quit] > ')
    ).toLowerCase()

    if (answer === 'q' || answer === 'quit') {
      writeLine(chalk.yellow('\n⏸ Quitting early...\n'))
      break
    }
    recordVote(comparison, answer, counters)
  }

  close()

  displayFinalResults({
    model1Name: config.MODEL1_NAME,
    model2Name: isExistingMode ? 'Existing AI Tags' : config.MODEL2_NAME!,
    model1Votes: counters.model1Votes,
    model2Votes: counters.model2Votes,
    skipped: counters.skipped,
    errors: counters.errors,
    total: counters.total,
  })
}

main().catch(error => {
  console.error(chalk.red(`\n✗ Fatal error: ${String(error)}\n`))
  process.exit(1)
})
