import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Class merge for the shadcn/ui components: later utility wins. */
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}
