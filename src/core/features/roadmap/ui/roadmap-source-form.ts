import type { StatusRoadmapSettings } from '../status-roadmap-settings'

export function readRoadmapSourceFields(data: FormData, settings: StatusRoadmapSettings): StatusRoadmapSettings {
 return {
  source: data.get('source') as StatusRoadmapSettings['source'],
  boardSlugs: data.getAll('boardSlugs').map(String),
  columns: settings.columns.map(column => ({ status: column.status, label: String(data.get(`${column.status}-label`)), visible: data.has(`${column.status}-visible`) })),
  shippedDays: data.get('shippedDays') === 'all' ? null : Number(data.get('shippedDays')) as StatusRoadmapSettings['shippedDays'],
 }
}
