import type {CitationView} from '../presentation'
import type {AiStopped} from '../../ai/stop'
export interface Source {id:string;name:string;provider:string;resourceIds:string[];useBasis:string;state:string}
export interface Investigation {id:string;sourceId:string|null;question:string;purpose:string;state:string;expiresAt:string;budgetMicros:number;spentMicros:number;actualCostMicros:number;reservedCostMicros:number;maxRunCostMicros:number;intervalMinutes:number;nextRunAt:string|null;lastReason:string|null;version:number}
export interface Citation {observationId:string;start:number;end:number;quote:string}
export interface Protocol {cohort:string|null;denominator:number|null;baseline:string|null;window:string|null;measure:string|null;dataSource:string|null;comparison:string|null;limits:string|null;stopRule:string|null;budgetMicros:number}
export interface Option {id:string;kind:string;title:string;mechanism:string;urgency:string;deliveryShape:string;successMeasure:string;limitations:string;affectedRequesters:string[];affectedAccounts:string[];supportingEvidenceCount:number;unlinkedObservations:number;latestObservedAt:string|null;contradictingEvidence:{id:string;observedAt:string}[];supportingObservationIds:string[];contradictingObservationIds:string[]}
export interface Output {question:string;interpretation:string;uncertainty:string[];contradictions:Citation[];citations:Citation[];missingEvidence:string[];clarification:{question:string;whyItMatters:string;distinguishes:string[]}|null;options:Option[];recommendation:{optionId:string;rationale:string;whyNow:string;consequence:string};protocol:Protocol;nextCheck:string;work?:{method:string;evidenceObtained:string;implementationBrief:string[];decisionImpact:string}}
export interface Artifact {id:string;investigationId:string;version:number;kind:string;state:string;createdAt:string;body:Output;presentation:{citations:CitationView[];contradictions:CitationView[]}}
export interface LearningHome {configuration:{source:boolean;model:boolean};stopped:AiStopped|null;canConfigure:boolean;sources:Source[];investigations:Investigation[];results:CommitmentArtifact[];learning:Artifact[];needsYou:Artifact[]}
export interface Observation {id:string;wording:string;original:unknown;presentation:CitationView;sourceLabel?:string;sourceType?:string;observedAt:string;sourcePersonId?:string;externalId?:string}
export interface Detail {investigation:Investigation;observations:Observation[];artifacts:Artifact[];commitments:unknown[];runs:{id:string;state:string;reason:string|null;actual_micros:number|null;reserved_micros:number;created_at:string;finished_at:string|null}[];corrections:{id:string;correction:string;created_at:string}[]}
export const api='/api/operator/learning'
export const money=(micros:number)=>new Intl.NumberFormat('en',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(micros/1e6)
const stateLabels:Record<string,string>={active:'Active',paused:'Paused',revoked:'Revoked',held:'Held for new authority',disconnected:'Disconnected',current:'Current',contested:'Contested',succeeded:'Succeeded',failed:'Failed',running:'Running',uncertain:'Uncertain'}
export const stateLabel=(state:string)=>stateLabels[state]??state.replaceAll('_',' ').replace(/\b\w/g,letter=>letter.toUpperCase())
const confidenceLabels:Record<string,string>={low:'Low',medium:'Medium',high:'High'}
export const confidenceLabel=(confidence:string)=>confidenceLabels[confidence]??confidence.replaceAll('_',' ').replace(/\b\w/g,letter=>letter.toUpperCase())

export function protocolFromForm(d:FormData):Protocol {
 return {cohort:String(d.get('cohort')),denominator:d.get('denominator')===''?null:Number(d.get('denominator')),baseline:String(d.get('baseline')),window:String(d.get('window')),measure:String(d.get('measure')),dataSource:String(d.get('dataSource')),comparison:String(d.get('comparison')),limits:String(d.get('limits')),stopRule:String(d.get('stopRule')),budgetMicros:Math.round(Number(d.get('protocolBudget'))*1e6)}
}

export interface CommitmentArtifact {ownerLabel:string;id:string;investigationId:string;createdAt:string;kind:'commitment';citations:CitationView[];contradictions:CitationView[];invalidated:boolean;invalidationReason:string|null;body:{selectedOption:Option;declinedOptions:Option[];protocol:Protocol;rationale:string;confidence:string;reviewAt:string;ownerOperatorId:string;interpretationVersion:number;observations:{id:string;wording:string;observed_at:string}[];status:string}}

export function learningReason(reason:string|null) {
 const descriptions:Record<string,string>={material_learning:'New permitted evidence changed the interpretation.',unchanged:'No material change since the previous check.',operator_correction:'Your correction is recorded. A new check will reassess the interpretation.',learning_model_unconfigured:"Interpretation is not available on this installation: it needs an AI model key and an outbound connection relay, which no Penny hosting offers yet. Original evidence is preserved.",learning_source_content_missing:'The selected records have no readable source text. No interpretation was requested.',learning_source_unconfigured:"Reading this source is not available on this installation: it needs its connection and an outbound connection relay, which no Penny hosting offers yet.",learning_call_budget_exceeded:'The next check exceeds its cost limit. It has stopped before model work.',learning_stopped_under_way:'Penny’s own AI was stopped while this check was under way. Its result was not kept, and what the call cost stays recorded here.',learning_run_uncertain:'The result of an earlier check is not known, so Penny does not pay for the next one by itself. Resume this investigation, then select Check now for a new check.',learning_provider_revoked:'The source permission was revoked. Affected work has stopped.'}
 return reason?(descriptions[reason]??`The last check stopped: ${reason.replaceAll('_',' ')}.`):'No material learning recorded yet. Checks continue within the source and spend grant.'
}

const optionKinds:Record<string,string>={product:'Product change',process:'Process change',onboarding:'Onboarding',support:'Support', 'no-build':'No build required'}
export const optionKind=(kind:string)=>optionKinds[kind]

const sourceWords:Record<string,string>={sales_call:'Sales call',support_conversation:'Support conversation',interview:'Interview',email:'Email',portal_request:'Portal request'}
/** An evidence choice's source in plain words; an import's long label keeps only its first part. */
export const evidenceSource=(type:string,label:string|null)=>type==='free_text'?(label??'Recorded note').split(' · ')[0]:sourceWords[type]??type.replace(/_/g,' ')
