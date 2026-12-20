import { createRoute, z } from '@hono/zod-openapi'
import { bookmarksService, listsService } from '@liteuni/litekeep-core'
import { zSortOrder } from '@liteuni/litekeep-shared/schemas/bookmarks'
import {
  zEditBookmarkListSchema,
  zMergeListSchema,
  zNewBookmarkListSchema,
} from '@liteuni/litekeep-shared/schemas/lists'
import { rejectMutationInReadOnlyMode } from '../middlewares/read-only-mode'
import { bearerSecurity, createAuthedOpenApiSubApp } from '../openapi/hono'
import {
  errorJsonResponse,
  listSchema,
  paginatedBookmarksSchema,
  pathParams,
  unauthorizedResponse,
} from '../openapi/schemas'
import { parseOptionalJsonBody } from '../utils/json-body'
import { adaptPagination, zPagination } from '../utils/pagination'
import { zGetBookmarkQuery, zStringBool } from '../utils/query-params'

const zAddCollaboratorBody = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(['viewer', 'editor']),
})

const zUpdateCollaboratorRoleBody = z.object({
  role: z.enum(['viewer', 'editor']),
})

const zDeleteListBody = z.object({
  deleteChildren: z.boolean().optional(),
})

const listListsRoute = createRoute({
  operationId: 'listLists',
  method: 'get',
  path: '/',
  description: 'Retrieve all bookmark lists for the authenticated user, including both manual and smart lists.',
  summary: 'Get all lists',
  tags: ['Lists'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'All lists owned by or shared with the current user.',
      content: {
        'application/json': {
          schema: z.object({
            lists: z.array(listSchema),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const createListRoute = createRoute({
  operationId: 'createList',
  method: 'post',
  path: '/',
  description:
    'Create a new bookmark list. Lists can be manual (bookmarks are added explicitly) or smart (bookmarks are matched automatically by a search query).',
  summary: 'Create a new list',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      description:
        'The list to create. For smart lists, a `query` field is required. For manual lists, `query` must not be set.',
      required: true,
      content: {
        'application/json': {
          schema: zNewBookmarkListSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'The created list.',
      content: {
        'application/json': {
          schema: listSchema,
        },
      },
    },
    400: errorJsonResponse(
      'Bad request: invalid input data (e.g., smart list missing query, or manual list with a query).',
    ),
    401: unauthorizedResponse,
  },
})

const getListStatsRoute = createRoute({
  operationId: 'getListStats',
  method: 'get',
  path: '/stats',
  description: 'Retrieve bookmark counts keyed by list ID for all lists accessible to the current user.',
  summary: 'Get list bookmark counts',
  tags: ['Lists'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Map of list ID to bookmark count.',
      content: {
        'application/json': {
          schema: z.object({
            stats: z.record(z.string(), z.number()),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const previewSmartListQueryRoute = createRoute({
  operationId: 'previewSmartListQuery',
  method: 'get',
  path: '/preview-smart-query',
  description: 'Preview the match count and sample bookmarks for a smart list query.',
  summary: 'Preview smart list query',
  tags: ['Lists'],
  security: bearerSecurity,
  request: {
    query: z.object({
      query: z.string().min(1),
    }),
  },
  responses: {
    200: {
      description: 'Match count and sample bookmarks.',
      content: {
        'application/json': {
          schema: z.object({
            count: z.number(),
            sample: z.array(
              z.object({
                id: z.string(),
                title: z.string().nullable(),
              }),
            ),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const mergeListsRoute = createRoute({
  operationId: 'mergeLists',
  method: 'post',
  path: '/merge',
  description: 'Merge one list into another.',
  summary: 'Merge lists',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zMergeListSchema,
        },
      },
    },
  },
  responses: {
    204: { description: 'Lists merged.' },
    401: unauthorizedResponse,
  },
})

const getListInvitationsRoute = createRoute({
  operationId: 'getListInvitations',
  method: 'get',
  path: '/invitations',
  description: 'List pending list collaboration invitations for the authenticated user.',
  summary: 'Get pending list invitations',
  tags: ['Lists'],
  security: bearerSecurity,
  responses: {
    200: {
      description: 'Pending list invitations.',
      content: {
        'application/json': {
          schema: z.object({
            invitations: z.array(
              z.object({
                id: z.string(),
                listId: z.string(),
                role: z.enum(['viewer', 'editor']),
                invitedAt: z.date(),
                list: z.object({
                  id: z.string(),
                  name: z.string(),
                  icon: z.string(),
                  description: z.string().nullable(),
                  owner: z
                    .object({
                      id: z.string(),
                      name: z.string(),
                      email: z.string(),
                    })
                    .nullable(),
                }),
              }),
            ),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const acceptListInvitationRoute = createRoute({
  operationId: 'acceptListInvitation',
  method: 'post',
  path: '/invitations/{invitationId}/accept',
  description: 'Accept a list collaboration invitation.',
  summary: 'Accept list invitation',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ invitationId: pathParams.invitationId }),
  },
  responses: {
    204: { description: 'Invitation accepted.' },
    401: unauthorizedResponse,
  },
})

const declineListInvitationRoute = createRoute({
  operationId: 'declineListInvitation',
  method: 'post',
  path: '/invitations/{invitationId}/decline',
  description: 'Decline a list collaboration invitation.',
  summary: 'Decline list invitation',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ invitationId: pathParams.invitationId }),
  },
  responses: {
    204: { description: 'Invitation declined.' },
    401: unauthorizedResponse,
  },
})

const revokeListInvitationRoute = createRoute({
  operationId: 'revokeListInvitation',
  method: 'delete',
  path: '/invitations/{invitationId}',
  description: 'Revoke a pending list collaboration invitation.',
  summary: 'Revoke list invitation',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ invitationId: pathParams.invitationId }),
  },
  responses: {
    204: { description: 'Invitation revoked.' },
    401: unauthorizedResponse,
  },
})

const getListRoute = createRoute({
  operationId: 'getList',
  method: 'get',
  path: '/{listId}',
  description: 'Retrieve a single list by its ID.',
  summary: 'Get a single list',
  tags: ['Lists'],
  security: bearerSecurity,
  request: {
    params: z.object({ listId: pathParams.listId }),
  },
  responses: {
    200: {
      description: 'The requested list.',
      content: {
        'application/json': {
          schema: listSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('List not found.'),
  },
})

const updateListRoute = createRoute({
  operationId: 'updateList',
  method: 'patch',
  path: '/{listId}',
  description: 'Partially update a list. Only the fields provided in the request body will be updated.',
  summary: 'Update a list',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ listId: pathParams.listId }),
    body: {
      description: 'The fields to update. Only the fields you want to change need to be provided.',
      required: true,
      content: {
        'application/json': {
          schema: zEditBookmarkListSchema.omit({ listId: true }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The updated list.',
      content: {
        'application/json': {
          schema: listSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('List not found.'),
  },
})

const deleteListRoute = createRoute({
  operationId: 'deleteList',
  method: 'delete',
  path: '/{listId}',
  description: 'Delete a list. This removes the list only; bookmarks within it are not deleted.',
  summary: 'Delete a list',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ listId: pathParams.listId }),
    query: z.object({
      deleteChildren: zStringBool.optional(),
    }),
  },
  responses: {
    204: { description: 'No content: the list was deleted successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('List not found.'),
  },
})

const getListBookmarksRoute = createRoute({
  operationId: 'getListBookmarks',
  method: 'get',
  path: '/{listId}/bookmarks',
  description:
    "Retrieve a paginated list of bookmarks within the specified list. For smart lists, bookmarks are computed from the list's query.",
  summary: 'Get bookmarks in a list',
  tags: ['Lists'],
  security: bearerSecurity,
  request: {
    params: z.object({ listId: pathParams.listId }),
    query: z
      .object({
        sortOrder: zSortOrder
          .exclude([zSortOrder.enum.relevance])
          .optional()
          .default(zSortOrder.enum.desc)
          .describe("Sort order by creation date. Defaults to 'desc'."),
      })
      .extend(zPagination.shape)
      .extend(zGetBookmarkQuery.omit({ sortOrder: true }).shape),
  },
  responses: {
    200: {
      description: 'A paginated list of bookmarks in the specified list.',
      content: {
        'application/json': {
          schema: paginatedBookmarksSchema,
        },
      },
    },
    401: unauthorizedResponse,
    404: errorJsonResponse('List not found.'),
  },
})

const addBookmarkToListRoute = createRoute({
  operationId: 'addBookmarkToList',
  method: 'put',
  path: '/{listId}/bookmarks/{bookmarkId}',
  description:
    'Add a bookmark to a manual list. This operation is idempotent; adding an already-present bookmark has no effect.',
  summary: 'Add a bookmark to a list',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({
      listId: pathParams.listId,
      bookmarkId: pathParams.bookmarkId,
    }),
  },
  responses: {
    204: { description: 'No content: the bookmark was added to the list successfully.' },
    401: unauthorizedResponse,
    404: errorJsonResponse('List or bookmark not found.'),
  },
})

const removeBookmarkFromListRoute = createRoute({
  operationId: 'removeBookmarkFromList',
  method: 'delete',
  path: '/{listId}/bookmarks/{bookmarkId}',
  description: 'Remove a bookmark from a manual list.',
  summary: 'Remove a bookmark from a list',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({
      listId: pathParams.listId,
      bookmarkId: pathParams.bookmarkId,
    }),
  },
  responses: {
    204: { description: 'No content: the bookmark was removed from the list successfully.' },
    400: errorJsonResponse('Bookmark is not in the list.'),
    401: unauthorizedResponse,
    404: errorJsonResponse('List or bookmark not found.'),
  },
})

const getListCollaboratorsRoute = createRoute({
  operationId: 'getListCollaborators',
  method: 'get',
  path: '/{listId}/collaborators',
  description: 'List collaborators and the owner of a shared list.',
  summary: 'Get list collaborators',
  tags: ['Lists'],
  security: bearerSecurity,
  request: {
    params: z.object({ listId: pathParams.listId }),
  },
  responses: {
    200: {
      description: 'Collaborators and owner.',
      content: {
        'application/json': {
          schema: z.object({
            collaborators: z.array(
              z.object({
                id: z.string(),
                userId: z.string(),
                role: z.enum(['viewer', 'editor']),
                status: z.enum(['pending', 'accepted', 'declined']),
                addedAt: z.date(),
                invitedAt: z.date(),
                user: z.object({
                  id: z.string(),
                  name: z.string(),
                  email: z.string().nullable(),
                  image: z.string().nullable(),
                }),
              }),
            ),
            owner: z
              .object({
                id: z.string(),
                name: z.string(),
                email: z.string().nullable(),
                image: z.string().nullable(),
              })
              .nullable(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const addListCollaboratorRoute = createRoute({
  operationId: 'addListCollaborator',
  method: 'post',
  path: '/{listId}/collaborators',
  description: 'Invite a collaborator to a list by email.',
  summary: 'Invite list collaborator',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ listId: pathParams.listId }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zAddCollaboratorBody,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Invitation created.',
      content: {
        'application/json': {
          schema: z.object({
            invitationId: z.string(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const updateListCollaboratorRoleRoute = createRoute({
  operationId: 'updateListCollaboratorRole',
  method: 'patch',
  path: '/{listId}/collaborators/{userId}',
  description: 'Update the role of an existing list collaborator.',
  summary: 'Update collaborator role',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({
      listId: pathParams.listId,
      userId: pathParams.collaboratorUserId,
    }),
    body: {
      required: true,
      content: {
        'application/json': {
          schema: zUpdateCollaboratorRoleBody,
        },
      },
    },
  },
  responses: {
    204: { description: 'Role updated.' },
    401: unauthorizedResponse,
  },
})

const removeListCollaboratorRoute = createRoute({
  operationId: 'removeListCollaborator',
  method: 'delete',
  path: '/{listId}/collaborators/{userId}',
  description: 'Remove a collaborator from a list.',
  summary: 'Remove list collaborator',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({
      listId: pathParams.listId,
      userId: pathParams.collaboratorUserId,
    }),
  },
  responses: {
    204: { description: 'Collaborator removed.' },
    401: unauthorizedResponse,
  },
})

const leaveListRoute = createRoute({
  operationId: 'leaveList',
  method: 'post',
  path: '/{listId}/leave',
  description: 'Leave a shared list as a collaborator.',
  summary: 'Leave shared list',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ listId: pathParams.listId }),
  },
  responses: {
    204: { description: 'Left list.' },
    401: unauthorizedResponse,
  },
})

const getListRssTokenRoute = createRoute({
  operationId: 'getListRssToken',
  method: 'get',
  path: '/{listId}/rss-token',
  description: 'Retrieve the current RSS token for a list, or null if RSS is disabled.',
  summary: 'Get list RSS token',
  tags: ['Lists'],
  security: bearerSecurity,
  request: {
    params: z.object({ listId: pathParams.listId }),
  },
  responses: {
    200: {
      description: 'RSS token state.',
      content: {
        'application/json': {
          schema: z.object({
            token: z.string().nullable(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const regenListRssTokenRoute = createRoute({
  operationId: 'regenListRssToken',
  method: 'post',
  path: '/{listId}/rss-token',
  description: 'Generate or rotate the RSS token for a list.',
  summary: 'Generate list RSS token',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ listId: pathParams.listId }),
  },
  responses: {
    200: {
      description: 'New RSS token.',
      content: {
        'application/json': {
          schema: z.object({
            token: z.string(),
          }),
        },
      },
    },
    401: unauthorizedResponse,
  },
})

const clearListRssTokenRoute = createRoute({
  operationId: 'clearListRssToken',
  method: 'delete',
  path: '/{listId}/rss-token',
  description: 'Clear the RSS token for a list and disable its RSS feed.',
  summary: 'Clear list RSS token',
  tags: ['Lists'],
  security: bearerSecurity,
  middleware: [rejectMutationInReadOnlyMode],
  request: {
    params: z.object({ listId: pathParams.listId }),
  },
  responses: {
    204: { description: 'RSS token cleared.' },
    401: unauthorizedResponse,
  },
})

export const listsRoute = createAuthedOpenApiSubApp()
  .openapi(listListsRoute, async c => {
    const result = await listsService.list(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(createListRoute, async c => {
    const list = await listsService.create(c.var.ctx, c.req.valid('json'))
    return c.json(list, 201)
  })
  .openapi(getListStatsRoute, async c => {
    const { stats } = await listsService.stats(c.var.ctx)
    return c.json({ stats: Object.fromEntries(stats) }, 200)
  })
  .openapi(previewSmartListQueryRoute, async c => {
    const { query } = c.req.valid('query')
    const result = await listsService.previewSmartQuery(c.var.ctx, { query })
    return c.json(result, 200)
  })
  .openapi(mergeListsRoute, async c => {
    await listsService.merge(c.var.ctx, c.req.valid('json'))
    return c.body(null, 204)
  })
  .openapi(getListInvitationsRoute, async c => {
    const result = await listsService.getPendingInvitations(c.var.ctx)
    return c.json(result, 200)
  })
  .openapi(acceptListInvitationRoute, async c => {
    const { invitationId } = c.req.valid('param')
    await listsService.acceptInvitation(c.var.ctx, { invitationId })
    return c.body(null, 204)
  })
  .openapi(declineListInvitationRoute, async c => {
    const { invitationId } = c.req.valid('param')
    await listsService.declineInvitation(c.var.ctx, { invitationId })
    return c.body(null, 204)
  })
  .openapi(revokeListInvitationRoute, async c => {
    const { invitationId } = c.req.valid('param')
    await listsService.revokeInvitation(c.var.ctx, { invitationId })
    return c.body(null, 204)
  })
  .openapi(getListRoute, async c => {
    const { listId } = c.req.valid('param')
    const list = await listsService.get(c.var.ctx, { listId })
    return c.json(list, 200)
  })
  .openapi(updateListRoute, async c => {
    const { listId } = c.req.valid('param')
    const list = await listsService.edit(c.var.ctx, {
      ...c.req.valid('json'),
      listId,
    })
    return c.json(list, 200)
  })
  .openapi(deleteListRoute, async c => {
    const { listId } = c.req.valid('param')
    const { deleteChildren } = c.req.valid('query')
    const body = await parseOptionalJsonBody(c, zDeleteListBody)
    await listsService.delete(c.var.ctx, {
      listId,
      deleteChildren: deleteChildren === true || body.deleteChildren === true,
    })
    return c.body(null, 204)
  })
  .openapi(getListBookmarksRoute, async c => {
    const { listId } = c.req.valid('param')
    const bookmarks = await bookmarksService.getBookmarks(c.var.ctx, {
      listId,
      ...c.req.valid('query'),
    })
    return c.json(adaptPagination(bookmarks), 200)
  })
  .openapi(addBookmarkToListRoute, async c => {
    const { listId, bookmarkId } = c.req.valid('param')
    await listsService.addToList(c.var.ctx, { listId, bookmarkId })
    return c.body(null, 204)
  })
  .openapi(removeBookmarkFromListRoute, async c => {
    const { listId, bookmarkId } = c.req.valid('param')
    await listsService.removeFromList(c.var.ctx, { listId, bookmarkId })
    return c.body(null, 204)
  })
  .openapi(getListCollaboratorsRoute, async c => {
    const { listId } = c.req.valid('param')
    const result = await listsService.getCollaborators(c.var.ctx, { listId })
    return c.json(result, 200)
  })
  .openapi(addListCollaboratorRoute, async c => {
    const { listId } = c.req.valid('param')
    const result = await listsService.addCollaborator(c.var.ctx, {
      listId,
      ...c.req.valid('json'),
    })
    return c.json(result, 201)
  })
  .openapi(updateListCollaboratorRoleRoute, async c => {
    const { listId, userId } = c.req.valid('param')
    await listsService.updateCollaboratorRole(c.var.ctx, {
      listId,
      userId,
      ...c.req.valid('json'),
    })
    return c.body(null, 204)
  })
  .openapi(removeListCollaboratorRoute, async c => {
    const { listId, userId } = c.req.valid('param')
    await listsService.removeCollaborator(c.var.ctx, { listId, userId })
    return c.body(null, 204)
  })
  .openapi(leaveListRoute, async c => {
    const { listId } = c.req.valid('param')
    await listsService.leaveList(c.var.ctx, { listId })
    return c.body(null, 204)
  })
  .openapi(getListRssTokenRoute, async c => {
    const { listId } = c.req.valid('param')
    const result = await listsService.getRssToken(c.var.ctx, { listId })
    return c.json(result, 200)
  })
  .openapi(regenListRssTokenRoute, async c => {
    const { listId } = c.req.valid('param')
    const result = await listsService.regenRssToken(c.var.ctx, { listId })
    return c.json(result, 200)
  })
  .openapi(clearListRssTokenRoute, async c => {
    const { listId } = c.req.valid('param')
    await listsService.clearRssToken(c.var.ctx, { listId })
    return c.body(null, 204)
  })
