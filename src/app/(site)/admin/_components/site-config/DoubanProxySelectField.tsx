'use client';

import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';

import { getDoubanProxyThanksInfo, type SelectOption } from './siteConfigUtils';

interface DoubanProxySelectFieldProps {
  dataDropdown: string;
  label: string;
  description: string;
  options: SelectOption[];
  selectedType: string;
  onSelectType: (value: string) => void;
  customLabel: string;
  customDescription: string;
  customValue: string;
  onCustomValueChange: (value: string) => void;
}

export function DoubanProxySelectField({
  dataDropdown,
  label,
  description,
  options,
  selectedType,
  onSelectType,
  customLabel,
  customDescription,
  customValue,
  onCustomValueChange,
}: DoubanProxySelectFieldProps) {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;
      if (!target.closest(`[data-dropdown="${dataDropdown}"]`)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [dataDropdown, isOpen]);

  const thanksInfo = getDoubanProxyThanksInfo(selectedType);
  const selectedLabel = options.find(
    (option) => option.value === selectedType,
  )?.label;

  return (
    <div className='space-y-3'>
      <div>
        <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
          {label}
        </label>
        <div className='relative' data-dropdown={dataDropdown}>
          <button
            type='button'
            aria-expanded={isOpen}
            aria-haspopup='listbox'
            onClick={() => setIsOpen((prev) => !prev)}
            className='w-full px-3 py-2.5 pr-10 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500 transition-all duration-200 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 shadow-sm hover:border-gray-400 dark:hover:border-gray-500 text-left'
          >
            {selectedLabel}
          </button>

          <div className='absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none'>
            <ChevronDown
              className={`w-4 h-4 text-gray-400 dark:text-gray-500 transition-transform duration-200 ${
                isOpen ? 'rotate-180' : ''
              }`}
            />
          </div>

          {isOpen && (
            <div
              role='listbox'
              className='absolute z-50 w-full mt-1 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg max-h-60 overflow-auto'
            >
              {options.map((option) => (
                <button
                  key={option.value}
                  type='button'
                  role='option'
                  aria-selected={selectedType === option.value}
                  onClick={() => {
                    onSelectType(option.value);
                    setIsOpen(false);
                  }}
                  className={`w-full px-3 py-2.5 text-left text-sm transition-colors duration-150 flex items-center justify-between hover:bg-gray-100 dark:hover:bg-gray-700 ${
                    selectedType === option.value
                      ? 'bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400'
                      : 'text-gray-900 dark:text-gray-100'
                  }`}
                >
                  <span className='truncate'>{option.label}</span>
                  {selectedType === option.value && (
                    <Check className='w-4 h-4 text-green-600 dark:text-green-400 flex-shrink-0 ml-2' />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
        <p className='mt-1 text-xs text-gray-500 dark:text-gray-400'>
          {description}
        </p>

        {thanksInfo && (
          <div className='mt-3 flex items-center justify-center px-3 text-xs text-gray-500 dark:text-gray-400'>
            <span className='font-medium'>{thanksInfo}</span>
          </div>
        )}
      </div>

      {selectedType === 'custom' && (
        <div>
          <label className='block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2'>
            {customLabel}
          </label>
          <input
            type='text'
            placeholder='例如: https://proxy.example.com/fetch?url='
            value={customValue}
            onChange={(e) => onCustomValueChange(e.target.value)}
            className='w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500 transition-all duration-200 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-500 dark:placeholder-gray-400 shadow-sm hover:border-gray-400 dark:hover:border-gray-500'
          />
          <p className='mt-1 text-xs text-gray-500 dark:text-gray-400'>
            {customDescription}
          </p>
        </div>
      )}
    </div>
  );
}
