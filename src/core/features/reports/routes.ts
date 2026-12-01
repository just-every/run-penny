import type { Hono } from 'hono'
import type { OperatorMutationEnvironment } from '@/core/app/operator-mutations'
import { operatorSession } from '../auth/operator'
import { NativeError } from '../auth/native-tokens'
import { sessionReadGuard } from '../integrations/keys'
import { readDatabase } from '../integrations/read-database'
import { timingInput, volumeInput } from './input'
import { readFeedbackVolume } from './reader'
import { readResponseResolution } from './timing-reader'
import { timingCsv, volumeCsv } from './csv'
import { timingReportPath } from './timing-path'

function registerReport<Report>(app: Hono<OperatorMutationEnvironment>, path: string, filename: string,
  read: (db: D1Database, url: string) => Promise<Report>, csv: (report: Report) => string) {
  for (const format of ['json', 'csv'] as const) {
    app.get(path + (format === 'csv' ? '.csv' : ''), async c => {
      c.header('Cache-Control', 'private, no-store')
      c.header('X-Content-Type-Options', 'nosniff')
      const runtime = c.get('runtime'), session = await operatorSession(runtime, c.req.raw)
      if (!session) throw new NativeError('unauthenticated', 401)
      const report = await read(readDatabase(runtime.database.binding, sessionReadGuard(session)), c.req.url)
      if (format === 'json') return c.json(report)
      c.header('Content-Disposition', `attachment; filename="${filename}"`)
      c.header('Content-Type', 'text/csv; charset=utf-8')
      return c.body(csv(report))
    })
  }
}

export function registerReportRoutes(app: Hono<OperatorMutationEnvironment>) {
  registerReport(app, '/api/operator/reports/feedback-volume', 'penny-feedback-volume.csv',
    (db, url) => readFeedbackVolume(db, volumeInput(url)), volumeCsv)
  registerReport(app, timingReportPath, 'penny-response-resolution.csv',
    (db, url) => readResponseResolution(db, timingInput(url)), timingCsv)
}
