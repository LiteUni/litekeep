import type { CliRuntimeDeps } from './context.ts'
import { constants, createWriteStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as process from 'node:process'
import { pipeline } from 'node:stream/promises'
import { command, Types } from 'clerc'
import { downloadAsset } from '../client/client.ts'
import { printObject, printStatusMessage } from '../display/output.ts'
import { failWithError, pathExists, resolveRuntimeConnection } from './context.ts'

async function* readResponseBody(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        return
      }
      yield value
    }
  } finally {
    reader.releaseLock()
  }
}

export function createAssetsCommand(deps: CliRuntimeDeps = {}) {
  const downloadCmd = command('download <id>', {
    description: 'Download an asset to a file',
    flags: {
      output: {
        short: 'o',
        type: Types.String(),
        required: true,
        description: 'Destination file path',
      },
      force: {
        short: 'f',
        type: Boolean,
        default: false,
        description: 'Overwrite destination file if it already exists',
      },
    },
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const outputPath = path.resolve(ctx.flags.output)

        if (!ctx.flags.force && (await pathExists(outputPath))) {
          throw new Error(`Destination file already exists at ${outputPath}. Re-run with --force to overwrite it.`)
        }

        const response = await downloadAsset(conn, ctx.args.id)
        if (!response.body) {
          throw new Error('The server returned an empty response body')
        }

        await fs.mkdir(path.dirname(outputPath), { recursive: true })
        const temporaryPath = path.join(
          path.dirname(outputPath),
          `.${path.basename(outputPath)}.${process.pid}.${Date.now()}.tmp`,
        )

        try {
          await pipeline(readResponseBody(response.body), createWriteStream(temporaryPath, { flags: 'wx' }))
          if (ctx.flags.force) {
            await fs.rename(temporaryPath, outputPath)
          } else {
            await fs.copyFile(temporaryPath, outputPath, constants.COPYFILE_EXCL)
            await fs.unlink(temporaryPath)
          }
        } catch (error) {
          await fs.rm(temporaryPath, { force: true })
          throw error
        }

        const size = (await fs.stat(outputPath)).size
        const result = {
          assetId: ctx.args.id,
          output: outputPath,
          contentType: response.headers.get('content-type'),
          size,
        }

        if (json) {
          printObject(ctx.terminal, result, true)
        } else {
          printStatusMessage(ctx.terminal, true, `Downloaded asset "${ctx.args.id}" to ${outputPath}`)
        }
      } catch (error) {
        failWithError(ctx, `Failed to download asset "${ctx.args.id}"`, error)
      }
    },
  })

  return command('assets', {
    description: 'Manipulating assets',
    commands: [downloadCmd],
  })
}
