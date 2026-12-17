import { describe, expect, it } from 'vitest'
import { obsidianOpenUrl } from './obsidian'

describe('obsidianOpenUrl', () => {
  it('encodes spaces as %20, never as +', () => {
    expect(obsidianOpenUrl('app_english', 'word/hand in hand.md')).toBe(
      'obsidian://open?vault=app_english&file=word%2Fhand%20in%20hand.md',
    )
    expect(obsidianOpenUrl('app_english', 'word/hand in hand.md')).not.toContain('+')
  })

  it('encodes multi-word phrase notes', () => {
    expect(obsidianOpenUrl('app_english', 'word/deep dive into.md')).toBe(
      'obsidian://open?vault=app_english&file=word%2Fdeep%20dive%20into.md',
    )
  })

  it('encodes non-ASCII titles', () => {
    expect(obsidianOpenUrl('app_english', 'word/cliché.md')).toContain('%C3%A9')
  })

  it('encodes vault names containing spaces', () => {
    expect(obsidianOpenUrl('My Vault', 'word/scene.md')).toBe(
      'obsidian://open?vault=My%20Vault&file=word%2Fscene.md',
    )
  })

  it('round-trips through decodeURIComponent the way Obsidian parses it', () => {
    const url = obsidianOpenUrl('app_english', 'word/apt to.md')
    const file = new URL(url).search.replace(/^\?/, '').split('&')
      .map((pair) => pair.split('='))
      .find(([key]) => key === 'file')
    expect(file && decodeURIComponent(file[1])).toBe('word/apt to.md')
  })
})
