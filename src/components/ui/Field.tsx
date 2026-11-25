'use client';
import { useId } from 'react';

type Option = string | readonly [value: string, label: string];

interface BaseProps {
  name: string;
  label: string;
  required?: boolean;
  className?: string;
  error?: string;
  hint?: string;
}

/**
 * Prototype `field()` (same `.field` markup) with accessibility improvements:
 * the label is bound to the control, and errors/hints are announced via aria-describedby.
 */
export function Field(
  props: BaseProps &
    (
      | ({
          type?: 'text' | 'email' | 'password' | 'number' | 'date' | 'time' | 'tel';
        } & React.InputHTMLAttributes<HTMLInputElement>)
      | ({ type: 'select'; options: readonly Option[] } & React.SelectHTMLAttributes<HTMLSelectElement>)
      | ({ type: 'textarea' } & React.TextareaHTMLAttributes<HTMLTextAreaElement>)
    ),
) {
  const id = useId();
  const { name, label, required, className, error, hint, type = 'text', ...rest } = props;
  const describedBy =
    [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;
  const common = {
    id,
    name,
    required,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
  };

  let control: React.ReactNode;
  if (type === 'select') {
    const { options, ...selectRest } = rest as {
      options: readonly Option[];
    } & React.SelectHTMLAttributes<HTMLSelectElement>;
    control = (
      <select className="select" {...common} {...selectRest}>
        {options.map((o) => {
          const [value, caption] = typeof o === 'string' ? [o, o] : o;
          return (
            <option key={value} value={value}>
              {caption}
            </option>
          );
        })}
      </select>
    );
  } else if (type === 'textarea') {
    control = (
      <textarea
        className="textarea"
        {...common}
        {...(rest as React.TextareaHTMLAttributes<HTMLTextAreaElement>)}
      />
    );
  } else {
    control = (
      <input
        className="input"
        type={type}
        {...common}
        {...(rest as React.InputHTMLAttributes<HTMLInputElement>)}
      />
    );
  }

  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <label htmlFor={id}>
        {label}
        {required ? ' *' : ''}
      </label>
      {control}
      {hint ? (
        <small id={`${id}-hint`} className="subtle">
          {hint}
        </small>
      ) : null}
      {error ? (
        <small id={`${id}-error`} className="field-error" role="alert">
          {error}
        </small>
      ) : null}
    </div>
  );
}
