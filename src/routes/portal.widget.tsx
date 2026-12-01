import { createFileRoute } from '@tanstack/react-router'
import { FeedbackWidget } from '@/core/features/portal/ui/feedback-widget'

export const Route = createFileRoute('/portal/widget')({
  head: () => ({meta:[{title:'In-app feedback'},{name:'robots',content:'noindex'}]}),
  component: FeedbackWidget,
})
