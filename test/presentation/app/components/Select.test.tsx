/**
 * @file Select.test
 * @description The listbox can move outside a clipping parent, but focus and
 * the committed value stay with the field until the user confirms a choice.
 */

import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Select } from '../../../../src/presentation/app/components/Select'
import { SelectField } from '../../../../src/presentation/app/components/SelectField'

const choices = [
  { value: '', label: '未选择' },
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta', disabled: true },
  { value: 'atlas', label: 'Atlas' },
  { value: 'omega', label: '最后一项' },
]

function expectActive(trigger: HTMLElement, name: string) {
  const option = screen.getByRole('option', { name })
  expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-activedescendant', option.id)
}

describe('Select', () => {
  it('connects the field to a portalled list, keeps selection separate and never submits the form', async () => {
    const user = userEvent.setup({ delay: null })
    const change = vi.fn()
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault())
    render(
      <form aria-label="编辑记录" onSubmit={submit}>
        <SelectField label="类型" options={choices} value="alpha" onChange={change} hint="请选择一项" />
      </form>,
    )
    const form = screen.getByRole('form')
    const trigger = within(form).getByRole('combobox', { name: '类型', expanded: false })
    expect(trigger).toHaveAccessibleDescription('请选择一项')
    expect(screen.queryByRole('option')).toBeNull()
    await user.tab()
    await user.keyboard('{Enter}')
    const list = screen.getByRole('listbox', { name: '类型' })
    expect(form).not.toContainElement(list)
    expect(trigger).toHaveAttribute('aria-controls', list.id)
    expectActive(trigger, 'Alpha')
    await user.keyboard('{ArrowDown}')
    expectActive(trigger, 'Atlas')
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Alpha')
    expect(change).not.toHaveBeenCalled()
    await user.keyboard('{End}')
    expectActive(trigger, '最后一项')
    await user.keyboard('{ArrowUp}')
    expectActive(trigger, 'Atlas')
    await user.keyboard('{Home}')
    expectActive(trigger, '未选择')
    await user.keyboard('{Enter}')
    expect(change).toHaveBeenCalledExactlyOnceWith('')
    expect(submit).not.toHaveBeenCalled()
    expect(trigger).toHaveFocus()
    expect(trigger).not.toHaveAttribute('aria-activedescendant')
    expect(trigger).toHaveTextContent('Alpha')
  })

  it('supports typeahead, repeated initials, space activation and IME cancellation', async () => {
    const user = userEvent.setup({ delay: null })
    const change = vi.fn()
    render(<Select label="类型" options={choices} value="" onChange={change} />)
    const trigger = screen.getByRole('combobox')
    await user.tab()
    await user.keyboard('A')
    expectActive(trigger, 'Alpha')
    await user.keyboard('a')
    expectActive(trigger, 'Atlas')
    await user.keyboard('l')
    expectActive(trigger, 'Alpha')
    fireEvent.keyDown(trigger, { key: 'Escape', isComposing: true })
    expectActive(trigger, 'Alpha')
    await user.keyboard('{Escape}')
    expect(change).not.toHaveBeenCalled()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard(' 最 ')
    expect(change).toHaveBeenCalledExactlyOnceWith('omega')
  })

  it('ignores disabled and unchanged choices, and dismisses on Tab or outside pointer input', async () => {
    const user = userEvent.setup({ delay: null })
    const change = vi.fn()
    render(
      <>
        <Select label="类型" options={choices} value="alpha" onChange={change} />
        <button type="button">下一步</button>
      </>,
    )
    const trigger = screen.getByRole('combobox')
    await user.click(trigger)
    const disabled = screen.getByRole('option', { name: 'Beta' })
    expect(disabled).toHaveAttribute('aria-disabled', 'true')
    await user.click(disabled)
    expectActive(trigger, 'Alpha')
    await user.click(screen.getByRole('option', { name: 'Alpha' }))
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard('{ArrowDown}{End}')
    await user.tab()
    expect(screen.getByRole('button')).toHaveFocus()
    expect(screen.queryByRole('listbox')).toBeNull()
    await user.click(trigger)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(change).not.toHaveBeenCalled()
  })

  it('closes a disabled or emptied control and does not restore stale options on reload', async () => {
    const user = userEvent.setup({ delay: null })
    const props = { label: '类型', value: 'alpha', options: choices, onChange: vi.fn() }
    const { rerender } = render(<SelectField {...props} error="请选择有效类型" />)
    const trigger = screen.getByRole('combobox')
    expect(trigger).toBeInvalid()
    expect(trigger).toHaveAccessibleDescription('请选择有效类型')
    await user.click(trigger)
    rerender(<SelectField {...props} disabled />)
    expect(trigger).toBeDisabled()
    expect(screen.queryByRole('listbox')).toBeNull()
    rerender(<SelectField {...props} options={[]} />)
    expect(trigger).toBeDisabled()
    expect(trigger).toHaveTextContent('暂无可选项')
    rerender(<SelectField {...props} />)
    expect(trigger).toBeEnabled()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(props.onChange).not.toHaveBeenCalled()
  })

  it('fits the list above a bottom-right anchor, then follows the scrolled anchor', async () => {
    const user = userEvent.setup({ delay: null })
    const label = '示例'.repeat(70)
    render(<Select label="类型" value="long" options={[{ value: 'long', label }]} onChange={vi.fn()} />)
    const trigger = screen.getByRole('combobox')
    const bounds = vi.spyOn(trigger, 'getBoundingClientRect')
    bounds.mockReturnValue(new DOMRect(window.innerWidth - 90, window.innerHeight - 32, 80, 30))
    await user.click(trigger)
    const list = screen.getByRole('listbox')
    expect(screen.getByRole('option', { name: label })).toBeVisible()
    expect(parseFloat(list.style.left) + parseFloat(list.style.width)).toBeLessThan(window.innerWidth)
    expect(parseFloat(list.style.bottom)).toBeGreaterThan(32)
    bounds.mockReturnValue(new DOMRect(12, 12, 240, 30))
    fireEvent.scroll(window)
    expect(parseFloat(list.style.top)).toBeGreaterThan(42)
    expect(parseFloat(list.style.width)).toBe(240)
  })
})
