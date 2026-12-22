/**
 * @file Select
 * @description A controlled, select-only combobox. DOM focus stays on the
 * trigger inside its owning focus trap. The portalled listbox previews a
 * choice; only explicit activation reports a changed value to the caller.
 */

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import './select.css'

export interface SelectOption<Id extends string = string> {
  readonly value: Id
  readonly label: string
  readonly disabled?: boolean
}

export interface SelectProps<Id extends string = string> {
  readonly label: string
  readonly options: readonly SelectOption<Id>[]
  readonly value: Id
  readonly onChange: (value: Id) => void
  readonly disabled?: boolean
  readonly required?: boolean
  readonly title?: string
  readonly className?: string
}

interface FieldAttributes {
  readonly id?: string
  readonly 'aria-describedby'?: string
  readonly 'aria-invalid'?: boolean
}

/** Measure the wrapped labels at the final width before picking a side. */
function placeListbox(button: HTMLElement, list: HTMLElement) {
  const edge = 8
  const gap = 5
  const maxHeight = 320
  const rect = button.getBoundingClientRect()
  const width = Math.min(Math.max(rect.width, 208), window.innerWidth - 2 * edge)
  list.style.width = `${width}px`
  list.style.left = `${Math.max(edge, Math.min(rect.left, window.innerWidth - width - edge))}px`
  const below = window.innerHeight - rect.bottom - gap - edge
  const above = rect.top - gap - edge
  const height = Math.min(maxHeight, list.scrollHeight + list.offsetHeight - list.clientHeight)
  const flip = below < height && above > below
  list.dataset.side = flip ? 'above' : 'below'
  list.style.maxHeight = `${Math.min(maxHeight, Math.max(0, flip ? above : below))}px`
  list.style.top = flip ? 'auto' : `${rect.bottom + gap}px`
  list.style.bottom = flip ? `${window.innerHeight - rect.top + gap}px` : 'auto'
}

/** A repeated initial cycles through matches; a longer prefix refines the current match. */
function matchPrefix<Id extends string>(
  options: readonly SelectOption<Id>[],
  start: number,
  text: string,
) {
  const offset = text.length === 1 ? start + 1 : Math.max(0, start)
  for (let step = 0; step < options.length; step++) {
    const option = options[(offset + step) % options.length]
    if (option?.label.trimStart().toLowerCase().startsWith(text)) return option
  }
}

export function Select<Id extends string>({
  label, options, value, onChange, disabled, required, title, className, ...attributes
}: SelectProps<Id> & FieldAttributes) {
  const listId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const listbox = useRef<HTMLDivElement>(null)
  const search = useRef({ text: '', time: 0 })
  const [cursor, setCursor] = useState<{ value: Id; pointer?: boolean } | null>(null)
  const selected = options.find((option) => option.value === value)
    ?? options.find((option) => option.value === '')
  const enabled = options.filter((option) => !option.disabled)
  const unavailable = disabled || enabled.length === 0
  const active = enabled.find((option) => option.value === cursor?.value)
  const open = !unavailable && active !== undefined
  // A removed option or a disabled trigger must not reopen when data reloads.
  if (cursor !== null && !open) setCursor(null)
  const activeIndex = active ? options.indexOf(active) : -1
  const caption = selected?.label ?? (options.length ? '请选择' : '暂无可选项')

  useLayoutEffect(() => {
    const button = trigger.current
    const list = listbox.current
    if (!open || !button || !list) return
    const reposition = () => placeListbox(button, list)
    const scroll = (event: Event) => {
      if (event.target !== list) reposition()
    }
    const dismiss = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && !button.contains(target) && !list.contains(target)) setCursor(null)
    }
    reposition()
    const observer = new ResizeObserver(reposition)
    observer.observe(button)
    observer.observe(list)
    // The portal can outlive its anchor's visibility in a scrolling dialog.
    const visibility = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(
      ([entry]) => {
        if (entry && !entry.isIntersecting) setCursor(null)
      },
    )
    visibility?.observe(button)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', scroll, true)
    document.addEventListener('pointerdown', dismiss, true)
    return () => {
      observer.disconnect()
      visibility?.disconnect()
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', scroll, true)
      document.removeEventListener('pointerdown', dismiss, true)
    }
  }, [open])

  useLayoutEffect(() => {
    if (cursor && !cursor.pointer) {
      listbox.current?.children[activeIndex]?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [cursor, activeIndex])

  function highlight(option: SelectOption<Id> | undefined) {
    if (option) setCursor({ value: option.value })
  }

  function show() {
    search.current.text = ''
    highlight(selected && !selected.disabled ? selected : enabled[0])
  }

  function choose(option: SelectOption<Id>) {
    if (unavailable || option.disabled) return
    setCursor(null)
    if (option.value !== value) onChange(option.value)
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (unavailable || event.nativeEvent.isComposing || event.defaultPrevented) return
    const { key } = event
    if (key === 'Tab') {
      setCursor(null)
      return
    }
    if (event.ctrlKey || event.metaKey) return
    const index = enabled.findIndex((option) => option.value === (active?.value ?? value))
    const typing = key.length === 1 && key !== ' ' && !event.altKey
    if (!typing) search.current.text = ''
    if (key === 'Escape' && open) {
      setCursor(null)
    } else if (key === 'Enter' || key === ' ') {
      if (active) choose(active)
      else show()
    } else if (key === 'Home' || key === 'End') {
      highlight(enabled[key === 'Home' ? 0 : enabled.length - 1])
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const step = key === 'ArrowDown' ? 1 : -1
      if (open) highlight(enabled[(index + step + enabled.length) % enabled.length])
      else show()
    } else if (typing) {
      const letter = key.toLowerCase()
      const previous = search.current
      const prefix = open && event.timeStamp - previous.time < 650 ? previous.text : ''
      const text = prefix === letter ? letter : prefix + letter
      const match = matchPrefix(enabled, index, text)
      search.current = { text: match ? text : letter, time: event.timeStamp }
      highlight(match ?? matchPrefix(enabled, index, letter))
    } else {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <>
      <button
        {...attributes}
        ref={trigger}
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${activeIndex}` : undefined}
        aria-required={required}
        disabled={unavailable}
        title={title ?? `${label}：${caption}`}
        className={['field-control', 'select-trigger', className].filter(Boolean).join(' ')}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          if (open) setCursor(null)
          else show()
        }}
        onKeyDown={handleKey}
        onBlur={() => setCursor(null)}
      >
        <span className="select-value">{caption}</span>
        <Icon name="chevron-down" size={14} />
      </button>
      {open && createPortal(
        <div
          ref={listbox}
          id={listId}
          className="select-listbox"
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map((option, index) => (
            <div
              key={option.value}
              id={`${listId}-${index}`}
              className="select-option"
              role="option"
              aria-selected={option === selected}
              aria-disabled={option.disabled}
              data-active={option === active || undefined}
              onPointerMove={() => {
                if (!option.disabled && option !== active) setCursor({ value: option.value, pointer: true })
              }}
              onClick={() => choose(option)}
            >
              <span>{option.label}</span>
              {option === selected ? <Icon name="check" size={15} /> : null}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}
