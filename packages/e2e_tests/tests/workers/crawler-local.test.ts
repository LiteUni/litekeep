import { describe, inject } from 'vitest'
import { crawlerTests } from './crawlerTests'

describe('crawler Tests (local)', () => {
  crawlerTests(inject('litekeepPort'))
})
