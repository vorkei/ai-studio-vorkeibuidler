import type { ComponentProps } from 'react';

const FIELD =
  'w-full rounded-md border border-line-strong bg-code px-3 text-ui text-ink focus-visible:outline-none focus:border-accent aria-invalid:border-danger';

/** On a phone and a tablet index.css sets 16 px text, so Safari does not zoom the page. */
export function Input({ className = '', ...rest }: ComponentProps<'input'>) {
  return <input type="text" className={`${FIELD} min-h-9 ${className}`} {...rest} />;
}

export function Textarea({ className = '', ...rest }: ComponentProps<'textarea'>) {
  return <textarea className={`${FIELD} py-2 resize-y ${className}`} {...rest} />;
}

export function Select({ className = '', ...rest }: ComponentProps<'select'>) {
  return <select className={`${FIELD} min-h-9 ${className}`} {...rest} />;
}
