export type WidgetValue = null | boolean | number | string | WidgetValue[] | { [key: string]: WidgetValue }
export interface PennyWidgetOptions {
  origin: string
  identify(signal: AbortSignal): Promise<{ claims: string; signature: string }>
  metadata?: Record<string, WidgetValue>
  label?: string
  container?: HTMLElement
  stylesheetUrl?: string
}
export interface PennyWidget {
  open(): void
  close(): void
  destroy(): void
}
export declare function mountPennyWidget(options: PennyWidgetOptions): PennyWidget
