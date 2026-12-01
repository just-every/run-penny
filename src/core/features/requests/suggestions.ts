import { publicRequestPredicate } from './publication-predicate'
/** Whole lexical terms, deterministic overlap rank, with no identity or evidence projection. */
export const lexicalTerms=(text:string)=>[...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[])].filter(term=>term.length>1)
export const inboxRequestEligibility=(alias:string)=>`${alias}.merged_into_request_id IS NULL AND b.archived_at IS NULL AND ${alias}.withdrawn_at IS NULL AND ${alias}.public_state!='withdrawn' AND ${alias}.moderation_state!='rejected'`

type Candidate = {id:string;slug:string;showVoters:number;title:string;description:string}

function prepareSuggestions(db:D1Database,title:string,operator:boolean,evidenceId?:string){
 const terms=lexicalTerms(title)
 if(!terms.length)return null
 const limit=evidenceId===undefined?5:3
 const titleColumn=operator?'r.title':'r.public_title',descriptionColumn=operator?'r.description':'r.public_description'
 const candidates=`SELECT r.id,r.slug,r.terms
 FROM ${operator?'penny_suggestions_operator_rows':'penny_suggestions_public_rows'} r
 JOIN boards b ON b.id=r.board_id ${operator?'':'LEFT JOIN blocked author ON author.id=r.author_requester_id'}
 ${evidenceId===undefined?'':'JOIN requests current ON current.id=r.id'}
 WHERE ${evidenceId!==undefined?`r.merged_into_request_id IS NULL AND ${inboxRequestEligibility('current')}
 AND NOT EXISTS (SELECT 1 FROM request_evidence_links l WHERE l.request_id=r.id AND l.evidence_id=?)
 AND NOT EXISTS (SELECT 1 FROM penny_evidence_suggestion_dismissals d WHERE d.request_id=r.id AND d.evidence_id=?)`
 :operator?'r.merged_into_request_id IS NULL':`${publicRequestPredicate} AND b.archived_at IS NULL AND r.public_state!='unpublished'`}`
 // Indexed ASCII terms rank inside D1. Other wording retains the complete
 // matcher below; ASCII wording cannot match a non-ASCII query term.
 const asciiTerms=terms.filter(term=>/^[a-z0-9]+$/.test(term)).map(term=>` ${term} `)
 // Captured excerpts can exceed D1's bind parameter limit. Pass their terms
 // together so matches near the end of an excerpt still count.
 const score=evidenceId===undefined
  ? asciiTerms.map(()=>`CASE WHEN instr(terms,?)>0 THEN 1 ELSE 0 END`).join('+')||'0'
  : '(SELECT count(*) FROM json_each(?) AS word WHERE instr(indexed.terms,word.value)>0)'
 const query=`WITH blocked AS MATERIALIZED (SELECT id,blocked_at FROM requesters WHERE blocked_at IS NOT NULL),
 indexed AS MATERIALIZED (${candidates}), ranked AS (
 SELECT id,(${score}) AS matches FROM indexed WHERE terms IS NOT NULL ORDER BY matches DESC,slug LIMIT ${limit}
 ), selected AS (
 SELECT id FROM ranked WHERE matches>0 UNION ALL SELECT id FROM indexed WHERE terms IS NULL
 ) SELECT r.id,r.slug,b.show_voters AS showVoters,${titleColumn} AS title,${descriptionColumn} AS description
 FROM selected JOIN requests r ON r.id=selected.id JOIN boards b ON b.id=r.board_id`
 const statement=db.prepare(query).bind(...(evidenceId===undefined?asciiTerms:[evidenceId,evidenceId,JSON.stringify(asciiTerms)]))
 const rank=(rows:Candidate[])=>rows.map(row=>{
  const words=new Set(lexicalTerms(`${row.title}\n${row.description}`))
  return {...row,matchedTerms:terms.filter(term=>words.has(term))}
 }).filter(row=>row.matchedTerms.length).sort((a,b)=>b.matchedTerms.length-a.matchedTerms.length||(a.slug<b.slug?-1:a.slug>b.slug?1:0)).slice(0,limit)
 return {statement,rank}
}

export async function requestSuggestions(db:D1Database,title:string,operator=false){
 const matcher=prepareSuggestions(db,title,operator)
 if(!matcher)return []
 const {results}=await matcher.statement.all<Candidate>()
 return matcher.rank(results).map(({id,showVoters,...request})=>({... (operator?{id}:{showVoters:!!showVoters}),...request}))
}

export async function inboxRequestSuggestions(db:D1Database,items:readonly {id:string;wording:string}[]){
 const matches=Object.fromEntries(items.map(item=>[item.id,[] as InboxRequestSuggestion[]]))
 const queries=items.flatMap(item=>{
  const matcher=prepareSuggestions(db,item.wording,true,item.id)
  return matcher?[{id:item.id,...matcher}]:[]
 })
 if(queries.length){
  const results=await db.batch<Candidate>(queries.map(query=>query.statement))
  queries.forEach(({id,rank},index)=>{
   matches[id]=rank(results[index].results).map(({id,title,matchedTerms})=>({id,title,matchedTerms}))
  })
 }
 return matches
}

export interface InboxRequestSuggestion {id:string;title:string;matchedTerms:string[]}
