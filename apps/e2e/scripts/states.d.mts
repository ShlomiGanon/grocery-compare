import type { Page } from '@playwright/test';

export interface A11yState {
  name: string;
  path: string;
  ready?: string;
  map?: boolean;
  search?: string;
  details?: boolean;
  sheet?: string;
  signIn?: boolean;
}
export const STATES: A11yState[];
export function openState(page: Page, web: string, s: A11yState): Promise<void>;
