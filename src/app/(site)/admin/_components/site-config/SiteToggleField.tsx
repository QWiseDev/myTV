'use client';

import { buttonStyles } from '../adminShared';

interface SiteToggleFieldProps {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  inlineDescription?: boolean;
}

export function SiteToggleField({
  label,
  description,
  checked,
  onToggle,
  inlineDescription = false,
}: SiteToggleFieldProps) {
  if (inlineDescription) {
    return (
      <div className='flex items-center justify-between'>
        <div>
          <label className='text-sm font-medium text-gray-700 dark:text-gray-300'>
            {label}
          </label>
          <p className='mt-1 text-xs text-gray-500 dark:text-gray-400'>
            {description}
          </p>
        </div>
        <button
          type='button'
          role='switch'
          aria-checked={checked}
          aria-label={label}
          onClick={onToggle}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 ${
            checked ? buttonStyles.toggleOn : buttonStyles.toggleOff
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full ${
              buttonStyles.toggleThumb
            } transition-transform ${
              checked ? buttonStyles.toggleThumbOn : buttonStyles.toggleThumbOff
            }`}
          />
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className='flex items-center justify-between'>
        <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
          {label}
        </label>
        <button
          type='button'
          role='switch'
          aria-checked={checked}
          aria-label={label}
          onClick={onToggle}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 ${
            checked ? buttonStyles.toggleOn : buttonStyles.toggleOff
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full ${
              buttonStyles.toggleThumb
            } transition-transform ${
              checked ? buttonStyles.toggleThumbOn : buttonStyles.toggleThumbOff
            }`}
          />
        </button>
      </div>
      <p className='mt-1 text-xs text-gray-500 dark:text-gray-400'>
        {description}
      </p>
    </div>
  );
}
