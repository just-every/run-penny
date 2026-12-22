import { canonicalJson, sha256 } from '../../../../base/modules/import-kit/src/d1/index.ts'
import type { SourceRecord } from '../../../../base/modules/import-kit/src/types.ts'
import { asObject, reference, sourceTime } from './mapping-support'

// Canny embeds a prior-post summary on the surviving post, and after a merge the
// prior post itself is in no list any more: its votes and comments already belong
// to the surviving post. The summary's wording is therefore the only copy left. It
// becomes evidence on the surviving post; a bare reference still needs the post.
export function cannyMergeRecords(records: SourceRecord[]): SourceRecord[] {
 const merges: SourceRecord[] = []
 const supplied=new Set(records.filter(row=>row.kind==='posts').map(row=>row.sourceId))
 for (const record of records.filter(row=>row.kind==='posts')) {
  const payload=asObject(record.payload)
  if(payload._format==='ideas-csv')continue
  const history=payload.mergeHistory
  if(history===undefined)continue
  if(!Array.isArray(history))throw new Error('Invalid Canny merge history')
  for(const [index,value] of history.entries()) {
   const entry=asObject(value),from=reference(entry.post),created=sourceTime(entry.created)
   const post=entry.post&&typeof entry.post==='object'&&!Array.isArray(entry.post)?entry.post:null
   const summary=!supplied.has(from)&&typeof post?.title==='string'&&post.title.trim()?post:null
   const payload={id:'canny-merge:'+from,sourcePostId:from,targetPostId:record.sourceId,created,...(summary?{summary}:{})}
   merges.push({...record,kind:'merges',sourceId:payload.id,payload,payloadHash:sha256(canonicalJson(payload)),location:{...record.location,pointer:'penny:generated:'+(record.location.pointer??'')+'/mergeHistory/'+index}})
  }
 }
 return merges
}
