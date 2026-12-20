import { describe, expect, it } from 'vitest'
import { normalizeText, normalizeTextLength } from './reading-progress-dom'

describe('normalizeText', () => {
  it('collapses multiple spaces to single space', () => {
    expect(normalizeText('hello    world')).toBe('hello world')
  })

  it('collapses newlines and tabs to single space', () => {
    expect(normalizeText('hello\n\nworld')).toBe('hello world')
    expect(normalizeText('hello\t\tworld')).toBe('hello world')
    expect(normalizeText('hello\r\nworld')).toBe('hello world')
  })

  it('trims leading and trailing whitespace', () => {
    expect(normalizeText('  hello world  ')).toBe('hello world')
    expect(normalizeText('\n\nhello world\n\n')).toBe('hello world')
  })

  it('handles empty string', () => {
    expect(normalizeText('')).toBe('')
  })

  it('handles whitespace-only string', () => {
    expect(normalizeText('   ')).toBe('')
    expect(normalizeText('\n\t\r')).toBe('')
  })

  it('handles text with no extra whitespace', () => {
    expect(normalizeText('hello world')).toBe('hello world')
  })

  it('handles mixed whitespace types', () => {
    expect(normalizeText('hello  \n\t  world')).toBe('hello world')
  })
})

describe('normalizeTextLength', () => {
  it('returns length of normalized text', () => {
    expect(normalizeTextLength('hello world')).toBe(11)
  })

  it('returns normalized length for text with extra whitespace', () => {
    // "hello    world" normalizes to "hello world" (11 chars)
    expect(normalizeTextLength('hello    world')).toBe(11)
  })

  it('returns 0 for empty string', () => {
    expect(normalizeTextLength('')).toBe(0)
  })

  it('returns 0 for whitespace-only string', () => {
    expect(normalizeTextLength('   \n\t')).toBe(0)
  })
})
