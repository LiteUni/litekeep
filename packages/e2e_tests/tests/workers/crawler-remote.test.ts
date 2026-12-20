import { describe, inject } from 'vitest'
import { crawlerTests } from './crawlerTests'

describe('crawler Tests (remote)', () => {
  crawlerTests(inject('litekeepRemotePort'))
})
