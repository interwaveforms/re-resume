/**
 * @file SelectField
 * @description Connect a controlled selection to the form's visible label,
 * hint and error. The parent owns validation and the committed value.
 */

import type { ReactNode } from 'react'
import { FieldShell } from './FieldShell'
import { Select, type SelectProps } from './Select'

export type { SelectOption } from './Select'

export interface SelectFieldProps<Id extends string = string> extends SelectProps<Id> {
  readonly hint?: ReactNode
  readonly error?: string | null
}

export function SelectField<Id extends string>({ hint, error, ...props }: SelectFieldProps<Id>) {
  return (
    <FieldShell label={props.label} hint={hint} error={error}>
      {({ inputId, describedBy }) => (
        <Select
          {...props}
          id={inputId}
          aria-describedby={describedBy}
          aria-invalid={error === undefined || error === null ? undefined : true}
        />
      )}
    </FieldShell>
  )
}
