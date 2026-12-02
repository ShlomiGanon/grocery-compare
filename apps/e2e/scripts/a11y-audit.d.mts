export interface TargetResult {
  el: string;
  box: string;
  ok: boolean;
  missed: number;
  inline: boolean;
  disabled: boolean;
}
export interface FocusRing {
  el: string;
  style: string;
  width: number;
  ratio: number;
  inMap: boolean;
  inDialog: boolean;
}
export function targetAudit(size: number): TargetResult[];
export function focusRing(): FocusRing | null;
export function contrastOf(arg: { fg: string; bg: string; scope?: string }): number;
