import {drainSurveys} from '../surveys/work'
import {drainHelpScout} from '../helpscout/work'
import {drainBrowserCaptures} from '../browser-capture/work'
import {drainDiscord,purgeDiscordSources} from '../discord/work'
import {drainScheduledPublications} from '../releases/scheduled'
import {drainAging} from '../triage/reminders'
import {advanceDataWork} from '../data/runner/advance'
import {drainLearning} from '../learning/scheduled'
import { createPennyRuntime, type PennyRuntime } from '@/core/app/runtime'
import type { AppBindings } from '@/core/shared/bindings'
import { drainDecisionReviews } from './decision-reviews'
import { drainNotifications } from './delivery'
import { drainRejectionNotices } from './rejection-delivery'
import { drainReleaseDeliveries } from '../releases/delivery'
import {drainIntegrations} from '../integrations/delivery'
import {drainTrackers} from '../integrations/tracker-delivery'
import {prepareWeekly} from './weekly-schedule'
import {drainWeekly} from './weekly-delivery'
import {carryStops} from './stops'

/** The default Worker's scheduled event handler. `starting` hears each step's fixed name before it runs, so a failure can
 * be logged with the step that failed. A failed step ends this run; the next minute starts again. */
export async function runNotificationSchedule(_controller:ScheduledController,bindings:AppBindings,starting:(step:string)=>void=()=>{}):Promise<void>{
 const runtime=createPennyRuntime(bindings),time=_controller.scheduledTime
 for(const [step,run] of [
  // A confirmed data operation finishes first: the drains below wait for an idle workspace.
  ['data_work',()=>advanceDataWork(bindings)],
  ['mail_stops',()=>carryStops(runtime,time)],
  ['browser_captures',()=>drainBrowserCaptures(runtime,time)],
  ['discord_purge',()=>purgeDiscordSources(runtime,time)],
  ['discord',()=>drainDiscord(runtime,time)],
  ['surveys',()=>drainSurveys(runtime,time)],
  ['helpscout',()=>drainHelpScout(runtime,time)],
  ['learning',()=>drainLearning(runtime,time)],
  ['decision_reviews',()=>drainDecisionReviews(runtime)],
  ['triage_reminders',()=>drainAging(runtime.database.binding)],
  ['scheduled_publications',()=>drainScheduledPublications(runtime.database.binding,time)],
  ['weekly_summary',()=>prepareWeekly(runtime,time)],
  ['requester_mail',()=>drainRequesterMail(runtime,()=>time)],
  ['integrations',()=>drainIntegrations(runtime)],
  ['trackers',()=>drainTrackers(runtime)],
 ] as const){starting(step);await run()}
}

/** Queue and Cron share this order: status digests precede release notes. */
export async function drainRequesterMail(runtime:PennyRuntime,weeklyClock=Date.now):Promise<void>{
 await drainNotifications(runtime)
 await drainRejectionNotices(runtime)
 await drainReleaseDeliveries(runtime)
 await drainWeekly(runtime,weeklyClock)
}
