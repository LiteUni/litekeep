import { createRoute, z } from '@hono/zod-openapi'
import { Asset, backupsService, notFound } from '@liteuni/litekeep-core'
import { zBackupSchema } from '@liteuni/litekeep-shared/schemas/backups'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import { errorJsonResponse, pathParams, unauthorizedResponse } from '../openapi/schemas'
import { serveAsset } from '../utils/assets'

const listBackupsRoute = createRoute({
  operationId: 'listBackups',
  method: 'get',
  path: '/',
  description: 'Retrieve a list of all backups for the authenticated user, including their status and metadata.',
  summary: 'Get all backups',
  tags: ['Backups'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'A list of all backups.',
      content: {
        'application/json': {
          schema: z.object({
            backups: z.array(zBackupSchema),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createBackupRoute = createRoute({
  operationId: 'createBackup',
  method: 'post',
  path: '/',
  description:
    'Trigger a new full account backup. The backup is created asynchronously; use GET /backups/{backupId} to check its status.',
  summary: 'Trigger a new backup',
  tags: ['Backups'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  responses: {
    201: {
      description: "Backup creation was triggered. The backup object is returned with a 'pending' status.",
      content: {
        'application/json': {
          schema: zBackupSchema,
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const getBackupRoute = createRoute({
  operationId: 'getBackup',
  method: 'get',
  path: '/{backupId}',
  description: 'Retrieve metadata for a single backup, including its current status (pending, success, or failure).',
  summary: 'Get a single backup',
  tags: ['Backups'],
  security: bearerSecurity,
  request: {
    params: z.object({ backupId: pathParams.backupId }),
  },
  responses: {
    200: {
      description: 'The requested backup.',
      content: {
        'application/json': {
          schema: zBackupSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('Backup not found.'),
  },
})

const downloadBackupRoute = createRoute({
  operationId: 'downloadBackup',
  method: 'get',
  path: '/{backupId}/download',
  description: "Download a completed backup as a zip archive. The backup must have a 'success' status.",
  summary: 'Download a backup',
  tags: ['Backups'],
  security: bearerSecurity,
  request: {
    params: z.object({ backupId: pathParams.backupId }),
  },
  responses: {
    200: {
      description: 'The backup file as a zip archive.',
      content: {
        'application/zip': {
          schema: z.any().openapi({
            type: 'string',
            format: 'binary',
          }),
        },
      },
    },
    307: { description: 'Redirect to a presigned S3 URL for the backup archive.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Backup not found.'),
  },
})

const deleteBackupRoute = createRoute({
  operationId: 'deleteBackup',
  method: 'delete',
  path: '/{backupId}',
  description: 'Permanently delete a backup and its associated archive file.',
  summary: 'Delete a backup',
  tags: ['Backups'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ backupId: pathParams.backupId }),
  },
  responses: {
    204: { description: 'No content: the backup was deleted successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('Backup not found.'),
  },
})

export const backupsRoute = createAuthedOpenApiSubApp()
  .openapi(listBackupsRoute, async c => {
    const result = await backupsService.list(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(createBackupRoute, async c => {
    const backup = await backupsService.triggerBackup(c.var.ctx)
    return c.json(backup, 201)
  })
  .openapi(getBackupRoute, async c => {
    const { backupId } = c.req.valid('param')
    const backup = await backupsService.get(c.var.ctx, { backupId })
    return c.json(backup, 200)
  })
  .openapi(downloadBackupRoute, async c => {
    const { backupId } = c.req.valid('param')
    const backup = await backupsService.get(c.var.ctx, { backupId })
    if (backup.assetId === null) {
      throw notFound('Backup not found')
    }
    const asset = await Asset.fromId(c.var.ctx, backup.assetId)
    return serveAsset(c, asset.asset)
  })
  .openapi(deleteBackupRoute, async c => {
    const { backupId } = c.req.valid('param')
    await backupsService.delete(c.var.ctx, { backupId })
    return c.body(null, 204)
  })
