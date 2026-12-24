import { afterEach, describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { SingleKeySwitch } from './SingleKeySwitch'
import { useSingleKeyShortcuts } from '../hooks/useSingleKeyShortcuts'
import { setSingleKeyShortcuts, singleKeyShortcutsOn } from '../utils/singleKeyShortcuts'

afterEach(() => act(() => setSingleKeyShortcuts('escapecraft', true)))

function MuteButton() {
  const { hint } = useSingleKeyShortcuts('escapecraft')
  return <button title={hint('Mute', 'M')}>x</button>
}

describe('SingleKeySwitch', () => {
  it('is a switch, on, that says what it covers', () => {
    render(<SingleKeySwitch tool="escapecraft" keys="R and S" />)
    const control = screen.getByRole('switch', { name: 'Single-key shortcuts' })
    expect(control).toBeChecked()
    expect(control).toHaveAccessibleDescription(/It covers R and S\./)
  })

  it('turns the shortcuts off and on, and every hint and other switch follows', () => {
    render(
      <>
        <SingleKeySwitch tool="escapecraft" keys="R and S" />
        <SingleKeySwitch tool="escapecraft" keys="R and S" compact />
        <MuteButton />
      </>
    )
    const [full, compact] = screen.getAllByRole('switch')
    expect(screen.getByRole('button')).toHaveAttribute('title', 'Mute (M)')
    fireEvent.click(full)
    expect(singleKeyShortcutsOn('escapecraft')).toBe(false)
    expect(compact).not.toBeChecked()
    expect(screen.getByRole('button')).toHaveAttribute('title', 'Mute')
    fireEvent.click(compact)
    expect(full).toBeChecked()
    expect(screen.getByRole('button')).toHaveAttribute('title', 'Mute (M)')
  })
})
